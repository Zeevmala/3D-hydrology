"""Contract checks on the written files, and the three parts of validation.

Everything here reads the network and the lookup as the web app does: in their delivered form.
Metric work (OSM agreement) is done on the EPSG:2039 chains the network was written from.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass

import numpy as np
import shapely
from numpy.typing import NDArray
from shapely.geometry.base import BaseGeometry

from hydro3d.config import DESTINATIONS, LOOKUP_NO_DATA, LOOKUP_NO_SEGMENT, Checkpoint
from hydro3d.formats import DIST_UNIT_KM, Lookup, Network
from hydro3d.grid import Grid
from hydro3d.names import Waterways
from hydro3d.network import Chains

# A point on a cell edge belongs to the cell east and south of it. The same nudge as `lookupCell`
# in web/src/data/format.ts, so validation reads the cell the web app reads: (34.775 - 34.0) / 0.0025
# is 309.99999999999943 in floating point.
EDGE_NUDGE = 1e-9


def check_network(network: Network) -> list[str]:
    """Every way the network breaks the invariants of the data contract; empty when it holds."""
    problems: list[str] = []
    n = network.n_seg
    start = network.vert_start.astype(np.int64)
    if start.size != n + 1 or (n >= 0 and (start[0] != 0 or start[-1] != network.n_vert)):
        return ["vert_start does not span the vertices"]
    if (np.diff(start) < 2).any():
        problems.append("a segment has fewer than two vertices")
    nxt = network.next.astype(np.int64)
    if ((nxt < -1) | (nxt >= n)).any():
        return [*problems, "next points outside the network"]
    has = nxt >= 0

    hops = nxt.copy()
    for _ in range(n + 1):
        moving = hops >= 0
        if not moving.any():
            break
        hops[moving] = nxt[hops[moving]]
    else:
        problems.append("a next chain does not end at -1")

    down = nxt[has]
    if (network.uparea_km2[down] < network.uparea_km2[has]).any():
        problems.append("upstream area decreases downstream")
    if (network.dest[down] != network.dest[has]).any():
        problems.append("destination changes along a chain")
    if ((network.dest < 1) | (network.dest > max(DESTINATIONS))).any():
        problems.append("a segment has a destination outside 1..5")
    expected = (network.outlet_km[down] + network.length_km[down]).astype(np.float32)
    if not np.array_equal(network.outlet_km[has], expected):
        problems.append("outlet_km is not outlet_km[next] + length_km[next]")
    if (network.outlet_km[~has] != 0).any():
        problems.append("outlet_km is not 0 at an outlet")
    if not (network.length_km > 0).all():
        problems.append("a segment has no length")
    last = network.verts[start[1:] - 1][has]
    first = network.verts[start[:-1]][down]
    if not np.array_equal(last, first):
        problems.append("the last vertex of a segment is not the first vertex of next")
    if ((network.name < -1) | (network.name >= len(network.names))).any():
        problems.append("a name index is outside the names block")
    if (network.strahler[down] < network.strahler[has]).any() or (n and int(network.strahler.min()) < 1):
        problems.append("Strahler order decreases downstream or is below 1")
    return problems


def check_lookup(lookup: Lookup, network: Network) -> list[str]:
    """Every way the lookup disagrees with the network or the contract; empty when it holds."""
    problems: list[str] = []
    seg = lookup.seg
    if ((seg < LOOKUP_NO_SEGMENT) | (seg >= network.n_seg)).any():
        return ["a lookup cell names a segment that does not exist"]
    joined = seg >= 0
    counts = np.diff(network.vert_start.astype(np.int64))
    if (lookup.join[joined] >= counts[seg[joined]]).any():
        problems.append("a join vertex is outside its segment")
    if (lookup.dest[joined] != network.dest[seg[joined]]).any():
        problems.append("a lookup destination differs from its segment's")
    if (lookup.dest[seg == LOOKUP_NO_DATA] != 0).any():
        problems.append("a no-data cell has a destination")
    live = seg != LOOKUP_NO_DATA
    if ((lookup.dest[live] < 1) | (lookup.dest[live] > max(DESTINATIONS))).any():
        problems.append("a land cell has no destination")
    if lookup.width <= 0 or lookup.height <= 0 or lookup.cell_deg <= 0:
        problems.append("the lookup has no extent")
    return problems


@dataclass(frozen=True)
class Trace:
    """What the shipped files say about one point."""

    seg: int
    join: int
    dest: int
    dist_km: float
    segments: tuple[int, ...]
    end_dest: int


def trace(lookup: Lookup, network: Network, lng: float, lat: float) -> Trace | None:
    """Follow a point through the lookup and along `next` to its outlet; None outside the lookup."""
    col = int(np.floor((lng - lookup.lng0) / lookup.cell_deg + EDGE_NUDGE))
    row = int(np.floor((lookup.lat0 - lat) / lookup.cell_deg + EDGE_NUDGE))
    if not (0 <= row < lookup.height and 0 <= col < lookup.width):
        return None
    seg = int(lookup.seg[row, col])
    dest = int(lookup.dest[row, col])
    dist_km = float(lookup.dist[row, col]) * DIST_UNIT_KM
    path: list[int] = []
    cur = seg
    while cur >= 0:
        path.append(cur)
        if len(path) > network.n_seg:
            raise ValueError("next chain does not terminate")
        cur = int(network.next[cur])
    end_dest = int(network.dest[path[-1]]) if path else dest
    return Trace(seg, int(lookup.join[row, col]), dest, dist_km, tuple(path), end_dest)


def known_destinations(
    lookup: Lookup, network: Network, checkpoints: Sequence[Checkpoint]
) -> list[dict[str, object]]:
    """Validation part 2: each checkpoint traced through the shipped files, one entry per place."""
    places: list[dict[str, object]] = []
    for point in checkpoints:
        found = trace(lookup, network, point.lng, point.lat)
        got = None if found is None or found.dest == 0 else DESTINATIONS[found.dest]
        ok = found is not None and found.dest == point.dest and found.end_dest == point.dest
        places.append(
            {
                "key": point.key,
                "he": point.he,
                "en": point.en,
                "lng": point.lng,
                "lat": point.lat,
                "expected": DESTINATIONS[point.dest],
                "got": got,
                "ok": bool(ok),
                "dist_km": None if found is None else round(found.dist_km, 1),
                "segments": None if found is None else len(found.segments),
            }
        )
    return places


def share_differences(
    by_dest: Mapping[int, float],
    reference: Mapping[int, float] | None,
    reference_area_km2: float | None,
    area_km2: float,
) -> dict[str, object]:
    """Validation part 3: our shares, the reference page's, and the difference in percentage points."""
    ours = {str(code): round(float(by_dest.get(code, 0.0)), 6) for code in DESTINATIONS}
    if reference is None:
        return {
            "ours": {"area_km2": round(area_km2, 1), "by_dest": ours},
            "reference": None,
            "difference_pp": None,
        }
    return {
        "ours": {"area_km2": round(area_km2, 1), "by_dest": ours},
        "reference": {
            "area_km2": reference_area_km2,
            "by_dest": {str(code): float(share) for code, share in sorted(reference.items())},
            "note": "SRTM with OSM burning; ours is Copernicus GLO-30 without. A sanity check, not a target.",
        },
        "difference_pp": {
            str(code): round(100.0 * (float(by_dest.get(code, 0.0)) - float(share)), 2)
            for code, share in sorted(reference.items())
        },
    }


