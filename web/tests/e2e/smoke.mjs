#!/usr/bin/env node
/**
 * Headless-browser check of a built site. Not part of the gate (the gate is offline and this
 * loads terrain tiles). Run it against `vite preview` of a build that kept the fixture:
 *
 *   HYDRO3D_FIXTURE_IN_BUILD=1 npm run build && npx vite preview --port 4173 &
 *   NODE_PATH=$(npm root -g) node tests/e2e/smoke.mjs http://127.0.0.1:4173/ <screenshot dir>
 *
 * Fails on a console error, an uncaught error or a Content-Security-Policy violation.
 * Waits on app state (window.__hydro), never on a fixed delay.
 */
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)("playwright");
const base = process.argv[2] ?? "http://127.0.0.1:4173/";
const shots = process.argv[3] ?? "e2e-shots";
mkdirSync(shots, { recursive: true });

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`);
};

const proxy = process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY, bypass: "127.0.0.1,localhost" } } : {};
const browser = await chromium.launch({ ...proxy, args: ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--use-angle=swiftshader"] });

async function open(path, options = {}) {
  const context = await browser.newContext({
    viewport: options.viewport ?? { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    hasTouch: options.phone ?? false,
    isMobile: options.phone ?? false,
    reducedMotion: options.reducedMotion ? "reduce" : "no-preference",
  });
  const page = await context.newPage();
  const log = { errors: [], warnings: [], csp: [], tiles: { ok: 0, failed: 0 } };
  page.on("console", (message) => {
    if (message.type() === "error") log.errors.push(message.text());
    if (message.type() === "warning") log.warnings.push(message.text());
  });
  page.on("pageerror", (error) => log.errors.push(`uncaught: ${error.message}`));
  page.on("response", (response) => {
    if (!response.url().includes("s3.amazonaws.com")) return;
    if (response.ok()) log.tiles.ok += 1;
    else log.tiles.failed += 1;
  });
  page.on("requestfailed", (request) => {
    if (request.url().includes("s3.amazonaws.com") && request.failure()?.errorText !== "net::ERR_ABORTED") log.tiles.failed += 1;
  });
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener("securitypolicyviolation", (event) => window.__csp.push(`${event.violatedDirective} ${event.blockedURI}`));
  });
  for (const pattern of options.block ?? []) await page.route(pattern, (route) => route.fulfill({ status: 404, body: "not found" }));
  await page.goto(new URL(path, base).href);
  await page.waitForFunction(() => window.__hydro?.ready === true || !document.getElementById("error").hidden, null, { timeout: 120_000 });
  return { page, context, log };
}

const settled = (page) =>
  page.waitForFunction(() => window.__hydro.map.loaded() && window.__hydro.map.areTilesLoaded() && !window.__hydro.map.isMoving(), null, { timeout: 180_000 });
const csp = (page) => page.evaluate(() => window.__csp);
const rendered = (page, layer) => page.evaluate((id) => window.__hydro.map.queryRenderedFeatures({ layers: [id] }).length, layer);
const clean = (name, { log }, cspList) => {
  check(`${name}: no console or uncaught error`, log.errors.length === 0, log.errors.slice(0, 3).join(" | "));
  check(`${name}: no CSP violation`, cspList.length === 0, cspList.slice(0, 3).join(" | "));
};

// 1. Hebrew default, real or fixture data, desktop.
{
  const session = await open("");
  const { page, log } = session;
  await settled(page);
  const info = await page.evaluate(() => ({
    lang: document.documentElement.lang,
    dir: document.documentElement.dir,
    title: document.title,
    dataDir: window.__hydro.dataDir,
    synthetic: !document.getElementById("synthetic").hidden,
    canvasLabel: window.__hydro.map.getCanvas().getAttribute("aria-label"),
    legendRows: document.querySelectorAll("#legend-shares li").length,
    legendText: document.getElementById("legend-shares").textContent,
    credits: document.querySelector(".hy-credits").textContent,
    terrain: window.__hydro.map.queryTerrainElevation(window.__hydro.map.getCenter()),
    statusHidden: document.getElementById("status").hidden,
  }));
  check("he: lang=he dir=rtl", info.lang === "he" && info.dir === "rtl", `${info.lang} ${info.dir} "${info.title}"`);
  check("he: data directory", info.dataDir !== null, `${info.dataDir}, synthetic badge ${info.synthetic}`);
  check("he: canvas has an aria-label", Boolean(info.canvasLabel), info.canvasLabel?.slice(0, 40));
  check("he: legend lists destinations with shares", info.legendRows >= 3 && /%/.test(info.legendText), `${info.legendRows} rows`);
  check("he: credits visible", /OpenStreetMap/.test(info.credits) && /Mapzen/.test(info.credits));
  check("terrain tiles loaded", log.tiles.ok > 0 && log.tiles.failed === 0, `${log.tiles.ok} ok, ${log.tiles.failed} failed`);
  check("terrain mesh has elevation at the centre", typeof info.terrain === "number" && info.terrain !== 0, `${info.terrain} (exaggerated m)`);
  check("streams render", (await rendered(page, "stream-line")) > 0, `${await rendered(page, "stream-line")} features`);
  await page.screenshot({ path: `${shots}/01-he-desktop.png` });

  const before = await page.evaluate(() => window.__hydro.map.getCenter().toArray());
  await page.mouse.click(640, 420);
  await page.waitForFunction(() => window.__hydro.lastTrace !== null);
  await page.waitForFunction(() => window.__hydro.trailProgress() === 1, null, { timeout: 30_000 });
  await settled(page);
  const traced = await page.evaluate(() => ({
    status: window.__hydro.lastTrace.result?.status,
    dest: window.__hydro.lastTrace.result?.dest,
    segments: window.__hydro.lastTrace.result?.segments?.length,
    cardHidden: document.getElementById("card").hidden,
    title: document.getElementById("card-title").textContent,
    distance: document.getElementById("card-distance").textContent,
    coords: document.getElementById("card-coords").textContent,
    via: document.getElementById("card-via").textContent,
    govmap: document.getElementById("card-govmap").href,
    centre: window.__hydro.map.getCenter().toArray(),
  }));
  check("click: trace ok with a destination", traced.status === "ok" && traced.dest >= 1 && traced.dest <= 5, `dest ${traced.dest}, ${traced.segments} segments`);
  check("click: card shows the sentence, distance and coordinates", !traced.cardHidden && traced.title.length > 10 && /\d/.test(traced.distance) && /° N .*° E/.test(traced.coords), `${traced.title} | ${traced.distance} | ${traced.coords} | ${traced.via}`);
  check("click: govmap link in ITM with layer 53", /^https:\/\/www\.govmap\.gov\.il\/\?c=\d{6},\d{6}&z=6&lay=53$/.test(traced.govmap), traced.govmap);
  check("click: trail is drawn", (await rendered(page, "trail-line")) > 0 && (await rendered(page, "trail-point")) > 0);
  check("click: camera did not move", traced.centre[0] === before[0] && traced.centre[1] === before[1]);
  await page.screenshot({ path: `${shots}/02-he-trace-card.png` });

  await page.keyboard.press("Escape");
  check("Escape closes the card and clears the trail", await page.evaluate(() => document.getElementById("card").hidden && window.__hydro.trailProgress() === -1));

  // Hebrew labels: a named stream and a town, top-down so the text is easy to read.
  await page.evaluate(() => window.__hydro.map.jumpTo({ center: [35.0, 31.72], zoom: 11.3, pitch: 0, bearing: 0 }));
  await settled(page);
  const labels = await page.evaluate(() => {
    const map = window.__hydro.map;
    const text = (layers, key) => [...new Set(map.queryRenderedFeatures({ layers }).map((f) => f.properties[key]).filter(Boolean))];
    return { streams: text(["stream-label"], "name_he"), places: text(["city-label", "town-label", "village-label"], "label") };
  });
  check("Hebrew stream label is placed", labels.streams.some((name) => /[֐-׿]/.test(name)), labels.streams.slice(0, 4).join(", "));
  check("Hebrew locality label is placed", labels.places.some((name) => /[֐-׿]/.test(name)), labels.places.slice(0, 4).join(", "));
  await page.screenshot({ path: `${shots}/03-he-labels.png` });

  // Search by name, then restore from ?t.
  const place = await page.evaluate(() => document.querySelector("#localities option").value);
  await page.fill("#search-input", place);
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.__hydro.lastTrace !== null && !document.getElementById("card").hidden);
  const found = await page.evaluate(() => ({ title: document.getElementById("card-title").textContent, t: new URLSearchParams(location.search).get("t") }));
  check("search: Enter traces the locality and writes ?t", found.title.includes(place) && found.t === place, `${place} -> ${found.title}`);
  await settled(page);

  // About dialog and keyboard reach.
  await page.click("#about-open");
  const about = await page.evaluate(() => ({ open: document.getElementById("about").open, text: document.getElementById("about").textContent }));
  check("about: dialog lists sources and credits", about.open && /Copernicus/.test(about.text) && /Yonatan Back/.test(about.text) && /omap\.org\.il/.test(about.text) && /Natural Earth/.test(about.text) && /IBM Plex/.test(about.text) && /MapLibre/.test(about.text));
  await page.screenshot({ path: `${shots}/04-he-about.png` });
  await page.keyboard.press("Escape");
  check("about: Escape closes the dialog and leaves the card", await page.evaluate(() => !document.getElementById("about").open && !document.getElementById("card").hidden));

  await page.evaluate(() => document.getElementById("search-input").focus());
  const reached = new Set();
  let ringless = 0;
  for (let i = 0; i < 16; i += 1) {
    const focus = await page.evaluate(() => {
      const el = document.activeElement;
      // The document body is where focus rests while it passes through the browser's own toolbar.
      if (el === document.body) return { id: "body", ring: true };
      return { id: el.id || el.className, ring: getComputedStyle(el).outlineStyle !== "none" && parseFloat(getComputedStyle(el).outlineWidth) >= 2 };
    });
    reached.add(focus.id);
    if (!focus.ring) ringless += 1;
    await page.keyboard.press("Tab");
  }
  const wanted = ["search-input", "zoom-in", "zoom-out", "reset-view", "toggle-basins", "toggle-legend", "lang-switch", "exaggeration", "card-close", "card-govmap", "about-open"];
  const missing = wanted.filter((id) => !reached.has(id) && ![...reached].some((seen) => seen.includes(id)));
  check("keyboard: every control is reachable with Tab", missing.length === 0 && [...reached].some((id) => id.includes("maplibregl-canvas")), `missing: ${missing.join(", ") || "none"}`);
  check("keyboard: focus ring on every stop", ringless === 0, `${ringless} without`);
  clean("he", session, await csp(page));
  await session.context.close();
}

// 2. Restore from ?t and the hash.
{
  const session = await open("?t=%D7%97%D7%99%D7%A4%D7%94#10.5/32.8/35.0/0/40");
  const { page } = session;
  await settled(page);
  const state = await page.evaluate(() => ({
    title: document.getElementById("card-title").textContent,
    cardHidden: document.getElementById("card").hidden,
    status: document.getElementById("status").hidden ? "" : document.getElementById("status").textContent,
    zoom: window.__hydro.map.getZoom(),
    centre: window.__hydro.map.getCenter().toArray(),
  }));
  const restored = !state.cardHidden && state.title.includes("חיפה");
  check("restore: ?t traces the locality, or says it is not in the data", restored || state.status.includes("חיפה"), state.title || state.status);
  check("restore: the hash keeps the camera", Math.abs(state.zoom - 10.5) < 0.01 && Math.abs(state.centre[1] - 32.8) < 0.01, `z ${state.zoom}`);
  await page.screenshot({ path: `${shots}/05-he-restore.png` });
  clean("restore", session, await csp(page));
  await session.context.close();
}

// 3. English.
{
  const session = await open("?lang=en");
  const { page } = session;
  await settled(page);
  const info = await page.evaluate(() => ({ lang: document.documentElement.lang, dir: document.documentElement.dir, title: document.title, h1: document.querySelector("h1").textContent, legend: document.getElementById("legend").textContent }));
  check("en: lang=en dir=ltr", info.lang === "en" && info.dir === "ltr" && info.h1 === "Where the rain goes", `${info.title}`);
  check("en: legend in English", /Dead Sea/.test(info.legend) && /Mediterranean/.test(info.legend));
  await page.mouse.click(640, 420);
  await page.waitForFunction(() => window.__hydro.lastTrace !== null && window.__hydro.trailProgress() === 1, null, { timeout: 30_000 });
  await settled(page);
  const title = await page.evaluate(() => document.getElementById("card-title").textContent);
  check("en: card sentence", /^A drop that falls here (reaches|leaves)/.test(title), title);
  await page.screenshot({ path: `${shots}/06-en-trace-card.png` });
  await page.evaluate(() => window.__hydro.map.jumpTo({ center: [35.0, 31.72], zoom: 11.3, pitch: 0, bearing: 0 }));
  await settled(page);
  await page.screenshot({ path: `${shots}/07-en-labels.png` });
  clean("en", session, await csp(page));
  await session.context.close();
}

// 4. Phone, with reduced motion.
{
  const session = await open("", { viewport: { width: 390, height: 844 }, phone: true, reducedMotion: true });
  const { page } = session;
  await settled(page);
  const layout = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth > window.innerWidth,
    legendHidden: document.getElementById("legend").hidden,
    coarse: matchMedia("(pointer: coarse)").matches,
    small: [...document.querySelectorAll("button, input, a")]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => ({ id: el.id || el.className, w: Math.round(el.getBoundingClientRect().width), h: Math.round(el.getBoundingClientRect().height) }))
      .filter((box) => box.w < 44 || box.h < 44),
  }));
  check("phone: no horizontal overflow, legend collapsed", !layout.overflow && layout.legendHidden);
  check("phone: touch targets are at least 44 px", layout.small.length === 0, `coarse pointer ${layout.coarse}; ${JSON.stringify(layout.small)}`);
  await page.screenshot({ path: `${shots}/08-phone.png` });
  const before = await page.evaluate(() => window.__hydro.map.getCenter().toArray());
  await page.touchscreen.tap(195, 480);
  await page.waitForFunction(() => window.__hydro.lastTrace !== null);
  const after = await page.evaluate(() => {
    const card = document.getElementById("card").getBoundingClientRect();
    return {
      progress: window.__hydro.trailProgress(),
      centre: window.__hydro.map.getCenter().toArray(),
      card: { left: card.left, right: card.right, bottom: card.bottom, height: card.height },
      viewport: [window.innerWidth, window.innerHeight],
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      small: [...document.querySelectorAll("#card button, #card a")].map((el) => el.getBoundingClientRect()).filter((box) => box.width < 44 || box.height < 44).length,
    };
  });
  check("reduced motion: the trail is whole at once and the camera stays", after.progress === 1 && after.centre[0] === before[0] && after.centre[1] === before[1]);
  check("phone: card is a bottom sheet across the width", after.card.left === 0 && after.card.right === after.viewport[0] && after.card.bottom <= after.viewport[1] && after.card.bottom > after.viewport[1] - 60 && !after.overflow && after.small === 0, JSON.stringify(after.card));
  await settled(page);
  await page.screenshot({ path: `${shots}/09-phone-card.png` });
  await page.tap("#toggle-legend");
  await page.screenshot({ path: `${shots}/10-phone-legend.png` });
  clean("phone", session, await csp(page));
  await session.context.close();
}

// 5. Synthetic fixture: data/ answers 404 and ?fixture=1 allows fixture/.
{
  const session = await open("?fixture=1&lang=en", { block: ["**/data/**"] });
  const { page } = session;
  const state = await page.evaluate(() => ({
    dataDir: window.__hydro?.dataDir,
    badge: !document.getElementById("synthetic").hidden && document.getElementById("synthetic").textContent,
    legendBadge: !document.getElementById("legend-synthetic").hidden,
    closable: document.querySelector("#synthetic button, #synthetic a") !== null,
  }));
  if (state.dataDir === "fixture/") {
    await settled(page);
    check("fixture: synthetic badge is shown and cannot be dismissed", state.badge === "Synthetic data" && state.legendBadge && !state.closable, String(state.badge));
    await page.evaluate(() => window.__hydro.map.jumpTo({ center: [35.1, 31.5], zoom: 9.6, pitch: 50 }));
    await settled(page);
    check("fixture: streams render", (await rendered(page, "stream-line")) > 0);
    await page.evaluate(() => window.__hydro.traceAt(35.1, 31.5));
    await page.waitForFunction(() => window.__hydro.trailProgress() === 1, null, { timeout: 30_000 });
    await settled(page);
    await page.screenshot({ path: `${shots}/11-fixture-synthetic.png` });
    // Blocking data/ makes the browser log the 404 of data/manifest.json; nothing else may be logged.
    const others = session.log.errors.filter((text) => !/404/.test(text));
    check("fixture: no console error besides the blocked data/ request", others.length === 0, others.join(" | "));
    check("fixture: no CSP violation", (await csp(page)).length === 0);
  } else {
    check("fixture: build has no fixture/ (built without HYDRO3D_FIXTURE_IN_BUILD=1)", false, `dataDir ${state.dataDir}`);
  }
  await session.context.close();
}

// 6. Missing data: a visible message, a map, no uncaught error.
{
  const session = await open("", { block: ["**/data/**"] });
  const { page, log } = session;
  await page.waitForFunction(() => window.__hydro?.ready === true, null, { timeout: 120_000 });
  await settled(page);
  const state = await page.evaluate(() => ({
    errorShown: !document.getElementById("error").hidden,
    role: document.getElementById("error").getAttribute("role"),
    detail: document.getElementById("error-detail").textContent,
    canvas: document.querySelector(".maplibregl-canvas") !== null,
    searchDisabled: document.getElementById("search-input").disabled,
  }));
  check("missing data: visible alert that names the file", state.errorShown && state.role === "alert" && /data\/manifest\.json/.test(state.detail), state.detail);
  check("missing data: the map still draws and search is off", state.canvas && state.searchDisabled);
  check("missing data: no uncaught error", !log.errors.some((text) => text.startsWith("uncaught")), log.errors.join(" | "));
  check("missing data: no CSP violation", (await csp(page)).length === 0);
  await page.screenshot({ path: `${shots}/12-missing-data.png` });
  await session.context.close();
}

await browser.close();
const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed`);
process.exit(failed.length === 0 ? 0 : 1);
