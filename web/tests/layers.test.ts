import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { describe, expect, it } from "vitest";
import { decodeLookup, decodeNetwork } from "../src/data/format.ts";
import type { Dataset } from "../src/data/load.ts";
import { parseManifest } from "../src/data/load.ts";
import { SLOTS } from "../src/design/maplibre.mjs";
import { LAYER, MIN_UPAREA_BY_ZOOM, SOURCE, localitiesGeoJson, minUpareaAtZoom, streamNamesGeoJson, streamWidthPx, streamsGeoJson, trailGeoJson, trailGradient } from "../src/map/layers.ts";
import { buildStyle, cw } from "../src/map/style.ts";
import { datasetFiles } from "./helpers/dataset.ts";
import { encodeLookup, encodeNetwork } from "./helpers/encode.ts";
import fc from "fast-check";
import { A, B, C, E, F, FIVE, FIVE_LOOKUP, G, H, I, forestArb } from "./helpers/networks.ts";

const network = decodeNetwork(encodeNetwork(FIVE));

async function dataset(): Promise<Dataset> {
  const files = await datasetFiles(FIVE, FIVE_LOOKUP);
  const json = (name: string): unknown => JSON.parse(new TextDecoder().decode(files[name]));
  return {
    dir: "fixture/",
    manifest: parseManifest(json("manifest.json")),
    network,
    lookup: decodeLookup(encodeLookup(FIVE_LOOKUP)),
    basins: json("basins.geojson") as Dataset["basins"],
    water: json("water.geojson") as Dataset["water"],
    area: json("area.geojson") as Dataset["area"],
    localities: json("localities.json") as Dataset["localities"],
  };
}

describe("streamsGeoJson", () => {
  const collection = streamsGeoJson(network);

  it("writes one LineString per segment, [lng, lat], with the segment index as id", () => {
    expect(collection.features).toHaveLength(5);
    expect(collection.features[0]).toEqual({
      type: "Feature",
      id: 0,
      geometry: { type: "LineString", coordinates: [A, B, C] },
      properties: { dest: 2, uparea_km2: 12, strahler: 1, name: 0, name_he: "נחל אלף", name_en: "Nahal Alef" },
    });
  });

  it("leaves out the name properties a segment does not have", () => {
    expect(collection.features[1]?.properties).toEqual({ dest: 2, uparea_km2: 4, strahler: 1, name: -1 });
    expect(collection.features[2]?.properties).toEqual({ dest: 2, uparea_km2: 20, strahler: 2, name: 1, name_he: "נחל בית" });
    expect(collection.features[3]?.properties).toMatchObject({ name: 2, name_en: "Nahal Gimel" });
  });
});

describe("streamNamesGeoJson", () => {
  it("joins consecutive segments that share a name into one line for the label", () => {
    const runs = streamNamesGeoJson(network);
    expect(runs.features.map((feature) => feature.properties)).toEqual([
      { name_he: "נחל אלף", name_en: "Nahal Alef", uparea_km2: 12 },
      { name_he: "נחל בית", uparea_km2: 20 },
      { name_en: "Nahal Gimel", uparea_km2: 55 },
    ]);
    expect(runs.features.map((feature) => feature.geometry.coordinates)).toEqual([
      [A, B, C],
      [C, E, F],
      [G, F, H, I],
    ]);
  });

  it("puts every named segment in exactly one line and no unnamed one, on generated forests", () => {
    fc.assert(
      fc.property(forestArb, ({ network: spec }) => {
        const net = decodeNetwork(encodeNetwork(spec));
        const runs = streamNamesGeoJson(net);
        const named = spec.segments.filter((segment) => segment.name !== -1);
        // A run of k segments with shared end vertices has (sum of vertex counts) - (k - 1) vertices.
        const vertices = runs.features.reduce((sum, feature) => sum + feature.geometry.coordinates.length, 0);
        const joins = named.length - runs.features.length;
        expect(joins).toBeGreaterThanOrEqual(0);
        expect(vertices).toBe(named.reduce((sum, segment) => sum + segment.coords.length, 0) - joins);
        for (const feature of runs.features) expect(feature.properties.name_he ?? feature.properties.name_en).toBeTruthy();
        if (named.length === 0) expect(runs.features).toHaveLength(0);
      }),
      { seed: 20261214, numRuns: 200 },
    );
  });
});

describe("stream width and zoom threshold", () => {
  it("grows with the logarithm of upstream area and with zoom", () => {
    expect(streamWidthPx(1, 10)).toBeLessThan(streamWidthPx(10, 10));
    expect(streamWidthPx(100, 10) - streamWidthPx(10, 10)).toBeCloseTo(streamWidthPx(1000, 10) - streamWidthPx(100, 10), 6);
    expect(streamWidthPx(100, 8)).toBeLessThan(streamWidthPx(100, 12));
    expect(streamWidthPx(0.2, 10)).toBe(streamWidthPx(1, 10));
  });

  it("shows only large streams at the national view and all of them from zoom 11", () => {
    expect(minUpareaAtZoom(6)).toBe(MIN_UPAREA_BY_ZOOM[0]?.[1]);
    expect(minUpareaAtZoom(8.2)).toBeGreaterThanOrEqual(20);
    expect(minUpareaAtZoom(11)).toBe(0);
    expect(minUpareaAtZoom(14)).toBe(0);
    for (let i = 1; i < MIN_UPAREA_BY_ZOOM.length; i += 1) {
      expect(MIN_UPAREA_BY_ZOOM[i]?.[0]).toBeGreaterThan(MIN_UPAREA_BY_ZOOM[i - 1]?.[0] as number);
      expect(MIN_UPAREA_BY_ZOOM[i]?.[1]).toBeLessThan(MIN_UPAREA_BY_ZOOM[i - 1]?.[1] as number);
    }
  });
});

