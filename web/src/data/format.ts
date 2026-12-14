/**
 * Decoders for `network.bin` and `lookup.bin`, after gunzip. The layouts are the data
 * contract in docs/designs/3d-hydrology.md; a change there changes this file, the Python
 * writer and tests/contract.test.ts together. Arrays are views on the input buffer.
 */

export type BinaryFile = "network.bin" | "lookup.bin";

/** A binary file that does not match the data contract. */
export class FormatError extends Error {
  readonly file: BinaryFile;

  constructor(file: BinaryFile, detail: string) {
    super(`${file}: ${detail}`);
    this.name = "FormatError";
    this.file = file;
  }
}

export interface StreamName {
  he: string | null;
  en: string | null;
}

export interface Network {
  nSeg: number;
  nVert: number;
  /** Segment `i` owns vertices `vertStart[i]` to `vertStart[i + 1] - 1`. */
  vertStart: Uint32Array;
  /** Downstream segment, -1 at an outlet. */
  next: Int32Array;
  /** Index into `names`, -1 for none. */
  name: Int32Array;
  upareaKm2: Float32Array;
  lengthKm: Float32Array;
  /** From the downstream end to the outlet. */
  outletKm: Float32Array;
  /** Destination code, 1 to 5. */
  dest: Uint8Array;
  strahler: Uint8Array;
  /** EPSG:4326, interleaved `lng × 1e5`, `lat × 1e5`, upstream to downstream. */
  vertices: Int32Array;
  names: StreamName[];
}

export interface Lookup {
  width: number;
  height: number;
  /** West edge, EPSG:4326 degrees. */
  lng0: number;
  /** North edge, EPSG:4326 degrees. */
  lat0: number;
  cellDeg: number;
  /** Segment the flow joins; -1 no data; -2 reaches its outlet without joining a segment. */
  seg: Int32Array;
  /** Vertex offset inside that segment. */
  join: Uint16Array;
  /** Flow distance to the outlet in units of 0.1 km, capped at 6553.5 km. */
  dist: Uint16Array;
  /** Destination code, 0 to 5. */
  dest: Uint8Array;
}

/** Lookup `seg` value of a cell with no data. */
export const SEG_NODATA = -1;
/** Lookup `seg` value of a cell whose flow reaches its outlet without joining a segment. */
export const SEG_DIRECT = -2;

const pad4 = (n: number): number => (n + 3) & ~3;

// Compatibility: typed-array views read in platform byte order and the files are little-endian.
const PLATFORM_IS_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

function checkHeader(file: BinaryFile, buffer: ArrayBuffer, magic: string, headerBytes: number): DataView {
  if (!PLATFORM_IS_LITTLE_ENDIAN) throw new FormatError(file, "this platform is big-endian; the file is little-endian and is read in place");
  if (buffer.byteLength < headerBytes) throw new FormatError(file, `${buffer.byteLength} bytes is shorter than the ${headerBytes}-byte header`);
  const found = String.fromCharCode(...new Uint8Array(buffer, 0, 4));
  if (found !== magic) throw new FormatError(file, `magic is ${JSON.stringify(found)}, expected ${JSON.stringify(magic)}`);
  return new DataView(buffer);
}

function parseNames(bytes: Uint8Array): StreamName[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (cause) {
    throw new FormatError("network.bin", `names block is not UTF-8 JSON (${cause instanceof Error ? cause.message : String(cause)})`);
  }
  if (!Array.isArray(parsed)) throw new FormatError("network.bin", "names block is not a JSON array");
  return parsed.map((entry: unknown, i): StreamName => {
    const record = entry as { he?: unknown; en?: unknown } | null;
    const ok = (value: unknown): value is string | null => value === null || typeof value === "string";
    if (typeof record !== "object" || record === null || !ok(record.he) || !ok(record.en)) {
      throw new FormatError("network.bin", `names[${i}] is not {"he": string or null, "en": string or null}`);
    }
    return { he: record.he, en: record.en };
  });
}

