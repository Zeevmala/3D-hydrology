# hydro3d pipeline

Derives the stream network, the destinations and the point lookup from the Copernicus GLO-30 DEM on an EPSG:2039 grid, and writes the files in `docs/designs/3d-hydrology.md`, "Data contract".

```bash
uv run hydro3d fixture --out ../web/public/fixture   # synthetic, offline, about 1 s
uv run hydro3d build --out ../web/public/data        # real data; about 700 MB cached in .cache/
uv run ruff check . && uv run ruff format --check . && uv run mypy
uv run pytest -q -m "not slow and not network"       # the gate's tests
uv run pytest -q -m slow                             # checks on the output of a real build, if present
```

`build` exits non-zero when a contract invariant fails on the files it wrote, when a place of known destination traces to the wrong one, or when a point of known kind (sea, Dead Sea, Kinneret) is classified otherwise.

## Stages

| Module | Job |
| --- | --- |
| `sources.py` | Downloads with sha256 and cache; Overture extracts through DuckDB; Natural Earth at a pinned commit |
| `dem.py` | Mosaic of the tiles, one warp to the grid (average), with the datum shift of `grid.py` named in the target CRS |
| `outlets.py` | Sea, Dead Sea, outside, land; grown over the DEM's own water surface |
| `flow.py` | Priority-flood fill, D8, upstream area, destinations, flow distance |
| `network.py` | Segments from the D8 graph, Strahler order, simplified and quantised geometry |
| `names.py` | Names from OSM waterway lines by share of length |
| `lookup.py` | One upstream pass for the first stream cell, then sampling at lookup centres |
| `basins.py` | Shares, `basins.geojson`, `water.geojson`, `area.geojson` |
| `localities.py` | Cities, towns and villages for search |
| `formats.py` | Writers and readers of `network.bin.gz` and `lookup.bin.gz` |
| `validate.py` | Contract checks and the three parts of validation |
| `fixture.py` | Synthetic inputs for the same `pipeline.run` |
| `grid.py`, `geometry.py` | The grid and the CRS boundary; geometry cleaning and rasterisation |
| `pipeline.py`, `_jit.py` | The stages in order, for `build` and `fixture` alike; a typed wrapper around `numba.njit` |

## validation.json

```
schema              1
osm_agreement       crs, area, burned, tolerances_m,
                    recall.{river,stream,all}.{length_km, within.{"100","150","300"}},
                    precision.{length_km, min_uparea_km2, within.{...}}
known_destinations  passed, total, places[{key, he, en, lng, lat, expected, got, ok, dist_km, segments}]
shares              ours.{area_km2, by_dest}, reference.{area_km2, by_dest, note} or null, difference_pp or null
outlets             cell counts behind the sea and Dead Sea masks
failures            messages; empty when the build passed
```

## Measured (2026-12-14, 4 cores, Overture 2026-11-18.0)

50 m cells, grid 9776 x 5054. Build with inputs cached: 46.7 s, peak RSS 1.63 GB; 56.8 s and 1.94 GB when the DEM is warped afresh. 51,734 segments, 633,190 vertices, 7,729 named segments. `network.bin.gz` 3.26 MB, `lookup.bin.gz` 3.07 MB, all files 6.85 MB.
