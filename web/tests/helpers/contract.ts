/**
 * The data contract checks (docs/designs/3d-hydrology.md, "Data contract"), for any directory the
 * Python pipeline wrote: the gate runs them on the fixture, `npm run verify:data` on the real build.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { SEG_DIRECT, SEG_NODATA, decodeLookup, decodeNetwork, lookupCell, networkInvariantErrors, segmentVertexCount, type Lookup, type Network } from "../../src/data/format.ts";
import { loadDataset, parseManifest, type Dataset, type Manifest } from "../../src/data/load.ts";
import { trace } from "../../src/data/trace.ts";

export const CONTRACT_FILES = ["network.bin.gz", "lookup.bin.gz", "basins.geojson", "water.geojson", "area.geojson", "localities.json"];

const arrayBuffer = (bytes: Buffer): ArrayBuffer => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

/** Collects the first few failures of a check that runs over millions of cells. */
class Failures {
  readonly messages: string[] = [];
  count = 0;
  add(message: string): void {
    this.count += 1;
    if (this.messages.length < 10) this.messages.push(message);
  }
  check(ok: boolean, message: () => string): void {
    if (!ok) this.add(message());
  }
}

/**
 * Registers the contract suite for the dataset in `dir` (a path ending in `/`).
 * `synthetic` is what `manifest.synthetic` must be: true for the fixture, false for a real build.
 */
