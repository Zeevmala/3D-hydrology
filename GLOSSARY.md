# Glossary

Names used in code, data and prose. Use these terms; do not invent synonyms.

| Term | Meaning |
| --- | --- |
| domain | The rectangle hydrology is computed on: longitude 34.0 to 36.6, latitude 29.3 to 33.7 (EPSG:4326). |
| grid | The EPSG:2039 raster of square cells (`cell_m`) covering the domain. |
| outlet | A land cell where flow ends: it touches sea, Dead Sea, or the outside of the domain. |
| destination | Where an outlet's water ends up. Codes: 1 `med`, 2 `dead`, 3 `red`, 4 `sinai`, 5 `other`; 0 is no data. |
| `red` | Sea south of 30.5° N (the Gulf of Aqaba), and the south edge of the domain inside Egypt, whose water reaches that gulf outside the grid. |
| `sinai` | Any other edge of the domain inside Egypt: the west edge, which Wadi El-Arish crosses on its way to the Mediterranean. Shown as "Mediterranean, through Sinai". |
| `other` | Any other edge of the domain. |
| upstream area | Area draining through a cell, in km² (`uparea_km2`). For a segment: at its last cell before the confluence it shares with `next`. |
| stream cell | A cell whose upstream area is at least `stream_km2`. |
| segment | A run of stream cells between confluences, or from a source to a confluence, or to an outlet. |
| next | The segment a segment flows into; -1 at an outlet. |
| network | All segments with their `next` pointers: a forest rooted at outlets. |
| lookup | The EPSG:4326 grid that maps a point to the segment its flow joins. Sea and Dead Sea cells are no data. A point on a cell edge belongs to the cell east and south of it. |
| join | The vertex of a segment where overland flow from a lookup cell meets it: the nearer of the two vertices that bracket the meeting point. |
| trace | The path from a point to its outlet: an overland leg, then segments along `next`. |
| trail | The trace as drawn on the map. |
| basin | All cells with the same destination, its sea or Dead Sea cells included. |
| divide | The boundary between two basins. |
| shares | The fraction of the shares area that drains to each destination. Water cells count. |
| shares area | The union of the Natural Earth 10 m polygons for Israel and Palestine (West Bank and Gaza). Natural Earth draws the Golan inside Israel, so it is included: 28,177 km². |
| checkpoint | A place of known destination, traced through the shipped files by the build (`CHECKPOINTS`). |
| via | The named streams a trace follows for 2 km or more, listed on the card. |
| fixture | The small synthetic dataset written by `hydro3d fixture`. Never deployed. |