describe("trailGeoJson", () => {
  it("splits a trace into the overland leg, the stream leg and the start point", () => {
    const trail = trailGeoJson([[35.05, 31.95], B, C]);
    expect(trail.point.features[0]?.geometry).toEqual({ type: "Point", coordinates: [35.05, 31.95] });
    expect(trail.overland.features[0]?.geometry).toEqual({ type: "LineString", coordinates: [[35.05, 31.95], B] });
    expect(trail.stream.features[0]?.geometry).toEqual({ type: "LineString", coordinates: [B, C] });
  });

  it("draws only what exists: a point alone, or a point and an overland leg", () => {
    const point = trailGeoJson([[35.05, 31.95]]);
    expect(point.point.features).toHaveLength(1);
    expect(point.overland.features).toHaveLength(0);
    expect(point.stream.features).toHaveLength(0);
    const short = trailGeoJson([[35.05, 31.95], B]);
    expect(short.overland.features).toHaveLength(1);
    expect(short.stream.features).toHaveLength(0);
    expect(() => trailGeoJson([])).toThrowError(/empty/);
  });

  it("builds a gradient that is a valid step at every progress", () => {
    for (const progress of [0, 0.001, 0.5, 1, 1.7, -3]) {
      const gradient = trailGradient("red", progress) as unknown[];
      expect(gradient[0]).toBe("step");
      expect(gradient[3]).toBeGreaterThan(0);
      expect(gradient[3]).toBeLessThanOrEqual(1);
    }
    expect((trailGradient("red", 1) as unknown[])[4]).toBe("red");
    expect((trailGradient("red", 0.5) as unknown[])[4]).toBe("transparent");
  });
});

describe("localitiesGeoJson", () => {
  it("writes points with a label in the interface language and the kind", () => {
    const collection = localitiesGeoJson([{ he: "חיפה", en: "Haifa", lng: 34.99, lat: 32.79, kind: "city" }, { he: null, en: "Ein Yahav", lng: 35.18, lat: 30.66, kind: "village" }], "he");
    expect(collection.features[0]).toEqual({ type: "Feature", geometry: { type: "Point", coordinates: [34.99, 32.79] }, properties: { label: "חיפה", kind: "city" } });
    expect(collection.features[1]?.properties).toEqual({ label: "Ein Yahav", kind: "village" });
  });
});