export function describeContract(title: string, dir: string, synthetic: boolean, present: boolean): void {
  const read = (name: string): Buffer => readFileSync(`${dir}${name}`);

  describe.runIf(present)(title, () => {
    const manifest: Manifest = present ? parseManifest(JSON.parse(read("manifest.json").toString("utf8"))) : (undefined as never);
    const network: Network = present ? decodeNetwork(arrayBuffer(gunzipSync(read("network.bin.gz")))) : (undefined as never);
    const lookup: Lookup = present ? decodeLookup(arrayBuffer(gunzipSync(read("lookup.bin.gz")))) : (undefined as never);
    const json = (name: string): unknown => JSON.parse(read(name).toString("utf8"));
    const [west, south, east, north] = present ? manifest.domain : [0, 0, 0, 0];

    it(`has a schema 1 manifest with synthetic ${synthetic} that states both CRSs`, () => {
      const raw = json("manifest.json") as Record<string, unknown>;
      expect(raw.schema).toBe(1);
      expect(raw.synthetic).toBe(synthetic);
      expect(raw.crs).toEqual({ grid: "EPSG:2039", delivery: "EPSG:4326" });
      expect(raw.destinations).toEqual({ "1": "med", "2": "dead", "3": "red", "4": "sinai", "5": "other" });
      expect(Number.isNaN(Date.parse(manifest.generated_at))).toBe(false);
      expect(typeof raw.params).toBe("object");
      expect(west).toBeLessThan(east);
      expect(south).toBeLessThan(north);
    });

    it("lists every file with its size and SHA-256", () => {
      for (const name of CONTRACT_FILES) expect(Object.keys(manifest.files), name).toContain(name);
      for (const [name, entry] of Object.entries(manifest.files)) {
        const bytes = read(name);
        expect(bytes.byteLength, `${name} bytes`).toBe(entry.bytes);
        expect(createHash("sha256").update(bytes).digest("hex"), `${name} sha256`).toBe(entry.sha256);
      }
    });

    it("gives every source its licence, attribution and fetch date", () => {
      expect(manifest.sources.length).toBeGreaterThan(0);
      for (const source of manifest.sources) {
        for (const key of ["id", "name", "licence", "attribution", "fetched_at"] as const) expect(source[key], `${source.id}.${key}`).toMatch(/\S/);
        // The synthetic source has no address; every real source has an http(s) one.
        if (source.url !== null) expect(source.url, `${source.id}.url`).toMatch(/^https?:\/\//);
        else expect(manifest.synthetic, `${source.id}.url is null`).toBe(true);
        expect(Number.isNaN(Date.parse(source.fetched_at)), `${source.id}.fetched_at`).toBe(false);
        expect(source.version ?? source.sha256, `${source.id} version or sha256`).toBeTruthy();
      }
    });

    it("has shares that are fractions of a positive area and add up to 1", () => {
      expect(manifest.shares.area_km2).toBeGreaterThan(0);
      const codes = Object.keys(manifest.shares.by_dest);
      for (const code of codes) expect(["1", "2", "3", "4", "5"]).toContain(code);
      const total = Object.values(manifest.shares.by_dest).reduce((sum, share) => sum + share, 0);
      expect(total).toBeGreaterThan(0.98);
      expect(total).toBeLessThanOrEqual(1.0001);
    });

    it("has counts that match the decoded network and localities", () => {
      const counts = (json("manifest.json") as { counts: Record<string, number> }).counts;
      expect(counts.segments).toBe(network.nSeg);
      expect(counts.vertices).toBe(network.nVert);
      expect(counts.named_segments).toBe(network.name.filter((index) => index !== -1).length);
      expect(counts.localities).toBe((json("localities.json") as unknown[]).length);
    });

    it("holds the network invariants: a forest, areas, destinations, outlet distances, shared vertices", () => {
      expect(network.nSeg).toBeGreaterThan(0);
      expect(networkInvariantErrors(network, 10)).toEqual([]);
      const failures = new Failures();
      for (let i = 0; i < network.nSeg; i += 1) {
        const dest = network.dest[i] as number;
        failures.check(segmentVertexCount(network, i) >= 2, () => `segment ${i} has fewer than two vertices`);
        failures.check(dest >= 1 && dest <= 5, () => `segment ${i} dest ${dest}`);
        failures.check((network.upareaKm2[i] as number) > 0, () => `segment ${i} uparea_km2 ${network.upareaKm2[i]}`);
        failures.check((network.lengthKm[i] as number) > 0, () => `segment ${i} length_km ${network.lengthKm[i]}`);
        failures.check((network.outletKm[i] as number) >= 0, () => `segment ${i} outlet_km ${network.outletKm[i]}`);
        failures.check((network.strahler[i] as number) >= 1, () => `segment ${i} strahler ${network.strahler[i]}`);
        failures.check(network.next[i] !== -1 || network.outletKm[i] === 0, () => `outlet segment ${i} outlet_km ${network.outletKm[i]}`);
      }
      expect(failures.messages).toEqual([]);
    });

    it("orders Strahler so that it never falls downstream", () => {
      const failures = new Failures();
      for (let i = 0; i < network.nSeg; i += 1) {
        const down = network.next[i] as number;
        if (down !== -1) failures.check((network.strahler[down] as number) >= (network.strahler[i] as number), () => `segment ${i}`);
      }
      expect(failures.messages).toEqual([]);
    });

    it("keeps every vertex inside the domain, as EPSG:4326 lng, lat × 1e5", () => {
      // Half a grid cell of slack: outlet vertices sit on the cells at the edge of the domain.
      const slack = 0.01;
      const failures = new Failures();
      for (let v = 0; v < network.nVert; v += 1) {
        const lng = (network.vertices[2 * v] as number) / 1e5;
        const lat = (network.vertices[2 * v + 1] as number) / 1e5;
        failures.check(lng >= west - slack && lng <= east + slack, () => `vertex ${v} lng ${lng}`);
        failures.check(lat >= south - slack && lat <= north + slack, () => `vertex ${v} lat ${lat}`);
      }
      expect(failures.messages).toEqual([]);
    });

    it("has a names block of {he, en} with at least one name each, all of them used", () => {
      const used = new Set(network.name);
      network.names.forEach((name, i) => {
        expect(name.he !== null || name.en !== null, `names[${i}]`).toBe(true);
        expect(used.has(i), `names[${i}] is used`).toBe(true);
      });
    });

    it("has a lookup grid that covers the domain, north to south", () => {
      expect(lookup.lng0).toBeCloseTo(west, 6);
      expect(lookup.lat0).toBeCloseTo(north, 6);
      expect(lookup.lng0 + lookup.width * lookup.cellDeg).toBeGreaterThanOrEqual(east - 1e-9);
      expect(lookup.lat0 - lookup.height * lookup.cellDeg).toBeLessThanOrEqual(south + 1e-9);
      expect(lookup.lng0 + (lookup.width - 1) * lookup.cellDeg).toBeLessThan(east);
      expect(lookup.lat0 - (lookup.height - 1) * lookup.cellDeg).toBeGreaterThan(south);
    });

    it("has lookup cells that agree with the network: segment, join vertex, destination, distance", () => {
      let joined = 0;
      const failures = new Failures();
      for (let i = 0; i < lookup.seg.length; i += 1) {
        const seg = lookup.seg[i] as number;
        const dest = lookup.dest[i] as number;
        if (seg === SEG_NODATA) {
          failures.check(dest === 0, () => `cell ${i} has no segment but dest ${dest}`);
          continue;
        }
        failures.check(dest >= 1 && dest <= 5, () => `cell ${i} dest ${dest}`);
        if (seg === SEG_DIRECT) continue;
        joined += 1;
        if (seg < 0 || seg >= network.nSeg) {
          failures.add(`cell ${i} segment ${seg}`);
          continue;
        }
        failures.check((lookup.join[i] as number) < segmentVertexCount(network, seg), () => `cell ${i} join ${lookup.join[i]}`);
        failures.check(dest === network.dest[seg], () => `cell ${i} dest ${dest}, segment ${seg} dest ${network.dest[seg]}`);
        // The flow distance is at least the distance below the segment (0.1 km units, rounded, capped).
        const below = Math.min(6553.5, network.outletKm[seg] as number);
        failures.check((lookup.dist[i] as number) / 10 >= below - 0.051, () => `cell ${i} dist ${lookup.dist[i]} below ${below}`);
      }
      expect(failures.messages).toEqual([]);
      expect(joined).toBeGreaterThan(0);
    });

    it("traces every lookup cell to an outlet with the lookup's destination", () => {
      const failures = new Failures();
      let traced = 0;
      for (let row = 0; row < lookup.height; row += 1) {
        for (let col = 0; col < lookup.width; col += 1) {
          const lng = lookup.lng0 + (col + 0.5) * lookup.cellDeg;
          const lat = lookup.lat0 - (row + 0.5) * lookup.cellDeg;
          const cell = lookupCell(lookup, lng, lat);
          if (cell !== row * lookup.width + col) {
            failures.add(`row ${row} col ${col} maps to cell ${cell}`);
            continue;
          }
          const result = trace(lookup, network, lng, lat);
          if (result.status === "nodata") continue;
          traced += 1;
          failures.check(result.dest === lookup.dest[cell], () => `cell ${cell} traces to ${result.dest}, lookup says ${lookup.dest[cell]}`);
          if (result.status === "ok") failures.check(network.next[result.segments[result.segments.length - 1] as number] === -1, () => `cell ${cell} trace does not end at an outlet`);
        }
      }
      expect(failures.messages).toEqual([]);
      expect(traced).toBeGreaterThan(0);
    });

    it("has basins, water and the shares area as GeoJSON with the documented properties", () => {
      type Collection = { type: string; features: { properties: Record<string, unknown>; geometry: { type: string } }[] };
      const basins = json("basins.geojson") as Collection;
      expect(basins.type).toBe("FeatureCollection");
      const dests = basins.features.map((feature) => feature.properties.dest);
      expect(new Set(dests).size).toBe(dests.length);
      for (const feature of basins.features) {
        expect([1, 2, 3, 4, 5]).toContain(feature.properties.dest);
        expect(feature.geometry.type).toBe("MultiPolygon");
      }
      expect(new Set(dests)).toEqual(new Set(network.dest));
      const water = json("water.geojson") as Collection;
      for (const feature of water.features) {
        expect(["sea", "dead", "lake"]).toContain(feature.properties.kind);
        expect(["Polygon", "MultiPolygon"]).toContain(feature.geometry.type);
      }
      const area = json("area.geojson") as Collection;
      expect(area.features.length).toBeGreaterThan(0);
      for (const feature of area.features) expect(["Polygon", "MultiPolygon"]).toContain(feature.geometry.type);
    });

    it("keeps every GeoJSON coordinate and locality inside the domain, as [lng, lat]", () => {
      const slack = 0.01;
      const check = (value: unknown, where: string): void => {
        if (!Array.isArray(value)) return;
        if (typeof value[0] === "number") {
          const [lng, lat] = value as [number, number];
          expect(lng >= west - slack && lng <= east + slack && lat >= south - slack && lat <= north + slack, `${where}: [${lng}, ${lat}]`).toBe(true);
          return;
        }
        for (const child of value) check(child, where);
      };
      for (const name of ["basins.geojson", "water.geojson", "area.geojson"]) {
        for (const feature of (json(name) as { features: { geometry: { coordinates: unknown } }[] }).features) check(feature.geometry.coordinates, name);
      }
      for (const place of json("localities.json") as { lng: number; lat: number }[]) check([place.lng, place.lat], "localities.json");
    });

    it("loads through the same code path the browser uses", async () => {
      const fromDisk: typeof fetch = async (input) => {
        const name = String(input).replace("https://contract.test/set/", "");
        if (!existsSync(`${dir}${name}`)) return new Response("missing", { status: 404 });
        return new Response(new Uint8Array(read(name)));
      };
      const dataset: Dataset = await loadDataset("https://contract.test/", ["set/"], fromDisk);
      expect(dataset.network.nSeg).toBe(network.nSeg);
      expect(dataset.lookup.width).toBe(lookup.width);
      expect(dataset.localities.length).toBeGreaterThan(0);
      for (const place of dataset.localities) expect(["city", "town", "village"]).toContain(place.kind);
    });
  });
}
