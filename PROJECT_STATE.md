# PROJECT_STATE: `3D-hydrology`

> Status and backlog. Last updated: 2026-12-14.

## Product

A 3D web map of where rain goes in Israel and its neighbours. Pick a point: the map draws the flow line to its sea over 3D terrain and names the streams on the way. Static site for GitHub Pages; data built by a Python pipeline in Actions and shipped as a release asset. Design: [`docs/designs/3d-hydrology.md`](docs/designs/3d-hydrology.md).

## Status: M0 to M2 built, not yet deployed

**Live:** none yet. **Branch:** `claude/festive-shannon-vucosy`. `852a20b` holds the pipeline, the web app and the workflows, but not `web/src/data/` (`format.ts`, `load.ts`, `trace.ts`): a bare `data/` in `.gitignore` hid it, so a checkout of `852a20b` fails the typecheck. The rule is anchored now and the directory shows as untracked; it and the review fixes below are in the working tree, not yet committed.

| | Milestone | State |
| --- | --- | --- |
| M0 | Scaffold, design, gate | the gate passes in the working tree; `npm run check` passes in a copy of the tracked and to-be-tracked files. Not yet verified from a fresh clone, which needs the commit |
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

### Verification log, after the review fixes (2026-12-14)

Same machine. These replace the figures above where they differ.

- `uv run hydro3d build --out ../web/public/data`: exit 0 twice. First run with the DEM warped afresh: 56.8 s, peak RSS 1.94 GB. Second, inputs cached: 46.7 s, 1.63 GB. 51,734 segments, 633,190 vertices, 7,729 named; 6.85 MB; known destinations 12 of 12. The seven data files of the two runs have the same SHA-256.
- `uv run pytest -q -m slow`: `5 passed, 71 deselected`.
- `npm run verify:data`: `Tests 16 passed (16)`.
- `npm run build && npx vite preview --port 4173`, then `npm run verify:site -- http://127.0.0.1:4173/ --shots <dir>`: `97 of 97 checks passed`, Chromium 158 on SwiftShader. Ten checks are new: Escape in the search box, Escape on the map, a point outside govmap's extent, the controls label, no status line left over, in Hebrew and in English.
- `npm run check` in a copy of `git ls-files -co --exclude-standard` (so with `web/src/data/`, without ignored files, fixture copied in): typecheck clean, `Tests 157 passed | 1 skipped (158)`, build done.
- Not run: the workflows; the WebGL2-missing path in a browser; `HYDRO3D_SITE_BASE` on Pages (a local build with it set writes `<base href="/3D-hydrology/" />` into `dist/404.html`).
- Seen in the screenshots: the sea is not tinted. The `med` basin outline now runs along the domain's west edge through the sea, because the basin holds its sea; before, it followed the coast.

### Review fixes (2026-12-14, after `852a20b`)

Each has a test that failed first, unless noted. The real data was rebuilt after the pipeline fixes.

- **DEM warp datum shift.** GDAL's warper applied the EPSG:2039 Helmert only inside its area of use; outside it (Golan, Jordan, Syria, Sinai) the DEM sat about 77 m off the grid. `dem.py` now names the shift in the target CRS, and the cache key includes it. `test_sources.py`.
- **South Sinai.** Egypt edge outlets on the south edge are `red` (Wadi Watir, Gulf of Aqaba), 12 outlets and 952 km²; the west edge stays `sinai`. `test_flow.py`, `test_real_output.py`. Design, glossary and decisions changed with it.
- **Basins hold their sea**, as the decision in force says. `test_basins.py`, `test_real_output.py`.
- **Validation reads the web app's lookup cell** on a cell edge (4 of 12 checkpoints read the cell to the west). `test_validate.py`.
- **Tests that pin what was unpinned**: the D8 slope rule (`test_flow.py`), the simplification tolerance as a Hausdorff bound (`test_network.py`), no fallback to the fixture on a 500 or an HTML answer (`load.test.ts`). Each was checked by breaking the code and seeing the test fail.
- **Card outside govmap's extent**: shown, without the link. `ui.test.ts`, `verify:site`.
- **Via rule**: the first segment counts for its part below the join. `trace.test.ts`. One existing expectation changed with the rule (a join at the middle of a 3.0 km segment is 1.5 km, no longer listed).
- **Search**: the name as written wins, so names that differ by a geresh are both reachable. `ui.test.ts`.
- **Terrain warning** shows only while no terrain tile has loaded; a failed fetch from another source is no longer taken for terrain. `terrain.test.ts`.
- **Escape** in the search box no longer closes the card or moves focus. `ui.test.ts`, `verify:site`.
- **Start failures** that are not the data have their own wording and clear the loading line; the error box has a close button. `ui.test.ts` (markup and strings only; the WebGL2 path was not run in a browser).
- **Controls landmark** has its own label. `ui.test.ts`, `verify:site`. The Hebrew wording (פקדי המפה, המפה לא נטענה) is to be checked by a Hebrew reader.
- **CSP** allows the terrain tile prefix only, and no S3 source for images. `ui.test.ts`; `verify:site` logs no violation.
- **404 page** gets an absolute `<base>` when `HYDRO3D_SITE_BASE` is set at build time. `build.test.ts`. Inert until `pages.yml` sets it (backlog 1).
- **`.gitignore`**: `data/` anchored; `*.npy`, `*.npz`, `*.pkl` added.

