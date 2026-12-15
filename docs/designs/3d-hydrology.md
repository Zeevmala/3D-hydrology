# 3D-hydrology — design

## Context

A 3D web map of where rain goes in Israel and its neighbours. Touch any point: the map draws the flow line from there to its sea, over 3D terrain, and names the streams on the way. Streams are coloured by the sea they reach.

Three references set the brief (2026-12-14):

- **Function**: `yonatanback.com/streams` ("לאן הולך הגשם שלכם?"). A single HTML file with a 2D canvas and an embedded, precomputed network: 8,614 segments with upstream area, destination, a pointer to the next segment downstream, length and name, plus a 0.01° lookup grid from any point to its segment. Its stated sources are SRTM, OpenStreetMap names and CBS localities. We rebuild the method on our own data. Its data and text are not copied.
- **3D**: `omap.org.il` (MIT, `zomer-g/topo-il`). MapLibre terrain from a Terrarium `raster-dem`, two DEM sources (mesh and hillshade), exaggeration 1.5, sky, `maxPitch` 80. Its DEM is a TIN of Survey of Israel 5 m contours that stops at the border, and the right to redistribute it is not established. We take the rendering pattern, not the DEM.
- **Cross-validation**: govmap layer 53 (`נחלים`, `govmap:layer_water_flow`, Survey of Israel). Its API refused anonymous requests from the build machine (`400 access denied`, `403`), and the site's terms forbid automated collection of layer data and use of its APIs without written consent. So the pipeline does not touch govmap. See Validation.

Constraints from `factory/brain/STACK.md` and `PRINCIPLES.md`: static-first on GitHub Pages, batch work in Actions, no secrets in the browser, a known CRS at every boundary, lengths and areas in a projected CRS, no datasets in git, property tests for spatial invariants.

## Architecture

```
pipeline/ (Python >=3.12, uv, typed)                             web/ (Vite + strict TS, MapLibre GL JS 6)
Copernicus GLO-30 ─▶ ITM grid ─▶ fill ─▶ D8 ─▶ accumulation ─▶   network.bin.gz ─▶ stream layer, trace
Overture water polygons ─▶ outlets (sea, Dead Sea)               lookup.bin.gz  ─▶ point → segment
Overture waterways ─▶ names; validation only                     basins.geojson, water.geojson, area.geojson
Overture divisions ─▶ localities                                 localities.json ─▶ search
Natural Earth countries ─▶ the area the shares are computed on   manifest.json, validation.json ─▶ legend, credits
                                                                 terrain: AWS Terrarium tiles (keyless, CORS)
```

### 1. Hydrology (`pipeline/src/hydro3d/`)

**Domain.** Longitude 34.0 to 36.6, latitude 29.3 to 33.7 (EPSG:4326). It is wider than the country on purpose: the Jordan, the Yarmouk, the Zarqa and the eastern Arava wadis rise outside it, and a basin cut at the border gives wrong areas and wrong paths.

**Grid.** The DEM is warped once to EPSG:2039 (Israel TM Grid) at a square cell of `cell_m` (default 50 m; the DEM is about 30 m) with average resampling. Everything metric (D8 distances, cell areas, lengths, tolerances) is computed on this grid. Scale error of the TM projection across the domain is below 0.1 %, which is under the DEM's own error.

One datum shift is used everywhere: the Helmert of "Israel 1993 to WGS 84 (2)" (EPSG:1073). Its area of use is 34.17° to 35.69° E, 29.45° to 33.28° N, and the domain is wider on all four sides. pyproj (`grid.py`) applies it everywhere; GDAL's warper, given `EPSG:2039`, applies it only inside that area and no shift outside, which put the DEM about 77 m (1.5 cells) off the grid in the Golan, Jordan, Syria and Sinai. So `dem.py` hands the warper the same projection as a PROJ string with the Helmert written out (`WARP_GRID_CRS`), and a test warps a longitude and a latitude ramp at 36.3° E 33.0° N and compares them with `grid.py`. Measured after the fix: under 2 m there, about 1 m inside the area of use.

**Outlets.** Every cell has a kind: land, sea, Dead Sea, or outside the domain. Flow ends at a land cell that touches sea, Dead Sea or the outside.

