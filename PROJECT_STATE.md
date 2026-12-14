# PROJECT_STATE: `3D-hydrology`

> Status and backlog. Last updated: 2026-12-14.

## Product

A 3D web map of where rain goes in Israel and its neighbours. Pick a point: the map draws the flow line to its sea over 3D terrain and names the streams on the way. Static site for GitHub Pages; data built by a Python pipeline in Actions and shipped as a release asset. Design: [`docs/designs/3d-hydrology.md`](docs/designs/3d-hydrology.md).

## Status: M0 to M2 built, not yet deployed

**Live:** none yet. **Branch:** `claude/festive-shannon-vucosy`, nothing committed past the scaffold (`5c9dff7`).

| | Milestone | State |
| --- | --- | --- |
| M0 | Scaffold, design, gate | done: the gate passes from a clean tree |
| M1 | Pipeline on real data | done: every file written, 12 of 12 known destinations |
| M2 | 3D map, trace, search, legend, he/en | done: twelve places traced in a headless browser, no console error |
| M3 | Deploy | workflows written and linted; never run on GitHub |
| M4 | govmap comparison | blocked: needs consent or a token from the Survey of Israel |
| M5 | Burned variant with a spatial hold-out; sub-basins by named stream | not started |

### Verification log (2026-12-14)

All commands were run on the build machine (4 cores, Python 3.13, Node 22) on this date.

- `rm -rf web/public/fixture && (cd pipeline && uv sync --frozen) && bash .factory/check.sh`: exit 0. Pipeline `67 passed, 3 deselected`; ruff and mypy clean; web `No hand-written colours.`, `Tests 137 passed | 1 skipped (138)`, `vite build` done. The skipped test is the guard that fails when the fixture is missing and `CI` is set.
- `npx vitest run tests/contract.test.ts --reporter=verbose`: the 15 contract tests ran on the fixture the Python writer had just written; none skipped.
- `uv run hydro3d build --out ../web/public/data` (inputs cached): exit 0, 46.0 s, peak RSS 1.63 GB, 6.86 MB of output, known destinations 12 of 12. The seven data files are byte-identical to the previous build of the same day.
- `uv run pytest -q -m slow`: `3 passed, 67 deselected`.
- `npm run verify:data`: `Tests 16 passed (16)`, 15.8 s. With `HYDRO3D_DATA_DIR=public/fixture` it fails on `synthetic`, as intended.
- `npm run build && npx vite preview --port 4173`, then `npm run verify:site -- http://127.0.0.1:4173/ --shots <dir>`: `87 of 87 checks passed`, headless Chromium 158 on SwiftShader. Data files match their SHA-256 over HTTP; twelve places traced by click in Hebrew, in English and on a 390 x 844 phone with reduced motion; no console error, no CSP violation.
- `actionlint` 1.7.7 on `ci.yml`, `data.yml`, `pages.yml`: clean (without shellcheck). `yaml.safe_load` parses all four workflow files.

### Fixed during integration (2026-12-14)

- The basin tint was drawn over the hillshade and over the water: the terrain read as flat slabs and the Dead Sea had the basin colour. Order is now tint, relief, water; the relief is stronger (0.55).
- Stream labels were the water text colour on tinted land and hard to read; they use the land label colour.
- Village dots were drawn from zoom 9 with labels from zoom 11; a dot now appears with its label.
- On a phone the map controls covered the search button (a fixed 132 px offset under a 210 px header). The offset now follows the header's measured height; `verify:site` checks for overlap.
- The "on the way" row of the card was misaligned in Hebrew.
- The legend and the glossary said the shares area leaves the Golan out. It is inside (Natural Earth draws it in Israel); both now say so.

## Backlog

1. **M3 deploy.** Run `data.yml` once to create the `data` release, enable Pages with the Actions source, merge to `main`, and read the `verify-live` job. Then add `og:url` and `og:image`.
2. **M4 govmap comparison.** Ask the Survey of Israel for consent or a token. Until then the card links to layer 53 for a check by eye; the link itself has not been opened from the build machine.
3. **M5 burned variant** with a spatial hold-out, and sub-basins by named stream.
4. **Locality rank.** Carry Overture's population into `localities.json` and rank labels by it; today Beitar Illit outranks every town because OSM tags it a city. Changes the data contract.
5. **Real endorheic sinks.** The Jafr basin spills off the east edge because every depression but the Dead Sea is filled.
6. **South Sinai.** South-edge outlets in Egypt are labelled `sinai`; the southern ones drain to the Red Sea.
7. **Label fallback.** Names known only in Arabic are dropped; mixed-direction names such as "(לי-און)שריגים" render out of order.
8. **`404.html`** uses a relative stylesheet path and breaks under a nested missing path.
9. **Bundle.** `main.js` is 1.15 MB (319 kB gzip), all MapLibre; no code splitting.
10. **UI tests.** DOM code is covered only by `verify:site`, which is outside the gate because it needs terrain tiles and a browser.
11. **Copernicus attribution** wording against the licence PDF.
12. **Frame rate.** Only SwiftShader was available; nothing is known about real-GPU or phone performance.

## Data provenance

Recorded per build in `web/public/data/manifest.json` (`sources[]`: URL, licence, attribution, fetch time, version or SHA-256; one SHA-256 per DEM tile).

| Source | Version in the 2026-12-14 build | Licence |
| --- | --- | --- |
| Copernicus DEM GLO-30, `copernicus-dem-30m.s3.amazonaws.com` | 14 tiles, N29 to N33, E034 to E036; DSM, EGM2008 | Copernicus DEM licence, attribution required |
| Overture Maps `base/water`, `divisions/division` | release `2026-11-18.0` (OpenStreetMap data) | ODbL-1.0 |
| Natural Earth 10 m admin 0 countries | commit `ca96624a56bd078437bca8184e78163e5039ad19`, SHA-256 `239eec57…` | Public domain |
| Mapzen terrain tiles (browser only, not in the pipeline) | Terrarium, SRTM over the domain | Attribution: Mapzen, USGS |

No govmap data is fetched, stored or shipped. No data file is in git: outputs go to `web/public/data` (ignored) and to the `data` release.
