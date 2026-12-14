import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { decodeLookup, decodeNetwork } from "../src/data/format.ts";
import { TraceError, trace } from "../src/data/trace.ts";
import { encodeLookup, encodeNetwork } from "./helpers/encode.ts";
import { B, C, D, E, F, FIVE, FIVE_LOOKUP, G, H, I, forestArb } from "./helpers/networks.ts";

const SEED = 20261214;
const network = decodeNetwork(encodeNetwork(FIVE));
const lookup = decodeLookup(encodeLookup(FIVE_LOOKUP));

/** Centre of lookup cell (row, col) of FIVE_LOOKUP, EPSG:4326. */
const centre = (row: number, col: number): [number, number] => [35.0 + (col + 0.5) * 0.1, 32.0 - (row + 0.5) * 0.1];

describe("trace on the five-segment network", () => {
  it("joins segment 0 at its second vertex and follows next to the outlet", () => {
    const [lng, lat] = centre(0, 0);
    const result = trace(lookup, network, lng, lat);
    expect(result).toEqual({
      status: "ok",
      dest: 2,
      distKm: 8.8,
      segments: [0, 2, 4],
      joinVertex: 1,
      coords: [[lng, lat], B, C, E, F, H, I],
      via: [0, 2],
    });
  });

  it("lists a name only when it is followed for 2 km or more", () => {
    // Row 1, col 0 joins segment 2 ("Nahal Bet", 1.2 km) and then follows "Nahal Gimel" for 5 km.
    const result = trace(lookup, network, ...centre(1, 0));
    expect(result).toMatchObject({ status: "ok", segments: [2, 4], joinVertex: 1, via: [2] });
    // Row 2, col 0 joins segment 0 at its head: all 3.0 km of "Nahal Alef" count.
    expect(trace(lookup, network, ...centre(2, 0))).toMatchObject({ status: "ok", segments: [0, 2, 4], joinVertex: 0, via: [0, 2] });
  });

  it("counts only the part of the first segment that lies downstream of the join", () => {
    // Row 1, col 1 joins segment 4 at its last vertex with 0.3 km left to flow: nothing is followed for 2 km.
    const [lng, lat] = centre(1, 1);
    expect(trace(lookup, network, lng, lat)).toEqual({ status: "ok", dest: 2, distKm: 0.3, segments: [4], joinVertex: 2, coords: [[lng, lat], I], via: [] });
  });

  it("adds the lengths of segments that share a name", () => {
    // Row 0, col 2 joins segment 3 (2.5 km) and continues on segment 4 (5 km), both "Nahal Gimel".
    const [lng, lat] = centre(0, 2);
    expect(trace(lookup, network, lng, lat)).toMatchObject({ status: "ok", segments: [3, 4], coords: [[lng, lat], G, F, H, I], via: [2] });
  });

  it("starts an unnamed tributary at its head", () => {
    const [lng, lat] = centre(0, 1);
    expect(trace(lookup, network, lng, lat)).toMatchObject({ segments: [1, 2, 4], coords: [[lng, lat], D, C, E, F, H, I], via: [2] });
  });

  it("returns direct for a cell that reaches its outlet without joining a segment", () => {
    expect(trace(lookup, network, ...centre(1, 2))).toEqual({ status: "direct", dest: 3, distKm: 0.7 });
  });

  it("returns nodata for a no-data cell, outside the grid on all four sides, and for NaN or infinite input", () => {
    expect(trace(lookup, network, ...centre(0, 3))).toEqual({ status: "nodata" });
    expect(trace(lookup, network, 34.999, 31.9)).toEqual({ status: "nodata" });
    expect(trace(lookup, network, 35.401, 31.9)).toEqual({ status: "nodata" });
    expect(trace(lookup, network, 35.2, 32.001)).toEqual({ status: "nodata" });
    expect(trace(lookup, network, 35.2, 31.699)).toEqual({ status: "nodata" });
    expect(trace(lookup, network, Number.NaN, 31.9)).toEqual({ status: "nodata" });
    expect(trace(lookup, network, 35.2, Number.POSITIVE_INFINITY)).toEqual({ status: "nodata" });
    expect(trace(lookup, network, Number.NEGATIVE_INFINITY, Number.NaN)).toEqual({ status: "nodata" });
  });

  it("does not repeat the query point when it is the join vertex", () => {
    const onVertex = decodeLookup(encodeLookup({ ...FIVE_LOOKUP, lng0: B[0] - 0.05, lat0: B[1] + 0.05 }));
    const result = trace(onVertex, network, B[0], B[1]);
    expect(result).toMatchObject({ status: "ok", coords: [B, C, E, F, H, I] });
  });

  it("throws instead of looping when next has a cycle", () => {
    const cyclic = decodeNetwork(encodeNetwork(FIVE));
    cyclic.next[4] = 0;
    expect(() => trace(lookup, cyclic, ...centre(0, 0))).toThrowError(TraceError);
    expect(() => trace(lookup, cyclic, ...centre(0, 0))).toThrowError(/cycle/);
  });

  it("throws when the lookup points outside the network or past the end of a segment", () => {
    const small = decodeNetwork(encodeNetwork({ names: [], segments: [{ ...FIVE.segments[4]!, name: -1 }] }));
    expect(() => trace(lookup, small, ...centre(1, 0))).toThrowError(/segment 2/);
    const badJoin = decodeLookup(encodeLookup({ ...FIVE_LOOKUP, join: FIVE_LOOKUP.join.map(() => 9) }));
    expect(() => trace(badJoin, network, ...centre(0, 0))).toThrowError(/join vertex 9/);
  });

  it("throws when the lookup and the network disagree on the destination", () => {
    const other = decodeLookup(encodeLookup({ ...FIVE_LOOKUP, dest: FIVE_LOOKUP.dest.map((d) => (d === 2 ? 1 : d)) }));
    expect(() => trace(other, network, ...centre(0, 0))).toThrowError(/destination/);
  });
});

