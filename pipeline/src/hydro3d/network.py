"""Segments, their order and their geometry, built from the D8 graph.

A segment is a run of stream cells from a source or confluence to the next confluence or outlet.
The confluence cell is the last vertex of every segment that ends there and the first vertex of the
segment that starts there. Segments are numbered by falling upstream area, so `next[i] < i`.
"""

from dataclasses import dataclass

import numpy as np
import shapely
from numpy.typing import NDArray

from hydro3d._jit import jit
from hydro3d.config import LOOKUP_NO_SEGMENT
from hydro3d.flow import Flow
from hydro3d.formats import VERTEX_SCALE, Network
from hydro3d.grid import to_delivery_crs


class NetworkError(ValueError):
    """The network breaks one of its invariants."""


@dataclass
class Chains:
    """The network on the grid, for names, the lookup and validation. Coordinates are EPSG:2039.

    `cells[cell_start[i]:cell_start[i+1]]` are the cells of segment `i`, upstream to downstream.
    `stream_cells` is sorted; `seg_of` and `join_of` give, for each stream cell, the segment that
    flow entering there follows and the vertex of that segment where it joins.
    """

    cell_start: NDArray[np.int64]
    cells: NDArray[np.int32]
    stream_cells: NDArray[np.int32]
    seg_of: NDArray[np.int32]
    join_of: NDArray[np.uint16]
    vert_xy: NDArray[np.float64]

    @property
    def n_seg(self) -> int:
        return int(self.cell_start.size - 1)


def min_stream_cells(stream_km2: float, cell_m: float) -> int:
    """The smallest cell count whose area is at least `stream_km2`."""
    return max(1, int(np.ceil(stream_km2 * 1e6 / (cell_m * cell_m) - 1e-9)))


@jit
def _heads(
    ds: NDArray[np.int32], acc: NDArray[np.int32], cells: NDArray[np.int32], sid: NDArray[np.int32]
) -> tuple[NDArray[np.int32], NDArray[np.int32], NDArray[np.int64]]:
    n = cells.size
    n_up = np.zeros(n, dtype=np.int32)
    for i in range(n):
        down = ds[cells[i]]
        if down != cells[i]:
            n_up[sid[down]] += 1
    count = 0
    for i in range(n):
        if n_up[i] != 1 and ds[cells[i]] != cells[i]:
            count += 1
    heads = np.empty(count, dtype=np.int32)
    own = np.empty(count, dtype=np.int32)
    length = np.empty(count, dtype=np.int64)
    count = 0
    for i in range(n):
        cell = cells[i]
        if n_up[i] == 1 or ds[cell] == cell:
            continue
        steps = 1
        prev = cell
        cur = ds[cell]
        while n_up[sid[cur]] < 2 and ds[cur] != cur:
            prev = cur
            cur = ds[cur]
            steps += 1
        heads[count] = cell
        own[count] = acc[prev] if n_up[sid[cur]] >= 2 else acc[cur]
        length[count] = steps + 1
        count += 1
    return heads, own, length


@jit
def _fill(
    ds: NDArray[np.int32],
    heads: NDArray[np.int32],
    cell_start: NDArray[np.int64],
    ncols: int,
    cell_m: float,
) -> tuple[NDArray[np.int32], NDArray[np.float64]]:
    cells = np.empty(cell_start[-1], dtype=np.int32)
    length_m = np.zeros(heads.size, dtype=np.float64)
    diagonal = cell_m * np.sqrt(2.0)
    for s in range(heads.size):
        cur = heads[s]
        for p in range(cell_start[s], cell_start[s + 1]):
            cells[p] = cur
            if p + 1 < cell_start[s + 1]:
                down = ds[cur]
                delta = abs(down - cur)
                length_m[s] += cell_m if (delta == 1 or delta == ncols) else diagonal
                cur = down
    return cells, length_m


@jit
def _strahler(nxt: NDArray[np.int32]) -> NDArray[np.int32]:
    n = nxt.size
    order = np.zeros(n, dtype=np.int32)
    top = np.zeros(n, dtype=np.int32)
    ties = np.zeros(n, dtype=np.int32)
    for s in range(n - 1, -1, -1):
        order[s] = 1 if top[s] == 0 else (top[s] + 1 if ties[s] >= 2 else top[s])
        t = nxt[s]
        if t >= 0:
            if order[s] > top[t]:
                top[t] = order[s]
                ties[t] = 1
            elif order[s] == top[t]:
                ties[t] += 1
    return order


@jit
def _joins(
    cell_start: NDArray[np.int64],
    cell_sid: NDArray[np.int32],
    x: NDArray[np.float64],
    y: NDArray[np.float64],
    vert_start: NDArray[np.int64],
    vx: NDArray[np.float64],
    vy: NDArray[np.float64],
    nxt: NDArray[np.int32],
    seg_of: NDArray[np.int32],
    join_of: NDArray[np.uint16],
) -> int:
    widest = 0
    # Backwards, so that at an outlet shared by several segments the largest one keeps the cell.
    for s in range(cell_start.size - 2, -1, -1):
        k = vert_start[s]
        last_vertex = vert_start[s + 1] - 1
        if last_vertex - vert_start[s] > widest:
            widest = last_vertex - vert_start[s]
        for p in range(cell_start[s], cell_start[s + 1]):
            if k < last_vertex and x[p] == vx[k + 1] and y[p] == vy[k + 1]:
                k += 1
            if p == cell_start[s + 1] - 1 and nxt[s] >= 0:
                continue
            j = k
            if k < last_vertex:
                before = (x[p] - vx[k]) ** 2 + (y[p] - vy[k]) ** 2
                after = (x[p] - vx[k + 1]) ** 2 + (y[p] - vy[k + 1]) ** 2
                if after < before:
                    j = k + 1
            seg_of[cell_sid[p]] = s
            join_of[cell_sid[p]] = j - vert_start[s]
    return widest


