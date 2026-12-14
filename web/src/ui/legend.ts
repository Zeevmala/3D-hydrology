/** The legend: destinations with their shares of the shares area, and the stream-width key. */
import { DEST_CODES, DEST_OTHER, type DestCode } from "../config.ts";
import type { Manifest } from "../data/load.ts";
import { t, type Lang, type StringKey } from "../i18n.ts";
import { streamWidthPx } from "../map/layers.ts";
import { byId } from "./dom.ts";

export interface ShareRow {
  dest: DestCode;
  /** Fraction of the shares area, 0 to 1. */
  fraction: number;
}

/** One row per destination in code order. A code the manifest has that is not a destination is an error. */
export function shareRows(manifest: Manifest): ShareRow[] {
  for (const code of Object.keys(manifest.shares.by_dest)) {
    if (!DEST_CODES.some((dest) => String(dest) === code)) throw new RangeError(`manifest.json: shares.by_dest has destination ${code}; destinations are 1 to 5`);
  }
  return DEST_CODES.map((dest) => ({ dest, fraction: manifest.shares.by_dest[String(dest)] ?? 0 }));
}

export function formatPercent(fraction: number): string {
  return `${(fraction * 100).toFixed(1)}%`;
}

/** The token that colours a destination: the categorical palette in order, and the other colour for 5. */
export function swatchColor(dest: number): string {
  return dest === DEST_OTHER ? "var(--cw-data-cat-other)" : `var(--cw-data-cat-${dest})`;
}

/** Upstream areas shown in the width key, km². */
const WIDTH_KEY_KM2 = [10, 100, 1000];
/** The zoom whose line widths the key shows. */
const WIDTH_KEY_ZOOM = 10;

/**
 * Fills the legend. `onMap` holds the destinations that have a stream on the map; a destination
 * with neither a share nor a stream is not listed.
 */
export function renderLegend(manifest: Manifest, onMap: ReadonlySet<number>, lang: Lang): void {
  const shares = byId("legend-shares");
  shares.replaceChildren();
  for (const { dest, fraction } of shareRows(manifest)) {
    if (fraction === 0 && !onMap.has(dest)) continue;
    const item = document.createElement("li");
    item.className = "cw-legend__item hy-share";
    const swatch = document.createElement("span");
    swatch.className = "cw-legend__swatch";
    swatch.style.setProperty("--cw-swatch", swatchColor(dest));
    const name = document.createElement("span");
    name.className = "hy-share__name";
    name.textContent = t(`dest${dest}` as StringKey, lang);
    const value = document.createElement("bdi");
    value.className = "cw-data hy-share__value";
    value.textContent = formatPercent(fraction);
    const bar = document.createElement("span");
    bar.className = "hy-share__bar";
    const fill = document.createElement("span");
    fill.style.setProperty("--cw-swatch", swatchColor(dest));
    fill.style.inlineSize = `${(fraction * 100).toFixed(2)}%`;
    bar.append(fill);
    item.append(swatch, name, value, bar);
    shares.append(item);
  }

  byId("legend-area").textContent = `${Math.round(manifest.shares.area_km2).toLocaleString("en-US")} ${t("km2", lang)}`;

  const widths = byId("legend-widths");
  widths.replaceChildren();
  for (const km2 of WIDTH_KEY_KM2) {
    const item = document.createElement("li");
    item.className = "cw-legend__item";
    const line = document.createElement("span");
    line.className = "hy-width";
    line.style.blockSize = `${streamWidthPx(km2, WIDTH_KEY_ZOOM).toFixed(2)}px`;
    const value = document.createElement("bdi");
    value.className = "cw-data";
    value.textContent = `${km2.toLocaleString("en-US")} ${t("km2", lang)}`;
    item.append(line, value);
    widths.append(item);
  }
}
