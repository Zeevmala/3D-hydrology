#!/usr/bin/env node
/**
 * Checks a served site with real data, in a headless browser. Not part of the gate: it needs the
 * terrain tiles and a browser.
 *
 *   npm run build && npx vite preview --port 4173 &
 *   npm run verify:site -- http://127.0.0.1:4173/ [--shots <dir>]
 *
 * 1. Over HTTP: the manifest is not synthetic and every data file matches its SHA-256.
 * 2. In the browser, in Hebrew, in English and on a 390 × 844 phone with reduced motion: no console
 *    error, no Content-Security-Policy violation, and a click on each of the twelve known places
 *    (docs/designs/3d-hydrology.md, Validation) gives a card that names the expected destination.
 * 3. With --shots: screenshots at device scale factor 2, for a review by eye. --only-shots skips 2.
 *
 * The browser is the one in VERIFY_CHROMIUM_PATH (or CHROME_PATH), else the newest Chromium in
 * PLAYWRIGHT_BROWSERS_PATH, else the one playwright-core resolves. Nothing is installed here.
 * Exits 1 when any check fails. Waits on app state (window.__hydro), never on a fixed delay.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { get as httpGet } from "node:http";
import { get as httpsGet } from "node:https";
import { join } from "node:path";
import { chromium } from "playwright-core";

const args = process.argv.slice(2);
const shotsAt = args.indexOf("--shots");
const shots = shotsAt === -1 ? null : args[shotsAt + 1];
const urlArg = args.find((arg, i) => !arg.startsWith("--") && (shotsAt === -1 || i !== shotsAt + 1));
if (!urlArg || (shotsAt !== -1 && !shots)) {
  console.error("usage: npm run verify:site -- <url> [--shots <dir> [--only-shots]]");
  process.exit(2);
}
const base = urlArg.endsWith("/") ? urlArg : `${urlArg}/`;
if (shots) mkdirSync(shots, { recursive: true });

/** The design's twelve known places and the destination key each must reach. */
const KNOWN = {
  "tel-aviv": "med",
  haifa: "med",
  "jerusalem-west": "med",
  "beer-sheva": "med",
  nazareth: "med",
  jericho: "dead",
  tiberias: "dead",
  afula: "dead",
  "kiryat-shmona": "dead",
  arad: "dead",
  eilat: "red",
  nitzana: "sinai",
};
const DEST_CODE = { med: 1, dead: 2, red: 3, sinai: 4, other: 5 };
/** What the card must say, written here and not read from the app's string table. */
const REACH = {
  he: { med: "מגיעה לים התיכון", dead: "מגיעה לים המלח", red: "מגיעה לים סוף", sinai: "מגיעה לים התיכון דרך סיני" },
  en: { med: "reaches the Mediterranean", dead: "reaches the Dead Sea", red: "reaches the Red Sea", sinai: "reaches the Mediterranean through Sinai" },
};
const SEARCH = { he: { query: "חיפה", dest: "med" }, en: { query: "Haifa", dest: "med" } };
/** East Jerusalem, EPSG:4326 lng, lat: east of the national divide, so it reaches the Dead Sea. */
const JERUSALEM_EAST = [35.255, 31.778];

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `  (${detail})` : ""}`);
}

function findChromium() {
  const explicit = process.env.VERIFY_CHROMIUM_PATH || process.env.CHROME_PATH;
  if (explicit) {
    if (!existsSync(explicit)) throw new Error(`VERIFY_CHROMIUM_PATH / CHROME_PATH points at ${explicit}, which does not exist`);
    return explicit;
  }
  const pool = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (pool && existsSync(pool)) {
    const builds = readdirSync(pool).filter((name) => /^chromium-\d+$/.test(name)).sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)));
    for (const build of builds) {
      for (const relative of ["chrome-linux64/chrome", "chrome-linux/chrome", "chrome-mac/Chromium.app/Contents/MacOS/Chromium", "chrome-win/chrome.exe"]) {
        const candidate = join(pool, build, relative);
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  const bundled = chromium.executablePath();
  if (bundled && existsSync(bundled)) return bundled;
  throw new Error("No Chromium found. Set VERIFY_CHROMIUM_PATH, or run: npx playwright-core install chromium");
}

// 1. Data over HTTP, the way a client without range requests gets it.
// The body is read as sent, with no Accept-Encoding: some static servers label a .gz file with
// Content-Encoding: gzip, and a client that decodes it would hash the wrong bytes.
function fetchBytes(name) {
  const url = new URL(`data/${name}`, base);
  return new Promise((resolve, reject) => {
    const request = (url.protocol === "https:" ? httpsGet : httpGet)(url, { headers: { "Accept-Encoding": "identity" } }, (response) => {
      if (response.statusCode !== 200) {
        response.resume();
        reject(new Error(`data/${name}: HTTP ${response.statusCode}`));
        return;
      }
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve(Buffer.concat(chunks)));
      response.on("error", reject);
    });
    request.on("error", (error) => reject(new Error(`data/${name}: ${error.message}`)));
    request.setTimeout(60_000, () => request.destroy(new Error("no answer in 60 s")));
  });
}

let places = [];
try {
  const manifest = JSON.parse((await fetchBytes("manifest.json")).toString("utf8"));
  check("data: manifest is schema 1 and not synthetic", manifest.schema === 1 && manifest.synthetic === false, `schema ${manifest.schema}, synthetic ${manifest.synthetic}, generated ${manifest.generated_at}`);
  let validationBytes = null;
  for (const [name, entry] of Object.entries(manifest.files)) {
    const bytes = await fetchBytes(name);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    check(`data: ${name} matches the manifest`, bytes.byteLength === entry.bytes && sha256 === entry.sha256, `${bytes.byteLength} bytes, sha256 ${sha256.slice(0, 12)}`);
    if (name === "validation.json") validationBytes = bytes;
  }
  if (validationBytes === null) throw new Error("the manifest does not list validation.json");
  const validation = JSON.parse(validationBytes.toString("utf8"));
  const byKey = new Map(validation.known_destinations.places.map((place) => [place.key, place]));
  const missing = Object.keys(KNOWN).filter((key) => !byKey.has(key));
  check("data: validation.json holds the twelve known places", missing.length === 0, missing.length === 0 ? `${byKey.size} places` : `missing ${missing.join(", ")}`);
  check("data: the build's own known-destination check passed", validation.known_destinations.passed === validation.known_destinations.total, `${validation.known_destinations.passed} of ${validation.known_destinations.total}`);
  places = Object.entries(KNOWN).flatMap(([key, dest]) => (byKey.has(key) ? [{ key, dest, lng: byKey.get(key).lng, lat: byKey.get(key).lat }] : []));
} catch (error) {
  check("data: manifest and files load over HTTP", false, error instanceof Error ? error.message : String(error));
}

// 2. The site in a browser.
const local = /^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(base);
const proxyServer = process.env.HTTPS_PROXY || process.env.https_proxy;
const browser = await chromium.launch({
  executablePath: findChromium(),
  // Compatibility: a machine without a GPU draws WebGL2 through SwiftShader.
  args: ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--use-angle=swiftshader"],
  ...(proxyServer ? { proxy: { server: proxyServer, bypass: local ? "127.0.0.1,localhost" : "" } } : {}),
});
console.log(`chromium ${browser.version()}`);

async function open(path, options = {}) {
  const context = await browser.newContext({
    viewport: options.viewport ?? { width: 1280, height: 800 },
    deviceScaleFactor: options.scale ?? 1,
    hasTouch: options.phone ?? false,
    isMobile: options.phone ?? false,
    reducedMotion: options.reducedMotion ? "reduce" : "no-preference",
  });
  const page = await context.newPage();
  const errors = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(`uncaught: ${error.message}`));
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener("securitypolicyviolation", (event) => window.__csp.push(`${event.violatedDirective} ${event.blockedURI}`));
  });
  await page.goto(new URL(path, base).href);
  await page.waitForFunction(() => window.__hydro?.ready === true || !document.getElementById("error").hidden, null, { timeout: 120_000 });
  const state = await page.evaluate(() => ({ ready: window.__hydro?.ready === true, error: window.__hydro?.error ?? document.getElementById("error-detail").textContent }));
  if (!state.ready || state.error) throw new Error(`the site did not load its data: ${state.error}`);
  return { page, context, errors };
}

const settled = (page) =>
  page.waitForFunction(() => window.__hydro.map.loaded() && window.__hydro.map.areTilesLoaded() && !window.__hydro.map.isMoving(), null, { timeout: 240_000 });

/** Puts the place at the middle of a top-down view and clicks it; returns what the card says. */
async function clickPlace(page, place, phone, turn) {
  await page.keyboard.press("Escape");
  // Two taps at one screen point inside the double-tap window are a zoom gesture, and the second
  // gives no click. Consecutive places are therefore put 80 px apart on the screen.
  const shift = turn % 2 === 0 ? -40 : 40;
  const point = await page.evaluate(([lng, lat, dx]) => {
    const map = window.__hydro.map;
    map.jumpTo({ center: [lng, lat], zoom: 12, pitch: 0, bearing: 0 });
    map.panBy([dx, 0], { duration: 0 });
    const pixel = map.project([lng, lat]);
    const box = map.getCanvas().getBoundingClientRect();
    const x = box.left + pixel.x;
    const y = box.top + pixel.y;
    return { x, y, onCanvas: document.elementFromPoint(x, y) === map.getCanvas() };
  }, [place.lng, place.lat, shift]);
  if (!point.onCanvas) return { failure: "an interface element covers the middle of the map" };
  if (phone) await page.touchscreen.tap(point.x, point.y);
  else await page.mouse.click(point.x, point.y);
  try {
    await page.waitForFunction(() => window.__hydro.lastTrace !== null && !document.getElementById("card").hidden, null, { timeout: 30_000 });
  } catch {
    const state = await page.evaluate(() => ({ traced: window.__hydro.lastTrace !== null, cardHidden: document.getElementById("card").hidden, moving: window.__hydro.map.isMoving() }));
    return { failure: `no card 30 s after the ${phone ? "tap" : "click"} at ${Math.round(point.x)}, ${Math.round(point.y)}: ${JSON.stringify(state)}` };
  }
  const immediate = await page.evaluate(() => window.__hydro.trailProgress());
  await page.waitForFunction(() => window.__hydro.trailProgress() === 1, null, { timeout: 30_000 });
  return page.evaluate((progressAtOnce) => {
    const { lastTrace } = window.__hydro;
    return {
      lng: lastTrace.lng,
      lat: lastTrace.lat,
      status: lastTrace.result?.status ?? null,
      dest: lastTrace.result?.dest ?? null,
      title: document.getElementById("card-title").textContent,
      distance: document.getElementById("card-distance").textContent,
      govmap: document.getElementById("card-govmap").href,
      progressAtOnce,
    };
  }, immediate);
}

async function run(name, path, lang, options = {}) {
  let session;
  try {
    session = await open(path, options);
  } catch (error) {
    check(`${name}: the site loads`, false, error instanceof Error ? error.message : String(error));
    return;
  }
  const { page, errors } = session;
  try {
    await settled(page);
    const info = await page.evaluate(() => ({
      lang: document.documentElement.lang,
      dir: document.documentElement.dir,
      dataDir: window.__hydro.dataDir,
      synthetic: !document.getElementById("synthetic").hidden,
      legend: document.getElementById("legend-shares").textContent,
      streams: window.__hydro.map.queryRenderedFeatures({ layers: ["stream-line"] }).length,
      elevation: window.__hydro.map.queryTerrainElevation(window.__hydro.map.getCenter()),
      overflow: document.documentElement.scrollWidth > window.innerWidth,
    }));
    check(`${name}: language and direction`, info.lang === lang && info.dir === (lang === "he" ? "rtl" : "ltr"), `${info.lang} ${info.dir}`);
    check(`${name}: reads data/ and shows no synthetic badge`, info.dataDir === "data/" && !info.synthetic, `${info.dataDir}`);
    check(`${name}: streams are drawn on terrain`, info.streams > 0 && typeof info.elevation === "number" && info.elevation !== 0, `${info.streams} stream features, ${Math.round(info.elevation ?? 0)} m (exaggerated) at the centre`);
    check(`${name}: no horizontal overflow`, !info.overflow);
    const covered = await page.evaluate(() => {
      const boxes = [...document.querySelectorAll(".hy-top > *, .hy-controls > *")].filter((el) => el.getClientRects().length > 0).map((el) => ({ id: el.id || el.className, box: el.getBoundingClientRect() }));
      const pairs = [];
      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          const [a, b] = [boxes[i].box, boxes[j].box];
          if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) pairs.push(`${boxes[i].id} / ${boxes[j].id}`);
        }
      }
      return pairs;
    });
    check(`${name}: the search box and the map controls do not overlap`, covered.length === 0, covered.join("; "));
    if (!options.phone) check(`${name}: legend names the destinations with shares`, /%/.test(info.legend) && info.legend.includes(lang === "he" ? "ים המלח" : "Dead Sea"));

    for (const [turn, place] of places.entries()) {
      const card = await clickPlace(page, place, options.phone ?? false, turn);
      if (card.failure) {
        check(`${name}: ${place.key} reaches ${place.dest}`, false, card.failure);
        continue;
      }
      const near = Math.abs(card.lng - place.lng) < 0.0005 && Math.abs(card.lat - place.lat) < 0.0005;
      const ok = near && card.status === "ok" && card.dest === DEST_CODE[place.dest] && card.title.includes(REACH[lang][place.dest]) && /\d/.test(card.distance);
      check(`${name}: ${place.key} reaches ${place.dest}`, ok, `${card.title} | ${card.distance}`);
      if (options.reducedMotion) check(`${name}: ${place.key} trail is whole at once`, card.progressAtOnce === 1, `progress ${card.progressAtOnce}`);
      if (place.key === "tel-aviv") check(`${name}: govmap link is ITM with layer 53`, /^https:\/\/www\.govmap\.gov\.il\/\?c=\d{6},\d{6}&z=6&lay=53$/.test(card.govmap), card.govmap);
    }

    if (options.phone) {
      const sheet = await page.evaluate(() => {
        const box = document.getElementById("card").getBoundingClientRect();
        return { left: box.left, right: box.right, bottom: box.bottom, width: window.innerWidth, height: window.innerHeight, overflow: document.documentElement.scrollWidth > window.innerWidth };
      });
      check(`${name}: the card stays inside the screen`, sheet.left >= 0 && sheet.right <= sheet.width && sheet.bottom <= sheet.height && !sheet.overflow, JSON.stringify(sheet));
    } else {
      const { query, dest } = SEARCH[lang];
      await page.keyboard.press("Escape");
      await page.fill("#search-input", query);
      await page.press("#search-input", "Enter");
      await page.waitForFunction(() => window.__hydro.lastTrace !== null && !document.getElementById("card").hidden, null, { timeout: 30_000 });
      const title = await page.evaluate(() => document.getElementById("card-title").textContent);
      check(`${name}: search for ${query} traces it`, title.includes(query) && title.includes(REACH[lang][dest]), title);

      // Escape in the search box belongs to the box: the card stays and focus does not move to the map.
      await page.fill("#search-input", "abc");
      await page.press("#search-input", "Escape");
      const inBox = await page.evaluate(() => ({ cardHidden: document.getElementById("card").hidden, focus: document.activeElement?.id ?? "", traced: window.__hydro.lastTrace !== null }));
      check(`${name}: Escape in the search box leaves the card open`, !inBox.cardHidden && inBox.focus === "search-input" && inBox.traced, JSON.stringify(inBox));
      await page.evaluate(() => window.__hydro.map.getCanvas().focus());
      await page.keyboard.press("Escape");
      const onMap = await page.evaluate(() => ({ cardHidden: document.getElementById("card").hidden, traced: window.__hydro.lastTrace !== null }));
      check(`${name}: Escape on the map closes the card`, onMap.cardHidden && !onMap.traced, JSON.stringify(onMap));

      // A point the camera can reach but govmap cannot read as ITM: the card shows, without the link.
      await page.evaluate(() => window.__hydro.map.jumpTo({ center: [33.0, 31.5], zoom: 9, pitch: 0, bearing: 0 }));
      await page.evaluate(() => window.__hydro.map.getCanvas().focus());
      await page.keyboard.press("Enter");
      const far = await page.evaluate(() => ({
        cardHidden: document.getElementById("card").hidden,
        status: window.__hydro.lastTrace?.result?.status ?? null,
        linkHidden: document.getElementById("card-govmap").hidden,
        href: document.getElementById("card-govmap").getAttribute("href"),
      }));
      check(`${name}: a point outside govmap's extent gets a card without the link`, !far.cardHidden && far.status === "nodata" && far.linkHidden && far.href === null, JSON.stringify(far));

      const labels = await page.evaluate(() => ({ nav: document.querySelector("nav.hy-controls").getAttribute("aria-label"), map: window.__hydro.map.getCanvas().getAttribute("aria-label") }));
      check(`${name}: the controls landmark has its own name`, Boolean(labels.nav) && labels.nav !== labels.map, labels.nav ?? "");
      const status = await page.evaluate(() => ({ hidden: document.getElementById("status").hidden, text: document.getElementById("status").textContent }));
      check(`${name}: no status message is left on a map whose terrain loaded`, status.hidden, status.text);
    }

    const csp = await page.evaluate(() => window.__csp);
    check(`${name}: no console or uncaught error`, errors.length === 0, errors.slice(0, 3).join(" | "));
    check(`${name}: no CSP violation`, csp.length === 0, csp.slice(0, 3).join(" | "));
  } catch (error) {
    check(`${name}: run completes`, false, error instanceof Error ? error.message.split("\n")[0] : String(error));
  } finally {
    await session.context.close();
  }
}

