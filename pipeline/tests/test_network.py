"""Segments from the D8 graph: known small cases, edge cases and the contract's invariants."""

import numpy as np
import shapely
from conftest import make_grid, random_terrain
from hypothesis import given
from hypothesis import strategies as st

from hydro3d.config import DEST_MED
from hydro3d.flow import Flow, compute_flow
from hydro3d.formats import VERTEX_SCALE
from hydro3d.grid import to_delivery_crs, to_grid_crs
from hydro3d.network import build_network, min_stream_cells
from hydro3d.validate import check_network


def hand_flow() -> Flow:
    """Two sources (cells 0 and 8) meet at cell 5, which drains to the outlet at cell 6.

    0 . . .
    . 5 6 .
    8 . . .
    """
    grid = make_grid(3, 4)
    ds = np.full(12, -1, dtype=np.int32)
    ds[[0, 8, 5, 6]] = [5, 5, 6, 6]
    acc = np.zeros(12, dtype=np.int32)
    acc[[0, 8, 5, 6]] = [1, 1, 3, 4]
    dest = np.zeros(12, dtype=np.uint8)
    dest[[0, 8, 5, 6]] = DEST_MED
    dist = np.zeros(12, dtype=np.float32)
    return Flow(
        grid,
        ds,
        np.array([6, 5, 0, 8], dtype=np.int32),
        np.array([6], dtype=np.int32),
        acc,
        dest,
        dist,
        0,
        0.0,
    )


def test_segments_of_exactly_two_vertices() -> None:
    flow = hand_flow()
    network, chains = build_network(flow, stream_km2=flow.grid.cell_km2, simplify_m=20.0)
    assert network.n_seg == 3
    assert np.diff(network.vert_start).tolist() == [2, 2, 2]
    assert network.next.tolist() == [-1, 0, 0]
    assert chains.cells[chains.cell_start[0] : chains.cell_start[1]].tolist() == [5, 6]
    assert np.allclose(network.uparea_km2, np.array([4, 1, 1]) * flow.grid.cell_km2)
    assert np.allclose(network.length_km, [0.2, 0.2 * np.sqrt(2), 0.2 * np.sqrt(2)])
    assert np.allclose(network.outlet_km, [0.0, 0.2, 0.2])
    assert network.strahler.tolist() == [2, 1, 1]
    assert check_network(network) == []
    # The confluence cell belongs to the segment that starts there, at its first vertex.
    at = {int(c): i for i, c in enumerate(chains.stream_cells)}
    assert chains.seg_of[at[5]] == 0 and chains.join_of[at[5]] == 0
    assert chains.seg_of[at[6]] == 0 and chains.join_of[at[6]] == 1
    assert chains.seg_of[at[0]] in (1, 2) and chains.join_of[at[0]] == 0


def test_empty_network_when_the_threshold_exceeds_every_area() -> None:
    z, kind = random_terrain(3, 20, 20)
    flow = compute_flow(z.copy(), kind, make_grid(20, 20), None, 30.5)
    network, chains = build_network(flow, stream_km2=1e6, simplify_m=20.0)
    assert network.n_seg == 0 and network.n_vert == 0
    assert network.vert_start.tolist() == [0]
    assert chains.stream_cells.size == 0
    assert check_network(network) == []


def test_min_stream_cells() -> None:
    assert min_stream_cells(1.0, 50.0) == 400
    assert min_stream_cells(1.0, 30.0) == 1112
    assert min_stream_cells(0.0, 50.0) == 1


@given(
    seed=st.integers(0, 10_000),
    nrows=st.integers(8, 40),
    ncols=st.integers(8, 40),
    cells=st.integers(1, 30),
    simplify_m=st.sampled_from([0.0, 20.0, 150.0, 1000.0]),
)
def test_network_invariants(seed: int, nrows: int, ncols: int, cells: int, simplify_m: float) -> None:
    """Domain: 200 m grids of 8..40 cells a side near Jerusalem; stream threshold 1..30 cells."""
    z, kind = random_terrain(seed, nrows, ncols)
    grid = make_grid(nrows, ncols)
    flow = compute_flow(z.copy(), kind, grid, None, 30.5)
    network, chains = build_network(flow, stream_km2=cells * grid.cell_km2, simplify_m=simplify_m)
    assert check_network(network) == []
    n = network.n_seg

    # Every chain ends at -1 without a cycle: next always points to a lower index.
    assert (network.next < np.arange(n)).all()

    # Chains cover each stream cell that is not an isolated outlet, confluences once per segment end.
    heads = chains.cells[chains.cell_start[:-1]]
    ends = chains.cells[chains.cell_start[1:] - 1]
    assert np.unique(heads).size == n
    is_outlet = flow.ds[ends] == ends
    assert ((network.next == -1) == is_outlet).all()
    assert (chains.cells[chains.cell_start[:-1]][network.next[~is_outlet]] == ends[~is_outlet]).all()

    # Endpoints survive simplification and quantisation exactly.
    for which, cell in ((network.vert_start[:-1], heads), (network.vert_start[1:] - 1, ends)):
        lng, lat = to_delivery_crs(*grid.centres(cell))
        assert np.array_equal(network.verts[which, 0], np.rint(lng * VERTEX_SCALE).astype(np.int32))
        assert np.array_equal(network.verts[which, 1], np.rint(lat * VERTEX_SCALE).astype(np.int32))

    # Lengths are those of the D8 chain; the outlet distance matches the flow distance of the end cell.
    assert np.allclose(network.outlet_km, flow.dist_m[ends] / 1000.0, atol=1e-3)
    assert (network.dest == flow.dest[heads]).all()
    assert (network.uparea_km2 <= flow.uparea_km2(ends) + 1e-6).all()

    # Every stream cell that lies on a segment maps to it, with a join vertex inside the segment.
    on_segment = chains.seg_of >= 0
    assert np.isin(chains.stream_cells[on_segment], chains.cells).all()
    counts = np.diff(network.vert_start.astype(np.int64))
    assert (chains.join_of[on_segment] < counts[chains.seg_of[on_segment]]).all()

    # The drawn line stays within the simplification tolerance of the D8 chain, both ways (Hausdorff):
    # exactly in EPSG:2039, and to within the 1e-5° quantisation step (about 1 m) as delivered.
    if n:
        x, y = grid.centres(chains.cells)
        chain_lines = shapely.linestrings(
            np.column_stack([x, y]),
            indices=np.repeat(np.arange(n), chains.cell_start[1:] - chains.cell_start[:-1]),
        )
        per_segment = np.repeat(
            np.arange(n), (network.vert_start[1:] - network.vert_start[:-1]).astype(np.int64)
        )
        simple_lines = shapely.linestrings(chains.vert_xy, indices=per_segment)
        assert (shapely.hausdorff_distance(chain_lines, simple_lines) <= simplify_m + 1e-6).all()
        back_x, back_y = to_grid_crs(network.verts[:, 0] / VERTEX_SCALE, network.verts[:, 1] / VERTEX_SCALE)
        delivered = shapely.linestrings(np.column_stack([back_x, back_y]), indices=per_segment)
        assert (shapely.hausdorff_distance(chain_lines, delivered) <= simplify_m + 1.0).all()
