"""The outlet raster: which cells are sea, Dead Sea, outside the domain, or land.

Sea is the Overture ocean polygons. The Dead Sea is every inland water polygon whose cells have a
median elevation below `dead_max_elev_m`, which finds the northern lake and the southern evaporation
ponds without trusting names or classes. Both masks are then grown over the DEM's own flat water
surface, because polygons and DEM were surveyed in different years and do not share a shoreline.
"""

import logging
from collections.abc import Sequence
from dataclasses import dataclass, field

import numpy as np
import shapely
from numpy.typing import NDArray
from shapely.geometry.base import BaseGeometry

from hydro3d._jit import jit
from hydro3d.config import KIND_DEAD, KIND_LAND, KIND_OUTSIDE, KIND_SEA, Config
from hydro3d.geometry import rasterize_mask, window_of
from hydro3d.grid import Grid, domain_ring, to_grid_crs

log = logging.getLogger(__name__)

KIND_NAMES = {"land": KIND_LAND, "sea": KIND_SEA, "dead": KIND_DEAD, "outside": KIND_OUTSIDE}


class OutletError(ValueError):
    """The outlet raster contradicts the terrain or a point whose kind is known."""


@dataclass(frozen=True)
class PointCheck:
    """A point (EPSG:4326) whose kind is known, and optionally where its flow must end.

    With `dest` set, the cell must drain to that destination over at least `min_dist_km`: this is
    how a lake that is not an outlet is told from one that is.
    """

    name: str
    lng: float
    lat: float
    kind: str
    dest: int | None = None
    min_dist_km: float = 0.0


@dataclass
class Outlets:
    """`kind` has the grid's shape; polygons are EPSG:2039."""

    kind: NDArray[np.uint8]
    dead_polygons: list[BaseGeometry]
    lake_polygons: list[BaseGeometry]
    stats: dict[str, float] = field(default_factory=dict)


@jit
def _grow(mask: NDArray[np.bool_], candidate: NDArray[np.bool_]) -> int:
    """Extend `mask` in place over 8-connected `candidate` cells; return the number added."""
    nrows, ncols = mask.shape
    stack = np.empty(mask.size, dtype=np.int64)
    top = 0
    for r in range(nrows):
        for c in range(ncols):
            if mask[r, c]:
                stack[top] = r * ncols + c
                top += 1
    added = 0
    while top > 0:
        top -= 1
        r = stack[top] // ncols
        c = stack[top] % ncols
        for dr in range(-1, 2):
            for dc in range(-1, 2):
                rr = r + dr
                cc = c + dc
                if rr < 0 or rr >= nrows or cc < 0 or cc >= ncols:
                    continue
                if candidate[rr, cc] and not mask[rr, cc]:
                    mask[rr, cc] = True
                    stack[top] = rr * ncols + cc
                    top += 1
                    added += 1
    return added


