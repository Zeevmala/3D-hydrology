"""Depression filling, D8 directions, upstream area, destinations and flow distance.

The filled surface is the priority-flood surface (Barnes et al. 2014). Directions are steepest
descent on that surface; on flats, where no neighbour is lower, a cell points to the cell that
flooded it, breadth-first from the spill point, so flow crosses a filled lake by the shortest
8-connected path. Outlets are the land cells that touch sea, Dead Sea, or the outside of the domain.
"""

import heapq
from dataclasses import dataclass

import numpy as np
import shapely
from numpy.typing import NDArray
from shapely.geometry.base import BaseGeometry

from hydro3d._jit import jit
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
from hydro3d.grid import Grid, to_delivery_crs, to_grid_crs

# Cardinal neighbours first, so ties and flats prefer straight steps.
_DR = np.array([-1, 0, 0, 1, -1, -1, 1, 1], dtype=np.int64)
_DC = np.array([0, -1, 1, 0, -1, 1, -1, 1], dtype=np.int64)
_SQRT2 = float(np.sqrt(2.0))


class FlowError(ValueError):
    """The inputs to flow routing are unusable."""


@dataclass
class Flow:
    """D8 flow over the grid. All per-cell arrays are flat, in row-major order.

    `ds` is the downstream cell (itself at an outlet, -1 where there is no land); `order` lists land
    cells so that every cell comes after its downstream cell; `acc` counts cells draining through a
    cell, itself included; `dist_m` is the D8 distance to the outlet in EPSG:2039 metres.
    """

    grid: Grid
    ds: NDArray[np.int32]
    order: NDArray[np.int32]
    pits: NDArray[np.int32]
    acc: NDArray[np.int32]
    dest: NDArray[np.uint8]
    dist_m: NDArray[np.float32]
    filled_cells: int
    max_fill_m: float

    def uparea_km2(self, idx: NDArray[np.integer]) -> NDArray[np.float64]:
        """Upstream area of the given cells in km²."""
        return np.asarray(self.acc[idx], dtype=np.float64) * self.grid.cell_km2


@jit
def _flood(
    z: NDArray[np.float32],
    land: NDArray[np.bool_],
    ds: NDArray[np.int32],
    order: NDArray[np.int32],
    queue: NDArray[np.int32],
    dr: NDArray[np.int64],
    dc: NDArray[np.int64],
) -> tuple[int, int, float]:
    nrows, ncols = land.shape
    zf = z.reshape(-1)
    closed = np.zeros(nrows * ncols, dtype=np.bool_)
    heap = [(np.float32(0.0), np.int64(0), np.int64(0))]
    heap.pop()
    seq = 0
    for r in range(nrows):
        for c in range(ncols):
            if not land[r, c]:
                continue
            edge = False
            for j in range(8):
                rr = r + dr[j]
                cc = c + dc[j]
                if rr < 0 or rr >= nrows or cc < 0 or cc >= ncols or not land[rr, cc]:
                    edge = True
                    break
            if edge:
                idx = r * ncols + c
                closed[idx] = True
                ds[idx] = idx
                heapq.heappush(heap, (zf[idx], np.int64(seq), np.int64(idx)))
                seq += 1
    n_done = 0
    head = 0
    tail = 0
    filled_cells = 0
    max_fill = 0.0
    while tail > head or len(heap) > 0:
        if tail > head:
            cell = np.int64(queue[head])
            head += 1
            zc = zf[cell]
        else:
            zc, _, cell = heapq.heappop(heap)
        order[n_done] = cell
        n_done += 1
        r = cell // ncols
        c = cell % ncols
        for j in range(8):
            rr = r + dr[j]
            cc = c + dc[j]
            if rr < 0 or rr >= nrows or cc < 0 or cc >= ncols or not land[rr, cc]:
                continue
            nb = rr * ncols + cc
            if closed[nb]:
                continue
            closed[nb] = True
            ds[nb] = cell
            zn = zf[nb]
            if zn <= zc:
                if zn < zc:
                    filled_cells += 1
                    if zc - zn > max_fill:
                        max_fill = zc - zn
                    zf[nb] = zc
                queue[tail] = nb
                tail += 1
            else:
                heapq.heappush(heap, (zn, np.int64(seq), np.int64(nb)))
                seq += 1
    return n_done, filled_cells, max_fill


