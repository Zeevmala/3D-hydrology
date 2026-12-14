"""The contract checks catch each broken invariant, and the validation measures are what they say."""

import numpy as np
import shapely
from conftest import make_grid

from hydro3d.config import DEST_DEAD, DEST_MED, REFERENCE_AREA_KM2, REFERENCE_SHARES, Checkpoint
from hydro3d.formats import Lookup, Network
from hydro3d.names import Waterways
from hydro3d.network import Chains
from hydro3d.validate import (
    check_lookup,
    check_network,
    known_destinations,
    osm_agreement,
    share_differences,
    trace,
)


def network() -> Network:
    """Segments 1 and 2 flow into 0, which ends at an outlet; segment 3 is alone, to the Dead Sea."""
    verts = np.array(
        [
            [3500000, 3150000],
            [3499000, 3150000],
            [3498000, 3150000],
            [3501000, 3151000],
            [3500000, 3150000],
            [3501000, 3149000],
            [3500500, 3149500],
            [3500000, 3150000],
            [3540000, 3150000],
            [3541000, 3150000],
        ],
        dtype=np.int32,
    )
    return Network(
        vert_start=np.array([0, 3, 5, 8, 10], dtype=np.uint32),
        next=np.array([-1, 0, 0, -1], dtype=np.int32),
        name=np.array([0, -1, -1, -1], dtype=np.int32),
        uparea_km2=np.array([9.0, 4.0, 3.0, 2.0], dtype=np.float32),
        length_km=np.array([2.0, 1.4, 1.5, 1.0], dtype=np.float32),
        outlet_km=np.array([0.0, 2.0, 2.0, 0.0], dtype=np.float32),
        dest=np.array([DEST_MED, DEST_MED, DEST_MED, DEST_DEAD], dtype=np.uint8),
        strahler=np.array([2, 1, 1, 1], dtype=np.uint8),
        verts=verts,
        names=[{"he": "נחל", "en": "Stream"}],
    )


def lookup() -> Lookup:
    seg = np.array([[1, 2, -2], [0, 3, -1]], dtype=np.int32)
    return Lookup(
        35.0,
        31.6,
        0.1,
        seg,
        np.array([[1, 2, 0], [0, 1, 0]], dtype=np.uint16),
        np.array([[25, 30, 4], [12, 7, 0]], dtype=np.uint16),
        np.array([[1, 1, 1], [1, 2, 0]], dtype=np.uint8),
    )


def test_a_sound_network_and_lookup_pass() -> None:
    assert check_network(network()) == []
    assert check_lookup(lookup(), network()) == []


def test_each_broken_invariant_is_reported() -> None:
    def broken(**change: object) -> list[str]:
        net = network()
        for field, value in change.items():
            setattr(net, field, value)
        return check_network(net)

    assert any("does not end" in p for p in broken(next=np.array([1, 0, 0, -1], dtype=np.int32)))
    assert any(
        "upstream area" in p for p in broken(uparea_km2=np.array([3.5, 4.0, 3.0, 2.0], dtype=np.float32))
    )
    assert any("destination changes" in p for p in broken(dest=np.array([1, 2, 1, 2], dtype=np.uint8)))
    assert any("outside 1..5" in p for p in broken(dest=np.array([0, 0, 0, 2], dtype=np.uint8)))
    assert any(
        "outlet_km is not outlet_km" in p
        for p in broken(outlet_km=np.array([0.0, 2.5, 2.0, 0.0], dtype=np.float32))
    )
    assert any(
        "0 at an outlet" in p for p in broken(outlet_km=np.array([1.0, 3.0, 3.0, 0.0], dtype=np.float32))
    )
    assert any("fewer than two" in p for p in broken(vert_start=np.array([0, 3, 4, 8, 10], dtype=np.uint32)))
    assert any("outside the network" in p for p in broken(next=np.array([-1, 7, 0, -1], dtype=np.int32)))
    assert any("name index" in p for p in broken(name=np.array([3, -1, -1, -1], dtype=np.int32)))
    moved = network().verts.copy()
    moved[4] += 1
    assert any("first vertex of next" in p for p in broken(verts=moved))

    look = lookup()
    look.seg[0, 0] = 9
    assert check_lookup(look, network()) == ["a lookup cell names a segment that does not exist"]
    look = lookup()
    look.join[0, 0] = 2
    assert any("join vertex" in p for p in check_lookup(look, network()))
    look = lookup()
    look.dest[0, 1] = DEST_DEAD
    assert any("differs from its segment" in p for p in check_lookup(look, network()))
    look = lookup()
    look.dest[1, 2] = DEST_MED
    assert any("no-data cell" in p for p in check_lookup(look, network()))
    look = lookup()
    look.dest[0, 2] = 0
    assert any("no destination" in p for p in check_lookup(look, network()))


def test_trace_follows_next_to_the_outlet() -> None:
    found = trace(lookup(), network(), 35.05, 31.55)
    assert found is not None
    assert (found.seg, found.join, found.dest, found.segments, found.end_dest) == (
        1,
        1,
        DEST_MED,
        (1, 0),
        DEST_MED,
    )
    assert abs(found.dist_km - 2.5) < 1e-9
    no_segment = trace(lookup(), network(), 35.25, 31.55)
    assert no_segment is not None and no_segment.segments == () and no_segment.end_dest == DEST_MED
    assert trace(lookup(), network(), 34.9, 31.55) is None
    assert trace(lookup(), network(), 35.05, 31.3) is None


