/**
 * What the map draws from the dataset: GeoJSON built from the decoded network (the same arrays
 * the trace reads), the stream width and zoom rules, and the trail. Every array is `[lng, lat]`.
 */
import type { ExpressionSpecification, GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import { TRAIL_MS } from "../config.ts";
import type { Network } from "../data/format.ts";
import type { Locality } from "../data/load.ts";
import type { Lang } from "../i18n.ts";

export const SOURCE = {
  demTerrain: "dem-terrain",
  demShade: "dem-shade",
  water: "water",
  area: "area",
  basins: "basins",
  streams: "streams",
  streamNames: "stream-names",
  localities: "localities",
  trailStream: "trail-stream",
  trailOverland: "trail-overland",
  trailPoint: "trail-point",
} as const;

export const LAYER = {
  background: "background",
  hillshade: "hillshade",
  water: "water",
  areaOutline: "area-outline",
  townDot: "town-dot",
  villageDot: "village-dot",
  basinFill: "basin-fill",
  basinOutline: "basin-outline",
  streamCasing: "stream-casing",
  streamGlow: "stream-glow",
  streamLine: "stream-line",
  streamCore: "stream-core",
  streamLabel: "stream-label",
  villageLabel: "village-label",
  townLabel: "town-label",
  cityLabel: "city-label",
  trailOverlandCasing: "trail-overland-casing",
  trailOverland: "trail-overland",
  trailCasing: "trail-casing",
  trailLine: "trail-line",
  trailPoint: "trail-point",
} as const;

export const BASIN_LAYERS = [LAYER.basinFill, LAYER.basinOutline] as const;

type Position = [number, number];

export interface Feature<G, P> {
  type: "Feature";
  id?: number;
  geometry: G;
  properties: P;
}

export interface Collection<G, P> {
  type: "FeatureCollection";
  features: Feature<G, P>[];
}

export interface LineGeometry {
  type: "LineString";
  coordinates: Position[];
}

export interface PointGeometry {
  type: "Point";
  coordinates: Position;
}

export interface StreamProperties {
  dest: number;
  uparea_km2: number;
  strahler: number;
  /** Index into the names block, -1 for none. */
  name: number;
  name_he?: string;
  name_en?: string;
}

/** The network as GeoJSON LineStrings, EPSG:4326. Feature id is the segment index. */
export function streamsGeoJson(network: Network): Collection<LineGeometry, StreamProperties> {
  const features: Feature<LineGeometry, StreamProperties>[] = [];
  const { vertStart, vertices } = network;
  for (let i = 0; i < network.nSeg; i += 1) {
    const coordinates: Position[] = [];
    for (let v = vertStart[i] as number; v < (vertStart[i + 1] as number); v += 1) {
      coordinates.push([(vertices[2 * v] as number) / 1e5, (vertices[2 * v + 1] as number) / 1e5]);
    }
    const nameIndex = network.name[i] as number;
    const properties: StreamProperties = {
      dest: network.dest[i] as number,
      uparea_km2: network.upareaKm2[i] as number,
      strahler: network.strahler[i] as number,
      name: nameIndex,
    };
    const name = nameIndex === -1 ? undefined : network.names[nameIndex];
    if (name?.he) properties.name_he = name.he;
    if (name?.en) properties.name_en = name.en;
    features.push({ type: "Feature", id: i, geometry: { type: "LineString", coordinates }, properties });
  }
  return { type: "FeatureCollection", features };
}

export interface StreamNameProperties {
  name_he?: string;
  name_en?: string;
  /** Upstream area at the downstream end of the run, km². */
  uparea_km2: number;
}

/**
 * Lines for stream labels: consecutive segments that share a name, joined into one LineString
 * (EPSG:4326). A label needs a line longer than its text, and one segment between two
 * confluences is rarely that. Every named segment is in exactly one line.
 */
export function streamNamesGeoJson(network: Network): Collection<LineGeometry, StreamNameProperties> {
  const { nSeg, next, name, vertStart, vertices, upareaKm2 } = network;
  // A segment continues a run when a segment with the same name flows into it.
  const continues = new Uint8Array(nSeg);
  for (let i = 0; i < nSeg; i += 1) {
    const down = next[i] as number;
    if (down !== -1 && name[i] !== -1 && name[down] === name[i]) continues[down] = 1;
  }
  const taken = new Uint8Array(nSeg);
  const features: Feature<LineGeometry, StreamNameProperties>[] = [];
  for (let head = 0; head < nSeg; head += 1) {
    const nameIndex = name[head] as number;
    if (nameIndex === -1 || continues[head] === 1) continue;
    const coordinates: Position[] = [];
    let at = head;
    let last = head;
    // Two same-named branches meet at a confluence: the first run to arrive takes the stem.
    while (at !== -1 && name[at] === nameIndex && taken[at] === 0) {
      taken[at] = 1;
      const start = vertStart[at] as number;
      for (let v = at === head ? start : start + 1; v < (vertStart[at + 1] as number); v += 1) {
        coordinates.push([(vertices[2 * v] as number) / 1e5, (vertices[2 * v + 1] as number) / 1e5]);
      }
      last = at;
      at = next[at] as number;
    }
    const properties: StreamNameProperties = { uparea_km2: upareaKm2[last] as number };
    const names = network.names[nameIndex];
    if (names?.he) properties.name_he = names.he;
    if (names?.en) properties.name_en = names.en;
    features.push({ type: "Feature", geometry: { type: "LineString", coordinates }, properties });
  }
  return { type: "FeatureCollection", features };
}

/** Localities as points, EPSG:4326, labelled in the interface language with the other as fallback. */
export function localitiesGeoJson(localities: readonly Locality[], lang: Lang): Collection<PointGeometry, { label: string; kind: Locality["kind"] }> {
  return {
    type: "FeatureCollection",
    features: localities.map((place) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [place.lng, place.lat] },
      properties: { label: (lang === "he" ? place.he || place.en : place.en || place.he) ?? "", kind: place.kind },
    })),
  };
}

