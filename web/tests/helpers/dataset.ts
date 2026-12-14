import { createHash } from "node:crypto";
import { encodeLookup, encodeNetwork, gzip, type LookupSpec, type NetworkSpec } from "./encode.ts";

export interface DatasetFiles {
  [name: string]: Uint8Array<ArrayBuffer>;
}

const text = (value: unknown): Uint8Array<ArrayBuffer> => new TextEncoder().encode(JSON.stringify(value));

const square = (w: number, s: number, e: number, n: number): number[][][] => [[[w, s], [e, s], [e, n], [w, n], [w, s]]];

/** A complete data directory, as bytes, for a network and lookup. Coordinates are EPSG:4326. */
export async function datasetFiles(
  network: NetworkSpec,
  lookup: LookupSpec,
  extra: { localities?: unknown; manifest?: Record<string, unknown>; water?: unknown; area?: unknown; basins?: unknown } = {},
): Promise<DatasetFiles> {
  const west = lookup.lng0;
  const north = lookup.lat0;
  const east = west + lookup.width * lookup.cellDeg;
  const south = north - lookup.height * lookup.cellDeg;
  const files: DatasetFiles = {
    "network.bin.gz": await gzip(encodeNetwork(network)),
    "lookup.bin.gz": await gzip(encodeLookup(lookup)),
    "basins.geojson": text(
      extra.basins ?? {
        type: "FeatureCollection",
        features: [{ type: "Feature", properties: { dest: 2 }, geometry: { type: "MultiPolygon", coordinates: [square(west, south, east, north)] } }],
      },
    ),
    "water.geojson": text(
      extra.water ?? {
        type: "FeatureCollection",
        features: [{ type: "Feature", properties: { kind: "dead" }, geometry: { type: "Polygon", coordinates: square(east - 0.05, south, east, south + 0.05) } }],
      },
    ),
    "area.geojson": text(
      extra.area ?? { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: square(west, south, east, north) } }] },
    ),
    "localities.json": text(extra.localities ?? [{ he: "עיר הדוגמה", en: "Sample City", lng: west + lookup.cellDeg / 2, lat: north - lookup.cellDeg / 2, kind: "city" }]),
  };
  const entries: Record<string, { bytes: number; sha256: string }> = {};
  for (const [name, bytes] of Object.entries(files)) entries[name] = { bytes: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex") };
  files["manifest.json"] = text({
    schema: 1,
    generated_at: "2026-12-14T00:00:00Z",
    synthetic: true,
    params: { cell_m: 50, stream_km2: 1, lookup_deg: lookup.cellDeg },
    crs: { grid: "EPSG:2039", delivery: "EPSG:4326" },
    domain: [west, south, east, north],
    destinations: { "1": "med", "2": "dead", "3": "red", "4": "sinai", "5": "other" },
    shares: { area_km2: 1234.5, by_dest: { "1": 0.445, "2": 0.464, "3": 0.022, "4": 0.069, "5": 0 } },
    counts: { segments: network.segments.length, vertices: network.segments.reduce((n, s) => n + s.coords.length, 0), named_segments: network.segments.filter((s) => s.name !== -1).length, localities: 1 },
    sources: [{ id: "synthetic", name: "Synthetic terrain", url: "https://example.invalid/", licence: "none", attribution: "Synthetic data, not a real place", fetched_at: "2026-12-14", version: "test" }],
    files: entries,
    ...extra.manifest,
  });
  return files;
}

/** A `fetch` that serves `files` under `prefix` and answers 404 for everything else. */
export function fakeFetch(prefix: string, files: DatasetFiles, log: string[] = []): typeof fetch {
  return async (input) => {
    const url = String(input);
    log.push(url);
    const name = url.startsWith(prefix) ? url.slice(prefix.length) : "";
    const body = files[name];
    if (!body) return new Response("not found", { status: 404, statusText: "Not Found" });
    return new Response(body, { status: 200 });
  };
}
