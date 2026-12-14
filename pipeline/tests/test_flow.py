"""Flow routing on terrain with known answers, and its invariants on generated terrain."""

import numpy as np
import pyflwdir
from conftest import make_grid, random_terrain
from hypothesis import given
from hypothesis import strategies as st
from numpy.typing import NDArray

from hydro3d.config import (
    DEST_DEAD,
    DEST_MED,
    DEST_OTHER,
    DEST_RED,
    DEST_SINAI,
    KIND_DEAD,
    KIND_LAND,
    KIND_OUTSIDE,
    KIND_SEA,
)
from hydro3d.flow import Flow, compute_flow
from hydro3d.grid import to_grid_crs


def run(z: NDArray[np.float32], kind: NDArray[np.uint8], cell_m: float = 200.0) -> Flow:
    return compute_flow(z.copy(), kind, make_grid(z.shape[0], z.shape[1], cell_m=cell_m), None, 30.5)


def outlet_of(flow: Flow, cell: int) -> int:
    steps = 0
    while flow.ds[cell] != cell:
        cell = int(flow.ds[cell])
        steps += 1
        assert steps <= flow.grid.size
    return cell


def test_tilted_plane_drains_to_the_low_edge() -> None:
    nrows, ncols = 12, 20
    z = np.tile(np.arange(ncols, dtype=np.float32), (nrows, 1))
    flow = run(z, np.zeros((nrows, ncols), dtype=np.uint8))
    for r in range(1, nrows - 1):
        for c in range(1, ncols - 1):
            assert outlet_of(flow, r * ncols + c) == r * ncols
        assert flow.acc[r * ncols] == ncols - 1
    assert flow.filled_cells == 0


