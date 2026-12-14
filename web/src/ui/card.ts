/** The place card: where a drop that falls at the traced point ends up. */
import { DEST_OTHER, DEST_SINAI } from "../config.ts";
import type { StreamName } from "../data/format.ts";
import type { TraceResult } from "../data/trace.ts";
import { govmapUrl } from "../geo/itm.ts";
import { format, t, type Lang, type StringKey } from "../i18n.ts";
import { byId } from "./dom.ts";
import { swatchColor } from "./legend.ts";

/** Kilometres as the brand book writes them: one decimal below 100, whole numbers from 100. */
export function formatKm(km: number): string {
  return km < 99.95 ? km.toFixed(1) : String(Math.round(km));
}

/** Coordinates for the interface: latitude first, four decimals, hemisphere letters. Input is EPSG:4326 lng, lat. */
export function formatLatLng(lng: number, lat: number): string {
  return `${Math.abs(lat).toFixed(4)}° ${lat < 0 ? "S" : "N"} ${Math.abs(lng).toFixed(4)}° ${lng < 0 ? "W" : "E"}`;
}

/** A name in the interface language, or in the other language when that one is missing. */
export function displayName(name: { he: string | null; en: string | null }, lang: Lang): string | null {
  const [first, second] = lang === "he" ? [name.he, name.en] : [name.en, name.he];
  return first || second || null;
}

/** The stream names a trace follows, for display: in flow order, each once, empty names left out. */
export function viaLabels(names: readonly StreamName[], via: readonly number[], lang: Lang): string[] {
  const labels: string[] = [];
  for (const index of via) {
    const name = names[index];
    if (!name) throw new RangeError(`viaLabels: the network has no name ${index}`);
    const label = displayName(name, lang);
    if (label && !labels.includes(label)) labels.push(label);
  }
  return labels;
}

export interface CardContent {
  /** `null` when the trace threw: the data at the point is inconsistent. */
  result: TraceResult | null;
  /** The traced point, EPSG:4326 degrees. */
  lng: number;
  lat: number;
  /** Locality name when the point came from the search box. */
  place: string | null;
  names: readonly StreamName[];
  lang: Lang;
}

/** Fills and shows the card. Names from data reach the page through `textContent` only. */
export function showCard(content: CardContent): void {
  const { result, lng, lat, place, names, lang } = content;
  const card = byId("card");
  const title = byId("card-title");
  const swatch = byId("card-swatch");
  const note = byId("card-note");
  const distanceRow = byId("card-distance-row");
  const viaRow = byId("card-via-row");
  const link = byId<HTMLAnchorElement>("card-govmap");

  byId("card-coords").textContent = formatLatLng(lng, lat);
  const reached = result !== null && result.status !== "nodata";
  swatch.hidden = !reached;
  distanceRow.hidden = !reached;
  viaRow.hidden = true;
  note.hidden = true;

  if (result === null) {
    title.textContent = t("traceFailed", lang);
    note.textContent = t("traceFailedNote", lang);
    note.hidden = false;
  } else if (result.status === "nodata") {
    title.textContent = t("nodataTitle", lang);
    note.textContent = t("nodataNote", lang);
    note.hidden = false;
  } else {
    const reach = t(`reach${result.dest}` as StringKey, lang);
    title.textContent = place === null ? format(t("dropHere", lang), { reach }) : format(t("dropIn", lang), { place, reach });
    swatch.style.setProperty("--cw-swatch", swatchColor(result.dest));
    byId("card-distance").textContent = `${formatKm(result.distKm)} ${t("km", lang)}`;

    const notes: string[] = [];
    if (result.status === "direct") notes.push(t("directNote", lang));
    if (result.dest === DEST_SINAI) notes.push(t("sinaiNote", lang));
    if (result.dest === DEST_OTHER) notes.push(t("otherNote", lang));
    note.textContent = notes.join(" ");
    note.hidden = notes.length === 0;

    const labels = result.status === "ok" ? viaLabels(names, result.via, lang) : [];
    if (labels.length > 0) {
      const list = byId("card-via");
      list.replaceChildren();
      labels.forEach((label, i) => {
        // The arrow points the way the text runs, so it always reads "then".
        if (i > 0) list.append(lang === "he" ? " ← " : " → ");
        const item = document.createElement("bdi");
        item.textContent = label;
        list.append(item);
      });
      viaRow.hidden = false;
    }
  }

  // govmap reads `c=` as ITM only inside its own extent. The camera can leave that extent (sea,
  // Sinai, Jordan), and a point there still gets its card, without the link.
  let href: string | null = null;
  try {
    href = govmapUrl(lng, lat);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  link.hidden = href === null;
  if (href === null) link.removeAttribute("href");
  else link.href = href;
  card.hidden = false;
}

export function hideCard(): void {
  byId("card").hidden = true;
}