/** Decodes `network.bin` (gunzipped). Throws `FormatError` when the bytes do not match the contract. */
export function decodeNetwork(buffer: ArrayBuffer): Network {
  const file = "network.bin";
  const view = checkHeader(file, buffer, "HYN1", 16);
  const nSeg = view.getUint32(4, true);
  const nVert = view.getUint32(8, true);
  const namesBytes = view.getUint32(12, true);

  const vertStartAt = 16;
  const nextAt = vertStartAt + 4 * (nSeg + 1);
  const nameAt = nextAt + 4 * nSeg;
  const upareaAt = nameAt + 4 * nSeg;
  const lengthAt = upareaAt + 4 * nSeg;
  const outletAt = lengthAt + 4 * nSeg;
  const destAt = outletAt + 4 * nSeg;
  const strahlerAt = destAt + pad4(nSeg);
  const verticesAt = strahlerAt + pad4(nSeg);
  const namesAt = verticesAt + 8 * nVert;
  const end = namesAt + namesBytes;
  // The names block is the last one: its padding to 4 bytes may or may not be written.
  if (buffer.byteLength !== end && buffer.byteLength !== pad4(end)) {
    throw new FormatError(
      file,
      `expected ${end} bytes (or ${pad4(end)} padded) for n_seg=${nSeg}, n_vert=${nVert}, names_bytes=${namesBytes}; got ${buffer.byteLength}`,
    );
  }

  const network: Network = {
    nSeg,
    nVert,
    vertStart: new Uint32Array(buffer, vertStartAt, nSeg + 1),
    next: new Int32Array(buffer, nextAt, nSeg),
    name: new Int32Array(buffer, nameAt, nSeg),
    upareaKm2: new Float32Array(buffer, upareaAt, nSeg),
    lengthKm: new Float32Array(buffer, lengthAt, nSeg),
    outletKm: new Float32Array(buffer, outletAt, nSeg),
    dest: new Uint8Array(buffer, destAt, nSeg),
    strahler: new Uint8Array(buffer, strahlerAt, nSeg),
    vertices: new Int32Array(buffer, verticesAt, 2 * nVert),
    names: parseNames(new Uint8Array(buffer, namesAt, namesBytes)),
  };

  const { vertStart, next, name, dest } = network;
  if (vertStart[0] !== 0 || vertStart[nSeg] !== nVert) {
    throw new FormatError(file, `vert_start runs from ${vertStart[0]} to ${vertStart[nSeg]}, expected 0 to n_vert=${nVert}`);
  }
  for (let i = 0; i < nSeg; i += 1) {
    const count = (vertStart[i + 1] as number) - (vertStart[i] as number);
    if (count < 2) throw new FormatError(file, `segment ${i} has ${count} vertices (vert_start ${vertStart[i]} to ${vertStart[i + 1]}); the minimum is 2`);
    const down = next[i] as number;
    if (down < -1 || down >= nSeg || down === i) throw new FormatError(file, `next[${i}] = ${down} is not -1 or another segment below n_seg=${nSeg}`);
    const nameIndex = name[i] as number;
    if (nameIndex < -1 || nameIndex >= network.names.length) throw new FormatError(file, `name[${i}] = ${nameIndex} is outside the ${network.names.length} names`);
    const code = dest[i] as number;
    if (code < 1 || code > 5) throw new FormatError(file, `dest[${i}] = ${code} is not a destination code 1 to 5`);
  }
  return network;
}

/** Decodes `lookup.bin` (gunzipped). Throws `FormatError` when the bytes do not match the contract. */
export function decodeLookup(buffer: ArrayBuffer): Lookup {
  const file = "lookup.bin";
  const view = checkHeader(file, buffer, "HYL1", 40);
  const width = view.getUint32(4, true);
  const height = view.getUint32(8, true);
  const reserved = view.getUint32(12, true);
  const lng0 = view.getFloat64(16, true);
  const lat0 = view.getFloat64(24, true);
  const cellDeg = view.getFloat64(32, true);
  if (reserved !== 0) throw new FormatError(file, `reserved field is ${reserved}, expected 0`);
  if (width === 0 || height === 0) throw new FormatError(file, `width=${width}, height=${height}: the grid is empty`);
  if (!Number.isFinite(cellDeg) || cellDeg <= 0) throw new FormatError(file, `cell_deg=${cellDeg} is not a positive number`);
  // EPSG:4326 bounds; a grid outside them was written in another CRS or axis order.
  if (!(lng0 >= -180 && lng0 <= 180 && lat0 >= -90 && lat0 <= 90)) throw new FormatError(file, `origin lng0=${lng0}, lat0=${lat0} is not EPSG:4326 longitude, latitude`);

  const cells = width * height;
  const segAt = 40;
  const joinAt = segAt + 4 * cells;
  const distAt = joinAt + pad4(2 * cells);
  const destAt = distAt + pad4(2 * cells);
  const end = destAt + cells;
  if (buffer.byteLength !== end && buffer.byteLength !== pad4(end)) {
    throw new FormatError(file, `expected ${pad4(end)} bytes for width=${width}, height=${height}; got ${buffer.byteLength}`);
  }

  const lookup: Lookup = {
    width,
    height,
    lng0,
    lat0,
    cellDeg,
    seg: new Int32Array(buffer, segAt, cells),
    join: new Uint16Array(buffer, joinAt, cells),
    dist: new Uint16Array(buffer, distAt, cells),
    dest: new Uint8Array(buffer, destAt, cells),
  };
  for (let i = 0; i < cells; i += 1) {
    if ((lookup.seg[i] as number) < SEG_DIRECT) throw new FormatError(file, `seg[${i}] = ${lookup.seg[i]} is below -2`);
    if ((lookup.dest[i] as number) > 5) throw new FormatError(file, `dest[${i}] = ${lookup.dest[i]} is not a destination code 0 to 5`);
  }
  return lookup;
}

