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

**Outlets.** A cell is an outlet when it is sea or Dead Sea. Sea comes from the Overture `ocean` polygons; the Dead Sea from the Overture salt-lake polygons there (both basins: the southern evaporation ponds are terminal too). The Kinneret is not an outlet: it is filled and the Jordan continues. Cells on the edge of the grid are outlets of kind "leaves the map".

**Flow.** `pyflwdir.dem.fill_depressions(outlets="edge")` on the DEM with outlet cells set to nodata, then D8 directions, then upstream area in km². `pyflwdir` is chosen because it installs from wheels, is numba-compiled and exposes the pieces separately. `richdem` does not build on Python 3.13, `pysheds` 0.5 fails on NumPy 2.5, and WhiteboxTools downloads a binary at run time.

**Destination.** Every outlet gets one of five destinations, and every cell inherits its outlet's:

| Code | Key | Rule for the outlet cell |
| --- | --- | --- |
| 1 | `med` | Sea, north of 30.5° N |
| 2 | `dead` | Dead Sea polygons |
| 3 | `red` | Sea, south of 30.5° N (Gulf of Aqaba) |
| 4 | `sinai` | Grid edge inside Egypt: the west edge south of the Gaza coast, and the south edge west of 34.9° E |
| 5 | `other` | Any other grid edge (Lebanon's Beqaa, the Damascus basin, the Jordanian plateau) |

`0` means no data. Code 4 is shown as "to the Mediterranean, through Sinai": the western Negev drains to Wadi El-Arish, which reaches the Mediterranean outside the grid. That link is from the literature, not from this computation, and the interface says so.

**Stream burning is off in v1.** Burning OSM lines into the DEM would improve the coastal plain, where a 30 m surface model has little slope to follow. It would also make validation against OSM circular. v1 ships the unburned network and reports its agreement with OSM. A burned variant needs a spatial hold-out and is a later ticket.

**Network.** Cells with upstream area ≥ `stream_km2` (default 1.0) are stream cells. A segment runs from a source or confluence to the next confluence or outlet. Each segment has: `next` (the segment it flows into, or -1), destination, Strahler order, upstream area at its downstream end, length, and the distance from its downstream end to the outlet. Geometry is the chain of cell centres, simplified in EPSG:2039 (Douglas-Peucker, `simplify_m` default 20), then converted to EPSG:4326. The last vertex of a segment is the first vertex of `next`.

**Names.** OSM waterway lines (through Overture) carry names. A segment takes the name that covers the largest share of its length within `name_tol_m` (default 150) in EPSG:2039, if that share is at least half. Hebrew and English are kept. Names are the only OSM input to the shipped network.

**Lookup.** A geographic grid (EPSG:4326, `lookup_deg` default 0.0025°, about 250 m) over the domain. For each cell centre the pipeline follows D8 to the first stream cell and records the segment, the vertex where the flow joins it, the total flow distance to the outlet and the destination.

**Shares.** The share of each destination over the union of the Natural Earth 10 m polygons for Israel and Palestine (West Bank and Gaza), in EPSG:2039. Natural Earth draws the Golan separately, so it is outside this area, as in the reference page. The polygon ships as `area.geojson` and is drawn on the map, so the reader sees what the percentages refer to.

**Modules.** One job each: `config.py` (parameters, domain), `sources.py` (download, checksum, cache), `dem.py` (mosaic, warp), `outlets.py`, `flow.py` (fill, D8, accumulation, destinations), `network.py` (segments, order, geometry), `names.py`, `lookup.py`, `basins.py`, `localities.py`, `formats.py` (the binary writers and readers), `validate.py`, `fixture.py` (synthetic terrain), `cli.py`.

**Commands.**

```bash
cd pipeline
uv run hydro3d build --out ../web/public/data      # everything, from the network; about 600 MB of inputs cached in .cache/
uv run hydro3d fixture --out ../web/public/fixture # small synthetic dataset, offline, deterministic
```

### 2. Data contract

All files are in one directory. The web app reads `data/` and falls back to `fixture/` in development only. Coordinates are EPSG:4326, `[lng, lat]`. Every length was computed by the pipeline in EPSG:2039; the web app does no metric geometry.

Binary files are gzip streams of little-endian data. The browser decodes them with `DecompressionStream("gzip")`. Arrays are 4-byte aligned so they can be viewed in place.

**`network.bin.gz`**

| Offset | Type | Content |
| --- | --- | --- |
| 0 | `u8[4]` | Magic `HYN1` |
| 4 | `u32` | `n_seg` |
| 8 | `u32` | `n_vert` (total vertices) |
| 12 | `u32` | `names_bytes` (length of the names block, before padding) |
| 16 | `u32[n_seg + 1]` | `vert_start`: segment `i` owns vertices `vert_start[i]` to `vert_start[i+1] - 1` |
| | `i32[n_seg]` | `next`: index of the downstream segment, `-1` at an outlet |
| | `i32[n_seg]` | `name`: index into the names block, `-1` for none |
| | `f32[n_seg]` | `uparea_km2` at the downstream end |
| | `f32[n_seg]` | `length_km` |
| | `f32[n_seg]` | `outlet_km`: from the downstream end to the outlet |
| | `u8[n_seg]` + pad to 4 | `dest` (1 to 5) |
| | `u8[n_seg]` + pad to 4 | `strahler` |
| | `i32[2 * n_vert]` | Vertices, interleaved `lng × 1e5`, `lat × 1e5`, ordered upstream to downstream |
| | `u8[names_bytes]` | UTF-8 JSON: `[{"he": string or null, "en": string or null}, ...]` |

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
| 40 | `i32[w*h]` | `seg`: segment the flow joins; `-1` no data (sea, outside the domain); `-2` reaches its outlet without joining a segment |
| | `u16[w*h]` + pad to 4 | `join`: vertex offset inside that segment (0 is its upstream end) |
| | `u16[w*h]` + pad to 4 | `dist`: flow distance to the outlet, in units of 0.1 km, capped at 6553.5 |
| | `u8[w*h]` + pad to 4 | `dest` (0 to 5) |

Rows run north to south. Cell `(row, col)` covers `lng0 + col*cell_deg` eastward and `lat0 - row*cell_deg` southward; the value was sampled at its centre.

**`manifest.json`**: `schema` (1), `generated_at`, `synthetic` (bool), `params`, `crs` (`{"grid": "EPSG:2039", "delivery": "EPSG:4326"}`), `domain` (`[west, south, east, north]`), `destinations` (code to key), `shares` (`{"area_km2", "by_dest": {"1": fraction, ...}}`), `counts` (segments, vertices, named segments, localities), `sources` (each: `id`, `name`, `url`, `licence`, `attribution`, `fetched_at`, `version` or `sha256`), `files` (each: `bytes`, `sha256`).

**`validation.json`**: see Validation.

**`basins.geojson`**: one `MultiPolygon` feature per destination, property `dest`. **`water.geojson`**: sea, Dead Sea and Kinneret polygons, property `kind` (`sea`, `dead`, `lake`). **`area.geojson`**: the polygon the shares are computed on. All simplified in EPSG:2039 to 100 m.

**`localities.json`**: `[{"he", "en", "lng", "lat", "kind"}]` for cities, towns and villages in Israel, the West Bank and Gaza, from Overture divisions.

A change to any of these changes this section, the Python writer, the TypeScript reader and the contract test together.

### 3. Validation

"Checked against a reference" has three parts, all written to `validation.json` by `hydro3d build` and shown in the README.

1. **Agreement with OSM waterways**, which the network was not built from. In EPSG:2039, inside the shares area: *recall* is the share of OSM `river` and named `stream` length lying within a tolerance of a derived stream; *precision* is the share of derived stream length with upstream area ≥ 10 km² lying within the tolerance of any OSM waterway. Reported at 100, 150 and 300 m, by OSM class. Names are assigned from the same lines, so names are not part of this measure.
2. **Known destinations.** A fixed list of places whose sea is not in doubt (Tel Aviv, Haifa, west Jerusalem, Be'er Sheva and Nazareth to the Mediterranean; Jericho, Tiberias, Afula, Kiryat Shmona and Arad to the Dead Sea; Eilat to the Red Sea; Nitzana through Sinai). Each is traced through the shipped lookup and network. Any miss fails the build.
3. **Shares against the reference page's published figures** (Mediterranean 44.5 %, Dead Sea 46.4 %, through Sinai 7.0 %, Red Sea 2.2 % of 28,197 km²). That page used SRTM with OSM burning; ours is Copernicus without. The report gives the difference in percentage points. It is a sanity check, not a target.

**govmap layer 53 is checked by eye.** The card for a traced point has a link that opens govmap at that point with layer 53 on. An automated comparison needs written consent or an API token from the Survey of Israel (`api.govmap.gov.il`); with one, it becomes a fourth part here.

### 4. Web app (`web/`)

Vite, strict TypeScript, MapLibre GL JS 6 (ESM, WebGL2), no UI framework. Cartowolf is copied into `web/src/design/` from `Zeevmala/factory` at `fcbb085`; colours come only from its tokens and `check-colors.mjs` is in the gate. Dark theme: the brand book pairs a dark interface with a dark map.

- **No third-party basemap.** The ground is the DEM (hillshade, plus sky), our water polygons, our streams and our own labels. One keyless dependency remains: terrain tiles.
- **Terrain**: `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png` (Terrarium, 256 px, CORS `*`), two `raster-dem` sources (mesh to z12, hillshade to z13), exaggeration 1.5 with a slider from 1 to 3. The tiles include the sea floor; a custom protocol sets elevations below 0 to 0 over the Mediterranean and the Gulf of Aqaba only, so the Dead Sea and the Jordan valley keep their depth. These tiles are SRTM and the network is Copernicus: at 30 m the two agree to well under a stream's drawn width, and the lines are draped, so the map is consistent to the eye but not to the metre.
- **Camera**: opens at zoom 8.2, 31.21° N 34.97° E, pitch 64, as in the 3D reference link. `maxPitch` 80, `hash: true`. `prefers-reduced-motion` turns off camera animation and the trail animation.
- **Streams**: one GeoJSON source built from `network.bin.gz`. Colour by destination from the categorical palette, in order, with `other` on the palette's other colour; width by log of upstream area; small streams appear as the zoom rises. Named streams are labelled along the line in the interface language. Labels use the style's `font-faces` with the bundled IBM Plex, which is how MapLibre 6 draws Hebrew.
- **Basins**: `cw.area()` fill by destination, toggled; outline is the divide.
- **Trace**: click or search → lookup cell → segment and join vertex → follow `next` to the outlet. The trail is the straight overland leg to the join vertex (dashed) and then the stream vertices. It is drawn in the selection colour above labels, one at a time. The card says where the drop ends, the distance, and the named streams it follows for 2 km or more, and links to the same point on govmap layer 53.
- **Legend**: the four shares as bars with numbers, and what area they refer to. Colour is never the only cue: each destination has its name beside its swatch.
- **Search**: localities by Hebrew or English name.
- **Languages**: Hebrew (default, RTL) and English (`?lang=en`), one typed string table, logical CSS properties.
- **Safety**: names from data are set with `textContent`. A Content-Security-Policy meta tag allows the site itself and the terrain host.
- **Synthetic data** shows a visible badge and is never deployed: the deploy workflow fails when `manifest.synthetic` is true.

Modules: `main.ts`, `config.ts`, `i18n.ts`, `data/{format,load,trace}.ts`, `map/{style,terrain,layers}.ts`, `ui/{card,legend,search,controls}.ts`.

### 5. Delivery

- `ci.yml`: the gate on every pull request and push to `main`.
- `data.yml`: manual and monthly. Runs `hydro3d build`, fails on a validation miss, uploads the data directory as the asset of the `data` release. Overture keeps about two releases online, so the release is resolved at run time and recorded in the manifest.
- `pages.yml`: on push to `main`. Downloads the `data` release asset, refuses synthetic data, builds, deploys to Pages, then checks the live site, including a range-less fetch of each data file and its checksum.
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
- Real data: the three validation parts above, and a headless-browser run of the built site.
