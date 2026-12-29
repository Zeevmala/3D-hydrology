# 3D-hydrology

A 3D web map of where rain goes in Israel and its neighbours: pick a point and the map draws the flow line from there to its sea over 3D terrain, and names the streams on the way. `pipeline/` (Python) derives the stream network from the Copernicus GLO-30 DEM on an EPSG:2039 grid; `web/` (TypeScript, MapLibre GL JS 6) draws it and traces through it.

**Live map:** https://zeevmala.github.io/3D-hydrology/ (opens in Hebrew; add `?lang=en` for English)

![The live map: streams and basins coloured by the sea they drain to, over 3D terrain](docs/screenshot.jpg)

**At a glance:** 51,734 stream segments derived from 49.4 M DEM cells in a 47 s build; 12 of 12 known destinations traced to the right sea; 86.5% of OpenStreetMap stream length lies within 100 m of a derived stream, which the network was not built from. Details are under [Measured](#measured) and [Validation](#validation).

The design is `docs/designs/3d-hydrology.md`. Decisions are in `docs/brain/DECISIONS.md`, terms in `GLOSSARY.md`, status in `PROJECT_STATE.md`.

## Run

```bash
bash .factory/check.sh                                              # the gate: lint, types, tests, fixture, contract test, web build
cd pipeline && uv run hydro3d fixture --out ../web/public/fixture   # synthetic data, offline, about 1 s
cd pipeline && uv run hydro3d build --out ../web/public/data        # real data; downloads about 700 MB into pipeline/.cache
cd web && npm ci && npm run dev                                     # reads public/data, else public/fixture
cd web && npm run verify:data                                       # the contract checks on public/data; fails on synthetic data
cd web && npm run build && npx vite preview --port 4173             # the site as deployed
cd web && npm run verify:site -- http://127.0.0.1:4173/             # headless browser on a served site; --shots <dir> for screenshots
```

Needs `uv`, Node 22 and, for `verify:site`, a Chromium (`VERIFY_CHROMIUM_PATH`, or `npx playwright-core install chromium`). No API keys anywhere.

No data is in git. `data.yml` builds the real data monthly and publishes it as the asset of the release tagged `data`; `pages.yml` deploys the site with that asset on a push to `main`, a manual run, or when `data.yml` finishes, and then checks the live page. Synthetic data shows a badge and is refused by the deploy.

## Measured

All figures are from `uv run hydro3d build --out ../web/public/data` on 2026-12-14 (4 cores, inputs cached, Overture release `2026-11-18.0`), after the datum-shift fix to the DEM warp: 46.7 s wall, peak RSS 1.63 GB. The build before it, with the DEM warped afresh, took 56.8 s and wrote the same seven data files byte for byte (`sha256sum`).

| | |
| --- | --- |
| Grid | EPSG:2039, 50 m cells, 9,776 x 5,054 (49.4 M cells; 48.2 M inside the domain) |
| Segments | 51,734, with 633,190 vertices |
| Named segments | 7,729 |
| Localities | 1,770 (8 cities, 177 towns, 1,585 villages) |
| Lookup | 0.0025° cells over the domain |

| File | Size |
| --- | --- |
| `network.bin.gz` | 3.26 MB (budget 6) |
| `lookup.bin.gz` | 3.07 MB (budget 6) |
| `basins.geojson` | 0.32 MB |
| `localities.json` | 0.15 MB |
| `water.geojson`, `area.geojson`, `validation.json` | 0.04 MB |
| All data | 6.85 MB (budget 20) |
| `web/dist` without data | 2.0 MB; `main.js` 1,148 kB (319 kB gzip) |

| Stage | Seconds |
| --- | --- |
| Outlets | 2.7 |
| Fill, D8, upstream area | 21.2 |
| Network | 1.0 |
| Names | 4.1 |
| Lookup | 1.2 |
| Write | 1.8 |
| Basins and shares | 1.1 |
| Validation | 11.3 |

The DEM mosaic and warp took 5.5 s when not cached.

## Validation

`hydro3d build` writes all three parts to `validation.json` and exits 1 when a known destination is wrong or a data contract invariant fails.

**1. Known destinations: 12 of 12.** Each place is traced through the shipped lookup and network.

| Place | Reaches | Flow distance |
| --- | --- | --- |
| Tel Aviv | Mediterranean | 3.3 km |
| Haifa | Mediterranean | 4.4 km |
| West Jerusalem | Mediterranean | 81.0 km |
| Be'er Sheva | Mediterranean | 60.9 km |
| Nazareth | Mediterranean | 49.1 km |
| Jericho | Dead Sea | 19.3 km |
| Tiberias | Dead Sea | 167.2 km |
| Afula (35.33° E 32.61° N) | Dead Sea | 155.9 km |
| Kiryat Shmona | Dead Sea | 219.4 km |
| Arad | Dead Sea | 18.2 km |
| Eilat | Red Sea | 1.4 km |
| Nitzana | Mediterranean, through Sinai | 55.4 km |

Afula sits on the national divide: the checkpoint is on the Giv'at HaMoreh side, and the town centre drains to the Kishon and the Mediterranean.

**2. Agreement with OSM waterways**, which the network was not built from. Measured in EPSG:2039 inside the shares area, with stream burning off.

| | Length | Within 100 m | 150 m | 300 m |
| --- | --- | --- | --- | --- |
| Recall, OSM `river` | 792 km | 0.847 | 0.899 | 0.962 |
| Recall, OSM named `stream` | 8,496 km | 0.867 | 0.886 | 0.920 |
| Recall, both | 9,287 km | 0.865 | 0.888 | 0.923 |
| Precision, derived streams of 10 km² or more | 8,424 km | 0.789 | 0.811 | 0.846 |

Recall is the share of OSM length near a derived stream; precision is the share of derived length near any OSM waterway. Names are assigned from the same OSM lines, so names are not part of this measure.

**3. Shares against the reference page** (`yonatanback.com/streams`: SRTM with OSM burning; ours is Copernicus without). A sanity check, not a target.

| Destination | Ours, of 28,177 km² | Reference, of 28,197 km² | Difference |
| --- | --- | --- | --- |
| Mediterranean | 43.98 % | 44.5 % | -0.52 pp |
| Dead Sea | 46.32 % | 46.4 % | -0.08 pp |
| Red Sea | 2.14 % | 2.2 % | -0.06 pp |
| Mediterranean, through Sinai | 7.55 % | 7.0 % | +0.55 pp |
| Other | 0 % | | |

**Outside the build**, on the same day:

- `npm run verify:data`: 16 of 16 contract checks pass on the real data with the TypeScript reader (15.8 s). Every lookup cell traces to an outlet whose destination matches the lookup.
- `npm run verify:site -- http://127.0.0.1:4173/`: 97 of 97 checks pass in headless Chromium 158 (SwiftShader). Every data file matches its SHA-256 over HTTP. A click on each of the twelve places gives a card with the expected destination, in Hebrew, in English and on a 390 x 844 phone with reduced motion. No console error and no Content-Security-Policy violation.

## govmap layer 53

There is no automated comparison with the Survey of Israel's stream layer (govmap layer 53, `נחלים`). Its API refused anonymous requests from the build machine (400 "access denied", 403), and the site's terms forbid automated collection of layer data and use of its APIs without written consent. The pipeline never contacts govmap.

The card of every traced point links to govmap at that point with layer 53 on, for a check by eye. The link format is read from govmap's client code and was not opened from the build machine.

To add the comparison: written consent or an API token from the Survey of Israel (`api.govmap.gov.il`). With one, it becomes a fourth part of `validation.json`, computed like the OSM agreement.

## Data sources

| Source | Used for | Licence | Attribution |
| --- | --- | --- | --- |
| Copernicus DEM GLO-30 (AWS open data, 14 tiles, EGM2008 heights) | Hydrology | Copernicus DEM licence: free use with attribution | produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved |
| Overture Maps `base/water` and `divisions/division`, release resolved at build time (OpenStreetMap data) | Sea and Dead Sea outlets, stream names, localities, validation | ODbL-1.0 | © OpenStreetMap contributors, Overture Maps Foundation |
| Natural Earth 10 m admin 0, commit `ca96624` | Shares area; the Egypt polygon for `sinai` | Public domain | Made with Natural Earth |
| Mapzen terrain tiles on AWS (Terrarium; SRTM here) | The 3D terrain in the browser only | Free with attribution | Mapzen; SRTM terrain data courtesy of the U.S. Geological Survey |

`manifest.json` records each pipeline source with its URL, licence, attribution, fetch time and version or SHA-256; the map shows the short credits and an "about the data" dialog with the full list. The Copernicus wording is not yet checked against the licence PDF.

## Known limits

- **Unburned surface model.** GLO-30 is a DSM and no streams are burned in. On the coastal plain, where there is little slope, a derived line can leave the real channel: buildings, embankments and road fills steer it. Burning OSM lines would fix much of that and would make the OSM validation circular, so it waits for a spatial hold-out.
- **Two DEMs.** The lines come from Copernicus; the terrain they are draped on is SRTM. The two agree to the eye, not to the metre.
- **Lines are not water.** Most of these streams are dry most of the year. The map draws flow paths of 1 km² or more of upstream area, with no flow regime.
- **Cell-chain geometry.** Lines follow 50 m cell centres, simplified at 20 m, so they step at high zoom.
- **Sinai.** "Mediterranean, through Sinai" is the grid edge inside Egypt. The link to the Mediterranean through Wadi El-Arish is from the literature, not from this computation; the south edge in Egypt carries the same label although southern Sinai drains to the Red Sea.
- **Edges.** All depressions except the Dead Sea are filled (1.4 M cells, the deepest by 124.8 m). The Jafr basin in Jordan therefore spills off the east edge as "other". 5,385 rim cells west of 34.0° E have no elevation and count as outside.
- **Shares area.** Natural Earth's Israel and Palestine polygons, 28,177 km². Natural Earth draws the Golan inside Israel, so it is included; the dashed line on the map is this polygon.
- **Names.** A segment takes one name pair from OSM by share of length. Streams named only in Arabic stay unnamed, and a segment whose OSM names change along it keeps one.
- **Localities.** `city`, `town` and `village` are OSM's classes with no population rank: eight places are cities, among them Beitar Illit and Tulkarm.
- **DEM date.** GLO-30 was acquired by TanDEM-X in 2010 to 2015. The Dead Sea level in it is about -427 m; the shore has dropped since.
