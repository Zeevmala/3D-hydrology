# Review checklist (3D-hydrology: pipeline + web map)

A violation of any item is a blocking finding, except an item that starts with `(observe)`: the reviewer reports those without blocking, and you remove the mark once the weekly digest shows the item is right when it fires.

## Spatial correctness
- Every dataset has a known CRS. Hydrology rasters are EPSG:2039 (Israel TM Grid); everything handed to the web app is EPSG:4326 longitude, latitude. A conversion happens at a named boundary with `always_xy=True`.
- Lengths, areas, buffers and tolerances are computed in EPSG:2039, never in degrees. The web app does no metric geometry: every kilometre it shows was computed by the pipeline.
- Raster reads respect nodata and masks. Elevation is resampled by average or bilinear; classes and flow directions by nearest, never interpolated.
- Geometries are validated before overlay. Empty, invalid and mixed-type geometries are handled explicitly.
- (observe) Property tests: new or changed code that computes on coordinates, geometries or rasters has a Hypothesis (pipeline) or fast-check (web) test for each invariant it is meant to hold, with the input domain stated and the run derandomised.

## Hydrology and data
- The network is a forest: every segment's `next` chain ends at an outlet, upstream area never decreases downstream, and the destination is constant along a chain. A change to the pipeline keeps the tests that assert this.
- The map, the trace and the numbers come from the same files. Nothing is drawn from a second copy of the network.
- A change to `network.bin.gz`, `lookup.bin.gz` or `manifest.json` changes `docs/designs/3d-hydrology.md`, the Python writer, the TypeScript reader and the contract test together.
- Validation is against data the pipeline did not use to build the network. If stream burning is on, the report says so and gives the unburned figures.
- No govmap data is fetched, stored or shipped. The Survey of Israel's terms forbid automated collection; the app only links to govmap.
- Synthetic data is labelled on screen and never deployed.
- No data, tiles, imagery or credentials in git. Pipeline outputs are release assets.
- Every source has its licence, attribution and fetch date in `manifest.json` and its attribution on the map.

## Web
- Colours come from the Cartowolf tokens and pass the colour lint (`npm run colors`). No new hard-coded colour.
- Every array handed to the map library is `[lng, lat]`.
- Fetched text shown in the interface (stream and locality names) is set with `textContent`. No `innerHTML` with unescaped input.
- New interface text exists in Hebrew and English and renders right-to-left.
- Every service the web app calls stays keyless.
- A new dependency is justified in the commit message and does not duplicate one already installed.
