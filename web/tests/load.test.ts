import { describe, expect, it } from "vitest";
import { DataError, dataDirCandidates, gunzipIfNeeded, loadDataset, parseManifest } from "../src/data/load.ts";
import { datasetFiles, fakeFetch } from "./helpers/dataset.ts";
import { encodeNetwork, gzip } from "./helpers/encode.ts";
import { FIVE, FIVE_LOOKUP } from "./helpers/networks.ts";

const BASE = "https://map.test/app/";

describe("gunzipIfNeeded", () => {
  it("inflates bytes that start with the gzip magic", async () => {
    const raw = encodeNetwork(FIVE);
    const out = await gunzipIfNeeded(await gzip(raw), "network.bin.gz");
    expect(new Uint8Array(out)).toEqual(new Uint8Array(raw));
  });

  it("passes through bytes the server already decompressed (Content-Encoding: gzip)", async () => {
    const raw = encodeNetwork(FIVE);
    const out = await gunzipIfNeeded(new Uint8Array(raw), "network.bin.gz");
    expect(new Uint8Array(out)).toEqual(new Uint8Array(raw));
  });

  it("returns a buffer that starts at byte 0, so typed arrays can view it in place", async () => {
    const raw = new Uint8Array(encodeNetwork(FIVE));
    const shifted = new Uint8Array(raw.byteLength + 3);
    shifted.set(raw, 3);
    const out = await gunzipIfNeeded(shifted.subarray(3), "network.bin.gz");
    expect(out.byteLength).toBe(raw.byteLength);
    expect(new Uint8Array(out)).toEqual(raw);
  });

  it("names the file when the gzip stream is corrupt", async () => {
    const bytes = await gzip(encodeNetwork(FIVE));
    const cut = bytes.slice(0, bytes.byteLength - 12);
    await expect(gunzipIfNeeded(cut, "network.bin.gz")).rejects.toThrowError(DataError);
    await expect(gunzipIfNeeded(cut, "network.bin.gz")).rejects.toThrowError(/network\.bin\.gz/);
  });
});

describe("dataDirCandidates", () => {
  it("reads data/ only in a production build", () => {
    expect(dataDirCandidates("", false)).toEqual(["data/"]);
    expect(dataDirCandidates("?lang=en", false)).toEqual(["data/"]);
  });

  it("adds fixture/ in development and with ?fixture=1", () => {
    expect(dataDirCandidates("", true)).toEqual(["data/", "fixture/"]);
    expect(dataDirCandidates("?fixture=1", false)).toEqual(["data/", "fixture/"]);
    expect(dataDirCandidates("?fixture=0", false)).toEqual(["data/"]);
  });
});

describe("parseManifest", () => {
  const valid = async (): Promise<Record<string, unknown>> => JSON.parse(new TextDecoder().decode((await datasetFiles(FIVE, FIVE_LOOKUP))["manifest.json"])) as Record<string, unknown>;

  it("accepts schema 1", async () => {
    const manifest = parseManifest(await valid());
    expect(manifest.schema).toBe(1);
    expect(manifest.synthetic).toBe(true);
    expect(manifest.shares.by_dest["2"]).toBe(0.464);
    expect(manifest.sources[0]?.attribution).toBe("Synthetic data, not a real place");
  });

  it("rejects another schema, and says which", async () => {
    const base = await valid();
    expect(() => parseManifest({ ...base, schema: 2 })).toThrowError(/manifest\.json.*schema is 2.*reads schema 1/);
    expect(() => parseManifest([])).toThrowError(DataError);
    expect(() => parseManifest(null)).toThrowError(DataError);
  });

  it("rejects a manifest without a boolean synthetic flag, shares, sources or files", async () => {
    const base = await valid();
    expect(() => parseManifest({ ...base, synthetic: "no" })).toThrowError(/synthetic/);
    expect(() => parseManifest({ ...base, shares: { area_km2: 1 } })).toThrowError(/shares/);
    expect(() => parseManifest({ ...base, shares: { area_km2: 1, by_dest: { "1": "half" } } })).toThrowError(/shares\.by_dest/);
    expect(() => parseManifest({ ...base, sources: [{ id: "x" }] })).toThrowError(/sources\[0\]/);
    const source = (base.sources as Record<string, unknown>[])[0];
    expect(parseManifest({ ...base, sources: [{ ...source, url: null }] }).sources[0]?.url).toBeNull();
    expect(() => parseManifest({ ...base, sources: [{ ...source, url: 7 }] })).toThrowError(/sources\[0\]/);
    expect(() => parseManifest({ ...base, files: undefined })).toThrowError(/files/);
    expect(() => parseManifest({ ...base, domain: [1, 2, 3] })).toThrowError(/domain/);
  });
});

