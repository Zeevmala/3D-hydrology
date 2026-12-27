import * as fc from "fast-check";
import type { LookupSpec, NetworkSpec, SegmentSpec } from "./encode.ts";

/**
 * Five segments, two confluences, one outlet (destination 2):
 *
 *   0: A → B → C   "Nahal Alef", 3.0 km
 *   1: D → C       unnamed, 1.5 km
 *   2: C → E → F   "Nahal Bet", 1.2 km (too short to be listed)
 *   3: G → F       "Nahal Gimel", 2.5 km
 *   4: F → H → I   "Nahal Gimel", 5.0 km, outlet
 */
export const A: [number, number] = [35.0, 32.0];
export const B: [number, number] = [35.1, 31.9];
export const C: [number, number] = [35.2, 31.8];
export const D: [number, number] = [35.3, 32.0];
export const E: [number, number] = [35.25, 31.7];
export const F: [number, number] = [35.3, 31.6];
export const G: [number, number] = [35.5, 31.7];
export const H: [number, number] = [35.4, 31.5];
export const I: [number, number] = [35.5, 31.5];

export const FIVE: NetworkSpec = {
  names: [
    { he: "נחל אלף", en: "Nahal Alef" },
    { he: "נחל בית", en: null },
    { he: null, en: "Nahal Gimel" },
  ],
  segments: [
    { coords: [A, B, C], next: 2, name: 0, upareaKm2: 12, lengthKm: 3.0, outletKm: 6.2, dest: 2, strahler: 1 },
    { coords: [D, C], next: 2, name: -1, upareaKm2: 4, lengthKm: 1.5, outletKm: 6.2, dest: 2, strahler: 1 },
    { coords: [C, E, F], next: 4, name: 1, upareaKm2: 20, lengthKm: 1.2, outletKm: 5.0, dest: 2, strahler: 2 },
    { coords: [G, F], next: 4, name: 2, upareaKm2: 30, lengthKm: 2.5, outletKm: 5.0, dest: 2, strahler: 1 },
    { coords: [F, H, I], next: -1, name: 2, upareaKm2: 55, lengthKm: 5.0, outletKm: 0, dest: 2, strahler: 2 },
  ],
};

/**
 * A 4 × 3 lookup over lng 35.0 to 35.4, lat 32.0 down to 31.7 (0.1° cells).
 * Row 0: seg 0 join 1 | seg 1 join 0 | seg 3 join 0 | no data
 * Row 1: seg 2 join 1 | seg 4 join 2 | direct (-2)  | no data
 * Row 2: seg 0 join 0 | seg 4 join 0 | no data      | no data
 */
export const FIVE_LOOKUP: LookupSpec = {
  width: 4,
  height: 3,
  lng0: 35.0,
  lat0: 32.0,
  cellDeg: 0.1,
  seg: [0, 1, 3, -1, 2, 4, -2, -1, 0, 4, -1, -1],
  join: [1, 0, 0, 0, 1, 2, 0, 0, 0, 0, 0, 0],
  dist: [88, 80, 78, 0, 60, 3, 7, 0, 95, 52, 0, 0],
  dest: [2, 2, 2, 0, 2, 2, 3, 0, 2, 2, 0, 0],
};

/**
 * Domain of the generated forests: 1 to 30 segments of 2 to 5 vertices each, vertices on a
 * 1e-5° lattice inside lng 34.0 to 36.6, lat 29.3 to 33.7 (EPSG:4326, the project domain).
 * A segment's `next` is a lower index or -1, so every chain ends at an outlet. Destination is
 * inherited from the outlet, upstream area never grows upstream, and the last vertex of a
 * segment is the first vertex of `next`. The lookup is a grid of 1 to 6 by 1 to 6 cells whose
 * cells point at any segment and join vertex, at no data (-1) or straight at an outlet (-2).
 */
export const forestArb: fc.Arbitrary<{ network: NetworkSpec; lookup: LookupSpec }> = fc
  .record({
    nSeg: fc.integer({ min: 1, max: 30 }),
    width: fc.integer({ min: 1, max: 6 }),
    height: fc.integer({ min: 1, max: 6 }),
    cellDeg: fc.constantFrom(0.0025, 0.01, 0.1),
    lng0: fc.double({ min: 34.0, max: 36.0, noNaN: true }),
    lat0: fc.double({ min: 30.0, max: 33.7, noNaN: true }),
  })
  .chain((shape) =>
    fc.record({
      shape: fc.constant(shape),
      segs: fc.array(
        fc.record({
          parent: fc.nat(),
          outlet: fc.boolean(),
          dest: fc.integer({ min: 1, max: 5 }),
          name: fc.integer({ min: -1, max: 2 }),
          areaFraction: fc.double({ min: 0.05, max: 1, noNaN: true }),
          lengthKm: fc.double({ min: 0.05, max: 12, noNaN: true }),
          strahler: fc.integer({ min: 1, max: 6 }),
          vertices: fc.array(fc.tuple(fc.integer({ min: 3_400_000, max: 3_660_000 }), fc.integer({ min: 2_930_000, max: 3_370_000 })), {
            minLength: 2,
            maxLength: 5,
          }),
        }),
        { minLength: shape.nSeg, maxLength: shape.nSeg },
      ),
      cells: fc.array(
        fc.record({ pick: fc.integer({ min: -2, max: 60 }), join: fc.nat(), overlandKm: fc.double({ min: 0, max: 20, noNaN: true }), dest: fc.integer({ min: 1, max: 5 }) }),
        { minLength: shape.width * shape.height, maxLength: shape.width * shape.height },
      ),
    }),
  )
  .map(({ shape, segs, cells }) => {
    const segments: SegmentSpec[] = [];
    segs.forEach((raw, i) => {
      const isOutlet = i === 0 || raw.outlet;
      const next = isOutlet ? -1 : raw.parent % i;
      const down = next === -1 ? undefined : segments[next];
      const coords = raw.vertices.map(([x, y]): [number, number] => [x / 1e5, y / 1e5]);
      if (down) coords[coords.length - 1] = down.coords[0] as [number, number];
      segments.push({
        coords,
        next,
        name: raw.name,
        upareaKm2: down ? Math.fround(down.upareaKm2 * raw.areaFraction) : 500,
        lengthKm: Math.fround(raw.lengthKm),
        outletKm: down ? Math.fround(down.outletKm + down.lengthKm) : 0,
        dest: down ? down.dest : raw.dest,
        strahler: raw.strahler,
      });
    });
    const seg: number[] = [];
    const join: number[] = [];
    const dist: number[] = [];
    const dest: number[] = [];
    for (const cell of cells) {
      if (cell.pick === -1) {
        seg.push(-1), join.push(0), dist.push(0), dest.push(0);
      } else if (cell.pick === -2) {
        seg.push(-2), join.push(0), dist.push(Math.round(cell.overlandKm * 10)), dest.push(cell.dest);
      } else {
        const index = cell.pick % segments.length;
        const s = segments[index] as SegmentSpec;
        seg.push(index);
        join.push(cell.join % s.coords.length);
        dist.push(Math.min(65535, Math.round((s.outletKm + s.lengthKm + cell.overlandKm) * 10)));
        dest.push(s.dest);
      }
    }
    return {
      network: { segments, names: [{ he: "נחל א", en: "Stream A" }, { he: "נחל ב", en: null }, { he: null, en: "Stream C" }] },
      lookup: { width: shape.width, height: shape.height, lng0: shape.lng0, lat0: shape.lat0, cellDeg: shape.cellDeg, seg, join, dist, dest },
    };
  });
