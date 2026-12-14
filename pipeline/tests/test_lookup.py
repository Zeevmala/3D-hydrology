"""The lookup agrees with the network it points into."""

import numpy as np
from conftest import grid_domain, make_grid, random_terrain
from hypothesis import given
from hypothesis import strategies as st

from hydro3d.config import KIND_LAND, LOOKUP_NO_DATA, LOOKUP_NO_SEGMENT
from hydro3d.flow import compute_flow
from hydro3d.formats import DIST_UNIT_KM, VERTEX_SCALE
from hydro3d.grid import to_grid_crs
from hydro3d.lookup import build_lookup, lookup_shape
from hydro3d.network import build_network
from hydro3d.validate import check_lookup, trace


def test_lookup_shape_covers_the_domain() -> None:
    assert lookup_shape((34.0, 29.3, 36.6, 33.7), 0.0025) == (1760, 1040)
    assert lookup_shape((34.0, 29.3, 36.6, 33.7), 0.003) == (1467, 867)


@given(
    seed=st.integers(0, 10_000),
    nrows=st.integers(10, 40),
    ncols=st.integers(10, 40),
    cells=st.integers(1, 25),
    cell_deg=st.sampled_from([0.001, 0.0025, 0.004]),
    picks=st.lists(
        st.tuples(st.floats(0, 1, exclude_max=True), st.floats(0, 1, exclude_max=True)),
        min_size=20,
        max_size=20,
    ),
)
def test_lookup_is_consistent_with_the_network(
    seed: int, nrows: int, ncols: int, cells: int, cell_deg: float, picks: list[tuple[float, float]]
) -> None:
    """Domain: 200 m grids of 10..40 cells a side near Jerusalem; lookup cells of 0.001° to 0.004°;
    twenty random lookup cells per case."""
    z, kind = random_terrain(seed, nrows, ncols)
    grid = make_grid(nrows, ncols)
    flow = compute_flow(z.copy(), kind, grid, None, 30.5)
    network, chains = build_network(flow, stream_km2=cells * grid.cell_km2, simplify_m=20.0)
    lookup = build_lookup(flow, chains, grid_domain(grid), cell_deg)
    assert check_lookup(lookup, network) == []

    # A lookup cell has data exactly where its centre falls on a land cell of the grid.
    lng = lookup.lng0 + (np.arange(lookup.width) + 0.5) * cell_deg
    lat = lookup.lat0 - (np.arange(lookup.height) + 0.5) * cell_deg
    x, y = to_grid_crs(np.tile(lng, lookup.height), np.repeat(lat, lookup.width))
    cell = grid.index_of(x, y)
    on_land = (cell >= 0) & (kind.ravel()[np.maximum(cell, 0)] == KIND_LAND)
    assert ((lookup.seg.ravel() != LOOKUP_NO_DATA) == on_land).all()
    assert lookup.seg.ravel()[~on_land].tolist() == [LOOKUP_NO_DATA] * int((~on_land).sum())

    for fr, fc in picks:
        row, col = int(fr * lookup.height), int(fc * lookup.width)
        found = trace(lookup, network, float(lng[col]), float(lat[row]))
        assert found is not None
        k = row * lookup.width + col
        if not on_land[k]:
            assert found.seg == LOOKUP_NO_DATA and found.dest == 0
            continue
        assert found.dest == flow.dest[cell[k]]
        assert abs(found.dist_km - flow.dist_m[cell[k]] / 1000.0) <= DIST_UNIT_KM / 2 + 1e-4
        if found.seg == LOOKUP_NO_SEGMENT:
            assert found.segments == ()
            continue
        # Following seg and next reaches an outlet of the lookup's destination.
        assert network.next[found.segments[-1]] == -1
        assert found.end_dest == found.dest
        # The flow distance is at least the straight line to the join vertex, up to the rounding of
        # dist (0.05 km), the offset of the lookup centre inside its grid cell, and 1e-5° of quantisation.
        vertex = network.verts[int(network.vert_start[found.seg]) + found.join] / VERTEX_SCALE
        jx, jy = to_grid_crs(np.array([vertex[0]]), np.array([vertex[1]]))
        straight_km = float(np.hypot(jx[0] - x[k], jy[0] - y[k])) / 1000.0
        slack_km = DIST_UNIT_KM / 2 + (grid.cell_m * np.sqrt(0.5) + 2.0) / 1000.0
        assert found.dist_km >= straight_km - slack_km
        # The join vertex is on the first segment and the trace distance covers the segments below it.
        assert found.dist_km + slack_km >= float(network.outlet_km[found.seg])
