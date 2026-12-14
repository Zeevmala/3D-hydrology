/**
 * Terrain tiles with the sea floor flattened. The Terrarium tiles carry bathymetry, so with a
 * terrain mesh the Mediterranean and the Gulf of Aqaba would render as basins. Elevation alone
 * cannot tell sea floor from the Jordan rift, which is below sea level on land, so the mask is
 * geographic.
 */
import type { AddProtocolAction } from "maplibre-gl";
import { TERRAIN_TILES } from "../config.ts";

export const DEM_PROTOCOL = "hydrodem";

/**
 * True where a negative elevation is sea floor (EPSG:4326 degrees). The rule, for the map's
 * extent (lng 31.5 to 39, lat 27.5 to 35.5):
 *
 * - North of 33.0° N nothing on land is below sea level: the Jordan drops below 0 m only south
 *   of the Bnot Ya'akov bridge (33.01° N). Everything negative there is the Mediterranean.
 * - South of 29.6° N the same holds: the Gulf of Aqaba's head is at 29.55° N and the southern
 *   Arava north of it is above sea level.
 * - Between 32.3° N and 33.0° N the coast lies west of 35.15° E (Haifa bay reaches 35.08° E at
 *   Acre) and the land below sea level lies east of it (the Harod valley from about 35.33° E,
 *   the Kinneret, the Beit She'an and Jordan valleys).
 * - Between 29.6° N and 32.3° N the coast lies west of 34.95° E (34.87° E at 32.3° N, further
 *   west to the south) and the land below sea level lies east of it: the Dead Sea, the Jordan
 *   valley, and the northern Arava, where Ein Yahav is at 35.18° E.
 */
export function isOpenSea(lng: number, lat: number): boolean {
  if (lat >= 33.0 || lat < 29.6) return true;
  return lng < (lat >= 32.3 ? 35.15 : 34.95);
}

/** Longitude (EPSG:4326) of the centre of pixel column `col` of an EPSG:3857 XYZ tile. */
export function tilePixelLng(z: number, x: number, col: number, size: number): number {
  return ((x + (col + 0.5) / size) / 2 ** z) * 360 - 180;
}

/** Latitude (EPSG:4326) of the centre of pixel row `row` of an EPSG:3857 XYZ tile. */
export function tilePixelLat(z: number, y: number, row: number, size: number): number {
  return (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + (row + 0.5) / size)) / 2 ** z))) * 180) / Math.PI;
}

/**
 * Sets every pixel that is below 0 m and in open sea to 0 m, in place. `pixels` is RGBA,
 * `size` × `size`, Terrarium-encoded: elevation = R × 256 + G + B / 256 − 32768, so R < 128
 * means below sea level and (128, 0, 0) is 0 m.
 * @returns the number of pixels changed
 */
export function flattenOpenSea(pixels: Uint8ClampedArray, size: number, z: number, x: number, y: number): number {
  if (pixels.length !== size * size * 4) throw new RangeError(`flattenOpenSea: ${pixels.length} bytes is not a ${size} × ${size} RGBA tile`);
  const lngs = new Float64Array(size);
  for (let col = 0; col < size; col += 1) lngs[col] = tilePixelLng(z, x, col, size);
  let changed = 0;
  for (let row = 0; row < size; row += 1) {
    const lat = tilePixelLat(z, y, row, size);
    for (let col = 0; col < size; col += 1) {
      const i = (row * size + col) * 4;
      if ((pixels[i] as number) >= 128 || !isOpenSea(lngs[col] as number, lat)) continue;
      pixels[i] = 128;
      pixels[i + 1] = 0;
      pixels[i + 2] = 0;
      changed += 1;
    }
  }
  return changed;
}

/** Reads `hydrodem://{z}/{x}/{y}`. */
export function parseDemUrl(url: string): { z: number; x: number; y: number } {
  const match = /^hydrodem:\/\/(\d+)\/(\d+)\/(\d+)$/.exec(url);
  const [z, x, y] = match ? [Number(match[1]), Number(match[2]), Number(match[3])] : [-1, -1, -1];
  if (!match || z > 24 || x >= 2 ** z || y >= 2 ** z) throw new RangeError(`"${url}" is not ${DEM_PROTOCOL}://{z}/{x}/{y}`);
  return { z, x, y };
}

/**
 * Whether to tell the reader that terrain is missing. It reports the state, not the first event:
 * the warning is for a map with no terrain at all, and goes away when a tile arrives.
 */
export class TerrainStatus {
  private loaded = false;
  private warned = false;

  /** A terrain tile failed: `warn` the first time while none has loaded. */
  tileFailed(): "warn" | "none" {
    if (this.loaded || this.warned) return "none";
    this.warned = true;
    return "warn";
  }

  /** A terrain tile loaded: `clear` when the warning is showing. */
  tileLoaded(): "clear" | "none" {
    const showing = this.warned && !this.loaded;
    this.loaded = true;
    return showing ? "clear" : "none";
  }
}

/** Whether a map error is about terrain: it names a DEM source, or it is this module's tile loader speaking. */
export function isTerrainError(sourceId: string | undefined, message: string, demSources: readonly string[]): boolean {
  return (sourceId !== undefined && demSources.includes(sourceId)) || message.startsWith("terrain tile ");
}

async function fetchTile(z: number, x: number, y: number, signal: AbortSignal): Promise<Response> {
  try {
    return await fetch(`${TERRAIN_TILES}/${z}/${x}/${y}.png`, { signal });
  } catch (error) {
    // An aborted request is the map dropping a tile it no longer needs, not a failure.
    if (signal.aborted) throw error;
    throw new Error(`terrain tile ${z}/${x}/${y}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function loadFlattenedTile(z: number, x: number, y: number, signal: AbortSignal): Promise<ImageBitmap> {
  const response = await fetchTile(z, x, y, signal);
  if (!response.ok) throw new Error(`terrain tile ${z}/${x}/${y}: HTTP ${response.status}`);
  const bitmap = await createImageBitmap(await response.blob());
  const size = bitmap.width;
  const canvas = new OffscreenCanvas(size, size);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("terrain tile: no 2D canvas context");
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const image = context.getImageData(0, 0, size, size);
  if (flattenOpenSea(image.data, size, z, x, y) === 0) return createImageBitmap(canvas);
  return createImageBitmap(image);
}

/**
 * Registers `hydrodem://{z}/{x}/{y}` with the map library. `addProtocol` is passed in so this
 * module has no run-time import of the renderer and its pure parts load in a test.
 */
export function registerDemProtocol(addProtocol: (protocol: string, load: AddProtocolAction) => void): void {
  addProtocol(DEM_PROTOCOL, async (params, abortController) => {
    const { z, x, y } = parseDemUrl(params.url);
    return { data: await loadFlattenedTile(z, x, y, abortController.signal) };
  });
}
