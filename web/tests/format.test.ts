import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { FormatError, decodeLookup, decodeNetwork, lookupCell, networkInvariantErrors } from "../src/data/format.ts";
import { encodeLookup, encodeNetwork } from "./helpers/encode.ts";
import { FIVE, FIVE_LOOKUP, forestArb } from "./helpers/networks.ts";

const SEED = 20261214;

describe("decodeNetwork", () => {
  it("reads every array of the five-segment network in place", () => {
    const buffer = encodeNetwork(FIVE);
    const net = decodeNetwork(buffer);
    expect(net.nSeg).toBe(5);
    expect(net.nVert).toBe(13);
    expect(Array.from(net.vertStart)).toEqual([0, 3, 5, 8, 10, 13]);
    expect(Array.from(net.next)).toEqual([2, 2, 4, 4, -1]);
    expect(Array.from(net.name)).toEqual([0, -1, 1, 2, 2]);
    expect(Array.from(net.upareaKm2)).toEqual([12, 4, 20, 30, 55]);
    expect(net.lengthKm[0]).toBeCloseTo(3.0, 6);
    expect(net.outletKm[1]).toBeCloseTo(6.2, 5);
    expect(Array.from(net.dest)).toEqual([2, 2, 2, 2, 2]);
    expect(Array.from(net.strahler)).toEqual([1, 1, 2, 1, 2]);
    expect(Array.from(net.vertices.subarray(0, 4))).toEqual([3500000, 3200000, 3510000, 3190000]);
    expect(net.names).toEqual(FIVE.names);
    expect(net.vertices.buffer).toBe(buffer);
    expect(networkInvariantErrors(net)).toEqual([]);
  });

  it("accepts a names block without its trailing padding", () => {
    const padded = encodeNetwork(FIVE);
    const namesBytes = new DataView(padded).getUint32(12, true);
    const unpaddedLength = padded.byteLength - (((namesBytes + 3) & ~3) - namesBytes);
    expect(decodeNetwork(padded.slice(0, unpaddedLength)).names).toEqual(FIVE.names);
  });

  it("rejects a bad magic", () => {
    const buffer = encodeNetwork(FIVE);
    new Uint8Array(buffer)[3] = 0x32;
    expect(() => decodeNetwork(buffer)).toThrowError(FormatError);
    expect(() => decodeNetwork(buffer)).toThrowError(/network\.bin.*magic.*HYN2/);
  });

  it("rejects a lookup file handed to the network decoder", () => {
    expect(() => decodeNetwork(encodeLookup(FIVE_LOOKUP))).toThrowError(/magic/);
  });

  it("rejects a buffer shorter than the header", () => {
    expect(() => decodeNetwork(new ArrayBuffer(10))).toThrowError(/network\.bin.*10 bytes.*header/);
  });

  it("rejects every truncation of a valid file", () => {
    const buffer = encodeNetwork(FIVE);
    const namesBytes = new DataView(buffer).getUint32(12, true);
    const shortest = buffer.byteLength - (((namesBytes + 3) & ~3) - namesBytes);
    for (let length = 0; length < shortest; length += 1) {
      expect(() => decodeNetwork(buffer.slice(0, length)), `length ${length}`).toThrowError(FormatError);
    }
  });

  it("rejects trailing bytes", () => {
    const buffer = encodeNetwork(FIVE);
    const longer = new Uint8Array(buffer.byteLength + 4);
    longer.set(new Uint8Array(buffer));
    expect(() => decodeNetwork(longer.buffer)).toThrowError(/expected .* bytes/);
  });

  it("rejects vert_start that does not end at n_vert", () => {
    const buffer = encodeNetwork(FIVE);
    new DataView(buffer).setUint32(16 + 4 * 5, 12, true);
    expect(() => decodeNetwork(buffer)).toThrowError(/vert_start/);
  });

  it("rejects a segment with fewer than two vertices", () => {
    const buffer = encodeNetwork(FIVE);
    new DataView(buffer).setUint32(16 + 4 * 1, 4, true);
    expect(() => decodeNetwork(buffer)).toThrowError(/segment 1 has 1 vert/);
  });

  it("rejects next and name indices out of range, and a destination outside 1 to 5", () => {
    const next = encodeNetwork(FIVE);
    new DataView(next).setInt32(16 + 4 * 6, 5, true);
    expect(() => decodeNetwork(next)).toThrowError(/next\[0\] = 5/);
    const name = encodeNetwork(FIVE);
    new DataView(name).setInt32(16 + 4 * 6 + 4 * 5, 3, true);
    expect(() => decodeNetwork(name)).toThrowError(/name\[0\] = 3/);
    const dest = encodeNetwork(FIVE);
    new Uint8Array(dest)[16 + 4 * 6 + 4 * 5 * 5] = 6;
    expect(() => decodeNetwork(dest)).toThrowError(/dest\[0\] = 6/);
  });

  it("rejects a names block that is not the documented JSON", () => {
    expect(() => decodeNetwork(encodeNetwork(FIVE, { namesJson: "{not json" }))).toThrowError(/names block/);
    expect(() => decodeNetwork(encodeNetwork(FIVE, { namesJson: '[{"he":1,"en":null},{},{}]' }))).toThrowError(/names\[0\]/);
  });

  it("reports a cycle, a destination change and a falling upstream area as invariant errors", () => {
    const cyclic = decodeNetwork(encodeNetwork(FIVE));
    cyclic.next[4] = 0;
    expect(networkInvariantErrors(cyclic).join("\n")).toMatch(/cycle/);
    const mixed = decodeNetwork(encodeNetwork(FIVE));
    mixed.dest[0] = 1;
    expect(networkInvariantErrors(mixed).join("\n")).toMatch(/dest\[0\]/);
    const shrinking = decodeNetwork(encodeNetwork(FIVE));
    shrinking.upareaKm2[0] = 99;
    expect(networkInvariantErrors(shrinking).join("\n")).toMatch(/uparea_km2\[0\]/);
    const detached = decodeNetwork(encodeNetwork(FIVE));
    detached.vertices[4] = 1;
    expect(networkInvariantErrors(detached).join("\n")).toMatch(/last vertex/);
    const far = decodeNetwork(encodeNetwork(FIVE));
    far.outletKm[0] = 1;
    expect(networkInvariantErrors(far).join("\n")).toMatch(/outlet_km\[0\]/);
  });

  it("decodes what the encoder wrote, for generated forests", () => {
    fc.assert(
      fc.property(forestArb, ({ network }) => {
        const net = decodeNetwork(encodeNetwork(network));
        expect(net.nSeg).toBe(network.segments.length);
        expect(Array.from(net.next)).toEqual(network.segments.map((s) => s.next));
        expect(Array.from(net.dest)).toEqual(network.segments.map((s) => s.dest));
        expect(networkInvariantErrors(net)).toEqual([]);
        network.segments.forEach((s, i) => {
          const start = net.vertStart[i] as number;
          s.coords.forEach(([lng, lat], k) => {
            expect(net.vertices[2 * (start + k)]).toBe(Math.round(lng * 1e5));
            expect(net.vertices[2 * (start + k) + 1]).toBe(Math.round(lat * 1e5));
          });
        });
      }),
      { seed: SEED, numRuns: 200 },
    );
  });
});

