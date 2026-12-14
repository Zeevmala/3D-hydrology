import "maplibre-gl/dist/maplibre-gl.css";
import "./design/fonts.css";
import "./design/tokens.css";
import "./design/bundle.css";
import "./style.css";
import { Map as MapLibreMap, addProtocol, setWorkerUrl } from "maplibre-gl";
// Compatibility: MapLibre GL JS 6 is ESM-only and ships its worker as a separate module. Vite
// bundles it and hands over the URL.
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { CAMERA, EXAGGERATION, MAX_BOUNDS, MAX_PITCH, MAX_ZOOM, MIN_ZOOM, SEARCH_ZOOM } from "./config.ts";
import { dataDirCandidates, loadDataset, type Dataset, type Locality } from "./data/load.ts";
import { TraceError, trace, type TraceResult } from "./data/trace.ts";
import { applyLang, format, langFromSearch, t, type StringKey } from "./i18n.ts";
import { SOURCE, Trail } from "./map/layers.ts";
import { buildStyle, cw } from "./map/style.ts";
import { registerDemProtocol } from "./map/terrain.ts";
import { displayName, hideCard, showCard } from "./ui/card.ts";
import { initControls, renderAbout, setLegendVisible } from "./ui/controls.ts";
import { byId } from "./ui/dom.ts";
import { renderLegend } from "./ui/legend.ts";
import { findLocality, initSearch } from "./ui/search.ts";

/** State for automated checks: wait on `ready`, then drive `map` and `traceAt`. */
interface HydroDebug {
  ready: boolean;
  map: MapLibreMap;
  /** Message of the data error, when the data did not load. */
  error: string | null;
  dataDir: string | null;
  lastTrace: { lng: number; lat: number; result: TraceResult | null } | null;
  /** 0 to 1 while the trail is drawn, 1 when it is whole, -1 when there is none. */
  trailProgress: () => number;
  traceAt: (lng: number, lat: number) => void;
}

declare global {
  interface Window {
    __hydro?: HydroDebug;
  }
}

const lang = langFromSearch(location.search);
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const isPhone = (): boolean => matchMedia("(max-width: 640px)").matches;

let statusKey: StringKey | null = null;

function showStatus(key: StringKey, values: Record<string, string> = {}): void {
  const status = byId("status");
  status.textContent = format(t(key, lang), values);
  status.hidden = false;
  statusKey = key;
}

/** Hides the status line if it still shows `key`; a later message stays. */
function clearStatus(key: StringKey): void {
  if (statusKey !== key) return;
  byId("status").hidden = true;
  statusKey = null;
}

function domainContains(domain: Dataset["manifest"]["domain"], [lng, lat]: readonly [number, number]): boolean {
  const [west, south, east, north] = domain;
  return lng >= west && lng <= east && lat >= south && lat <= north;
}

