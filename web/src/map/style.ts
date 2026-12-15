/**
 * The map style, built here from Cartowolf recipes and the dataset. No external style JSON,
 * no glyph server and no third-party basemap: the ground is the DEM (hillshade and sky), our
 * water polygons, our streams and our own labels.
 */
import type { ExpressionSpecification, StyleSpecification } from "maplibre-gl";
import { DEM_MESH_MAXZOOM, DEM_SHADE_MAXZOOM, GLOW, RELIEF_EXAGGERATION } from "../config.ts";
import type { Dataset } from "../data/load.ts";
import { cartowolf, fontFaces, withSlots, type Recipes } from "../design/maplibre.mjs";
import tokens from "../design/tokens.json";
import type { Lang } from "../i18n.ts";
import { LAYER, SOURCE, byUpareaExpression, localitiesGeoJson, minUpareaExpression, streamNamesGeoJson, streamWidthExpression, streamsGeoJson } from "./layers.ts";
import { DEM_PROTOCOL } from "./terrain.ts";

export interface StyleOptions {
  lang: Lang;
  /** URL of the folder with the bundled IBM Plex files, ending in a slash. */
  fontsBase: string;
  exaggeration: number;
  /** `null` draws the ground only, for when the data did not load. */
  dataset: Dataset | null;
}

interface AnyLayer {
  id: string;
  type: string;
  [key: string]: unknown;
}

/** The recipes for this map: dark interface, dark map; muted because data is drawn on it. */
export const cw: Recipes = cartowolf("dark", "muted");

/** Destinations 1 to 4 take the categorical palette in order; anything else (5) takes the other colour. */
const DEST_COLOR = cw.categories(["get", "dest"], [1, 2, 3, 4]);

/** The light end of the hydro ramp: the core of the large streams. */
const PALE = cw.values.ramps["seq-hydro"]?.["3"]?.[2] as string;

const EMPTY = { type: "FeatureCollection" as const, features: [] };

/** Zoom from which a locality's label and dot are drawn, by kind. */
const LOCALITY_MINZOOM = { city: 0, town: 9, village: 11 } as const;

function insertBefore(layers: AnyLayer[], slot: string, added: AnyLayer[]): AnyLayer[] {
  const at = layers.findIndex((layer) => layer.id === slot);
  if (at === -1) throw new Error(`the style has no slot "${slot}"`);
  return [...layers.slice(0, at), ...added, ...layers.slice(at)];
}

function labelLayers(lang: Lang): AnyLayer[] {
  const streamName: ExpressionSpecification = lang === "he" ? ["coalesce", ["get", "name_he"], ["get", "name_en"]] : ["coalesce", ["get", "name_en"], ["get", "name_he"]];
  const water = cw.label("water");
  const locality = (id: string, kind: "city" | "town" | "village"): AnyLayer => {
    const recipe = cw.label(kind === "village" ? "poi" : kind);
    return {
      id,
      type: "symbol",
      source: SOURCE.localities,
      minzoom: LOCALITY_MINZOOM[kind],
      filter: ["==", ["get", "kind"], kind],
      layout: { ...recipe.layout, "text-field": ["get", "label"] },
      paint: recipe.paint,
    };
  };
  return [
    {
      id: LAYER.streamLabel,
      type: "symbol",
      source: SOURCE.streamNames,
      minzoom: 8,
      filter: ["all", ["any", ["has", "name_he"], ["has", "name_en"]], [">=", ["get", "uparea_km2"], minUpareaExpression(2)]],
      layout: { ...water.layout, "text-field": streamName, "symbol-placement": "line", "symbol-spacing": 320, "text-max-angle": 40, "symbol-sort-key": ["-", ["get", "uparea_km2"]] },
      // The recipe's water text and halo are for names set on water. These sit on tinted land,
      // where the water text colour is too close to the basin colours to read.
      paint: { ...water.paint, "text-color": cw.values.color.label, "text-halo-color": cw.values.color.labelHalo },
    },
    locality(LAYER.villageLabel, "village"),
    locality(LAYER.townLabel, "town"),
    locality(LAYER.cityLabel, "city"),
  ];
}

