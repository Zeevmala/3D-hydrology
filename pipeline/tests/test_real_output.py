"""Checks on the output of `hydro3d build`, when it has been run. Skipped without it."""

import json
from pathlib import Path

import numpy as np
import pytest

from hydro3d.config import CHECKPOINTS, DEST_DEAD, DEST_RED, DEST_SINAI
from hydro3d.formats import DIST_UNIT_KM, VERTEX_SCALE, read_lookup, read_network
from hydro3d.grid import to_grid_crs
from hydro3d.validate import check_lookup, check_network, trace

DATA = Path(__file__).resolve().parents[2] / "web" / "public" / "data"

pytestmark = [
    pytest.mark.slow,
    pytest.mark.skipif(not (DATA / "manifest.json").exists(), reason="no real build"),
]


def test_real_files_hold_the_contract_and_the_budget() -> None:
    manifest = json.loads((DATA / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["synthetic"] is False
    sizes = {name: entry["bytes"] for name, entry in manifest["files"].items()}
    assert sizes["network.bin.gz"] <= 6e6 and sizes["lookup.bin.gz"] <= 6e6 and sum(sizes.values()) <= 20e6
    network = read_network(DATA / "network.bin.gz")
    lookup = read_lookup(DATA / "lookup.bin.gz")
    assert check_network(network) == []
    assert check_lookup(lookup, network) == []
    for point in CHECKPOINTS:
        found = trace(lookup, network, point.lng, point.lat)
        assert found is not None and found.dest == point.dest == found.end_dest, point.key


def test_real_lookup_distances_and_joins_are_plausible() -> None:
    """Domain: 20,000 lookup cells drawn with a fixed seed from the real lookup."""
    network = read_network(DATA / "network.bin.gz")
    lookup = read_lookup(DATA / "lookup.bin.gz")
    rng = np.random.default_rng(1)
    rows = rng.integers(0, lookup.height, 20_000)
    cols = rng.integers(0, lookup.width, 20_000)
    keep = lookup.seg[rows, cols] >= 0
    rows, cols = rows[keep], cols[keep]
    seg = lookup.seg[rows, cols]
    vertex = network.verts[network.vert_start[seg].astype(np.int64) + lookup.join[rows, cols]] / VERTEX_SCALE
    lng = lookup.lng0 + (cols + 0.5) * lookup.cell_deg
    lat = lookup.lat0 - (rows + 0.5) * lookup.cell_deg
    x, y = to_grid_crs(lng, lat)
    jx, jy = to_grid_crs(vertex[:, 0], vertex[:, 1])
    straight_km = np.hypot(jx - x, jy - y) / 1000.0
    dist_km = lookup.dist[rows, cols] * DIST_UNIT_KM
    cell_km = 0.05
    assert (dist_km >= straight_km - (DIST_UNIT_KM / 2 + cell_km)).all()
    assert (dist_km + DIST_UNIT_KM / 2 + cell_km >= network.outlet_km[seg]).all()
    assert np.median(straight_km) < 1.0


def test_the_jordan_reaches_the_dead_sea_through_the_kinneret() -> None:
    network = read_network(DATA / "network.bin.gz")
    lookup = read_lookup(DATA / "lookup.bin.gz")
    found = trace(lookup, network, 35.63, 33.10)  # the Hula valley floor
    assert found is not None and found.dest == DEST_DEAD and found.dist_km > 180.0
    jordan = {i for i, name in enumerate(network.names) if name["en"] == "River Jordan"}
    assert sum(float(network.length_km[s]) for s in found.segments if int(network.name[s]) in jordan) > 100.0


def test_sinai_drains_south_to_the_red_sea_and_west_to_the_mediterranean() -> None:
    """Wadi Watir's side leaves by the south edge (`red`); Wadi El-Arish's by the west edge (`sinai`)."""
    network = read_network(DATA / "network.bin.gz")
    lookup = read_lookup(DATA / "lookup.bin.gz")
    for lng, lat, dest in ((34.5, 29.4, DEST_RED), (34.3, 29.38, DEST_RED), (34.2, 30.0, DEST_SINAI)):
        found = trace(lookup, network, lng, lat)
        assert found is not None and found.dest == dest == found.end_dest, (lng, lat)
    outlets = np.flatnonzero(network.next == -1)
    end = network.verts[network.vert_start[1:].astype(np.int64) - 1][outlets] / VERTEX_SCALE
    on_south_edge = end[:, 1] < lookup.lat0 - lookup.height * lookup.cell_deg + 0.005
    assert not (network.dest[outlets][on_south_edge] == DEST_SINAI).any()


def test_basins_hold_their_sea_and_the_dead_sea() -> None:
    import shapely

    basins = json.loads((DATA / "basins.geojson").read_text(encoding="utf-8"))
    shapes = {f["properties"]["dest"]: shapely.geometry.shape(f["geometry"]) for f in basins["features"]}
    for dest, lng, lat in (
        (1, 34.6, 32.1),
        (DEST_RED, 34.93, 29.45),
        (DEST_DEAD, 35.5, 31.55),
        (1, 34.8, 32.08),
    ):
        assert shapes[dest].contains(shapely.Point(lng, lat)), (dest, lng, lat)