- *Sea* is the Overture `ocean` polygons, grown over connected cells within `sea_flat_m` (0.01 m) of 0 m, because the polygons leave sea-level cells along the coast uncovered (2,206 cells, 5.5 km², grown in the 2026-12-14 build).
- *Dead Sea* is chosen by elevation, not by name or class: water polygons of at least `water_min_km2` (1 km²) whose median DEM elevation is below `dead_max_elev_m` (-380 m), grown over connected cells within `dead_flat_m` (1 m) of the water level. Overture has the northern basin as a named salt lake and the southern evaporation ponds as `salt_pond` and plain `water`, so a rule on class selects only one basin. Six polygons qualify; the level is -427 m. The build fails if the mask covers less than 70 % of the cells below -400 m.
- *The Kinneret is not an outlet*: it is filled and the Jordan continues. The build checks that the cell at its centre (35.59° E 32.82° N) is land and that flow from it reaches the Dead Sea over at least 100 km.
- *Outside* is every grid cell whose centre is outside the domain rectangle, which is curved in EPSG:2039.

(DECISIONS 2026-12-14, "The Dead Sea outlet is chosen by elevation".)

**Flow.** Our own priority flood (Barnes et al. 2014) in `flow.py`, compiled with numba through `_jit.py`. It fills depressions from the outlets inward, then sets D8 directions by steepest descent on the filled surface, with a diagonal drop divided by √2. On a flat, where no neighbour is lower, a cell points to the cell that flooded it, breadth-first from the spill point, so flow crosses a filled lake by the shortest 8-connected path. Upstream area is the count of cells draining through a cell times the cell area.

`pyflwdir` is a development dependency and a test oracle only: a test checks that our filled surface equals `pyflwdir.dem.fill_depressions`. It is not used for routing because it routes flats away from the spill: on a test flat, a cell 20 cells from the spill travelled 59. `richdem` does not build on Python 3.13, `pysheds` 0.5 fails on NumPy 2.5, and WhiteboxTools downloads a binary at run time. (DECISIONS 2026-12-14, "Depression filling and D8 are our own".)

**Destination.** Every outlet gets one of five destinations, and every cell inherits its outlet's:

