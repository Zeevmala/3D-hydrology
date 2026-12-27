import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { govmapUrl, wgs84ToItm } from "../src/geo/itm.ts";

/**
 * Control values: pyproj 3.8.0 (PROJ operation "Inverse of Israel 1993 to WGS 84 (2) + Israeli TM",
 * stated accuracy 0.5 m), computed once on 2026-12-14 with
 *   Transformer.from_crs("EPSG:4326", "EPSG:2039", always_xy=True).transform(lng, lat)
 * Columns: name, lng, lat (EPSG:4326), easting, northing (EPSG:2039, metres).
 */
const CONTROL: [string, number, number, number, number][] = [
  ["Jerusalem", 35.22, 31.78, 220930.085, 631923.548],
  ["Tel Aviv", 34.7818, 32.0853, 179556.03, 665855.389],
  ["Eilat", 34.9482, 29.5577, 194623.538, 385575.07],
  ["Kiryat Shmona", 35.57, 33.2075, 253539.272, 790288.259],
  ["Nitzana", 34.39, 30.887, 141580.049, 533194.759],
  ["ITM origin", 35.2045169444, 31.7343936111, 219463.548, 626866.427],
];

describe("wgs84ToItm (EPSG:4326 to EPSG:2039)", () => {
  it.each(CONTROL)("matches pyproj at %s within 5 cm", (_name, lng, lat, easting, northing) => {
    const itm = wgs84ToItm(lng, lat);
    expect(Math.abs(itm.easting - easting)).toBeLessThan(0.05);
    expect(Math.abs(itm.northing - northing)).toBeLessThan(0.05);
  });

  it("rejects non-finite input", () => {
    expect(() => wgs84ToItm(Number.NaN, 31)).toThrowError(/EPSG:4326/);
    expect(() => wgs84ToItm(35, Number.POSITIVE_INFINITY)).toThrowError(/EPSG:4326/);
  });

  // Domain: the project domain, lng 34.0 to 36.6, lat 29.3 to 33.7 (EPSG:4326).
  const lngArb = fc.double({ min: 34.0, max: 36.6, noNaN: true });
  const latArb = fc.double({ min: 29.3, max: 33.7, noNaN: true });

  it("increases easting with longitude and northing with latitude across the domain", () => {
    fc.assert(
      fc.property(lngArb, latArb, (lng, lat) => {
        const here = wgs84ToItm(lng, lat);
        expect(wgs84ToItm(lng + 0.001, lat).easting).toBeGreaterThan(here.easting);
        expect(wgs84ToItm(lng, lat + 0.001).northing).toBeGreaterThan(here.northing);
      }),
      { seed: 20261214, numRuns: 300 },
    );
  });

  it("stays inside the ITM extent that govmap accepts, across the domain", () => {
    // Bounds from govmap's client (its ITM validity box): x 46123 to 358614, y 323416 to 853610.
    fc.assert(
      fc.property(lngArb, latArb, (lng, lat) => {
        const { easting, northing } = wgs84ToItm(lng, lat);
        expect(easting).toBeGreaterThan(46124);
        expect(easting).toBeLessThan(358613);
        expect(northing).toBeGreaterThan(323416);
        expect(northing).toBeLessThan(853610);
      }),
      { seed: 20261214, numRuns: 300 },
    );
  });

  it("moves about 1 km on the grid for 1 km on the ground (scale error under 0.1 %)", () => {
    // One arc-minute of latitude is 1847.9 m at 31.5° N on GRS80.
    const south = wgs84ToItm(35.2, 31.5 - 1 / 120);
    const north = wgs84ToItm(35.2, 31.5 + 1 / 120);
    expect(Math.abs(north.northing - south.northing - 1847.9)).toBeLessThan(1.9);
  });
});

describe("govmapUrl", () => {
  it("opens govmap at the point, in ITM metres, with layer 53 on", () => {
    expect(govmapUrl(35.22, 31.78)).toBe("https://www.govmap.gov.il/?c=220930,631924&z=6&lay=53");
  });

  it("refuses a point outside the extent govmap reads as ITM", () => {
    expect(() => govmapUrl(10, 50)).toThrowError(/outside/);
  });
});