def test_cone_drains_radially() -> None:
    n = 41
    rr, cc = np.mgrid[0:n, 0:n]
    radius = np.hypot(rr - n // 2, cc - n // 2)
    flow = run((100.0 - radius).astype(np.float32), np.zeros((n, n), dtype=np.uint8))
    idx = np.flatnonzero((flow.ds >= 0) & (flow.ds != np.arange(n * n)))
    down = flow.ds[idx]
    assert (radius.ravel()[down] > radius.ravel()[idx]).all()
    assert flow.acc[n // 2 * n + n // 2] == 1
    assert int(flow.acc[flow.pits].sum()) == n * n


def test_ridge_divides_two_destinations_at_the_crest() -> None:
    nrows, ncols, crest = 30, 61, 20
    z = np.tile((-np.abs(np.arange(ncols) - crest) * 2.0).astype(np.float32), (nrows, 1))
    kind = np.zeros((nrows, ncols), dtype=np.uint8)
    kind[:, 0] = KIND_SEA
    kind[:, -1] = KIND_DEAD
    kind[0, :] = KIND_OUTSIDE
    kind[-1, :] = KIND_OUTSIDE
    flow = run(z, kind)
    dest = flow.dest.reshape(nrows, ncols)
    inner = dest[2:-2, 1:-1]
    assert (inner[:, : crest - 1] == DEST_MED).all()
    assert (inner[:, crest:] == DEST_DEAD).all()
    med_share = float((inner == DEST_MED).mean())
    assert abs(med_share - (crest - 0.5) / (ncols - 2)) <= 0.5 / (ncols - 2) + 1e-12


def bowl(
    rr: NDArray[np.float64], cc: NDArray[np.float64], r0: float, c0: float, depth: float, radius: float
) -> NDArray[np.float64]:
    d = np.hypot(rr - r0, cc - c0)
    return np.where(d < radius, -depth * (1.0 - (d / radius) ** 2), 0.0)


def test_terminal_sink_keeps_its_flow_and_a_lake_passes_it_on() -> None:
    nrows, ncols = 60, 120
    rr, cc = np.mgrid[0:nrows, 0:ncols].astype(np.float64)
    plane = cc * 1.0
    z = plane + bowl(rr, cc, 30, 85, 60.0, 14.0) + bowl(rr, cc, 30, 40, 30.0, 12.0)
    kind = np.zeros((nrows, ncols), dtype=np.uint8)
    kind[:, 0] = KIND_SEA
    kind[29:32, 84:87] = KIND_DEAD
    original = z.astype(np.float32)
    grid = make_grid(nrows, ncols)
    filled = original.copy()
    flow = compute_flow(filled, kind, grid, None, 30.5)
    dest = flow.dest.reshape(nrows, ncols)

    # The terminal sink: its bowl ends in it and is not filled.
    assert (dest[25:36, 80:91][kind[25:36, 80:91] == KIND_LAND] == DEST_DEAD).all()
    assert np.array_equal(
        filled[20:41, 72:99][kind[20:41, 72:99] == KIND_LAND],
        original[20:41, 72:99][kind[20:41, 72:99] == KIND_LAND],
    )
    sink_outlet = outlet_of(flow, 34 * ncols + 85)
    assert kind.ravel()[sink_outlet] == KIND_LAND
    assert abs(sink_outlet // ncols - 30) <= 2 and abs(sink_outlet % ncols - 85) <= 2

    # The lake: filled to a flat, and its water goes on to the sea by a near-straight path.
    assert (dest[24:37, 34:47] == DEST_MED).all()
    assert filled[30, 40] > original[30, 40] + 10.0
    lake = np.isclose(filled, filled[30, 40]) & (filled > original)
    assert lake.sum() > 100
    centre = 30 * ncols + 40
    assert outlet_of(flow, centre) % ncols == 1
    assert flow.dist_m[centre] <= 1.25 * 39 * grid.cell_m


def test_destination_rules_for_each_kind_of_outlet() -> None:
    nrows, ncols = 9, 9
    z = np.zeros((nrows, ncols), dtype=np.float32)
    kind = np.zeros((nrows, ncols), dtype=np.uint8)
    kind[:, 0] = KIND_SEA
    grid = make_grid(nrows, ncols)
    import shapely

    egypt = shapely.box(grid.x0, grid.y0 - nrows * grid.cell_m, grid.x0 + 4 * grid.cell_m, grid.y0)
    flow = compute_flow(z.copy(), kind, grid, egypt, 30.5)
    dest = flow.dest.reshape(nrows, ncols)
    assert (dest[:, 1] == DEST_MED).all()
    assert dest[0, 2] == DEST_SINAI and dest[0, 3] == DEST_SINAI
    assert dest[0, 6] == DEST_OTHER and dest[4, 8] == DEST_OTHER

    # The same cells are `red` when the grid lies south of the 30.5° N line.
    x, y = to_grid_crs(np.array([34.9]), np.array([29.6]))
    from hydro3d.grid import Grid

    south = Grid(float(x[0]), float(y[0]), 200.0, nrows, ncols)
    assert (
        compute_flow(z.copy(), kind, south, None, 30.5).dest.reshape(nrows, ncols)[:, 1] == DEST_RED
    ).all()


def test_egypt_outlets_on_the_south_edge_are_red_and_on_the_west_edge_sinai() -> None:
    import shapely

    from hydro3d.grid import to_delivery_crs

    nrows, ncols = 9, 9
    z = np.zeros((nrows, ncols), dtype=np.float32)
    kind = np.zeros((nrows, ncols), dtype=np.uint8)
    grid = make_grid(nrows, ncols)
    egypt = shapely.box(grid.x0, grid.y0 - nrows * grid.cell_m, grid.x0 + 4 * grid.cell_m, grid.y0)
    # The domain's south bound is the south side of the bottom row.
    _, south = to_delivery_crs(
        np.array([grid.x0 + 2 * grid.cell_m]), np.array([grid.y0 - nrows * grid.cell_m])
    )
    flow = compute_flow(z.copy(), kind, grid, egypt, 30.5, south_lat=float(south[0]))
    dest = flow.dest.reshape(nrows, ncols)
    # Bottom row inside Egypt: Wadi Watir's side, to the Gulf of Aqaba outside the grid.
    assert dest[8, 1] == DEST_RED and dest[8, 2] == DEST_RED and dest[8, 3] == DEST_RED
    # West column and top row inside Egypt: Wadi El-Arish, to the Mediterranean.
    assert dest[4, 0] == DEST_SINAI and dest[1, 0] == DEST_SINAI and dest[0, 2] == DEST_SINAI
    # Outside Egypt the south edge stays `other`.
    assert dest[8, 6] == DEST_OTHER
    # Without a south bound every Egypt edge outlet is `sinai`, as before.
    plain = compute_flow(z.copy(), kind, grid, egypt, 30.5).dest.reshape(nrows, ncols)
    assert plain[8, 2] == DEST_SINAI


def d8_target(south_east: float) -> int:
    """Downstream cell of the centre of a 5 x 5 grid: east neighbour at 9.0, south-east as given."""
    z = np.full((5, 5), 20.0, dtype=np.float32)
    z[0, :] = z[-1, :] = z[:, 0] = z[:, -1] = 0.0
    z[2, 2], z[2, 3], z[3, 3] = 10.0, 9.0, south_east
    flow = run(z, np.zeros((5, 5), dtype=np.uint8), cell_m=1.0)
    assert flow.filled_cells == 0
    return int(flow.ds[2 * 5 + 2])


def test_d8_compares_slopes_not_drops() -> None:
    # East drops 1.0 over one cell. South-east drops 1.3 over sqrt(2) cells: slope 0.919, less steep.
    assert d8_target(8.7) == 2 * 5 + 3
    # South-east drops 1.5: slope 1.061, steeper than east.
    assert d8_target(8.5) == 3 * 5 + 3


def test_filled_surface_matches_pyflwdir() -> None:
    for seed in range(6):
        z, kind = random_terrain(seed, 40, 50)
        ours = z.copy()
        compute_flow(ours, kind, make_grid(40, 50), None, 30.5)
        theirs, _ = pyflwdir.dem.fill_depressions(
            np.where(kind == KIND_LAND, z, -9999.0).astype(np.float32), nodata=-9999.0
        )
        land = kind == KIND_LAND
        assert np.array_equal(ours[land], theirs[land])


@given(seed=st.integers(0, 10_000), nrows=st.integers(6, 40), ncols=st.integers(8, 40))
def test_flow_invariants(seed: int, nrows: int, ncols: int) -> None:
    """Domain: grids of 6..40 by 8..40 cells of 200 m near Jerusalem; elevations in whole metres."""
    z, kind = random_terrain(seed, nrows, ncols)
    flow = run(z, kind)
    land = (kind == KIND_LAND).ravel()
    n_land = int(land.sum())
    assert ((flow.ds >= 0) == land).all()
    assert flow.order.size == n_land and np.unique(flow.order).size == n_land

    # Every cell comes after its downstream cell, so every chain ends at an outlet with no cycle.
    position = np.full(flow.grid.size, -1, dtype=np.int64)
    position[flow.order] = np.arange(n_land)
    cells = np.flatnonzero(land)
    down = flow.ds[cells]
    moving = down != cells
    assert (position[down[moving]] < position[cells[moving]]).all()

    # Steps go to one of the eight neighbours.
    dr = np.abs(down // ncols - cells // ncols)
    dc = np.abs(down % ncols - cells % ncols)
    assert (np.maximum(dr, dc)[moving] == 1).all()

    # Upstream area never decreases downstream, and the outlets hold all of the land.
    assert (flow.acc[down] >= flow.acc[cells]).all()
    assert int(flow.acc[flow.pits].sum()) == n_land

    # Destination is constant along a chain; distance grows by one step upstream.
    assert (flow.dest[cells] >= 1).all()
    assert (flow.dest[down] == flow.dest[cells]).all()
    step = np.where((dr + dc) == 2, 200.0 * np.sqrt(2.0), 200.0)
    assert np.allclose(flow.dist_m[cells][moving], flow.dist_m[down][moving] + step[moving], rtol=1e-5)
    assert (flow.dist_m[flow.pits] == 0).all()