/**
 * Smallest upstream area (km²) drawn from each zoom up: `[zoom, km²]`, ascending. The national
 * view shows the main streams only; everything in the file is drawn from zoom 11.
 */
export const MIN_UPAREA_BY_ZOOM: [number, number][] = [
  [0, 150],
  [7, 60],
  [8, 25],
  [9, 10],
  [10, 4],
  [11, 0],
];

export function minUpareaAtZoom(zoom: number): number {
  let km2 = (MIN_UPAREA_BY_ZOOM[0] as [number, number])[1];
  for (const [fromZoom, value] of MIN_UPAREA_BY_ZOOM) if (zoom >= fromZoom) km2 = value;
  return km2;
}

/** `scale` multiplies the thresholds: labels use a higher bar than lines. */
export function minUpareaExpression(scale = 1): ExpressionSpecification {
  const [first, ...rest] = MIN_UPAREA_BY_ZOOM as [[number, number], ...[number, number][]];
  return ["step", ["zoom"], first[1] * scale, ...rest.flatMap(([zoom, km2]) => [zoom, km2 * scale])] as ExpressionSpecification;
}

/** Line width at 1 km² and the width added per tenfold of upstream area, in px before the zoom factor. */
const WIDTH_BASE = 0.6;
const WIDTH_PER_DECADE = 1.1;
/** Zoom factor on the width: `[zoom, factor]`, linear between, clamped outside. */
const WIDTH_ZOOM: [number, number][] = [
  [6, 0.45],
  [10, 0.8],
  [14, 1.4],
];

/** Stream line width in px: linear in log10 of upstream area, times a factor that grows with zoom. */
export function streamWidthPx(upareaKm2: number, zoom: number): number {
  const base = WIDTH_BASE + WIDTH_PER_DECADE * Math.log10(Math.max(upareaKm2, 1));
  const [low, mid, high] = WIDTH_ZOOM as [[number, number], [number, number], [number, number]];
  if (zoom <= low[0]) return base * low[1];
  if (zoom >= high[0]) return base * high[1];
  const [a, b] = zoom < mid[0] ? [low, mid] : [mid, high];
  return base * (a[1] + ((b[1] - a[1]) * (zoom - a[0])) / (b[0] - a[0]));
}

/** The same rule as `streamWidthPx`, as a style expression: `scale` times the width, plus `extra` px (a casing). */
export function streamWidthExpression(extra = 0, scale = 1): ExpressionSpecification {
  const base = ["+", WIDTH_BASE, ["*", WIDTH_PER_DECADE, ["log10", ["max", ["get", "uparea_km2"], 1]]]];
  return ["interpolate", ["linear"], ["zoom"], ...WIDTH_ZOOM.flatMap(([zoom, factor]) => [zoom, ["+", extra, ["*", factor * scale, base]]])] as ExpressionSpecification;
}