async function start(): Promise<void> {
  applyLang(document, lang);
  showStatus("loading");
  setWorkerUrl(workerUrl);
  registerDemProtocol(addProtocol);

  let dataset: Dataset | null = null;
  let dataError: string | null = null;
  try {
    dataset = await loadDataset(document.baseURI, dataDirCandidates(location.search, import.meta.env.DEV));
  } catch (error) {
    dataError = error instanceof Error ? error.message : String(error);
    console.error(`3D-hydrology: the data did not load: ${dataError}`);
    byId("error-detail").textContent = dataError;
    byId("error").hidden = false;
    setLegendVisible(false);
    byId("toggle-legend").setAttribute("disabled", "");
    byId("toggle-basins").setAttribute("disabled", "");
    byId<HTMLInputElement>("search-input").disabled = true;
  }

  const hasHash = location.hash.length > 1;
  // The opening camera is the design's. A dataset elsewhere (the synthetic fixture) is framed instead.
  const framesDomain = dataset !== null && !domainContains(dataset.manifest.domain, CAMERA.center);
  const map = new MapLibreMap({
    container: "map",
    style: buildStyle({ lang, fontsBase: new URL("fonts/", document.baseURI).href, exaggeration: EXAGGERATION.initial, dataset }),
    center: CAMERA.center,
    zoom: CAMERA.zoom,
    pitch: CAMERA.pitch,
    bearing: CAMERA.bearing,
    maxPitch: MAX_PITCH,
    minZoom: MIN_ZOOM,
    maxZoom: MAX_ZOOM,
    ...(framesDomain ? {} : { maxBounds: MAX_BOUNDS }),
    hash: true,
    attributionControl: false,
  });
  const resetView = (): void => {
    if (framesDomain && dataset) {
      const [west, south, east, north] = dataset.manifest.domain;
      map.fitBounds([west, south, east, north], { pitch: CAMERA.pitch, bearing: CAMERA.bearing, padding: 40, duration: 0 });
    } else if (reducedMotion) {
      map.jumpTo(CAMERA);
    } else {
      map.easeTo({ ...CAMERA, duration: 800 });
    }
  };
  if (framesDomain && !hasHash) resetView();

  const trail = new Trail(map, { line: cw.values.color.selection, casing: cw.values.color.casing }, reducedMotion);
  const debug: HydroDebug = {
    ready: false,
    map,
    error: dataError,
    dataDir: dataset?.dir ?? null,
    lastTrace: null,
    trailProgress: () => trail.progress,
    traceAt: () => undefined,
  };
  window.__hydro = debug;

  let terrainWarned = false;
  map.on("error", (event) => {
    const message = event.error?.message ?? String(event.error);
    const sourceId = (event as { sourceId?: string }).sourceId;
    if (sourceId === SOURCE.demTerrain || sourceId === SOURCE.demShade || /terrain tile|Failed to fetch|NetworkError/.test(message)) {
      // Without terrain tiles the map is flat and still shows streams; say so once.
      if (!terrainWarned) {
        terrainWarned = true;
        console.warn(`3D-hydrology: terrain tiles are unavailable (${message})`);
        showStatus("terrainUnavailable");
      }
      return;
    }
    console.error(`3D-hydrology: map error: ${message}`);
  });

  const canvas = map.getCanvas();
  canvas.setAttribute("aria-label", t("mapLabel", lang));
  initControls(map, { lang, reducedMotion, resetView });

  await map.once("load");
  clearStatus("loading");

  if (dataset) {
    const { network, lookup, localities, manifest } = dataset;
    renderLegend(manifest, new Set(network.dest), lang);
    renderAbout(manifest, lang);
    for (const id of ["synthetic", "legend-synthetic", "about-synthetic"]) byId(id).hidden = !manifest.synthetic;
    if (isPhone()) setLegendVisible(false);

    const runTrace = (lng: number, lat: number, place: string | null): void => {
      let result: TraceResult | null;
      try {
        result = trace(lookup, network, lng, lat);
      } catch (error) {
        if (!(error instanceof TraceError)) throw error;
        console.error(`3D-hydrology: ${error.message}`);
        result = null;
      }
      if (result?.status === "ok") trail.show(result.coords);
      else if (result?.status === "direct") trail.show([[lng, lat]]);
      else trail.clear();
      showCard({ result, lng, lat, place, names: network.names, lang });
      if (isPhone()) setLegendVisible(false);
      debug.lastTrace = { lng, lat, result };
    };
    debug.traceAt = (lng, lat) => runTrace(lng, lat, null);

    const setPlaceParam = (name: string | null): void => {
      const url = new URL(location.href);
      if (name === null) url.searchParams.delete("t");
      else url.searchParams.set("t", name);
      history.replaceState(history.state, "", url);
    };

    const closeCard = (): void => {
      hideCard();
      trail.clear();
      debug.lastTrace = null;
      setPlaceParam(null);
      canvas.focus();
    };

    const goTo = (place: Locality, moveCamera: boolean, animate: boolean): void => {
      const name = displayName(place, lang) ?? "";
      if (moveCamera) {
        const camera = { center: [place.lng, place.lat] as [number, number], zoom: SEARCH_ZOOM };
        if (animate && !reducedMotion) map.flyTo({ ...camera, duration: 2500 });
        else map.jumpTo(camera);
      }
      clearStatus("searchNotFound");
      setPlaceParam(name);
      runTrace(place.lng, place.lat, name);
    };

    map.on("click", (event) => {
      setPlaceParam(null);
      runTrace(event.lngLat.lng, event.lngLat.lat, null);
    });
    canvas.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      const centre = map.getCenter();
      setPlaceParam(null);
      runTrace(centre.lng, centre.lat, null);
    });
    byId("card-close").addEventListener("click", closeCard);
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !byId("card").hidden && !byId<HTMLDialogElement>("about").open) closeCard();
    });

    initSearch(byId<HTMLFormElement>("search"), byId<HTMLInputElement>("search-input"), byId<HTMLDataListElement>("localities"), localities, lang, {
      onFound: (place) => goTo(place, true, true),
      onMissing: (query) => showStatus("searchNotFound", { query }),
    });

    const wanted = new URLSearchParams(location.search).get("t");
    if (wanted !== null) {
      const place = findLocality(localities, wanted);
      // The hash holds the camera of the shared view; without one, open on the place.
      if (place) goTo(place, !hasHash, false);
      else showStatus("searchNotFound", { query: wanted });
    }
  }

  debug.ready = true;
}

start().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`3D-hydrology: ${message}`);
  byId("error-detail").textContent = message;
  byId("error").hidden = false;
});
