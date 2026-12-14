/**
 * Writers for `network.bin` and `lookup.bin` as laid out in the data contract
 * (docs/designs/3d-hydrology.md). Tests and the stand-in fixture use them, so the
 * decoders are exercised against bytes the application code did not produce.
 */

export interface SegmentSpec {
  /** EPSG:4326 `[lng, lat]`, upstream to downstream. */
  coords: [number, number][];
  next: number;
  name: number;
  upareaKm2: number;
  lengthKm: number;
  outletKm: number;
  dest: number;
  strahler: number;
}

export interface NameSpec {
  he: string | null;
  en: string | null;
}

export interface NetworkSpec {
  segments: SegmentSpec[];
  names: NameSpec[];
}

export interface LookupSpec {
  width: number;
  height: number;
  /** West edge, EPSG:4326. */
  lng0: number;
  /** North edge, EPSG:4326. */
  lat0: number;
  cellDeg: number;
  seg: number[];
  join: number[];
  dist: number[];
  dest: number[];
}

export const pad4 = (n: number): number => (n + 3) & ~3;

const NETWORK_MAGIC = [0x48, 0x59, 0x4e, 0x31];
const LOOKUP_MAGIC = [0x48, 0x59, 0x4c, 0x31];

/** Encodes a network. `overrides.namesJson` replaces the names block, for malformed-input tests. */
export function encodeNetwork(spec: NetworkSpec, overrides: { namesJson?: string } = {}): ArrayBuffer {
  const nSeg = spec.segments.length;
  const nVert = spec.segments.reduce((sum, s) => sum + s.coords.length, 0);
  const names = new TextEncoder().encode(overrides.namesJson ?? JSON.stringify(spec.names));
  const size = 16 + 4 * (nSeg + 1) + 4 * nSeg * 5 + pad4(nSeg) * 2 + 8 * nVert + pad4(names.length);
  const buffer = new ArrayBuffer(size);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  bytes.set(NETWORK_MAGIC, 0);
  view.setUint32(4, nSeg, true);
  view.setUint32(8, nVert, true);
  view.setUint32(12, names.length, true);
  let at = 16;
  let vertex = 0;
  for (const s of spec.segments) {
    view.setUint32(at, vertex, true);
    vertex += s.coords.length;
    at += 4;
  }
  view.setUint32(at, vertex, true);
  at += 4;
  for (const s of spec.segments) (view.setInt32(at, s.next, true), (at += 4));
  for (const s of spec.segments) (view.setInt32(at, s.name, true), (at += 4));
  for (const s of spec.segments) (view.setFloat32(at, s.upareaKm2, true), (at += 4));
  for (const s of spec.segments) (view.setFloat32(at, s.lengthKm, true), (at += 4));
  for (const s of spec.segments) (view.setFloat32(at, s.outletKm, true), (at += 4));
  spec.segments.forEach((s, i) => view.setUint8(at + i, s.dest));
  at += pad4(nSeg);
  spec.segments.forEach((s, i) => view.setUint8(at + i, s.strahler));
  at += pad4(nSeg);
  for (const s of spec.segments) {
    for (const [lng, lat] of s.coords) {
      view.setInt32(at, Math.round(lng * 1e5), true);
      view.setInt32(at + 4, Math.round(lat * 1e5), true);
      at += 8;
    }
  }
  bytes.set(names, at);
  return buffer;
}

export function encodeLookup(spec: LookupSpec): ArrayBuffer {
  const n = spec.width * spec.height;
  for (const [label, values] of [["seg", spec.seg], ["join", spec.join], ["dist", spec.dist], ["dest", spec.dest]] as const) {
    if (values.length !== n) throw new Error(`encodeLookup: ${label} has ${values.length} values, grid has ${n} cells`);
  }
  const buffer = new ArrayBuffer(40 + 4 * n + pad4(2 * n) * 2 + pad4(n));
  const view = new DataView(buffer);
  new Uint8Array(buffer).set(LOOKUP_MAGIC, 0);
  view.setUint32(4, spec.width, true);
  view.setUint32(8, spec.height, true);
  view.setUint32(12, 0, true);
  view.setFloat64(16, spec.lng0, true);
  view.setFloat64(24, spec.lat0, true);
  view.setFloat64(32, spec.cellDeg, true);
  let at = 40;
  spec.seg.forEach((v, i) => view.setInt32(at + 4 * i, v, true));
  at += 4 * n;
  spec.join.forEach((v, i) => view.setUint16(at + 2 * i, v, true));
  at += pad4(2 * n);
  spec.dist.forEach((v, i) => view.setUint16(at + 2 * i, v, true));
  at += pad4(2 * n);
  spec.dest.forEach((v, i) => view.setUint8(at + i, v));
  return buffer;
}

export async function gzip(data: ArrayBuffer | Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