### Fixed during integration (2026-12-14)

- The basin tint was drawn over the hillshade and over the water: the terrain read as flat slabs and the Dead Sea had the basin colour. Order is now tint, relief, water; the relief is stronger (0.55).
- Stream labels were the water text colour on tinted land and hard to read; they use the land label colour.
- Village dots were drawn from zoom 9 with labels from zoom 11; a dot now appears with its label.
- On a phone the map controls covered the search button (a fixed 132 px offset under a 210 px header). The offset now follows the header's measured height; `verify:site` checks for overlap.
- The "on the way" row of the card was misaligned in Hebrew.
- The legend and the glossary said the shares area leaves the Golan out. It is inside (Natural Earth draws it in Israel); both now say so.

## Backlog

For a person first (an unattended run may not edit `.github/`, and three items need the owner's decision):

1. **Commit `web/src/data/`** (`format.ts`, `load.ts`, `trace.ts`) with the review fixes, by explicit path. Then run the gate in a fresh clone and record it here.
2. **Workflows have never run on GitHub.** Applied on 2026-12-14 but untested there: `data.yml` starts `pages.yml`; `pages.yml` sets `HYDRO3D_SITE_BASE` from `configure-pages`; every action is pinned to a commit (tags checked with `git ls-remote`) and uv to 0.11.32.
3. **Design approval.** `docs/designs/SITEMAP.md` records no approval. The design text was brought in line with the code on 2026-12-14, including three rule changes made with the review fixes (south Sinai is `red`, the via rule, the CSP). The owner approves or sends back.
4. (done) Debugging dumps in `pipeline/` deleted.
5. **M3 deploy.** Run `data.yml` once to create the `data` release, enable Pages with the Actions source, merge to `main`, and read the `verify-live` job. Then add `og:url` and `og:image`.
6. **M4 govmap comparison.** Ask the Survey of Israel for consent or a token. Until then the card links to layer 53 for a check by eye; the link itself has not been opened from the build machine.

Needs a contract or format decision:

7. **Same-named localities.** 35 display names (21 Hebrew, 14 English, counted on the 2026-12-14 data before the literal-match fix) resolve to another locality; true homonyms such as the two עראבה still do. The fix adds a disambiguator to the datalist value and to `?t=`, which changes the share link.
8. **Along-stream distance at the join.** The via rule prorates the first segment by vertex index. The exact figure needs the distance below the join in `lookup.bin.gz`: doc, writer, reader and contract test together.
9. **Stream memory.** The two stream GeoJSON sources hold about 69 MB of heap for the life of the map (MapLibre keeps the object). Not shown to matter on a phone; the remedy is tiles or sources split by Strahler order, which changes the design's "one binary file".
10. **Locality rank.** Carry Overture's population into `localities.json` and rank labels by it; today Beitar Illit outranks every town because OSM tags it a city. Changes the data contract.

Later:

11. **M5 burned variant** with a spatial hold-out, and sub-basins by named stream.
12. **Real endorheic sinks.** The Jafr basin spills off the east edge because every depression but the Dead Sea is filled.
13. **South Sinai card note.** South-edge outlets in Egypt are `red` now, and the card says "reaches the Red Sea" with no note that the last leg, to Nuweiba, is outside the grid. The data does not tell an edge outlet from a sea outlet; a note needs that, or a rule on the trail's last vertex.
14. **A `red` checkpoint in Sinai.** 34.5° E 29.4° N is checked by `pytest -m slow`, not by the build's known destinations; adding it there changes "twelve known places" across the docs and `verify:site`.
15. **`verify:site` on the 404 page**: fetch `<url>no/such/page` and check that its stylesheet and links answer 200. `vite preview` does not serve `404.html` for a miss, so this is for the live check.
16. **Label fallback.** Names known only in Arabic are dropped; mixed-direction names such as "(לי-און)שריגים" render out of order.
17. **Bundle.** `main.js` is 1.15 MB (320 kB gzip), all MapLibre; no code splitting.
18. **UI tests.** `showCard` and the Escape rule are tested with a hand-written stand-in for the DOM; the rest of the DOM code is covered only by `verify:site`, which is outside the gate. A DOM library for vitest is a new dependency.
19. **Copernicus attribution** wording against the licence PDF.
20. **Frame rate.** Only SwiftShader was available; nothing is known about real-GPU or phone performance.

## Data provenance

Recorded per build in `web/public/data/manifest.json` (`sources[]`: URL, licence, attribution, fetch time, version or SHA-256; one SHA-256 per DEM tile).

| Source | Version in the 2026-12-14 build | Licence |
| --- | --- | --- |
| Copernicus DEM GLO-30, `copernicus-dem-30m.s3.amazonaws.com` | 14 tiles, N29 to N33, E034 to E036; DSM, EGM2008 | Copernicus DEM licence, attribution required |
| Overture Maps `base/water`, `divisions/division` | release `2026-11-18.0` (OpenStreetMap data) | ODbL-1.0 |
| Natural Earth 10 m admin 0 countries | commit `ca96624a56bd078437bca8184e78163e5039ad19`, SHA-256 `239eec57…` | Public domain |
| Mapzen terrain tiles (browser only, not in the pipeline) | Terrarium, SRTM over the domain | Attribution: Mapzen, USGS |

No govmap data is fetched, stored or shipped. No data file is in git: outputs go to `web/public/data` (ignored) and to the `data` release.
