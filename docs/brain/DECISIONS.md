# Decisions

Decisions for this project, and why. Append; never edit an entry. A new entry says what it replaces.

Format: `YYYY-MM-DD: decision. Why. (replaces YYYY-MM-DD, if it does)`

- 2026-12-14: The repo is laid out as `pipeline/` (Python, uv) and `web/` (Vite, strict TypeScript, MapLibre GL JS 6, no UI framework), as in darkmap. The interface is a map, a legend, a card and a search box.
- 2026-12-14: Elevation for hydrology is Copernicus GLO-30, not the omap DEM. The omap DEM is a TIN of Survey of Israel contours: it stops at the border, which truncates the Jordan, Yarmouk and Arava basins, and the right to redistribute it is not established.
- 2026-12-14: Hydrology runs on an EPSG:2039 grid over longitude 34.0 to 36.6, latitude 29.3 to 33.7. The domain is wider than the country so that basins are whole; the projected grid makes D8 distances and cell areas metric without per-row corrections.
- 2026-12-14: Flow routing uses pyflwdir. richdem does not build on Python 3.13, pysheds 0.5 fails on NumPy 2.5 (`numpy.in1d`), and WhiteboxTools downloads a binary at run time.
- 2026-12-14: No stream burning in v1. Burning OSM lines into the DEM and then validating against OSM is circular. The unburned network ships with its measured agreement; a burned variant needs a spatial hold-out first.
- 2026-12-14: govmap layer 53 is not fetched, stored or shipped. Its API refused anonymous requests (400 "access denied", 403) and the site's terms forbid automated collection of layer data and use of its APIs without written consent. The app links to govmap for a check by eye; an automated comparison waits for consent or an API token from the Survey of Israel.
- 2026-12-14: Streams ship as one binary file (`network.bin.gz`) drawn through a GeoJSON source, not as PMTiles. The trace needs the whole topology in the browser, and one copy of the geometry keeps the trail on the line. This departs from STACK's "PMTiles for tiles" and is revisited if the file passes 6 MB.
- 2026-12-14: No third-party basemap. The ground is hillshade from the DEM plus our own water, streams and labels. The only external service is the keyless AWS Terrarium terrain tiles. A vector basemap adds a host with no SLA and nothing this map needs.
- 2026-12-14: The area shares are computed over the Natural Earth 10 m polygons for Israel and Palestine, which leave the Golan out, and that polygon is drawn on the map. This matches the reference page's definition, so the two sets of figures can be compared.
- 2026-12-14: Cartowolf is copied into `web/src/design/` from `Zeevmala/factory` at `fcbb085`. Copies drift; record the commit again when they are refreshed.
- 2026-12-14: The reference page's embedded data and text are not copied. The method (D8 from a DEM, destination per basin, lookup grid to a segment chain) is rebuilt on open data with its own validation.