if (!args.includes("--only-shots")) {
  await run("he", "", "he");
  await run("en", "?lang=en", "en");
  await run("phone", "", "he", { viewport: { width: 390, height: 844 }, phone: true, reducedMotion: true });
}

// 3. Screenshots for a review by eye. One session per interface, so the data and tiles load once.
async function shootAll(path, options, frames) {
  const session = await open(path, { scale: 2, reducedMotion: true, ...options });
  try {
    for (const [file, prepare] of frames) {
      await session.page.evaluate(() => {
        if (!document.getElementById("card").hidden) document.getElementById("card-close").click();
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      });
      await prepare(session.page);
      await session.page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
      await settled(session.page);
      await session.page.screenshot({ path: join(shots, file) });
      console.log(`shot ${join(shots, file)}`);
    }
  } finally {
    await session.context.close();
  }
}

const view = (camera) => (page) => page.evaluate((to) => window.__hydro.map.jumpTo(to), camera);
const traceFrom = ([lng, lat], camera) => async (page) => {
  await page.evaluate((to) => window.__hydro.map.jumpTo(to), camera);
  await page.evaluate(([x, y]) => window.__hydro.traceAt(x, y), [lng, lat]);
};

if (shots) {
  const phone = { viewport: { width: 390, height: 844 }, phone: true };
  const at = (key) => {
    const place = places.find((candidate) => candidate.key === key);
    if (!place) throw new Error(`validation.json has no place ${key}`);
    return [place.lng, place.lat];
  };
  try {
    await shootAll("", {}, [
      ["01-opening-he.png", async () => undefined],
      ["02-trace-jerusalem-west.png", traceFrom(at("jerusalem-west"), { center: [34.95, 31.8], zoom: 9.9, pitch: 50, bearing: 0 })],
      ["03-trace-jerusalem-east.png", traceFrom(JERUSALEM_EAST, { center: [35.38, 31.76], zoom: 10.8, pitch: 55, bearing: 0 })],
      ["04-jordan-valley-dead-sea.png", view({ center: [35.5, 31.75], zoom: 9.3, pitch: 68, bearing: 0 })],
      ["05-negev.png", view({ center: [34.95, 30.6], zoom: 9, pitch: 55, bearing: 0 })],
      ["06-labels-top-down-he.png", view({ center: [35.0, 31.72], zoom: 11.3, pitch: 0, bearing: 0 })],
    ]);
    await shootAll("?lang=en", {}, [["07-english-trace.png", traceFrom(at("beer-sheva"), { center: [34.6, 31.3], zoom: 9.8, pitch: 45, bearing: 0 })]]);
    await shootAll("", phone, [
      ["08-phone.png", async () => undefined],
      ["09-phone-trace.png", traceFrom(at("jerusalem-west"), { center: [34.95, 31.8], zoom: 8.9, pitch: 40, bearing: 0 })],
      ["10-phone-legend.png", (page) => page.tap("#toggle-legend")],
    ]);
  } catch (error) {
    check("screenshots", false, error instanceof Error ? error.message.split("\n")[0] : String(error));
  }
}

await browser.close();
const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed`);
process.exit(failed.length === 0 ? 0 : 1);