@jit
def _steepest(
    z: NDArray[np.float32], ds: NDArray[np.int32], dr: NDArray[np.int64], dc: NDArray[np.int64]
) -> None:
    nrows, ncols = z.shape
    zf = z.reshape(-1)
    inv = 1.0 / np.sqrt(2.0)
    for r in range(nrows):
        for c in range(ncols):
            idx = r * ncols + c
            if ds[idx] < 0 or ds[idx] == idx:
                continue
            best = 0.0
            target = -1
            for j in range(8):
                rr = r + dr[j]
                cc = c + dc[j]
                if rr < 0 or rr >= nrows or cc < 0 or cc >= ncols:
                    continue
                nb = rr * ncols + cc
                if ds[nb] < 0:
                    continue
                slope = float(zf[idx]) - float(zf[nb])
                if j >= 4:
                    slope *= inv
                if slope > best:
                    best = slope
                    target = nb
            if target >= 0:
                ds[idx] = target


@jit
def _accumulate(ds: NDArray[np.int32], order: NDArray[np.int32]) -> NDArray[np.int32]:
    acc = np.zeros(ds.size, dtype=np.int32)
    for k in range(order.size):
        acc[order[k]] = 1
    for k in range(order.size - 1, -1, -1):
        cell = order[k]
        down = ds[cell]
        if down != cell:
            acc[down] += acc[cell]
    return acc


@jit
def _pits(ds: NDArray[np.int32], order: NDArray[np.int32]) -> NDArray[np.int32]:
    count = 0
    for k in range(order.size):
        if ds[order[k]] == order[k]:
            count += 1
    out = np.empty(count, dtype=np.int32)
    count = 0
    for k in range(order.size):
        if ds[order[k]] == order[k]:
            out[count] = order[k]
            count += 1
    return out


@jit
def _propagate_dest(ds: NDArray[np.int32], order: NDArray[np.int32], dest: NDArray[np.uint8]) -> None:
    for k in range(order.size):
        cell = order[k]
        down = ds[cell]
        if down != cell:
            dest[cell] = dest[down]


@jit
def _distance(
    ds: NDArray[np.int32], order: NDArray[np.int32], ncols: int, cell_m: float
) -> NDArray[np.float32]:
    dist = np.zeros(ds.size, dtype=np.float32)
    diagonal = np.float32(cell_m * np.sqrt(2.0))
    straight = np.float32(cell_m)
    for k in range(order.size):
        cell = order[k]
        down = ds[cell]
        if down != cell:
            delta = abs(down - cell)
            step = straight if (delta == 1 or delta == ncols) else diagonal
            dist[cell] = dist[down] + step
    return dist


@jit
def _neighbour_kinds(
    pits: NDArray[np.int32], kind: NDArray[np.uint8], dr: NDArray[np.int64], dc: NDArray[np.int64]
) -> NDArray[np.bool_]:
    nrows, ncols = kind.shape
    out = np.zeros((pits.size, 4), dtype=np.bool_)
    for k in range(pits.size):
        r = pits[k] // ncols
        c = pits[k] % ncols
        for j in range(8):
            rr = r + dr[j]
            cc = c + dc[j]
            if rr < 0 or rr >= nrows or cc < 0 or cc >= ncols:
                out[k, 3] = True
            else:
                out[k, kind[rr, cc]] = True
    return out