describe("decodeLookup", () => {
  it("reads the header and the four arrays in place", () => {
    const buffer = encodeLookup(FIVE_LOOKUP);
    const lookup = decodeLookup(buffer);
    expect(lookup).toMatchObject({ width: 4, height: 3, lng0: 35.0, lat0: 32.0, cellDeg: 0.1 });
    expect(Array.from(lookup.seg)).toEqual(FIVE_LOOKUP.seg);
    expect(Array.from(lookup.join)).toEqual(FIVE_LOOKUP.join);
    expect(Array.from(lookup.dist)).toEqual(FIVE_LOOKUP.dist);
    expect(Array.from(lookup.dest)).toEqual(FIVE_LOOKUP.dest);
    expect(lookup.seg.buffer).toBe(buffer);
  });

  it("rejects a bad magic, a truncated buffer, trailing bytes and a non-zero reserved field", () => {
    const magic = encodeLookup(FIVE_LOOKUP);
    new Uint8Array(magic)[0] = 0x58;
    expect(() => decodeLookup(magic)).toThrowError(/lookup\.bin.*magic/);
    const buffer = encodeLookup(FIVE_LOOKUP);
    for (let length = 0; length < buffer.byteLength - 3; length += 1) {
      expect(() => decodeLookup(buffer.slice(0, length)), `length ${length}`).toThrowError(FormatError);
    }
    const longer = new Uint8Array(buffer.byteLength + 8);
    longer.set(new Uint8Array(buffer));
    expect(() => decodeLookup(longer.buffer)).toThrowError(/expected .* bytes/);
    const reserved = encodeLookup(FIVE_LOOKUP);
    new DataView(reserved).setUint32(12, 7, true);
    expect(() => decodeLookup(reserved)).toThrowError(/reserved/);
  });

  it("rejects an empty grid, a cell size that is not positive and finite, and bad cell values", () => {
    const empty = encodeLookup(FIVE_LOOKUP);
    new DataView(empty).setUint32(4, 0, true);
    expect(() => decodeLookup(empty)).toThrowError(/width/);
    const cell = encodeLookup(FIVE_LOOKUP);
    new DataView(cell).setFloat64(32, Number.NaN, true);
    expect(() => decodeLookup(cell)).toThrowError(/cell_deg/);
    const seg = encodeLookup(FIVE_LOOKUP);
    new DataView(seg).setInt32(40, -3, true);
    expect(() => decodeLookup(seg)).toThrowError(/seg\[0\] = -3/);
    const dest = encodeLookup({ ...FIVE_LOOKUP, dest: [9, ...FIVE_LOOKUP.dest.slice(1)] });
    expect(() => decodeLookup(dest)).toThrowError(/dest\[0\] = 9/);
  });
});