describe("loadDataset", () => {
  it("loads and decodes every file from data/", async () => {
    const files = await datasetFiles(FIVE, FIVE_LOOKUP);
    const dataset = await loadDataset(BASE, ["data/", "fixture/"], fakeFetch(`${BASE}data/`, files));
    expect(dataset.dir).toBe("data/");
    expect(dataset.network.nSeg).toBe(5);
    expect(dataset.lookup.width).toBe(4);
    expect(dataset.localities).toEqual([{ he: "עיר הדוגמה", en: "Sample City", lng: 35.05, lat: 31.95, kind: "city" }]);
    expect(dataset.water.features).toHaveLength(1);
    expect(dataset.basins.features[0]?.properties).toEqual({ dest: 2 });
    expect(dataset.area.type).toBe("FeatureCollection");
  });

  it("reads binaries the server sent with Content-Encoding: gzip, which arrive decompressed", async () => {
    const files = await datasetFiles(FIVE, FIVE_LOOKUP);
    files["network.bin.gz"] = new Uint8Array(encodeNetwork(FIVE));
    const dataset = await loadDataset(BASE, ["data/"], fakeFetch(`${BASE}data/`, files));
    expect(dataset.network.nSeg).toBe(5);
  });

  it("falls back to fixture/ only when it is a candidate and data/manifest.json is missing", async () => {
    const files = await datasetFiles(FIVE, FIVE_LOOKUP);
    const log: string[] = [];
    const dataset = await loadDataset(BASE, ["data/", "fixture/"], fakeFetch(`${BASE}fixture/`, files, log));
    expect(dataset.dir).toBe("fixture/");
    expect(log.slice(0, 2)).toEqual([`${BASE}data/manifest.json`, `${BASE}fixture/manifest.json`]);
    await expect(loadDataset(BASE, ["data/"], fakeFetch(`${BASE}fixture/`, files))).rejects.toThrowError(/data\/manifest\.json.*404/);
  });

  it("does not fall back when data/ exists but is invalid", async () => {
    const files = await datasetFiles(FIVE, FIVE_LOOKUP, { manifest: { schema: 3 } });
    await expect(loadDataset(BASE, ["data/", "fixture/"], fakeFetch(`${BASE}data/`, files))).rejects.toThrowError(/schema is 3/);
  });

  it("does not fall back when data/manifest.json fails with anything but 404", async () => {
    const files = await datasetFiles(FIVE, FIVE_LOOKUP);
    const fixture = fakeFetch(`${BASE}fixture/`, files);
    const answering = (answer: () => Response, log: string[]): typeof fetch => async (input, init) => {
      if (String(input) !== `${BASE}data/manifest.json`) return fixture(input, init);
      log.push(String(input));
      return answer();
    };
    const cases: [() => Response, RegExp][] = [
      [() => new Response("boom", { status: 500, statusText: "Internal Server Error" }), /data\/manifest\.json.*500/],
      [() => new Response("<!doctype html><title>app</title>", { status: 200, headers: { "content-type": "text/html" } }), /data\/manifest\.json.*not JSON/],
    ];
    for (const [answer, message] of cases) {
      const log: string[] = [];
      const seen: string[] = [];
      const fetchFn: typeof fetch = async (input, init) => {
        seen.push(String(input));
        return answering(answer, log)(input, init);
      };
      await expect(loadDataset(BASE, ["data/", "fixture/"], fetchFn)).rejects.toThrowError(message);
      expect(log).toEqual([`${BASE}data/manifest.json`]);
      expect(seen).not.toContain(`${BASE}fixture/manifest.json`);
    }
    // The fixture behind it is sound: with data/ answering 404 it is read.
    expect((await loadDataset(BASE, ["data/", "fixture/"], fixture)).dir).toBe("fixture/");
  });

  it("treats an HTML answer for manifest.json as a missing file", async () => {
    const html: typeof fetch = async () => new Response("<!doctype html><title>app</title>", { status: 200, headers: { "content-type": "text/html" } });
    await expect(loadDataset(BASE, ["data/"], html)).rejects.toThrowError(/data\/manifest\.json.*not JSON/);
  });

  it("names the file that is missing or fails validation", async () => {
    const missing = await datasetFiles(FIVE, FIVE_LOOKUP);
    delete missing["lookup.bin.gz"];
    await expect(loadDataset(BASE, ["data/"], fakeFetch(`${BASE}data/`, missing))).rejects.toThrowError(/lookup\.bin\.gz.*404/);

    const corrupt = await datasetFiles(FIVE, FIVE_LOOKUP);
    corrupt["network.bin.gz"] = await gzip(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]));
    await expect(loadDataset(BASE, ["data/"], fakeFetch(`${BASE}data/`, corrupt))).rejects.toThrowError(/network\.bin.*magic/);

    const badPlaces = await datasetFiles(FIVE, FIVE_LOOKUP, { localities: [{ he: "א", en: "A", lng: "35", lat: 31, kind: "city" }] });
    await expect(loadDataset(BASE, ["data/"], fakeFetch(`${BASE}data/`, badPlaces))).rejects.toThrowError(/localities\.json.*\[0\]/);

    const badWater = await datasetFiles(FIVE, FIVE_LOOKUP, { water: { type: "Feature" } });
    await expect(loadDataset(BASE, ["data/"], fakeFetch(`${BASE}data/`, badWater))).rejects.toThrowError(/water\.geojson.*FeatureCollection/);
  });

  it("rejects a network that breaks the forest invariants", async () => {
    const cyclic = { ...FIVE, segments: FIVE.segments.map((s, i) => (i === 4 ? { ...s, next: 0 } : s)) };
    const files = await datasetFiles(cyclic, FIVE_LOOKUP);
    await expect(loadDataset(BASE, ["data/"], fakeFetch(`${BASE}data/`, files))).rejects.toThrowError(/network\.bin.*cycle/);
  });

  it("rejects localities outside EPSG:4326 bounds, which is what swapped axes look like", async () => {
    const swapped = await datasetFiles(FIVE, FIVE_LOOKUP, { localities: [{ he: "א", en: "A", lng: 31.7, lat: 135.2, kind: "city" }] });
    await expect(loadDataset(BASE, ["data/"], fakeFetch(`${BASE}data/`, swapped))).rejects.toThrowError(/localities\.json.*\[0\]/);
  });
});
