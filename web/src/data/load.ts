/**
 * Fetches the data directory, checks it against the data contract and decodes it.
 * Every failure is a `DataError` or `FormatError` that names the file.
 */
import { decodeLookup, decodeNetwork, networkInvariantErrors, type Lookup, type Network } from "./format.ts";

/** A data file that is missing, unreadable or not what the contract says. */
export class DataError extends Error {
  readonly file: string;

  constructor(file: string, detail: string) {
    super(`${file}: ${detail}`);
    this.name = "DataError";
    this.file = file;
  }
}

export interface Source {
  id: string;
  name: string;
  /** `null` for a source with no address: the synthetic fixture. */
  url: string | null;
  licence: string;
  attribution: string;
  fetched_at: string;
  version?: string;
  sha256?: string;
}

export interface Manifest {
  schema: 1;
  generated_at: string;
  synthetic: boolean;
  /** `[west, south, east, north]`, EPSG:4326 degrees. */
  domain: [number, number, number, number];
  destinations: Record<string, string>;
  shares: { area_km2: number; by_dest: Record<string, number> };
  sources: Source[];
  files: Record<string, { bytes: number; sha256: string }>;
}

export type LocalityKind = "city" | "town" | "village";

export interface Locality {
  he: string | null;
  en: string | null;
  /** EPSG:4326 degrees. */
  lng: number;
  lat: number;
  kind: LocalityKind;
}

/** A GeoJSON FeatureCollection in EPSG:4326, `[lng, lat]`. */
export interface FeatureCollection {
  type: "FeatureCollection";
  features: { type: "Feature"; properties: Record<string, unknown> | null; geometry: { type: string; coordinates: unknown } | null }[];
}

export interface Dataset {
  /** The directory the files came from, relative to the page: `data/` or `fixture/`. */
  dir: string;
  manifest: Manifest;
  network: Network;
  lookup: Lookup;
  basins: FeatureCollection;
  water: FeatureCollection;
  area: FeatureCollection;
  localities: Locality[];
}

export const SUPPORTED_SCHEMA = 1;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/**
 * Inflates `bytes` when they are a gzip stream. A server may send a `.gz` file with
 * `Content-Encoding: gzip`; the browser then hands over decompressed bytes, which pass
 * through. The gzip magic (1f 8b) tells the two apart: no contract file starts with it.
 */
export async function gunzipIfNeeded(bytes: Uint8Array, file: string): Promise<ArrayBuffer> {
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  }
  // Compatibility: DecompressionStream needs Chrome 80, Firefox 113, Safari 16.4.
  if (typeof DecompressionStream === "undefined") throw new DataError(file, "this browser has no DecompressionStream and cannot read gzip");
  try {
    const copy = new Uint8Array(bytes);
    const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream("gzip"));
    return await new Response(stream).arrayBuffer();
  } catch (cause) {
    throw new DataError(file, `gzip stream is corrupt (${cause instanceof Error ? cause.message : String(cause)})`);
  }
}

/** Data directories to try, in order. `fixture/` is read only in development or with `?fixture=1`. */
export function dataDirCandidates(search: string, isDev: boolean): string[] {
  const wantsFixture = new URLSearchParams(search).get("fixture") === "1";
  return isDev || wantsFixture ? ["data/", "fixture/"] : ["data/"];
}

/** Checks `manifest.json` against the contract. Only the fields the web app reads are typed. */
export function parseManifest(json: unknown): Manifest {
  const file = "manifest.json";
  if (!isRecord(json)) throw new DataError(file, "is not a JSON object");
  if (json.schema !== SUPPORTED_SCHEMA) throw new DataError(file, `schema is ${JSON.stringify(json.schema)}; this build reads schema ${SUPPORTED_SCHEMA}`);
  if (typeof json.synthetic !== "boolean") throw new DataError(file, "synthetic is not true or false");
  if (typeof json.generated_at !== "string") throw new DataError(file, "generated_at is not a string");
  const domain = json.domain;
  if (!Array.isArray(domain) || domain.length !== 4 || !domain.every(isNumber)) throw new DataError(file, "domain is not [west, south, east, north]");
  if (!isRecord(json.destinations)) throw new DataError(file, "destinations is not an object");
  const shares = json.shares;
  if (!isRecord(shares) || !isNumber(shares.area_km2) || !isRecord(shares.by_dest)) throw new DataError(file, "shares is not {area_km2, by_dest}");
  for (const [code, fraction] of Object.entries(shares.by_dest)) {
    if (!isNumber(fraction) || fraction < 0 || fraction > 1) throw new DataError(file, `shares.by_dest[${code}] = ${JSON.stringify(fraction)} is not a fraction between 0 and 1`);
  }
  if (!Array.isArray(json.sources)) throw new DataError(file, "sources is not a list");
  json.sources.forEach((source: unknown, i) => {
    const required = ["id", "name", "licence", "attribution", "fetched_at"];
    if (!isRecord(source) || !required.every((key) => typeof source[key] === "string") || !(source.url === null || typeof source.url === "string")) {
      throw new DataError(file, `sources[${i}] lacks one of ${required.join(", ")}, or its url is not a string or null`);
    }
  });
  if (!isRecord(json.files)) throw new DataError(file, "files is not an object keyed by file name");
  for (const [name, entry] of Object.entries(json.files)) {
    if (!isRecord(entry) || !isNumber(entry.bytes) || typeof entry.sha256 !== "string") throw new DataError(file, `files[${name}] is not {bytes, sha256}`);
  }
  return json as unknown as Manifest;
}