def _sample(
    lines: NDArray[np.object_], step_m: float
) -> tuple[NDArray[np.float64], NDArray[np.float64], NDArray[np.int64]]:
    """Midpoints of pieces no longer than `step_m`, their lengths in metres, and the line each is on."""
    if lines.size == 0:
        return np.empty((0, 2)), np.empty(0), np.empty(0, dtype=np.int64)
    coords, owner = shapely.get_coordinates(shapely.segmentize(lines, step_m), return_index=True)
    same = owner[1:] == owner[:-1]
    mid = ((coords[1:] + coords[:-1]) / 2.0)[same]
    length = np.hypot(*(coords[1:] - coords[:-1]).T)[same]
    return mid, length, owner[1:][same]


def _within(points: NDArray[np.float64], targets: NDArray[np.object_], reach_m: float) -> NDArray[np.float64]:
    """Distance from each point to the nearest target, inf beyond `reach_m`."""
    distance = np.full(points.shape[0], np.inf)
    if points.shape[0] == 0 or targets.size == 0:
        return distance
    tree = shapely.STRtree(targets)
    pairs, found = tree.query_nearest(
        shapely.points(points), max_distance=reach_m, return_distance=True, all_matches=False
    )
    distance[pairs[0]] = found
    return distance


def _share_within(
    distance: NDArray[np.float64], weight: NDArray[np.float64], tolerances: Sequence[float]
) -> dict[str, object]:
    total = float(weight.sum())
    within = {
        str(int(tol)): (round(float(weight[distance <= tol].sum()) / total, 4) if total > 0 else None)
        for tol in tolerances
    }
    return {"length_km": round(total / 1000.0, 1), "within": within}


