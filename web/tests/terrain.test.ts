import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { TerrainStatus, flattenOpenSea, isOpenSea, isTerrainError, parseDemUrl, tilePixelLat, tilePixelLng } from "../src/map/terrain.ts";

/** Terrarium: elevation = R × 256 + G + B / 256 − 32768. */
const terrarium = (metres: number): [number, number, number] => {
  const value = metres + 32768;
  return [Math.floor(value / 256), Math.floor(value) % 256, Math.floor((value % 1) * 256)];
};

describe("isOpenSea", () => {
  it.each([
    ["Tel Aviv offshore", 34.7, 32.08],
    ["Haifa bay", 35.02, 32.87],
    ["Gulf of Aqaba off Eilat", 34.93, 29.48],
    ["off Gaza", 34.3, 31.55],
    ["off Tyre, Lebanon", 35.1, 33.3],
    ["off Sidon, at the domain's north edge", 35.3, 33.65],
    ["Acre shore", 35.06, 32.92],
  ])("masks %s", (_name, lng, lat) => {
    expect(isOpenSea(lng, lat)).toBe(true);
  });

  it.each([
    ["Dead Sea, north basin", 35.48, 31.5],
    ["Dead Sea, evaporation ponds", 35.4, 31.05],
    ["Kinneret", 35.59, 32.82],
    ["Kinneret, north shore", 35.6, 32.9],
    ["Jericho", 35.46, 31.86],
    ["Beit She'an", 35.5, 32.5],
    ["Harod valley at Beit HaShita", 35.44, 32.55],
    ["Harod valley at Ein Harod", 35.39, 32.56],
    ["Ein Yahav, northern Arava", 35.18, 30.66],
    ["Hazeva, northern Arava", 35.24, 30.77],
    ["Jordan valley at Adam bridge", 35.54, 32.1],
    ["Jordan south of Bnot Ya'akov", 35.62, 32.97],
  ])("keeps the depth of %s", (_name, lng, lat) => {
    expect(isOpenSea(lng, lat)).toBe(false);
  });

  it("never masks the rift box: lng 35.15 or more, lat 29.6 to 33.0", () => {
    fc.assert(
      fc.property(fc.double({ min: 35.15, max: 36.6, noNaN: true }), fc.double({ min: 29.6, max: 32.999, noNaN: true }), (lng, lat) => {
        expect(isOpenSea(lng, lat)).toBe(false);
      }),
      { seed: 20261214, numRuns: 500 },
    );
  });
});

describe("tile pixel coordinates (EPSG:3857 tiles to EPSG:4326 degrees)", () => {
  it("places the centre of tile 0/0/0 at 0, 0", () => {
    expect(tilePixelLng(0, 0, 128, 256)).toBeCloseTo(0.703125, 6);
    expect(tilePixelLat(0, 0, 127.5, 256)).toBeCloseTo(0, 6);
  });

  it("gives z7 tile 76/52 the west edge 33.75° E and the north edge 31.95° N", () => {
    expect(tilePixelLng(7, 76, -0.5, 256)).toBeCloseTo(33.75, 6);
    expect(tilePixelLat(7, 52, -0.5, 256)).toBeCloseTo(31.9522, 3);
  });
});

