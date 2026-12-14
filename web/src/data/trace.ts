/**
 * The trace: from a point to its outlet through the lookup and the network. Pure; no
 * metric geometry. Every kilometre comes from the pipeline (EPSG:2039), through the files.
 */
import { SEG_DIRECT, SEG_NODATA, lookupCell, segmentVertexCount, type Lookup, type Network } from "./format.ts";

/** The lookup and the network disagree, or the network is not a forest. */
export class TraceError extends Error {
  constructor(detail: string) {
    super(`trace: ${detail}`);
    this.name = "TraceError";
  }
}

export interface TraceOk {
  status: "ok";
  /** Destination code, 1 to 5. */
  dest: number;
  /** Flow distance to the outlet in km, from the lookup (0.1 km steps, capped at 6553.5). */
  distKm: number;
  /** Segments followed, in flow order. */
  segments: number[];
  /** Vertex of the first segment where overland flow joins it. */
  joinVertex: number;
  /** EPSG:4326 `[lng, lat]`: the query point, then the join vertex to the outlet. */
  coords: [number, number][];
  /** Indices into `network.names`, in flow order, of the names followed for `viaMinKm` or more. */
  via: number[];
}

export type TraceResult = TraceOk | { status: "nodata" } | { status: "direct"; dest: number; distKm: number };

/** A stream is named on the card when the trace follows it for at least this many kilometres. */
export const VIA_MIN_KM = 2;

/**
 * Traces the point `lng`, `lat` (EPSG:4326 degrees) to its outlet.
 *
 * Length followed on the first segment. Two bounds, and the smaller is used:
 * - the segment's length times the share of its vertex intervals below the join. This prorates a
 *   pipeline length by vertex index; vertices are unevenly spaced, so it is an estimate.
 * - the lookup's flow distance minus the distance below the segment. That difference also holds
 *   the overland leg, so alone it credits a stream joined near its end with the walk to it.
 * The exact figure needs the along-stream distance at the join in the lookup (a contract change).
 */
export function trace(lookup: Lookup, network: Network, lng: number, lat: number, viaMinKm: number = VIA_MIN_KM): TraceResult {
  const cell = lookupCell(lookup, lng, lat);
  if (cell === -1) return { status: "nodata" };
  const first = lookup.seg[cell] as number;
  const dest = lookup.dest[cell] as number;
  if (first === SEG_NODATA || dest === 0) return { status: "nodata" };
  const distKm = (lookup.dist[cell] as number) / 10;
  if (first === SEG_DIRECT) return { status: "direct", dest, distKm };

  if (first >= network.nSeg) throw new TraceError(`lookup cell ${cell} points at segment ${first}; the network has ${network.nSeg}`);
  const joinVertex = lookup.join[cell] as number;
  const firstCount = segmentVertexCount(network, first);
  if (joinVertex >= firstCount) throw new TraceError(`lookup cell ${cell} has join vertex ${joinVertex}; segment ${first} has ${firstCount} vertices`);

  const { vertStart, vertices, next, name, lengthKm, outletKm } = network;
  const coords: [number, number][] = [[lng, lat]];
  let lastLng = lng;
  let lastLat = lat;
  const push = (vertex: number): void => {
    const vLng = (vertices[2 * vertex] as number) / 1e5;
    const vLat = (vertices[2 * vertex + 1] as number) / 1e5;
    if (vLng === lastLng && vLat === lastLat) return;
    coords.push([vLng, vLat]);
    lastLng = vLng;
    lastLat = vLat;
  };

  const segments: number[] = [];
  const followedKm = new Map<number, number>();
  let at = first;
  while (at !== -1) {
    // A forest visits each segment at most once; more steps than segments means a cycle.
    if (segments.length >= network.nSeg) throw new TraceError(`next has a cycle: ${segments.length} steps from segment ${first} without reaching an outlet`);
    if (network.dest[at] !== dest) throw new TraceError(`segment ${at} has destination ${network.dest[at]}; lookup cell ${cell} has ${dest}`);
    const start = vertStart[at] as number;
    const end = vertStart[at + 1] as number;
    for (let v = at === first ? start + joinVertex : start + 1; v < end; v += 1) push(v);

    const length = lengthKm[at] as number;
    const below = (length * (firstCount - 1 - joinVertex)) / Math.max(1, firstCount - 1);
    const followed = at === first ? Math.min(below, Math.max(0, distKm - (outletKm[at] as number))) : length;
    const nameIndex = name[at] as number;
    if (nameIndex !== -1) followedKm.set(nameIndex, (followedKm.get(nameIndex) ?? 0) + followed);

    segments.push(at);
    at = next[at] as number;
  }

  const via: number[] = [];
  for (const [nameIndex, km] of followedKm) if (km >= viaMinKm) via.push(nameIndex);
  return { status: "ok", dest, distKm, segments, joinVertex, coords, via };
}
