"""Geometry hygiene and rasterisation: validity, type filtering, CRS change, masks on the grid."""

import logging
from collections.abc import Callable, Iterable, Sequence

import numpy as np
import shapely
from numpy.typing import NDArray
from rasterio import features
from rasterio.transform import Affine
from shapely.geometry.base import BaseGeometry

from hydro3d.grid import Grid, to_delivery_crs, to_grid_crs

log = logging.getLogger(__name__)

_POLYGON_TYPES = (3, 6)
_LINE_TYPES = (1, 5)
_COLLECTION = 7


def _parts_of(geometry: BaseGeometry, type_ids: tuple[int, ...]) -> list[BaseGeometry]:
    kind = shapely.get_type_id(geometry)
    if kind in type_ids:
        return [geometry]
    if kind == _COLLECTION:
        return [part for sub in shapely.get_parts(geometry) for part in _parts_of(sub, type_ids)]
    return []


def _clean(
    geometries: Iterable[BaseGeometry | None], type_ids: tuple[int, ...], label: str
) -> tuple[list[BaseGeometry | None], dict[str, int]]:
    """Per input geometry, a valid geometry of the wanted type or None. Counts say what was done."""
    counts = {"input": 0, "missing_or_empty": 0, "repaired": 0, "wrong_type": 0}
    out: list[BaseGeometry | None] = []
    for geometry in geometries:
        counts["input"] += 1
        if geometry is None or geometry.is_empty:
            counts["missing_or_empty"] += 1
            out.append(None)
            continue
        if not geometry.is_valid:
            geometry = shapely.make_valid(geometry)
            counts["repaired"] += 1
        parts = [part for part in _parts_of(geometry, type_ids) if not part.is_empty]
        if not parts:
            counts["wrong_type"] += 1
            out.append(None)
            continue
        out.append(parts[0] if len(parts) == 1 else shapely.union_all(parts))
    if counts["missing_or_empty"] or counts["repaired"] or counts["wrong_type"]:
        log.warning(
            "%s: %d of %d dropped as missing or empty, %d dropped as another geometry type, %d repaired",
            label,
            counts["missing_or_empty"],
            counts["input"],
            counts["wrong_type"],
            counts["repaired"],
        )
    return out, counts


def clean_polygons(
    geometries: Iterable[BaseGeometry | None], label: str
) -> tuple[list[BaseGeometry | None], dict[str, int]]:
    """Keep polygonal geometry: repair invalid input, take the polygons out of collections, drop the rest."""
    return _clean(geometries, _POLYGON_TYPES, label)


def clean_lines(
    geometries: Iterable[BaseGeometry | None], label: str
) -> tuple[list[BaseGeometry | None], dict[str, int]]:
    """Keep linear geometry: repair invalid input, take the lines out of collections, drop the rest."""
    return _clean(geometries, _LINE_TYPES, label)


def _on_coords(
    function: Callable[
        [NDArray[np.float64], NDArray[np.float64]], tuple[NDArray[np.float64], NDArray[np.float64]]
    ],
) -> Callable[[NDArray[np.float64]], NDArray[np.float64]]:
    def apply(coords: NDArray[np.float64]) -> NDArray[np.float64]:
        a, b = function(coords[:, 0], coords[:, 1])
        return np.column_stack([a, b])

    return apply


def geoms_to_grid_crs(geometries: Sequence[BaseGeometry]) -> list[BaseGeometry]:
    """EPSG:4326 geometries to EPSG:2039."""
    if not geometries:
        return []
    return list(shapely.transform(np.array(geometries, dtype=object), _on_coords(to_grid_crs)))


def geom_to_delivery_crs(geometry: BaseGeometry, decimals: int = 5) -> BaseGeometry:
    """An EPSG:2039 geometry to EPSG:4326, coordinates rounded to `decimals` (1e-5° is about 1 m)."""

    def convert(coords: NDArray[np.float64]) -> NDArray[np.float64]:
        lng, lat = to_delivery_crs(coords[:, 0], coords[:, 1])
        return np.column_stack([np.round(lng, decimals), np.round(lat, decimals)])

    return shapely.transform(geometry, convert)


def rasterize_mask(
    geometries: Sequence[BaseGeometry], grid: Grid, window: tuple[int, int, int, int] | None = None
) -> NDArray[np.bool_]:
    """Cells whose centre lies inside any of the EPSG:2039 geometries.

    `all_touched` is off on purpose: centre-in-polygon is unbiased in area, where all-touched would
    grow every water body by half a cell and move the coast inland. `window` is (row0, row1, col0,
    col1) and limits the output to that part of the grid.
    """
    row0, row1, col0, col1 = window if window is not None else (0, grid.nrows, 0, grid.ncols)
    shape = (row1 - row0, col1 - col0)
    usable = [g for g in geometries if g is not None and not g.is_empty]
    if not usable or shape[0] <= 0 or shape[1] <= 0:
        return np.zeros((max(shape[0], 0), max(shape[1], 0)), dtype=np.bool_)
    transform = Affine(
        grid.cell_m, 0.0, grid.x0 + col0 * grid.cell_m, 0.0, -grid.cell_m, grid.y0 - row0 * grid.cell_m
    )
    burned = features.rasterize(
        usable,
        out_shape=shape,
        transform=transform,
        fill=0,
        default_value=1,
        all_touched=False,
        dtype="uint8",
    )
    return np.asarray(burned, dtype=np.uint8).astype(np.bool_)


def window_of(geometry: BaseGeometry, grid: Grid) -> tuple[int, int, int, int]:
    """The (row0, row1, col0, col1) window of the grid that covers the bounds of an EPSG:2039 geometry."""
    xmin, ymin, xmax, ymax = geometry.bounds
    col0 = int(np.clip(np.floor((xmin - grid.x0) / grid.cell_m), 0, grid.ncols))
    col1 = int(np.clip(np.ceil((xmax - grid.x0) / grid.cell_m), 0, grid.ncols))
    row0 = int(np.clip(np.floor((grid.y0 - ymax) / grid.cell_m), 0, grid.nrows))
    row1 = int(np.clip(np.ceil((grid.y0 - ymin) / grid.cell_m), 0, grid.nrows))
    return row0, row1, col0, col1