def route(
    dem: NDArray[np.float32], kind: NDArray[np.uint8]
) -> tuple[NDArray[np.int32], NDArray[np.int32], int, float]:
    """Fill `dem` in place and return (ds, order, filled_cells, max_fill_m).

    Land is `kind == KIND_LAND`; every land cell must have a finite elevation.
    """
    if dem.shape != kind.shape or dem.dtype != np.float32:
        raise FlowError(
            f"dem must be float32 with the shape of kind, got {dem.dtype} {dem.shape} vs {kind.shape}"
        )
    land = kind == KIND_LAND
    n_land = int(land.sum())
    if not np.isfinite(dem[land]).all():
        raise FlowError("land cells without a finite elevation")
    ds = np.full(dem.size, -1, dtype=np.int32)
    order = np.empty(n_land, dtype=np.int32)
    queue = np.empty(n_land, dtype=np.int32)
    n_done, filled_cells, max_fill = _flood(dem, land, ds, order, queue, _DR, _DC)
    del queue
    if n_done != n_land:
        raise FlowError(f"flood reached {n_done} of {n_land} land cells")
    _steepest(dem, ds, _DR, _DC)
    return ds, order, int(filled_cells), float(max_fill)


def pit_destinations(
    pits: NDArray[np.int32],
    kind: NDArray[np.uint8],
    grid: Grid,
    egypt: BaseGeometry | None,
    red_max_lat: float,
    south_lat: float | None = None,
) -> NDArray[np.uint8]:
    """Destination code of each outlet cell.

    An outlet beside the Dead Sea is `dead`. Beside the sea it is `med` north of `red_max_lat` and
    `red` south of it. Otherwise it is on the edge of the domain. Inside `egypt` (a polygon in
    EPSG:2039) it is `red` on the south edge, where Wadi Watir leaves for the Gulf of Aqaba, and
    `sinai` on any other edge, where Wadi El-Arish leaves for the Mediterranean. Elsewhere it is
    `other`. The south edge is the parallel `south_lat`: an outlet is on it when its centre is
    within two cells of that parallel, measured in EPSG:2039 at the outlet's longitude. With no
    `south_lat` every Egypt edge outlet is `sinai`.
    """
    near = _neighbour_kinds(pits, kind, _DR, _DC)
    x, y = grid.centres(pits)
    lng, lat = to_delivery_crs(x, y)
    dest = np.full(pits.size, DEST_OTHER, dtype=np.uint8)
    edge = ~near[:, KIND_DEAD] & ~near[:, KIND_SEA]
    if not near[edge, KIND_OUTSIDE].all():
        raise FlowError("an outlet cell touches neither water nor the outside of the domain")
    if egypt is not None and not egypt.is_empty:
        shapely.prepare(egypt)
        in_egypt = np.zeros(pits.size, dtype=np.bool_)
        in_egypt[edge] = shapely.contains_xy(egypt, x[edge], y[edge])
        dest[in_egypt] = DEST_SINAI
        if south_lat is not None:
            _, south_y = to_grid_crs(lng, np.full(pits.size, south_lat))
            dest[in_egypt & (y - south_y < 2.0 * grid.cell_m)] = DEST_RED
    sea = near[:, KIND_SEA] & ~near[:, KIND_DEAD]
    dest[sea & (lat >= red_max_lat)] = DEST_MED
    dest[sea & (lat < red_max_lat)] = DEST_RED
    dest[near[:, KIND_DEAD]] = DEST_DEAD
    return dest


def compute_flow(
    dem: NDArray[np.float32],
    kind: NDArray[np.uint8],
    grid: Grid,
    egypt: BaseGeometry | None,
    red_max_lat: float,
    south_lat: float | None = None,
) -> Flow:
    """Route flow over the grid. `dem` is filled in place; `egypt` is in EPSG:2039.

    `south_lat` is the domain's south bound (EPSG:4326), for `pit_destinations`.
    """
    if dem.shape != grid.shape:
        raise FlowError(f"dem shape {dem.shape} is not the grid shape {grid.shape}")
    ds, order, filled_cells, max_fill = route(dem, kind)
    pits = _pits(ds, order)
    acc = _accumulate(ds, order)
    dest = np.zeros(grid.size, dtype=np.uint8)
    dest[pits] = pit_destinations(pits, kind, grid, egypt, red_max_lat, south_lat)
    _propagate_dest(ds, order, dest)
    dist = _distance(ds, order, grid.ncols, grid.cell_m)
    return Flow(grid, ds, order, pits, acc, dest, dist, filled_cells, max_fill)
