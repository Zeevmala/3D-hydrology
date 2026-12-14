/** Constants of the web app. Coordinates are EPSG:4326, `[lng, lat]`. */

/** Mapzen terrain tiles on AWS: Terrarium encoding, 256 px, keyless, CORS `*`. SRTM over the domain. */
export const TERRAIN_TILES = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium";
export const DEM_MESH_MAXZOOM = 12;
export const DEM_SHADE_MAXZOOM = 13;

/** Hillshade strength, 0 to 1. Above the token default of 0.2: here the relief is the subject and it is drawn over the basin tint. */
export const RELIEF_EXAGGERATION = 0.55;

export const EXAGGERATION = { initial: 1.5, min: 1, max: 3, step: 0.1 } as const;

export const CAMERA = { center: [34.97, 31.21] as [number, number], zoom: 8.2, pitch: 64, bearing: 0 } as const;
export const MAX_PITCH = 80;
export const MIN_ZOOM = 6;
export const MAX_ZOOM = 15;
/** The camera stays near the domain (lng 34.0 to 36.6, lat 29.3 to 33.7). */
export const MAX_BOUNDS: [[number, number], [number, number]] = [
  [31.5, 27.5],
  [39.0, 35.5],
];
/** Zoom a search result opens at. */
export const SEARCH_ZOOM = 11.5;

export const DEST_CODES = [1, 2, 3, 4, 5] as const;
export type DestCode = (typeof DEST_CODES)[number];
/** Destination code of streams that leave the grid elsewhere: drawn in the palette's other colour. */
export const DEST_OTHER: DestCode = 5;
export const DEST_SINAI: DestCode = 4;

/** Trail animation: milliseconds for the whole stream leg. */
export const TRAIL_MS = 1800;

export const GOVMAP = {
  url: "https://www.govmap.gov.il/",
  /** Layer 53, `נחלים` (streams), Survey of Israel. */
  layer: 53,
  /** URL `z`; govmap adds 7 to get its map level, so 6 is level 13. */
  z: 6,
  /** The extent govmap's client uses to recognise ITM coordinates, EPSG:2039 metres. */
  itmExtent: { minX: 46123.43, maxX: 358613.8, minY: 323415.73, maxY: 853610.32 },
} as const;
