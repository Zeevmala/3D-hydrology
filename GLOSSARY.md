# Glossary

Names used in code, data and prose. Use these terms; do not invent synonyms.

| Term | Meaning |
| --- | --- |
| domain | The rectangle hydrology is computed on: longitude 34.0 to 36.6, latitude 29.3 to 33.7 (EPSG:4326). |
| grid | The EPSG:2039 raster of square cells (`cell_m`) covering the domain. |
| outlet | A cell where flow ends: sea, Dead Sea, or the edge of the grid. |
| destination | Where an outlet's water ends up. Codes: 1 `med`, 2 `dead`, 3 `red`, 4 `sinai`, 5 `other`; 0 is no data. |
| upstream area | Area draining through a cell, in km² (`uparea_km2`). |
| stream cell | A cell whose upstream area is at least `stream_km2`. |
| segment | A run of stream cells between confluences, or from a source to a confluence, or to an outlet. |
| next | The segment a segment flows into; -1 at an outlet. |
| network | All segments with their `next` pointers: a forest rooted at outlets. |
| lookup | The EPSG:4326 grid that maps a point to the segment its flow joins. |
| join | The vertex of a segment where overland flow from a lookup cell meets it. |
| trace | The path from a point to its outlet: an overland leg, then segments along `next`. |
| trail | The trace as drawn on the map. |
| basin | All cells with the same destination. |
| divide | The boundary between two basins. |
| shares | The fraction of the shares area that drains to each destination. |
| shares area | The union of the Natural Earth 10 m polygons for Israel and Palestine (West Bank and Gaza). Natural Earth draws the Golan inside Israel, so it is included. |
| fixture | The small synthetic dataset written by `hydro3d fixture`. Never deployed. |