describe("flattenOpenSea", () => {
  const size = 256;
  // z7 tile 76/52 spans lng 33.75 to 36.56, lat 29.54 to 31.95: Mediterranean, Negev, Dead Sea.
  const fill = (metres: number): Uint8ClampedArray => {
    const [r, g, b] = terrarium(metres);
    const px = new Uint8ClampedArray(size * size * 4);
    for (let i = 0; i < px.length; i += 4) px.set([r, g, b, 255], i);
    return px;
  };
  const at = (px: Uint8ClampedArray, lng: number, lat: number): number[] => {
    let best = 0;
    let bestError = Number.POSITIVE_INFINITY;
    for (let row = 0; row < size; row += 1) {
      for (let col = 0; col < size; col += 1) {
        const error = Math.abs(tilePixelLng(7, 76, col, size) - lng) + Math.abs(tilePixelLat(7, 52, row, size) - lat);
        if (error < bestError) (bestError = error), (best = (row * size + col) * 4);
      }
    }
    return Array.from(px.subarray(best, best + 4));
  };

  it("sets sea floor to 0 m over the Mediterranean and leaves the Dead Sea at its depth", () => {
    const px = fill(-400);
    const changed = flattenOpenSea(px, size, 7, 76, 52);
    expect(changed).toBeGreaterThan(0);
    expect(at(px, 34.0, 31.8)).toEqual([128, 0, 0, 255]);
    expect(at(px, 35.48, 31.5)).toEqual([...terrarium(-400), 255]);
    expect(at(px, 35.18, 30.66)).toEqual([...terrarium(-400), 255]);
  });

  it("leaves land at or above 0 m untouched", () => {
    for (const metres of [0, 0.5, 12, 1200]) {
      const px = fill(metres);
      const before = px.slice();
      expect(flattenOpenSea(px, size, 7, 76, 52)).toBe(0);
      expect(px).toEqual(before);
    }
  });

  it("changes exactly the pixels that are below 0 m and in open sea, for generated tiles", () => {
    // Domain: 8 px tiles at z6 to z12 whose origin is inside lng 32 to 38, lat 28 to 35; elevations −500 to 500 m.
    const tile = fc.integer({ min: 6, max: 12 }).chain((z) => {
      const n = 2 ** z;
      const xOf = (lng: number): number => Math.floor(((lng + 180) / 360) * n);
      const yOf = (lat: number): number => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
      return fc.record({ z: fc.constant(z), x: fc.integer({ min: xOf(32), max: xOf(38) }), y: fc.integer({ min: yOf(35), max: yOf(28) }) });
    });
    fc.assert(
      fc.property(tile, fc.array(fc.integer({ min: -500, max: 500 }), { minLength: 64, maxLength: 64 }), ({ z, x, y }, elevations) => {
        const px = new Uint8ClampedArray(64 * 4);
        elevations.forEach((metres, i) => px.set([...terrarium(metres), 255], i * 4));
        const before = px.slice();
        flattenOpenSea(px, 8, z, x, y);
        elevations.forEach((metres, i) => {
          const sea = isOpenSea(tilePixelLng(z, x, i % 8, 8), tilePixelLat(z, y, Math.floor(i / 8), 8));
          const expected = metres < 0 && sea ? [128, 0, 0, 255] : Array.from(before.subarray(i * 4, i * 4 + 4));
          expect(Array.from(px.subarray(i * 4, i * 4 + 4))).toEqual(expected);
        });
      }),
      { seed: 20261214, numRuns: 300 },
    );
  });

  it("rejects a pixel buffer of the wrong size", () => {
    expect(() => flattenOpenSea(new Uint8ClampedArray(10), 256, 7, 76, 52)).toThrowError(/256/);
  });
});

describe("parseDemUrl", () => {
  it("reads z, x and y", () => {
    expect(parseDemUrl("hydrodem://12/2446/1661")).toEqual({ z: 12, x: 2446, y: 1661 });
  });

  it("rejects anything else", () => {
    for (const url of ["hydrodem://12/2446", "hydrodem://a/b/c", "hydrodem://12/-1/3", "https://example.com/1/2/3", "hydrodem://3/9/1"]) {
      expect(() => parseDemUrl(url), url).toThrowError(/hydrodem/);
    }
  });
});

describe("TerrainStatus", () => {
  it("warns while no terrain tile has loaded, once", () => {
    const status = new TerrainStatus();
    expect(status.tileFailed()).toBe("warn");
    expect(status.tileFailed()).toBe("none");
  });

  it("clears the warning when a tile loads and stays quiet about later failures", () => {
    const status = new TerrainStatus();
    expect(status.tileFailed()).toBe("warn");
    expect(status.tileLoaded()).toBe("clear");
    expect(status.tileLoaded()).toBe("none");
    // One tile answering 500 among tiles that load does not make the map flat.
    expect(status.tileFailed()).toBe("none");
  });

  it("says nothing when tiles load from the start", () => {
    const status = new TerrainStatus();
    expect(status.tileLoaded()).toBe("none");
    expect(status.tileFailed()).toBe("none");
  });
});

describe("isTerrainError", () => {
  it("knows a terrain error by its source or by the tile loader's message", () => {
    expect(isTerrainError("dem-terrain", "anything", ["dem-terrain", "dem-shade"])).toBe(true);
    expect(isTerrainError(undefined, "terrain tile 8/152/104: HTTP 500", ["dem-terrain", "dem-shade"])).toBe(true);
    expect(isTerrainError(undefined, "terrain tile 8/152/104: Failed to fetch", ["dem-terrain", "dem-shade"])).toBe(true);
  });

  it("does not take a failed fetch from another source for terrain", () => {
    expect(isTerrainError(undefined, "Failed to fetch", ["dem-terrain", "dem-shade"])).toBe(false);
    expect(isTerrainError("streams", "NetworkError when attempting to fetch resource.", ["dem-terrain", "dem-shade"])).toBe(false);
  });
});