describe("buildStyle", () => {
  const options = { lang: "he" as const, fontsBase: "https://map.test/fonts/", exaggeration: 1.5 };

  it("is a valid MapLibre style, with and without data", async () => {
    expect(validateStyleMin(buildStyle({ ...options, dataset: await dataset() }) as never)).toEqual([]);
    expect(validateStyleMin(buildStyle({ ...options, dataset: null }) as never)).toEqual([]);
  });

  it("stacks basins under streams, streams under labels and the trail above everything", async () => {
    const ids = buildStyle({ ...options, dataset: await dataset() }).layers.map((layer) => layer.id);
    const at = (id: string): number => {
      const index = ids.indexOf(id);
      expect(index, id).toBeGreaterThanOrEqual(0);
      return index;
    };
    expect(at("background")).toBe(0);
    expect(at(LAYER.basinFill)).toBeLessThan(at(SLOTS.bottom));
    expect(at(SLOTS.bottom)).toBeLessThan(at(LAYER.streamCasing));
    expect(at(LAYER.streamCasing)).toBeLessThan(at(LAYER.streamLine));
    expect(at(LAYER.streamLine)).toBeLessThan(at(SLOTS.middle));
    expect(at(SLOTS.middle)).toBeLessThan(at(LAYER.streamLabel));
    const lastLabel = Math.max(at(LAYER.streamLabel), at(LAYER.cityLabel), at(LAYER.townLabel), at(LAYER.villageLabel));
    for (const id of [LAYER.trailCasing, LAYER.trailLine, LAYER.trailOverlandCasing, LAYER.trailOverland, LAYER.trailPoint]) expect(at(id)).toBeGreaterThan(lastLabel);
    expect(at(LAYER.trailCasing)).toBeLessThan(at(LAYER.trailLine));
    expect(ids[ids.length - 1]).toBe(SLOTS.top);
  });

  it("shades the basin tint with the relief and keeps water on top of both", async () => {
    const style = buildStyle({ ...options, dataset: await dataset() });
    const ids = style.layers.map((layer) => layer.id);
    expect(ids.indexOf(LAYER.basinFill)).toBe(1);
    expect(ids.indexOf(LAYER.basinFill)).toBeLessThan(ids.indexOf(LAYER.hillshade));
    expect(ids.indexOf(LAYER.hillshade)).toBeLessThan(ids.indexOf(LAYER.water));
    expect(ids.indexOf(LAYER.water)).toBeLessThan(ids.indexOf(LAYER.basinOutline));
  });

  it("lights the streams: a blurred glow under each line, a pale core on the large ones, a faint basin tint", async () => {
    const style = buildStyle({ ...options, dataset: await dataset() });
    const ids = style.layers.map((layer) => layer.id);
    const paint = (id: string): Record<string, unknown> => (style.layers.find((layer) => layer.id === id) as { paint: Record<string, unknown> }).paint;
    expect(ids.indexOf(LAYER.streamCasing)).toBeLessThan(ids.indexOf(LAYER.streamGlow));
    expect(ids.indexOf(LAYER.streamGlow)).toBeLessThan(ids.indexOf(LAYER.streamLine));
    expect(ids.indexOf(LAYER.streamLine)).toBeLessThan(ids.indexOf(LAYER.streamCore));
    expect(ids.indexOf(LAYER.streamCore)).toBeLessThan(ids.indexOf(SLOTS.middle));
    // The glow takes the stream's own destination colour, so it never blurs one sea into another's.
    expect(paint(LAYER.streamGlow)["line-color"]).toEqual(paint(LAYER.streamLine)["line-color"]);
    expect(paint(LAYER.streamGlow)["line-blur"]).toBeDefined();
    expect(paint(LAYER.streamCore)["line-color"]).toBe(cw.values.ramps["seq-hydro"]?.["3"]?.[2]);
    // The tint only hints at the basin; the relief and the lines carry the picture.
    expect(paint(LAYER.basinFill)["fill-opacity"]).toBeLessThanOrEqual(0.15);
  });

  it("draws a locality's dot from the zoom its label appears at", async () => {
    const style = buildStyle({ ...options, dataset: await dataset() });
    const layer = (id: string): { minzoom?: number; filter?: unknown } => style.layers.find((candidate) => candidate.id === id) as never;
    expect(layer(LAYER.townDot).minzoom).toBe(layer(LAYER.townLabel).minzoom);
    expect(layer(LAYER.villageDot).minzoom).toBe(layer(LAYER.villageLabel).minzoom);
    expect(layer(LAYER.townDot).filter).toEqual(["==", ["get", "kind"], "town"]);
    expect(layer(LAYER.villageDot).filter).toEqual(["==", ["get", "kind"], "village"]);
  });

  it("uses two DEM sources through the sea-mask protocol and the bundled fonts", async () => {
    const style = buildStyle({ ...options, dataset: await dataset() });
    const mesh = style.sources["dem-terrain"] as { tiles: string[]; maxzoom: number; encoding: string };
    const shade = style.sources["dem-shade"] as { tiles: string[]; maxzoom: number };
    expect(mesh.tiles).toEqual(["hydrodem://{z}/{x}/{y}"]);
    expect(mesh.encoding).toBe("terrarium");
    expect(mesh.maxzoom).toBe(12);
    expect(shade.maxzoom).toBe(13);
    expect(style.terrain).toEqual({ source: "dem-terrain", exaggeration: 1.5 });
    const faces = style["font-faces"] as Record<string, { url: string }[]>;
    expect(faces["IBM Plex Sans Regular"]?.[1]?.url).toBe("https://map.test/fonts/ibm-plex-sans-hebrew-hebrew-400-normal.woff2");
    expect(style.glyphs).toBeUndefined();
    expect(JSON.stringify(style)).not.toMatch(/https?:\/\/(?!map\.test)/);
  });

  it("colours streams by destination with the palette in order and the other colour for 5", async () => {
    const style = buildStyle({ ...options, dataset: await dataset() });
    const line = style.layers.find((layer) => layer.id === LAYER.streamLine) as { paint: { "line-color": unknown[] } };
    const colour = line.paint["line-color"];
    expect(colour.slice(0, 2)).toEqual(["match", ["get", "dest"]]);
    expect([colour[2], colour[4], colour[6], colour[8]]).toEqual([1, 2, 3, 4]);
    expect(colour).toHaveLength(11);
  });

  it("labels streams and localities in the interface language", async () => {
    const he = buildStyle({ ...options, dataset: await dataset() });
    const en = buildStyle({ ...options, lang: "en", dataset: await dataset() });
    const label = (style: typeof he): { source: string; layout: { "text-field": unknown } } => style.layers.find((layer) => layer.id === LAYER.streamLabel) as never;
    const field = (style: typeof he): unknown => label(style).layout["text-field"];
    expect(label(he).source).toBe(SOURCE.streamNames);
    expect(field(he)).toEqual(["coalesce", ["get", "name_he"], ["get", "name_en"]]);
    expect(field(en)).toEqual(["coalesce", ["get", "name_en"], ["get", "name_he"]]);
  });
});