def build_network(flow: Flow, stream_km2: float, simplify_m: float) -> tuple[Network, Chains]:
    """Vectorise the stream cells of `flow` into segments.

    Geometry is simplified in EPSG:2039 (Douglas-Peucker, endpoints kept) and then converted to
    EPSG:4326 and quantised to 1e-5°. `uparea_km2` is taken at the last cell a segment does not
    share with the segment it flows into, so a tributary keeps its own area. A segment's `join`
    vertex for a cell is the nearer of the two vertices that bracket the cell along the line.
    """
    grid = flow.grid
    stream_cells = np.flatnonzero(flow.acc >= min_stream_cells(stream_km2, grid.cell_m)).astype(np.int32)
    sid = np.full(grid.size, -1, dtype=np.int32)
    sid[stream_cells] = np.arange(stream_cells.size, dtype=np.int32)
    heads, own, n_cells = _heads(flow.ds, flow.acc, stream_cells, sid)

    rank = np.lexsort((heads, -own.astype(np.int64)))
    heads, own, n_cells = heads[rank], own[rank], n_cells[rank]
    n_seg = int(heads.size)
    cell_start = np.zeros(n_seg + 1, dtype=np.int64)
    np.cumsum(n_cells, out=cell_start[1:])
    cells, length_m = _fill(flow.ds, heads, cell_start, grid.ncols, grid.cell_m)

    seg_of_head = np.full(stream_cells.size, -1, dtype=np.int32)
    seg_of_head[sid[heads]] = np.arange(n_seg, dtype=np.int32)
    ends = cells[cell_start[1:] - 1] if n_seg else np.empty(0, dtype=np.int32)
    nxt = seg_of_head[sid[ends]].astype(np.int32)
    if n_seg and not (nxt < np.arange(n_seg)).all():
        raise NetworkError("a segment does not flow into a segment of larger upstream area")
    cell_sid = sid[cells]
    del sid, seg_of_head

    length_km = (length_m / 1000.0).astype(np.float32)
    outlet_km = np.zeros(n_seg, dtype=np.float32)
    for s in range(n_seg):
        if nxt[s] >= 0:
            outlet_km[s] = np.float32(outlet_km[nxt[s]] + length_km[nxt[s]])
    strahler = _strahler(nxt)
    if n_seg and int(strahler.max()) > 255:
        raise NetworkError("Strahler order does not fit one byte")

    x, y = grid.centres(cells)
    if n_seg:
        lines = shapely.linestrings(np.column_stack([x, y]), indices=np.repeat(np.arange(n_seg), n_cells))
        simple = shapely.simplify(lines, simplify_m, preserve_topology=False)
        vert_xy, owner = shapely.get_coordinates(simple, return_index=True)
        del lines, simple
    else:
        vert_xy, owner = np.empty((0, 2), dtype=np.float64), np.empty(0, dtype=np.int64)
    vert_start = np.zeros(n_seg + 1, dtype=np.int64)
    np.cumsum(np.bincount(owner, minlength=n_seg), out=vert_start[1:])

    seg_of = np.full(stream_cells.size, LOOKUP_NO_SEGMENT, dtype=np.int32)
    join_of = np.zeros(stream_cells.size, dtype=np.uint16)
    widest = _joins(
        cell_start,
        cell_sid,
        x,
        y,
        vert_start,
        vert_xy[:, 0].copy(),
        vert_xy[:, 1].copy(),
        nxt,
        seg_of,
        join_of,
    )
    if widest > 65535:
        raise NetworkError(f"a segment has {widest + 1} vertices; join is 16 bits")

    lng, lat = to_delivery_crs(vert_xy[:, 0], vert_xy[:, 1])
    verts = np.column_stack([np.rint(lng * VERTEX_SCALE), np.rint(lat * VERTEX_SCALE)]).astype(np.int32)
    network = Network(
        vert_start=vert_start.astype(np.uint32),
        next=nxt,
        name=np.full(n_seg, -1, dtype=np.int32),
        uparea_km2=(own.astype(np.float64) * grid.cell_km2).astype(np.float32),
        length_km=length_km,
        outlet_km=outlet_km,
        dest=flow.dest[heads].astype(np.uint8),
        strahler=strahler.astype(np.uint8),
        verts=verts,
        names=[],
    )
    _enforce_geometry(network)
    return network, Chains(cell_start, cells, stream_cells, seg_of, join_of, vert_xy)


def _enforce_geometry(network: Network) -> None:
    """Raise unless vertices survived simplification and quantisation as the contract requires."""
    if network.n_seg == 0:
        return
    start = network.vert_start.astype(np.int64)
    if (np.diff(start) < 2).any():
        raise NetworkError("a segment has fewer than two vertices")
    same = (np.diff(network.verts, axis=0) == 0).all(axis=1)
    same[start[1:-1] - 1] = False
    if same.any():
        raise NetworkError("two consecutive vertices of a segment coincide after quantisation")
    has_next = network.next >= 0
    last = network.verts[start[1:] - 1][has_next]
    first = network.verts[start[:-1]][network.next[has_next]]
    if not np.array_equal(last, first):
        raise NetworkError("the last vertex of a segment is not the first vertex of next")