| Code | Key | Rule for the outlet cell |
| --- | --- | --- |
| 1 | `med` | Sea, north of 30.5° N |
| 2 | `dead` | Dead Sea polygons |
| 3 | `red` | Sea, south of 30.5° N (Gulf of Aqaba); and the south grid edge inside Egypt |
| 4 | `sinai` | Any other grid edge inside Egypt: in this domain, the west edge south of the Gaza coast |
| 5 | `other` | Any other grid edge (Lebanon's Beqaa, the Damascus basin, the Jordanian plateau) |

`0` means no data. "Inside Egypt" is the Natural Earth polygon for Egypt. Code 4 is shown as "to the Mediterranean, through Sinai": the western Negev drains to Wadi El-Arish, which reaches the Mediterranean outside the grid. That link is from the literature, not from this computation, and the interface says so.

The south edge inside Egypt is `red`, not `sinai`: that water is Wadi Watir's and its neighbours', and it reaches the Gulf of Aqaba south of the grid. The cached Copernicus tile N29 E034 runs to 29.0° N; a priority flood over 29.00° to 29.32° N, traced from the three largest south-edge outlets, ends each at sea level at 34.687° E 29.002° N, the coast at Nuweiba. In the 2026-12-14 build this is 12 segment outlets carrying 952 km². All of it is outside the shares area, so the shares do not change. An outlet is on the south edge when its centre is within two cells of the 29.3° N parallel, measured in EPSG:2039. The card for these points says "reaches the Red Sea" without a note that the last leg is outside the grid; that note is a backlog item. (DECISIONS 2026-12-14, "An edge outlet inside Egypt on the south edge".)

**Stream burning is off in v1.** Burning OSM lines into the DEM would improve the coastal plain, where a 30 m surface model has little slope to follow. It would also make validation against OSM circular. v1 ships the unburned network and reports its agreement with OSM. A burned variant needs a spatial hold-out and is a later ticket.

**Network.** Cells with upstream area ≥ `stream_km2` (default 1.0) are stream cells. A segment runs from a source or confluence to the next confluence or outlet. Each segment has: `next` (the segment it flows into, or -1), destination, Strahler order, upstream area, length, and the distance from its downstream end to the outlet. The upstream area is taken at the segment's last cell before the confluence, not at the confluence cell it shares with `next`, so a tributary keeps its own area and its drawn width follows it. Geometry is the chain of cell centres, simplified in EPSG:2039 (Douglas-Peucker, `simplify_m` default 20), then converted to EPSG:4326 and rounded to 1e-5°. A test holds the drawn line within `simplify_m` of the D8 chain (Hausdorff distance), plus 1 m for the rounding. The last vertex of a segment is the first vertex of `next`. Segments are written in order of falling upstream area, so `next[i] < i`; that order is a property of this writer, and readers rely on the forest invariants only.

**Names.** OSM waterway lines (through Overture) carry names. A segment takes the name that covers the largest share of its length within `name_tol_m` (default 150) in EPSG:2039, if that share is at least half. Hebrew and English are kept. Names are the only OSM input to the shipped network.

**Lookup.** A geographic grid (EPSG:4326, `lookup_deg` default 0.0025°, about 250 m) over the domain. For each cell centre the pipeline follows D8 to the first stream cell and records the segment, the join vertex, the total flow distance to the outlet and the destination. The join vertex is the nearer of the two kept vertices that bracket the stream cell along the simplified line. A cell whose centre is on sea or Dead Sea is no data (`seg = -1`, `dest = 0`): a click on water has no flow path to draw. A point on a cell edge belongs to the cell east and south of it; the web app (`lookupCell`) and the pipeline's validation (`validate.trace`) both add 1e-9 of a cell before taking the floor, so that 34.775° E, whose quotient is 309.99999999999943, reads column 310 in both.

**Shares.** The share of each destination over the union of the Natural Earth 10 m polygons for Israel and Palestine (West Bank and Gaza) at commit `ca96624`, in EPSG:2039. Natural Earth draws the Golan inside Israel, so it is inside this area: 28,177 km², against the reference page's 28,197 km², so the reference counts it too. Sea and Dead Sea cells inside the area count toward `med`, `red` and `dead`: rain on the Dead Sea ends in the Dead Sea. The polygon ships as `area.geojson` and is drawn on the map, so the reader sees what the percentages refer to. (DECISIONS 2026-12-14, "The shares area is the union" and "Sea and Dead Sea cells count".)

**Modules.** One job each: `config.py` (parameters, domain, checkpoints), `grid.py` (the grid, and the one place coordinates change CRS), `geometry.py` (geometry cleaning, rasterisation, CRS conversion of shapes), `sources.py` (download, checksum, cache), `dem.py` (mosaic, warp), `outlets.py`, `flow.py` (fill, D8, accumulation, destinations), `_jit.py` (a typed wrapper around `numba.njit`), `network.py` (segments, order, geometry), `names.py`, `lookup.py`, `basins.py`, `localities.py`, `formats.py` (the binary writers and readers), `validate.py`, `pipeline.py` (the stages in order; the only code path, fed real inputs by `build` and synthetic ones by `fixture`), `fixture.py` (synthetic terrain), `cli.py`.

**Commands.**

```bash
cd pipeline
uv run hydro3d build --out ../web/public/data      # everything, from the network; about 700 MB of inputs cached in .cache/
uv run hydro3d fixture --out ../web/public/fixture # small synthetic dataset, offline, deterministic
uv run pytest -q -m slow                           # checks on the output of a real build, when there is one
cd ../web
npm run verify:data                                # the contract test's checks on public/data; fails on synthetic data
npm run verify:site -- <url>                       # a served site in headless Chromium
```

`build` exits 1 when a contract invariant fails on the files it wrote, when a known destination is wrong, or when a point of known kind (sea, Dead Sea, Kinneret) is classified otherwise.

### 2. Data contract

All files are in one directory. The web app reads `data/`; it reads `fixture/` only in development or with `?fixture=1`, and only when `data/manifest.json` answers 404. A `data/` that exists but is invalid is an error, never a reason to read the fixture. Coordinates are EPSG:4326, `[lng, lat]`. Every length was computed by the pipeline in EPSG:2039; the web app does no metric geometry.

Binary files are gzip streams of little-endian data. The browser decodes them with `DecompressionStream("gzip")`. Arrays are 4-byte aligned so they can be viewed in place.

**`network.bin.gz`**

| Offset | Type | Content |
| --- | --- | --- |
| 0 | `u8[4]` | Magic `HYN1` |
| 4 | `u32` | `n_seg` |
| 8 | `u32` | `n_vert` (total vertices) |
| 12 | `u32` | `names_bytes` (length of the names block) |
| 16 | `u32[n_seg + 1]` | `vert_start`: segment `i` owns vertices `vert_start[i]` to `vert_start[i+1] - 1` |
| | `i32[n_seg]` | `next`: index of the downstream segment, `-1` at an outlet |
| | `i32[n_seg]` | `name`: index into the names block, `-1` for none |
| | `f32[n_seg]` | `uparea_km2` at the last cell the segment does not share with `next` |
| | `f32[n_seg]` | `length_km` |
| | `f32[n_seg]` | `outlet_km`: from the downstream end to the outlet |
| | `u8[n_seg]` + pad to 4 | `dest` (1 to 5) |
| | `u8[n_seg]` + pad to 4 | `strahler` |
| | `i32[2 * n_vert]` | Vertices, interleaved `lng × 1e5`, `lat × 1e5`, ordered upstream to downstream |
| | `u8[names_bytes]` | UTF-8 JSON: `[{"he": string or null, "en": string or null}, ...]`. The last block; the writer adds no padding after it, and the reader accepts the file with or without |

Invariants: `next` chains end at `-1` with no cycle; `uparea_km2[next[i]] >= uparea_km2[i]`; `dest[next[i]] == dest[i]`; `outlet_km[i] == outlet_km[next[i]] + length_km[next[i]]`, or `0` at an outlet; every segment has at least two vertices.

**`lookup.bin.gz`**

| Offset | Type | Content |
| --- | --- | --- |
| 0 | `u8[4]` | Magic `HYL1` |
| 4 | `u32` | `width` |
| 8 | `u32` | `height` |
| 12 | `u32` | Reserved, 0 |
| 16 | `f64` | `lng0`: west edge |
| 24 | `f64` | `lat0`: north edge |
| 32 | `f64` | `cell_deg` |
| 40 | `i32[w*h]` | `seg`: segment the flow joins; `-1` no data (sea, Dead Sea, outside the domain); `-2` reaches its outlet without joining a segment |
| | `u16[w*h]` + pad to 4 | `join`: vertex offset inside that segment (0 is its upstream end); the nearer of the two vertices that bracket the point where the flow meets the stream |
| | `u16[w*h]` + pad to 4 | `dist`: flow distance to the outlet, in units of 0.1 km, capped at 6553.5 |
| | `u8[w*h]` + pad to 4 | `dest` (0 to 5) |

Rows run north to south. Cell `(row, col)` covers `lng0 + col*cell_deg` eastward and `lat0 - row*cell_deg` southward; the value was sampled at its centre. A point on an edge belongs to the cell east and south of it.

**`manifest.json`**: `schema` (1), `generated_at`, `synthetic` (bool), `params` (every field of `Config`, plus `grid`: `{"x0", "y0", "nrows", "ncols"}` in EPSG:2039), `crs` (`{"grid": "EPSG:2039", "delivery": "EPSG:4326"}`), `domain` (`[west, south, east, north]`), `destinations` (code to key), `shares` (`{"area_km2", "by_dest": {"1": fraction, ...}}`), `counts` (`segments`, `vertices`, `named_segments`, `localities`), `sources` (each: `id`, `name`, `url` (a string, or null for the synthetic source), `licence`, `attribution`, `fetched_at`, `version` and, where one file is fetched, `sha256`; the DEM source also has `files`: `[{"url", "sha256", "bytes"}]`, one per tile), `files` (an object keyed by file name, each `{"bytes", "sha256"}`, for the seven files other than the manifest, `validation.json` included).

**`validation.json`**: `schema` (1); `osm_agreement` (`crs`, `area`, `burned`, `tolerances_m`, `recall.{river,stream,all}.{length_km, within.{"100","150","300"}}`, `precision.{length_km, min_uparea_km2, within}`); `known_destinations` (`passed`, `total`, `places[{key, he, en, lng, lat, expected, got, ok, dist_km, segments}]`); `shares` (`ours.{area_km2, by_dest}`, `reference.{area_km2, by_dest, note}` or null, `difference_pp` or null); `outlets` (the cell counts behind the sea and Dead Sea masks); `failures` (messages; empty when the build passed). The web app does not read this file; the README does.

**`basins.geojson`**: one `MultiPolygon` feature per destination, property `dest`. A basin includes its sea and Dead Sea cells, so it covers the cells the shares are counted on and leaves no hole at the coast; the map draws water above the tint. Polygons are simplified together as a coverage, so a divide is one line shared by the two basins it separates. **`water.geojson`**: property `kind`: `sea` (clipped to the domain), `dead`, and `lake` for perennial water polygons of `lake_min_km2` (50 km²) or more, which in the domain is the Kinneret. **`area.geojson`**: the polygon the shares are computed on. All simplified in EPSG:2039 to 100 m.

**`localities.json`**: `[{"he", "en", "lng", "lat", "kind"}]` for cities, towns and villages in Israel, the West Bank and Gaza, from Overture divisions.

A change to any of these changes this section, the Python writer, the TypeScript reader and the contract test together.

### 3. Validation

"Checked against a reference" has three parts, all written to `validation.json` by `hydro3d build` and shown in the README.

1. **Agreement with OSM waterways**, which the network was not built from. In EPSG:2039, inside the shares area: *recall* is the share of OSM `river` and named `stream` length lying within a tolerance of a derived stream; *precision* is the share of derived stream length with upstream area ≥ 10 km² lying within the tolerance of any OSM waterway. Reported at 100, 150 and 300 m, by OSM class. Names are assigned from the same lines, so names are not part of this measure.
2. **Known destinations.** A fixed list of places whose sea is not in doubt (Tel Aviv, Haifa, west Jerusalem, Be'er Sheva and Nazareth to the Mediterranean; Jericho, Tiberias, Afula, Kiryat Shmona and Arad to the Dead Sea; Eilat to the Red Sea; Nitzana through Sinai). Each is traced through the shipped lookup and network, reading the same lookup cell the web app reads. Any miss fails the build. The Afula point is at 35.33° E 32.61° N, on the Giv'at HaMoreh side: Afula sits on the national divide and its centre (35.29° E 32.607° N) drains to the Kishon. The point was fixed before the first real build.
3. **Shares against the reference page's published figures** (Mediterranean 44.5 %, Dead Sea 46.4 %, through Sinai 7.0 %, Red Sea 2.2 % of 28,197 km²). That page used SRTM with OSM burning; ours is Copernicus without. The report gives the difference in percentage points. It is a sanity check, not a target.

**govmap layer 53 is checked by eye.** The card for a traced point has a link that opens govmap at that point with layer 53 on. An automated comparison needs written consent or an API token from the Survey of Israel (`api.govmap.gov.il`); with one, it becomes a fourth part here.

### 4. Web app (`web/`)

Vite, strict TypeScript, MapLibre GL JS 6 (ESM, WebGL2), no UI framework. Cartowolf is copied into `web/src/design/` from `Zeevmala/factory` at `fcbb085`; colours come only from its tokens and `check-colors.mjs` is in the gate. Dark theme: the brand book pairs a dark interface with a dark map.

- **No third-party basemap.** The ground is the DEM (hillshade, plus sky), our water polygons, our streams and our own labels. One keyless dependency remains: terrain tiles.
- **Terrain**: `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png` (Terrarium, 256 px, CORS `*`), two `raster-dem` sources (mesh to z12, hillshade to z13), exaggeration 1.5 with a slider from 1 to 3. The tiles include the sea floor; a custom protocol sets elevations below 0 to 0 over the Mediterranean and the Gulf of Aqaba only, so the Dead Sea and the Jordan valley keep their depth. These tiles are SRTM and the network is Copernicus: at 30 m the two agree to well under a stream's drawn width, and the lines are draped, so the map is consistent to the eye but not to the metre.
- **Camera**: opens at zoom 8.2, 31.21° N 34.97° E, pitch 64, as in the 3D reference link. `maxPitch` 80, `hash: true`. `prefers-reduced-motion` turns off camera animation and the trail animation.
- **Ground layers**, bottom to top: background, basin tint (opacity 0.1, a hint only), hillshade (strength 0.7), water, the shares-area outline (dashed).
- **Lit streams**, bottom to top: casing, a blurred glow in the stream's destination colour (3.6 times the line width; opacity grows with upstream area), the line, and on streams above 100 km² a pale core from the hydro ramp that strengthens to 10,000 km². The destination colour stays on the line; the glow and core only rank the streams by size. Values are `GLOW` in `web/src/config.ts`. A tint over the hillshade flattens the terrain, and a basin polygon over its own sea hides the water.
- **Streams**: one GeoJSON source built from `network.bin.gz`. Colour by destination from the categorical palette, in order, with `other` on the palette's other colour. Width is linear in log10 of upstream area (0.6 px at 1 km², plus 1.1 px per tenfold) times a zoom factor (0.45 at zoom 6, 0.8 at 10, 1.4 at 14). Smallest upstream area drawn: 150 km² below zoom 7, 60 from 7, 25 from 8, 10 from 9, 4 from 10, everything from 11.
- **Stream labels** are placed on a second GeoJSON source that joins consecutive segments of the same name into one line, simplified by the renderer at tolerance 4. Per-segment lines placed 0 labels out of 1,265 named features in view: a segment between two confluences is shorter than its name. The label lines are built in the browser from the same decoded arrays, so there is still one copy of the network on disk. Labels appear from zoom 8, for streams of twice the drawn threshold, in the interface language, with the style's `font-faces` and the bundled IBM Plex, which is how MapLibre 6 draws Hebrew. Towns are labelled from zoom 9 and villages from 11.
- **Memory**: the two stream sources hold the whole network as GeoJSON for the life of the map: about 69 MB of heap, measured on the first real build (51,720 segments; 22.9 MB as JSON). MapLibre keeps the object it was given. This is the cost of one binary file in place of tiles; see Departures.
- **Basins**: `cw.area()` fill by destination, toggled; outline is the divide.
- **Trace**: click, Enter on the map (from its centre) or search → lookup cell → segment and join vertex → follow `next` to the outlet. The trail is the straight overland leg to the join vertex (dashed) and then the stream vertices. It is drawn in the selection colour above labels, one at a time. The card says where the drop ends, the distance, and the named streams it follows for 2 km or more, and links to the same point on govmap layer 53. A point outside the extent govmap reads as ITM (reachable at sea, in Sinai and in Jordan) gets its card without the link.
- **"Follows for 2 km or more"** is the sum of `length_km` over the segments of that name on the path. The first segment counts for less: the smaller of (a) its length times the share of its vertex intervals below the join, and (b) the lookup distance minus its `outlet_km`. Bound (b) alone includes the overland leg and listed streams that were joined 0.3 km above their end. Bound (a) prorates a pipeline length by vertex index, so it is an estimate; the exact figure needs the along-stream distance at the join in the lookup, which is a contract change.
- **Legend**: the four shares as bars with numbers, and what area they refer to. Colour is never the only cue: each destination has its name beside its swatch.
- **Search**: localities by Hebrew or English name. The name as written wins over a match that ignores case, hyphens and apostrophes, so בית דג'ן and בית דגן are both reachable. Localities with the very same name are not told apart (35 display names in the 2026-12-14 data resolve to another locality); the fix changes the `?t=` share link and is a backlog item.
- **Failures**: a data error shows a box that can be closed, over a map without streams. Any other failure at start (no WebGL2) has its own wording. The terrain warning is shown only while no terrain tile has loaded. Escape closes the card unless focus is in a text field.
- **Languages**: Hebrew (default, RTL) and English (`?lang=en`), one typed string table, logical CSS properties.
- **Safety**: names from data are set with `textContent`. A Content-Security-Policy meta tag allows the site itself and, for `connect-src` only, the terrain tile prefix `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/`; the bare host is the shared endpoint of every S3 bucket.
- **Synthetic data** shows a visible badge and is never deployed: `vite build` leaves `fixture/` out of `dist` unless `HYDRO3D_FIXTURE_IN_BUILD=1`, and the deploy workflow fails when `manifest.synthetic` is true.
- **404 page**: `vite build` gives `404.html` an absolute `<base>` when `HYDRO3D_SITE_BASE` is set (`/3D-hydrology/` on Pages), because Pages serves that one file at any missing path. Unset, the page keeps relative URLs, which break below the first path level.

Modules: `main.ts`, `config.ts`, `i18n.ts`, `data/{format,load,trace}.ts`, `geo/itm.ts` (EPSG:4326 to ITM for the govmap link only; no length or area is measured with it), `map/{style,terrain,layers}.ts`, `ui/{card,legend,search,controls,dom}.ts`.

### 5. Delivery

- `ci.yml`: the gate on every pull request and push to `main`.
- `data.yml`: manual and monthly. Runs `hydro3d build`, fails on a validation miss, runs the real-data tests (`pytest -m slow`) and `npm run verify:data`, then uploads the data directory as the asset of the `data` release. Overture keeps about two releases online, so the release is resolved at run time and recorded in the manifest. Its publish job then starts `pages.yml` on `main`, so a new asset is deployed.
- `pages.yml`: on push to `main` and by hand. Downloads the `data` release asset, refuses synthetic data, runs the whole gate with the data present (its last step is the build that is deployed), runs `npm run verify:data`, checks that `dist` holds `data/` and no `fixture/`, deploys to Pages, then runs `npm run verify:site` against the live URL: each data file against its SHA-256 over HTTP, and the twelve known places traced in a headless browser in Hebrew, in English and on a phone.
- `verify:data` and `verify:site` are outside the gate, which stays offline and reads only the fixture.
- Size budget: `network.bin.gz` ≤ 6 MB, `lookup.bin.gz` ≤ 6 MB, everything ≤ 20 MB. Measured figures are in the README.

## Departures from STACK

- **Streams are one binary file, not PMTiles.** The trace needs the whole topology in the browser, and drawing from the same geometry keeps the trail exactly on the line. Tiles would add a second copy that can disagree with the first. Recorded in `docs/brain/DECISIONS.md`. PMTiles returns if the stream threshold drops far enough to pass the size budget.

## Milestones

| | Deliverable | Done when |
| --- | --- | --- |
| M0 | Scaffold, design, gate | `bash .factory/check.sh` passes |
| M1 | Pipeline on real data | `hydro3d build` writes every file; known destinations all pass |
| M2 | 3D map, trace, search, legend, he/en | Trace from the twelve known places renders in a headless browser with no console error |
| M3 | Deploy | Pages serves the site with real data; live check passes |
| M4 | govmap comparison | Needs consent or a token from the Survey of Israel |
| M5 | Burned variant with a spatial hold-out; sub-basins by named stream | Later tickets |

## Verification

- Pipeline: pytest on synthetic terrain with known answers (a tilted plane, a cone, a two-outlet ridge), Hypothesis for the invariants in the data contract and for the EPSG:2039 ↔ EPSG:4326 round trip, mypy strict, ruff.
- Contract: the gate writes the fixture with the Python writer and the web test reads it with the TypeScript reader and checks the invariants again.
- Web: vitest for the decoder and the trace (fast-check: every trace ends at an outlet, never revisits a segment, and its destination matches the lookup), typecheck, colour lint, build.
- Real data: the three validation parts above, `pytest -m slow` on the built files, `npm run verify:data`, and `npm run verify:site` on the built site.

### Measured, 2026-12-14

From `web/public/data/manifest.json` and `validation.json`, built with Overture `2026-11-18.0` on 4 cores after the datum-shift fix.

| | |
| --- | --- |
| Grid | 9,776 x 5,054 cells of 50 m; 48.2 M in the domain, 38.8 M land |
| Network | 51,734 segments, 633,190 vertices, 7,729 named segments; 1,770 localities |
| Files | `network.bin.gz` 3.26 MB, `lookup.bin.gz` 3.07 MB, `basins.geojson` 0.32 MB, all seven 6.85 MB (budgets 6, 6 and 20) |
| Build | 46.7 s with inputs cached (flow 21.2 s, validation 11.3 s); the DEM mosaic and warp add about 5.5 s when not cached; peak RSS 1.63 GB |
| Known destinations | 12 of 12 |

| Shares of 28,177 km² | Ours | Reference page, of 28,197 km² | Difference |
| --- | --- | --- | --- |
| Mediterranean | 43.98 % | 44.5 % | -0.52 pp |
| Dead Sea | 46.32 % | 46.4 % | -0.08 pp |
| Red Sea | 2.14 % | 2.2 % | -0.06 pp |
| Mediterranean, through Sinai | 7.55 % | 7.0 % | +0.55 pp |
| Other | 0 % | | |

| OSM agreement, inside the shares area, no burning | Length | Within 100 m | 150 m | 300 m |
| --- | --- | --- | --- | --- |
| Recall, OSM `river` | 792 km | 0.847 | 0.899 | 0.962 |
| Recall, OSM named `stream` | 8,496 km | 0.867 | 0.886 | 0.920 |
| Recall, both | 9,287 km | 0.865 | 0.888 | 0.923 |
| Precision, derived streams of 10 km² or more | 8,424 km | 0.789 | 0.811 | 0.846 |

The datum-shift fix moved these figures in the fourth decimal: the shares area lies almost wholly inside the Helmert's area of use, where the DEM was already in place. The 77 m displacement was outside it, where nothing in this table is measured.