def test_trace_reads_the_east_and_south_cell_on_an_edge_like_the_web_app() -> None:
    """A point on a cell edge belongs to the cell east and south of it (web/src/data/format.ts, lookupCell).

    34.775 and 35.33 are multiples of 0.0025 above 34.0 whose quotient falls just short in floating
    point (309.99999999999943, 531.9999999999993); a bare floor reads the cell to the west.
    """
    width, height = 600, 1000
    cols = np.tile(np.arange(width, dtype=np.uint16), (height, 1))
    rows = np.tile(np.arange(height, dtype=np.uint16)[:, None], (1, width))
    look = Lookup(
        34.0,
        33.7,
        0.0025,
        np.full((height, width), -2, dtype=np.int32),
        rows,
        cols,
        np.ones((height, width), dtype=np.uint8),
    )
    for lng, col in ((34.775, 310), (35.33, 532), (35.23, 492), (34.43, 172), (34.7762, 310)):
        found = trace(look, network(), lng, 32.0)
        assert found is not None and round(found.dist_km * 10) == col, lng
    for lat, row in ((32.61, 436), (32.078, 648), (31.255, 978), (33.7, 0)):
        found = trace(look, network(), 35.0012, lat)
        assert found is not None and found.join == row, lat
    assert trace(look, network(), 34.0 - 1e-6, 32.0) is None
    assert trace(look, network(), 35.0, 33.7 + 1e-6) is None


def test_known_destinations_report_hits_and_misses() -> None:
    points = [
        Checkpoint("a", "א", "A", 35.05, 31.55, DEST_MED, ""),
        Checkpoint("b", "ב", "B", 35.15, 31.45, DEST_MED, ""),
        Checkpoint("c", "ג", "C", 35.25, 31.45, DEST_MED, ""),
        Checkpoint("d", "ד", "D", 30.0, 31.45, DEST_MED, ""),
    ]
    places = known_destinations(lookup(), network(), points)
    assert [p["ok"] for p in places] == [True, False, False, False]
    assert [p["got"] for p in places] == ["med", "dead", None, None]


def test_share_differences_are_in_percentage_points() -> None:
    ours = {1: 0.44, 2: 0.46, 3: 0.02, 4: 0.08, 5: 0.0}
    report = share_differences(ours, REFERENCE_SHARES, REFERENCE_AREA_KM2, 28000.0)
    assert report["difference_pp"] == {"1": -0.5, "2": -0.4, "3": -0.2, "4": 1.0}
    assert share_differences(ours, None, None, 28000.0)["difference_pp"] is None


def test_osm_agreement_measures_length_within_each_tolerance() -> None:
    grid = make_grid(100, 100, cell_m=100.0)
    y = grid.y0 - 5000.0
    x = grid.x0 + 1000.0
    # One derived stream of 4 km with 20 km² upstream; a second of 2 km with 5 km², left out of precision.
    vert_xy = np.array([[x, y], [x + 4000.0, y], [x, y - 3000.0], [x + 2000.0, y - 3000.0]])
    net = Network(
        np.array([0, 2, 4], dtype=np.uint32),
        np.array([-1, -1], dtype=np.int32),
        np.array([-1, -1], dtype=np.int32),
        np.array([20.0, 5.0], dtype=np.float32),
        np.array([4.0, 2.0], dtype=np.float32),
        np.zeros(2, dtype=np.float32),
        np.array([1, 1], dtype=np.uint8),
        np.array([1, 1], dtype=np.uint8),
        np.zeros((4, 2), dtype=np.int32),
        [],
    )
    chains = Chains(
        np.array([0, 0, 0]),
        np.empty(0, np.int32),
        np.empty(0, np.int32),
        np.empty(0, np.int32),
        np.empty(0, np.uint16),
        vert_xy,
    )
    lines = [
        shapely.LineString([(x, y + 120.0), (x + 2000.0, y + 120.0)]),  # river: 2 km, 120 m off the stream
        shapely.LineString([(x, y - 3050.0), (x + 1000.0, y - 3050.0)]),  # named stream: 1 km, 50 m off
        shapely.LineString([(x, y - 4500.0), (x + 1000.0, y - 4500.0)]),  # named stream: 1 km, far from any
        shapely.LineString([(x + 2000.0, y - 200.0), (x + 4000.0, y - 200.0)]),  # unnamed drain: 200 m off
        shapely.LineString([(x + 20000.0, y), (x + 30000.0, y)]),  # river outside the area
    ]
    waterways = Waterways(
        np.array(lines, dtype=object),
        np.array([None] * 5, dtype=object),
        np.array([None] * 5, dtype=object),
        np.array(["river", "stream", "stream", "drain", "river"], dtype=object),
        np.array([True, True, True, False, True]),
    )
    area = shapely.box(grid.x0, grid.y0 - 10000.0, grid.x0 + 10000.0, grid.y0)
    report = osm_agreement(chains, net, grid, waterways, area, (100.0, 150.0, 300.0), 10.0, 25.0)
    recall, precision = report["recall"], report["precision"]
    assert isinstance(recall, dict) and isinstance(precision, dict)
    assert recall["river"] == {"length_km": 2.0, "within": {"100": 0.0, "150": 1.0, "300": 1.0}}
    assert recall["stream"] == {"length_km": 2.0, "within": {"100": 0.5, "150": 0.5, "300": 0.5}}
    assert recall["all"] == {"length_km": 4.0, "within": {"100": 0.25, "150": 0.75, "300": 0.75}}
    assert precision["length_km"] == 4.0
    within = precision["within"]
    assert within["100"] == 0.0 and within["300"] == 1.0
    # At 150 m the river, 120 m away, also reaches 90 m past its own end: (2000 + 90) / 4000.
    assert abs(within["150"] - 0.5225) < 0.01
