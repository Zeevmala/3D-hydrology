"""The EPSG:4326 lookup from a point to the segment its flow joins."""

import numpy as np
from numpy.typing import NDArray

from hydro3d._jit import jit
from hydro3d.config import DEST_NONE, LOOKUP_NO_DATA, LOOKUP_NO_SEGMENT
from hydro3d.flow import Flow
from hydro3d.formats import DIST_MAX, DIST_UNIT_KM, Lookup
from hydro3d.grid import to_grid_crs
from hydro3d.network import Chains


@jit
def _first_stream_cell(ds: NDArray[np.int32], order: NDArray[np.int32], entry: NDArray[np.int32]) -> None:
    for k in range(order.size):
        cell = order[k]
        if entry[cell] < 0 and ds[cell] != cell:
            entry[cell] = entry[ds[cell]]


def lookup_shape(domain: tuple[float, float, float, float], cell_deg: float) -> tuple[int, int]:
    """(height, width) of the lookup that covers the domain."""
    west, south, east, north = domain
    return (int(np.ceil((north - south) / cell_deg - 1e-9)), int(np.ceil((east - west) / cell_deg - 1e-9)))


def build_lookup(
    flow: Flow, chains: Chains, domain: tuple[float, float, float, float], cell_deg: float
) -> Lookup:
    """Sample the grid at every lookup cell centre.

    One pass over the grid, outlets first, gives every cell the first stream cell its flow reaches.
    Each lookup centre (EPSG:4326) is converted to EPSG:2039 and takes the values of the grid cell
    that contains it. `dist` is the D8 flow distance from that cell to its outlet.
    """
    entry = np.full(flow.grid.size, -1, dtype=np.int32)
    entry[chains.stream_cells] = np.arange(chains.stream_cells.size, dtype=np.int32)
    _first_stream_cell(flow.ds, flow.order, entry)

    height, width = lookup_shape(domain, cell_deg)
    west, _, _, north = domain
    lng = west + (np.arange(width) + 0.5) * cell_deg
    lat = north - (np.arange(height) + 0.5) * cell_deg
    x, y = to_grid_crs(np.tile(lng, height), np.repeat(lat, width))
    cell = flow.grid.index_of(x, y)
    del x, y
    land = cell >= 0
    land[land] = flow.ds[cell[land]] >= 0
    cells = cell[land]

    seg = np.full(height * width, LOOKUP_NO_DATA, dtype=np.int32)
    join = np.zeros(height * width, dtype=np.uint16)
    dist = np.zeros(height * width, dtype=np.uint16)
    dest = np.full(height * width, DEST_NONE, dtype=np.uint8)

    first = entry[cells]
    del entry
    joined = first >= 0
    seg_land = np.full(cells.size, LOOKUP_NO_SEGMENT, dtype=np.int32)
    seg_land[joined] = chains.seg_of[first[joined]]
    join_land = np.zeros(cells.size, dtype=np.uint16)
    join_land[joined] = chains.join_of[first[joined]]
    seg[land] = seg_land
    join[land] = join_land
    units = np.rint(flow.dist_m[cells].astype(np.float64) / (DIST_UNIT_KM * 1000.0))
    dist[land] = np.minimum(units, DIST_MAX).astype(np.uint16)
    dest[land] = flow.dest[cells]
    shape = (height, width)
    return Lookup(
        float(west),
        float(north),
        float(cell_deg),
        seg.reshape(shape),
        join.reshape(shape),
        dist.reshape(shape),
        dest.reshape(shape),
    )