def build_outlets(
    dem: NDArray[np.float32],
    grid: Grid,
    ocean: Sequence[BaseGeometry],
    water: Sequence[BaseGeometry],
    config: Config,
    intermittent: Sequence[bool] | None = None,
) -> Outlets:
    """Classify every cell. `ocean` and `water` are valid polygons in EPSG:2039.

    Polygons are burned by cell centre (see `rasterize_mask`). A water polygon that lies mostly on
    the sea mask is a named part of the sea and is ignored. `intermittent` marks, per water polygon,
    a body that is dry most of the time: it can still be Dead Sea by its elevation, but it is not
    listed as a lake. A cell is outside when its centre is
    outside the domain. Sea grows over connected cells within `sea_flat_m` of 0 m, the value the DEM
    gives to open sea, so a sliver between the polygon coast and the DEM coast cannot become a flat
    with its own outlets. The Dead Sea grows over connected cells within `dead_flat_m` of its level.
    Cells without elevation that touch the outside are outside too.
    """
    if dem.shape != grid.shape:
        raise OutletError(f"dem shape {dem.shape} is not the grid shape {grid.shape}")
    ring_x, ring_y = domain_ring(config.domain)
    inside = rasterize_mask([shapely.Polygon(np.column_stack([ring_x, ring_y]))], grid)
    stats: dict[str, float] = {}
    # A cell on the rim of the domain can lack elevation when the DEM ends exactly at the domain
    # edge. Such cells join the outside; a cell without elevation anywhere else is an error.
    outside = ~inside
    stats["rim_cells_without_elevation"] = float(_grow(outside, ~np.isfinite(dem)))
    inside = ~outside
    del outside
    missing = int((inside & ~np.isfinite(dem)).sum())
    if missing:
        raise OutletError(f"{missing} cells inside the domain have no elevation")
    stats["cells_in_domain"] = float(inside.sum())

    sea = rasterize_mask(ocean, grid) & inside
    stats["sea_polygon_cells"] = float(sea.sum())
    flat = inside & (np.abs(dem) <= config.sea_flat_m)
    stats["sea_grown_cells"] = float(_grow(sea, flat)) if sea.any() else 0.0
    stats["sea_level_cells_left_inland"] = float((flat & ~sea).sum())
    del flat

    dead = np.zeros(grid.shape, dtype=np.bool_)
    dead_polygons: list[BaseGeometry] = []
    lake_polygons: list[BaseGeometry] = []
    level = np.nan
    largest = 0
    if intermittent is not None and len(intermittent) != len(water):
        raise OutletError("intermittent must have one entry per water polygon")
    for number, polygon in enumerate(water):
        area_km2 = polygon.area / 1e6
        if area_km2 < config.water_min_km2:
            continue
        row0, row1, col0, col1 = window_of(polygon, grid)
        view = (slice(row0, row1), slice(col0, col1))
        cells = rasterize_mask([polygon], grid, (row0, row1, col0, col1)) & inside[view]
        in_domain = int(cells.sum())
        cells &= ~sea[view]
        count = int(cells.sum())
        # Named sea areas (a bay, a gulf) come with the inland water; they lie on the sea mask.
        if count == 0 or 2 * count < in_domain:
            continue
        median = float(np.median(dem[view][cells]))
        if median < config.dead_max_elev_m:
            dead[view] |= cells
            dead_polygons.append(polygon)
            if count > largest:
                largest, level = count, median
        elif area_km2 >= config.lake_min_km2 and not (intermittent is not None and intermittent[number]):
            lake_polygons.append(polygon)
    stats["dead_polygons"] = float(len(dead_polygons))
    stats["dead_polygon_cells"] = float(dead.sum())
    low = inside & (dem < config.dead_low_elev_m)
    if dead_polygons:
        stats["dead_level_m"] = level
        surface = inside & ~sea & (dem <= level + config.dead_flat_m)
        stats["dead_grown_cells"] = float(_grow(dead, surface))
        stats["dead_level_cells_left_outside"] = float((surface & ~dead).sum())
        del surface
    if low.any():
        cover = float((low & dead).sum()) / float(low.sum())
        stats["dead_cover_below_low_elev"] = cover
        if cover < config.dead_low_cover_min:
            raise OutletError(
                f"the Dead Sea mask covers {cover:.1%} of the cells below {config.dead_low_elev_m} m; "
                f"at least {config.dead_low_cover_min:.0%} is expected"
            )
    del low

    kind = np.full(grid.shape, KIND_LAND, dtype=np.uint8)
    kind[sea] = KIND_SEA
    kind[dead] = KIND_DEAD
    kind[~inside] = KIND_OUTSIDE
    stats["sea_cells"] = float(sea.sum())
    stats["dead_cells"] = float(dead.sum())
    stats["land_cells"] = float((kind == KIND_LAND).sum())
    log.info("outlets: %s", {k: (round(v, 3) if v != int(v) else int(v)) for k, v in stats.items()})
    return Outlets(kind, dead_polygons, lake_polygons, stats)


def _cells(checks: Sequence[PointCheck], grid: Grid) -> NDArray[np.int64]:
    x, y = to_grid_crs(np.array([c.lng for c in checks]), np.array([c.lat for c in checks]))
    return grid.index_of(x, y)


def check_kinds(kind: NDArray[np.uint8], grid: Grid, checks: Sequence[PointCheck]) -> list[str]:
    """One message per point whose cell is not of the expected kind."""
    if not checks:
        return []
    names = {value: key for key, value in KIND_NAMES.items()}
    problems = []
    for check, cell in zip(checks, _cells(checks, grid), strict=True):
        got = "outside" if cell < 0 else names[int(kind.ravel()[cell])]
        if got != check.kind:
            problems.append(f"{check.name} ({check.lng}, {check.lat}) is {got}, expected {check.kind}")
    return problems


def check_through_flow(
    dest: NDArray[np.uint8], dist_m: NDArray[np.float32], grid: Grid, checks: Sequence[PointCheck]
) -> list[str]:
    """One message per point with a `dest` whose flow ends elsewhere or too soon."""
    wanted = [c for c in checks if c.dest is not None]
    if not wanted:
        return []
    problems = []
    for check, cell in zip(wanted, _cells(wanted, grid), strict=True):
        if cell < 0:
            problems.append(f"{check.name} is outside the grid")
            continue
        got, km = int(dest[cell]), float(dist_m[cell]) / 1000.0
        if got != check.dest or km < check.min_dist_km:
            problems.append(
                f"{check.name}: flow ends at destination {got} after {km:.1f} km, "
                f"expected destination {check.dest} after at least {check.min_dist_km} km"
            )
    return problems
