/** Map controls, the exaggeration slider, the language switch and the "about the data" dialog. */
import type { Map as MapLibreMap } from "maplibre-gl";
import { EXAGGERATION } from "../config.ts";
import type { Manifest } from "../data/load.ts";
import { format, t, type Lang } from "../i18n.ts";
import { BASIN_LAYERS, SOURCE } from "../map/layers.ts";
import { byId } from "./dom.ts";

export interface ControlOptions {
  lang: Lang;
  reducedMotion: boolean;
  /** Returns the camera to its opening view. */
  resetView: () => void;
}

function setPressed(button: HTMLElement, pressed: boolean): void {
  button.setAttribute("aria-pressed", String(pressed));
}

/** Shows or hides the legend and keeps its toggle button in step. */
export function setLegendVisible(visible: boolean): void {
  byId("legend").hidden = !visible;
  setPressed(byId("toggle-legend"), visible);
}

/** The page URL in the other language, with the current camera hash and other parameters kept. */
export function otherLanguageUrl(href: string, lang: Lang): string {
  const url = new URL(href);
  if (lang === "he") url.searchParams.set("lang", "en");
  else url.searchParams.delete("lang");
  return url.href;
}

/**
 * Publishes the block size of the title and search box as `--hy-top-block`, so that on a narrow
 * screen the map controls start below them whatever the text size and the pointer type.
 */
function trackTopBar(): void {
  const top = byId("top");
  const publish = (): void => document.documentElement.style.setProperty("--hy-top-block", `${Math.ceil(top.getBoundingClientRect().height)}px`);
  new ResizeObserver(publish).observe(top);
  publish();
}

export function initControls(map: MapLibreMap, options: ControlOptions): void {
  const { lang, reducedMotion, resetView } = options;
  trackTopBar();
  const duration = reducedMotion ? { duration: 0 } : {};
  byId("zoom-in").addEventListener("click", () => map.zoomIn(duration));
  byId("zoom-out").addEventListener("click", () => map.zoomOut(duration));
  byId("reset-view").addEventListener("click", resetView);

  const basins = byId("toggle-basins");
  basins.addEventListener("click", () => {
    const visible = basins.getAttribute("aria-pressed") !== "true";
    setPressed(basins, visible);
    for (const id of BASIN_LAYERS) map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
  });

  byId("toggle-legend").addEventListener("click", () => setLegendVisible(byId("legend").hasAttribute("hidden")));

  const slider = byId<HTMLInputElement>("exaggeration");
  const output = byId("exaggeration-value");
  slider.min = String(EXAGGERATION.min);
  slider.max = String(EXAGGERATION.max);
  slider.step = String(EXAGGERATION.step);
  slider.value = String(EXAGGERATION.initial);
  const showValue = (): void => {
    output.textContent = `×${Number(slider.value).toFixed(1)}`;
  };
  showValue();
  slider.addEventListener("input", () => {
    showValue();
    map.setTerrain({ source: SOURCE.demTerrain, exaggeration: Number(slider.value) });
  });

  const langSwitch = byId<HTMLAnchorElement>("lang-switch");
  const other: Lang = lang === "he" ? "en" : "he";
  langSwitch.hreflang = other;
  langSwitch.lang = other;
  langSwitch.href = otherLanguageUrl(location.href, lang);
  // The camera hash changes as the map moves; read it when the link is used.
  langSwitch.addEventListener("click", () => {
    langSwitch.href = otherLanguageUrl(location.href, lang);
  });

  const about = byId<HTMLDialogElement>("about");
  byId("about-open").addEventListener("click", () => about.showModal());
  byId("about-close").addEventListener("click", () => about.close());
  about.addEventListener("click", (event) => {
    if (event.target === about) about.close();
  });
}

/** Lists the manifest's sources in the dialog. Text from the manifest is set with `textContent`. */
export function renderAbout(manifest: Manifest, lang: Lang): void {
  byId("about-generated").textContent = format(t("generated", lang), { date: manifest.generated_at.slice(0, 10) });
  const list = byId("about-sources");
  list.replaceChildren();
  for (const source of manifest.sources) {
    const item = document.createElement("li");
    let name: HTMLElement = document.createElement("strong");
    // Only http(s) URLs become links: the manifest is data, and a link is a place to run script from.
    if (source.url !== null && /^https?:\/\//i.test(source.url)) {
      const link = document.createElement("a");
      link.href = source.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      name = link;
    }
    name.textContent = source.name;
    const attribution = document.createElement("span");
    attribution.textContent = ` ${source.attribution}`;
    const meta = document.createElement("span");
    const version = source.version ? ` · ${source.version}` : "";
    meta.textContent = ` ${t("licence", lang)}: ${source.licence} · ${t("fetched", lang)}: ${source.fetched_at.slice(0, 10)}${version}`;
    item.append(name, attribution, document.createElement("br"), meta);
    list.append(item);
  }
}