/** A value that runs linearly in log10 of upstream area from `low` at `fromKm2` to `high` at `toKm2`, clamped outside. */
export function byUpareaExpression(fromKm2: number, low: number, toKm2: number, high: number): ExpressionSpecification {
  return ["interpolate", ["linear"], ["log10", ["max", ["get", "uparea_km2"], 1]], Math.log10(fromKm2), low, Math.log10(toKm2), high] as ExpressionSpecification;
}

export interface TrailData {
  point: Collection<PointGeometry, Record<string, never>>;
  overland: Collection<LineGeometry, Record<string, never>>;
  stream: Collection<LineGeometry, Record<string, never>>;
}

const collection = <G>(geometries: G[]): Collection<G, Record<string, never>> => ({
  type: "FeatureCollection",
  features: geometries.map((geometry) => ({ type: "Feature", geometry, properties: {} })),
});

/**
 * A trace's coordinates as the three things the trail draws: the start point, the straight
 * overland leg to the join vertex, and the stream leg from the join vertex to the outlet.
 */
export function trailGeoJson(coords: readonly Position[]): TrailData {
  const [start, join] = coords;
  if (!start) throw new RangeError("trailGeoJson: the trace is empty");
  return {
    point: collection<PointGeometry>([{ type: "Point", coordinates: start }]),
    overland: collection<LineGeometry>(join ? [{ type: "LineString", coordinates: [start, join] }] : []),
    stream: collection<LineGeometry>(coords.length > 2 ? [{ type: "LineString", coordinates: coords.slice(1) }] : []),
  };
}

/** `line-gradient` that shows the line in `color` up to `progress` (0 to 1) of its length. */
export function trailGradient(color: string, progress: number): ExpressionSpecification {
  // A step needs a stop above its input's minimum, so progress 0 is drawn as a thousandth.
  const stop = Math.min(1, Math.max(0.001, progress));
  return ["step", ["line-progress"], color, stop, stop >= 1 ? color : "transparent"] as ExpressionSpecification;
}

const EMPTY: Collection<never, Record<string, never>> = { type: "FeatureCollection", features: [] };

/** Draws one trail at a time and animates its stream leg, unless motion is reduced. */
export class Trail {
  private frame = 0;
  /** 0 to 1 while the stream leg is being drawn, 1 when the whole trail is shown, -1 when there is none. */
  progress = -1;

  constructor(
    private readonly map: MapLibreMap,
    private readonly colors: { line: string; casing: string },
    private readonly reducedMotion: boolean,
  ) {}

  private source(id: string): GeoJSONSource {
    const source = this.map.getSource<GeoJSONSource>(id);
    if (!source) throw new Error(`the style has no source "${id}"`);
    return source;
  }

  private paint(progress: number): void {
    this.progress = progress;
    this.map.setPaintProperty(LAYER.trailLine, "line-gradient", trailGradient(this.colors.line, progress));
    this.map.setPaintProperty(LAYER.trailCasing, "line-gradient", trailGradient(this.colors.casing, progress));
  }

  /** Shows the trail of a trace. `coords` are EPSG:4326 `[lng, lat]`, the query point first. */
  show(coords: readonly Position[]): void {
    cancelAnimationFrame(this.frame);
    const data = trailGeoJson(coords);
    this.source(SOURCE.trailPoint).setData(data.point);
    this.source(SOURCE.trailOverland).setData(data.overland);
    this.source(SOURCE.trailStream).setData(data.stream);
    if (this.reducedMotion || data.stream.features.length === 0) {
      this.paint(1);
      return;
    }
    this.paint(0);
    const started = performance.now();
    const step = (now: number): void => {
      const progress = Math.min(1, (now - started) / TRAIL_MS);
      this.paint(progress);
      if (progress < 1) this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  clear(): void {
    cancelAnimationFrame(this.frame);
    this.progress = -1;
    for (const id of [SOURCE.trailPoint, SOURCE.trailOverland, SOURCE.trailStream]) this.source(id).setData(EMPTY);
  }
}