def osm_agreement(
    chains: Chains,
    network: Network,
    grid: Grid,
    waterways: Waterways,
    area: BaseGeometry,
    tolerances_m: Sequence[float],
    precision_min_km2: float,
    step_m: float,
) -> dict[str, object]:
    """Validation part 1, in EPSG:2039, inside `area` (the shares area).

    Recall: the share of OSM `river` length and named `stream` length within a tolerance of a
    derived stream. Precision: the share of derived stream length with upstream area of at least
    `precision_min_km2` within the tolerance of any OSM waterway.
    """
    reach = float(max(tolerances_m))
    shapely.prepare(area)
    n_seg = chains.n_seg
    if n_seg:
        derived = shapely.linestrings(
            chains.vert_xy,
            indices=np.repeat(
                np.arange(n_seg), np.diff(network.vert_start.astype(np.int64)).astype(np.int64)
            ),
        )
    else:
        derived = np.empty(0, dtype=object)

    recall: dict[str, object] = {}
    is_river = waterways.klass == "river"
    is_named_stream = (waterways.klass == "stream") & waterways.named
    reference = np.asarray(waterways.geometry[is_river | is_named_stream], dtype=object)
    reference_class = np.where(is_river, "river", "stream")[is_river | is_named_stream]
    mid, length, owner = _sample(reference, step_m)
    inside = shapely.contains_xy(area, mid[:, 0], mid[:, 1]) if mid.shape[0] else np.zeros(0, dtype=bool)
    mid, length, owner = mid[inside], length[inside], owner[inside]
    distance = _within(mid, derived, reach)
    for klass in ("river", "stream"):
        pick = reference_class[owner] == klass
        recall[klass] = _share_within(distance[pick], length[pick], tolerances_m)
    recall["all"] = _share_within(distance, length, tolerances_m)

    big = np.flatnonzero(network.uparea_km2 >= precision_min_km2)
    mid, length, _ = _sample(np.asarray(derived[big], dtype=object) if n_seg else derived, step_m)
    inside = shapely.contains_xy(area, mid[:, 0], mid[:, 1]) if mid.shape[0] else np.zeros(0, dtype=bool)
    distance = _within(mid[inside], np.asarray(waterways.geometry, dtype=object), reach)
    precision = _share_within(distance, length[inside], tolerances_m)
    precision["min_uparea_km2"] = precision_min_km2
    _ = grid
    return {
        "crs": "EPSG:2039",
        "area": "shares area",
        "burned": False,
        "tolerances_m": [float(t) for t in tolerances_m],
        "recall": recall,
        "precision": precision,
    }