/** Builds the whole style. Data sources hold inline GeoJSON in EPSG:4326, `[lng, lat]`. */
export function buildStyle(options: StyleOptions): StyleSpecification {
  const { lang, fontsBase, exaggeration, dataset } = options;
  const { color, stroke } = cw.values;
  const dem = (maxzoom: number) => ({
    type: "raster-dem" as const,
    tiles: [`${DEM_PROTOCOL}://{z}/{x}/{y}`],
    encoding: "terrarium" as const,
    tileSize: 256,
    maxzoom,
  });

  const basins = cw.area(DEST_COLOR);
  const relief = cw.hillshade();
  const localityDot = (id: string, kind: "town" | "village"): AnyLayer => ({
    id,
    type: "circle",
    source: SOURCE.localities,
    minzoom: LOCALITY_MINZOOM[kind],
    filter: ["==", ["get", "kind"], kind],
    paint: { "circle-radius": 2, "circle-color": color.poi, "circle-stroke-color": color.labelHalo, "circle-stroke-width": stroke.hairline },
  });
  // Order: the basin tint, then the relief shading it, then water. A tint over the hillshade
  // flattens the terrain, and a basin polygon over its own sea hides the water.
  const ground: AnyLayer[] = [
    { id: LAYER.background, type: "background", paint: { "background-color": color.land } },
    { id: LAYER.basinFill, type: "fill", source: SOURCE.basins, paint: { ...basins.fill.paint, "fill-opacity": GLOW.basinTint } },
    { id: LAYER.hillshade, type: "hillshade", source: SOURCE.demShade, paint: { ...relief.paint, "hillshade-exaggeration": RELIEF_EXAGGERATION } },
    { id: LAYER.water, type: "fill", source: SOURCE.water, paint: { "fill-color": color.water } },
    {
      id: LAYER.areaOutline,
      type: "line",
      source: SOURCE.area,
      layout: { "line-join": "round" },
      paint: { "line-color": tokens.dark["cw-map-muted-boundary"], "line-width": stroke.hairline * 1.5, "line-dasharray": [3, 2] },
    },
    localityDot(LAYER.villageDot, "village"),
    localityDot(LAYER.townDot, "town"),
    ...labelLayers(lang),
  ];

  const streams = cw.line(DEST_COLOR);
  const streamFilter = [">=", ["get", "uparea_km2"], minUpareaExpression()];
  const selection = cw.selection();
  const round = { "line-cap": "round", "line-join": "round" };
  const trailWidth = selection.paint["line-width"] as number;
  const casingWidth = trailWidth + 2 * stroke.casing;

  let layers = withSlots(ground) as AnyLayer[];
  layers = insertBefore(layers, cw.slot.bottom, [
    { id: LAYER.basinOutline, type: "line", source: SOURCE.basins, layout: basins.outline.layout, paint: { ...basins.outline.paint, "line-opacity": GLOW.basinOutline } },
  ]);
  layers = insertBefore(layers, cw.slot.middle, [
    { id: LAYER.streamCasing, type: "line", source: SOURCE.streams, filter: streamFilter, layout: streams.casing.layout, paint: { ...streams.casing.paint, "line-width": streamWidthExpression(stroke.casing) } },
    {
      id: LAYER.streamGlow,
      type: "line",
      source: SOURCE.streams,
      filter: streamFilter,
      layout: streams.line.layout,
      paint: {
        "line-color": DEST_COLOR,
        "line-width": streamWidthExpression(0, GLOW.widthScale),
        "line-blur": streamWidthExpression(0, GLOW.blurScale),
        "line-opacity": byUpareaExpression(1, GLOW.opacity[0], 10_000, GLOW.opacity[1]),
      },
    },
    {
      id: LAYER.streamLine,
      type: "line",
      source: SOURCE.streams,
      filter: streamFilter,
      layout: streams.line.layout,
      paint: { ...streams.line.paint, "line-width": streamWidthExpression(), "line-opacity": byUpareaExpression(1, GLOW.lineOpacity[0], 1000, GLOW.lineOpacity[1]) },
    },
    {
      id: LAYER.streamCore,
      type: "line",
      source: SOURCE.streams,
      filter: ["all", streamFilter, [">=", ["get", "uparea_km2"], GLOW.coreFromKm2]],
      layout: streams.line.layout,
      paint: {
        "line-color": PALE,
        "line-width": streamWidthExpression(0, GLOW.coreWidthScale),
        "line-opacity": byUpareaExpression(GLOW.coreFromKm2, GLOW.coreOpacity[0], 10_000, GLOW.coreOpacity[1]),
      },
    },
  ]);
  layers = insertBefore(layers, cw.slot.top, [
    { id: LAYER.trailOverlandCasing, type: "line", source: SOURCE.trailOverland, layout: round, paint: { "line-color": color.casing, "line-width": casingWidth } },
    { id: LAYER.trailOverland, type: "line", source: SOURCE.trailOverland, layout: { "line-join": "round" }, paint: { "line-color": color.selection, "line-width": trailWidth, "line-dasharray": [1.5, 1.5] } },
    // The gradients are replaced while the trail is drawn (Trail.show); these are the resting state.
    { id: LAYER.trailCasing, type: "line", source: SOURCE.trailStream, layout: round, paint: { "line-width": casingWidth, "line-gradient": ["step", ["line-progress"], color.casing, 1, color.casing] } },
    { id: LAYER.trailLine, type: "line", source: SOURCE.trailStream, layout: round, paint: { "line-width": trailWidth, "line-gradient": ["step", ["line-progress"], color.selection, 1, color.selection] } },
    { id: LAYER.trailPoint, type: "circle", source: SOURCE.trailPoint, ...cw.point(color.selection) },
  ]);

  return {
    version: 8,
    name: "3D-hydrology",
    "font-faces": fontFaces(fontsBase),
    sources: {
      // Two DEM sources: one shared source would tie the hillshade's resolution to the coarser terrain mesh.
      [SOURCE.demTerrain]: dem(DEM_MESH_MAXZOOM),
      [SOURCE.demShade]: dem(DEM_SHADE_MAXZOOM),
      [SOURCE.water]: { type: "geojson", data: dataset?.water ?? EMPTY },
      [SOURCE.area]: { type: "geojson", data: dataset?.area ?? EMPTY },
      [SOURCE.basins]: { type: "geojson", data: dataset?.basins ?? EMPTY },
      [SOURCE.streams]: { type: "geojson", data: dataset ? streamsGeoJson(dataset.network) : EMPTY, tolerance: 0.2 },
      // Label lines are simplified hard (tile pixels, by the renderer): cell-by-cell flow paths zigzag,
      // and text cannot follow a zigzag. The drawn streams keep their geometry.
      [SOURCE.streamNames]: { type: "geojson", data: dataset ? streamNamesGeoJson(dataset.network) : EMPTY, tolerance: 4 },
      [SOURCE.localities]: { type: "geojson", data: dataset ? localitiesGeoJson(dataset.localities, lang) : EMPTY },
      [SOURCE.trailStream]: { type: "geojson", data: EMPTY, lineMetrics: true },
      [SOURCE.trailOverland]: { type: "geojson", data: EMPTY },
      [SOURCE.trailPoint]: { type: "geojson", data: EMPTY },
    },
    terrain: { source: SOURCE.demTerrain, exaggeration },
    sky: {
      "sky-color": color.water,
      "horizon-color": color.land,
      "fog-color": color.land,
      "sky-horizon-blend": 0.6,
      "horizon-fog-blend": 0.6,
      "fog-ground-blend": 0.5,
      "atmosphere-blend": 0,
    },
    layers,
  } as unknown as StyleSpecification;
}