describe("lookupCell", () => {
  const lookup = decodeLookup(encodeLookup({ ...FIVE_LOOKUP, lng0: 35, lat0: 32, cellDeg: 0.25 }));

  it("puts the north-west corner in cell 0", () => {
    expect(lookupCell(lookup, 35, 32)).toBe(0);
  });

  it("gives a shared edge to the cell east and south of it", () => {
    expect(lookupCell(lookup, 35.25, 32)).toBe(1);
    expect(lookupCell(lookup, 35.2499999, 32)).toBe(0);
    expect(lookupCell(lookup, 35, 31.75)).toBe(4);
    expect(lookupCell(lookup, 35, 31.7500001)).toBe(0);
    expect(lookupCell(lookup, 35.99999, 31.25001)).toBe(11);
  });

  it("returns -1 just outside each side, and on the east and south edges", () => {
    expect(lookupCell(lookup, 34.999999, 31.9)).toBe(-1);
    expect(lookupCell(lookup, 36.000001, 31.9)).toBe(-1);
    expect(lookupCell(lookup, 35.5, 32.000001)).toBe(-1);
    expect(lookupCell(lookup, 35.5, 31.249999)).toBe(-1);
    expect(lookupCell(lookup, 36, 31.9)).toBe(-1);
    expect(lookupCell(lookup, 35.5, 31.25)).toBe(-1);
  });

  it("returns -1 for NaN and infinite input", () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(lookupCell(lookup, bad, 31.9)).toBe(-1);
      expect(lookupCell(lookup, 35.5, bad)).toBe(-1);
    }
  });

  it("maps every cell centre to its own index and never leaves the grid, on generated grids", () => {
    fc.assert(
      fc.property(forestArb, fc.double({ min: 33, max: 38, noNaN: true }), fc.double({ min: 28, max: 35, noNaN: true }), ({ lookup: spec }, lng, lat) => {
        const grid = decodeLookup(encodeLookup(spec));
        for (let row = 0; row < grid.height; row += 1) {
          for (let col = 0; col < grid.width; col += 1) {
            expect(lookupCell(grid, grid.lng0 + (col + 0.5) * grid.cellDeg, grid.lat0 - (row + 0.5) * grid.cellDeg)).toBe(row * grid.width + col);
          }
        }
        const index = lookupCell(grid, lng, lat);
        expect(index).toBeGreaterThanOrEqual(-1);
        expect(index).toBeLessThan(grid.width * grid.height);
        const inside = lng > grid.lng0 + 1e-6 && lng < grid.lng0 + grid.width * grid.cellDeg - 1e-6 && lat < grid.lat0 - 1e-6 && lat > grid.lat0 - grid.height * grid.cellDeg + 1e-6;
        const outside = lng < grid.lng0 - 1e-6 || lng > grid.lng0 + grid.width * grid.cellDeg + 1e-6 || lat > grid.lat0 + 1e-6 || lat < grid.lat0 - grid.height * grid.cellDeg - 1e-6;
        if (inside) expect(index).toBeGreaterThanOrEqual(0);
        if (outside) expect(index).toBe(-1);
      }),
      { seed: SEED, numRuns: 200 },
    );
  });
});