describe("trace on generated forests", () => {
  it("ends at an outlet, never revisits a segment, keeps the lookup destination and starts at the query point", () => {
    fc.assert(
      fc.property(forestArb, fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), ({ network: netSpec, lookup: lookupSpec }, u, v) => {
        const net = decodeNetwork(encodeNetwork(netSpec));
        const grid = decodeLookup(encodeLookup(lookupSpec));
        // Query points cover the grid and a one-cell margin around it.
        const lng = grid.lng0 + (u * (grid.width + 2) - 1) * grid.cellDeg;
        const lat = grid.lat0 - (v * (grid.height + 2) - 1) * grid.cellDeg;
        const result = trace(grid, net, lng, lat);
        if (result.status === "nodata") return;
        expect(result.dest).toBeGreaterThanOrEqual(1);
        expect(result.dest).toBeLessThanOrEqual(5);
        expect(result.distKm).toBeGreaterThanOrEqual(0);
        if (result.status === "direct") return;

        const last = result.segments[result.segments.length - 1] as number;
        expect(net.next[last]).toBe(-1);
        expect(new Set(result.segments).size).toBe(result.segments.length);
        result.segments.forEach((s, k) => {
          expect(net.dest[s]).toBe(result.dest);
          if (k > 0) expect(net.next[result.segments[k - 1] as number]).toBe(s);
        });
        expect(result.coords[0]).toEqual([lng, lat]);
        for (let k = 1; k < result.coords.length; k += 1) expect(result.coords[k]).not.toEqual(result.coords[k - 1]);
        const end = (net.vertStart[last + 1] as number) - 1;
        const lastCoord = result.coords[result.coords.length - 1] as [number, number];
        const outletVertex = [(net.vertices[2 * end] as number) / 1e5, (net.vertices[2 * end + 1] as number) / 1e5];
        if (result.coords.length > 1) expect(lastCoord).toEqual(outletVertex);
        for (const name of result.via) expect(result.segments.some((s) => net.name[s] === name)).toBe(true);
        expect(new Set(result.via).size).toBe(result.via.length);
      }),
      { seed: SEED, numRuns: 500 },
    );
  });
});