function parseFeatureCollection(file: string, json: unknown): FeatureCollection {
  if (!isRecord(json) || json.type !== "FeatureCollection" || !Array.isArray(json.features)) throw new DataError(file, "is not a GeoJSON FeatureCollection");
  json.features.forEach((feature: unknown, i) => {
    if (!isRecord(feature) || feature.type !== "Feature") throw new DataError(file, `features[${i}] is not a GeoJSON Feature`);
  });
  return json as unknown as FeatureCollection;
}

function parseLocalities(json: unknown): Locality[] {
  const file = "localities.json";
  if (!Array.isArray(json)) throw new DataError(file, "is not a list");
  const nameOk = (value: unknown): boolean => value === null || typeof value === "string";
  json.forEach((entry: unknown, i) => {
    const ok =
      isRecord(entry) &&
      nameOk(entry.he) &&
      nameOk(entry.en) &&
      (typeof entry.he === "string" || typeof entry.en === "string") &&
      isNumber(entry.lng) &&
      isNumber(entry.lat) &&
      // EPSG:4326 bounds: swapped axes or projected metres fail here.
      Math.abs(entry.lng) <= 180 &&
      Math.abs(entry.lat) <= 90 &&
      (entry.kind === "city" || entry.kind === "town" || entry.kind === "village");
    if (!ok) throw new DataError(file, `[${i}] is not {he, en, lng, lat, kind} with EPSG:4326 degrees and kind city, town or village`);
  });
  return json as Locality[];
}

async function fetchOk(url: string, file: string, fetchFn: typeof fetch): Promise<Response> {
  let response: Response;
  try {
    response = await fetchFn(url);
  } catch (cause) {
    throw new DataError(file, `could not be fetched (${cause instanceof Error ? cause.message : String(cause)})`);
  }
  if (!response.ok) throw new DataError(file, `HTTP ${response.status} from ${url}`);
  return response;
}

async function fetchJson(base: string, dir: string, name: string, fetchFn: typeof fetch): Promise<unknown> {
  const file = `${dir}${name}`;
  const response = await fetchOk(new URL(file, base).href, file, fetchFn);
  const text = await response.text();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    // A static host with a single-page fallback answers 200 with HTML for a missing file.
    throw new DataError(file, `is not JSON (starts with ${JSON.stringify(text.slice(0, 20))})`);
  }
}

async function fetchBinary(base: string, dir: string, name: string, fetchFn: typeof fetch): Promise<ArrayBuffer> {
  const file = `${dir}${name}`;
  const response = await fetchOk(new URL(file, base).href, file, fetchFn);
  return gunzipIfNeeded(new Uint8Array(await response.arrayBuffer()), file);
}

/**
 * Loads the dataset from the first candidate directory that has a `manifest.json`.
 * A later candidate is tried only when the manifest of the one before answers 404; a directory
 * that exists but is invalid is an error, never a reason to read another.
 * @param base URL the directories are relative to, normally `document.baseURI`
 */
export async function loadDataset(base: string, candidates: string[], fetchFn: typeof fetch = fetch): Promise<Dataset> {
  let dir = candidates[0];
  if (dir === undefined) throw new DataError("manifest.json", "no data directory to read");
  let manifestJson: unknown;
  for (const [i, candidate] of candidates.entries()) {
    dir = candidate;
    try {
      manifestJson = await fetchJson(base, candidate, "manifest.json", fetchFn);
      break;
    } catch (error) {
      const isLast = i === candidates.length - 1;
      const isMissing = error instanceof DataError && / HTTP 404 /.test(` ${error.message} `);
      if (isLast || !isMissing) throw error;
    }
  }
  const manifest = parseManifest(manifestJson);

  const [networkBuffer, lookupBuffer, basins, water, area, localities] = await Promise.all([
    fetchBinary(base, dir, "network.bin.gz", fetchFn),
    fetchBinary(base, dir, "lookup.bin.gz", fetchFn),
    fetchJson(base, dir, "basins.geojson", fetchFn),
    fetchJson(base, dir, "water.geojson", fetchFn),
    fetchJson(base, dir, "area.geojson", fetchFn),
    fetchJson(base, dir, "localities.json", fetchFn),
  ]);
  const network = decodeNetwork(networkBuffer);
  const broken = networkInvariantErrors(network, 3);
  if (broken.length > 0) throw new DataError(`${dir}network.bin`, broken.join("; "));

  return {
    dir,
    manifest,
    network,
    lookup: decodeLookup(lookupBuffer),
    basins: parseFeatureCollection(`${dir}basins.geojson`, basins),
    water: parseFeatureCollection(`${dir}water.geojson`, water),
    area: parseFeatureCollection(`${dir}area.geojson`, area),
    localities: parseLocalities(localities),
  };
}