/**
 * Index of the lookup cell that holds a point (EPSG:4326 degrees), or -1 outside the grid
 * and for non-finite input. A point on a shared edge belongs to the cell east and south of it.
 */
export function lookupCell(lookup: Lookup, lng: number, lat: number): number {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return -1;
  // Edge case: (35.3 - 35.0) / 0.1 is 2.9999999999999996 in binary floating point. The nudge of
  // 1e-9 of a cell (under a micrometre) puts a point that is on an edge in decimal into the cell
  // the contract gives it.
  const col = Math.floor((lng - lookup.lng0) / lookup.cellDeg + 1e-9);
  const row = Math.floor((lookup.lat0 - lat) / lookup.cellDeg + 1e-9);
  if (col < 0 || col >= lookup.width || row < 0 || row >= lookup.height) return -1;
  return row * lookup.width + col;
}

/** Number of vertices of segment `i`. */
export function segmentVertexCount(network: Network, i: number): number {
  return (network.vertStart[i + 1] as number) - (network.vertStart[i] as number);
}

/**
 * Checks the network invariants of the data contract and returns one message per violation
 * (at most `limit`): `next` chains end at -1 without a cycle, upstream area never decreases
 * downstream, destination is constant along a chain, `outlet_km` adds up, and the last vertex
 * of a segment is the first vertex of `next`.
 */
export function networkInvariantErrors(network: Network, limit = 20): string[] {
  const errors: string[] = [];
  const { nSeg, next, upareaKm2, lengthKm, outletKm, dest, vertStart, vertices } = network;
  // 0 unvisited, 1 on the current chain, 2 known to reach an outlet.
  const state = new Uint8Array(nSeg);
  const chain: number[] = [];
  for (let start = 0; start < nSeg && errors.length < limit; start += 1) {
    chain.length = 0;
    let at = start;
    while (at !== -1 && state[at] === 0) {
      state[at] = 1;
      chain.push(at);
      at = next[at] as number;
    }
    if (at !== -1 && state[at] === 1) errors.push(`next has a cycle through segment ${at}`);
    for (const visited of chain) state[visited] = 2;
  }
  for (let i = 0; i < nSeg && errors.length < limit; i += 1) {
    const down = next[i] as number;
    const outlet = outletKm[i] as number;
    if (down === -1) {
      if (outlet !== 0) errors.push(`outlet_km[${i}] = ${outlet} at an outlet, expected 0`);
      continue;
    }
    if ((upareaKm2[down] as number) < (upareaKm2[i] as number)) errors.push(`uparea_km2[${i}] = ${upareaKm2[i]} is above uparea_km2[next = ${down}] = ${upareaKm2[down]}`);
    if (dest[down] !== dest[i]) errors.push(`dest[${i}] = ${dest[i]} differs from dest[next = ${down}] = ${dest[down]}`);
    const expected = (outletKm[down] as number) + (lengthKm[down] as number);
    // Both sides are float32 sums of the same terms; allow one part in 10^5 and 1 m.
    if (Math.abs(outlet - expected) > 1e-3 + 1e-5 * Math.abs(expected)) errors.push(`outlet_km[${i}] = ${outlet}, expected outlet_km + length_km of next = ${expected}`);
    const last = (vertStart[i + 1] as number) - 1;
    const first = vertStart[down] as number;
    if (vertices[2 * last] !== vertices[2 * first] || vertices[2 * last + 1] !== vertices[2 * first + 1]) {
      errors.push(`last vertex of segment ${i} is not the first vertex of next = ${down}`);
    }
  }
  return errors;
}
