"""Basins, the shares of each destination, and the polygons drawn with them."""

from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np
import shapely
from numpy.typing import NDArray
from rasterio import features
from shapely.geometry.base import BaseGeometry

from hydro3d.config import DEST_DEAD, DEST_MED, DEST_RED, DESTINATIONS, KIND_DEAD, KIND_SEA
from hydro3d.geometry import geom_to_delivery_crs, rasterize_mask
from hydro3d.grid import Grid, domain_ring, to_delivery_crs

Feature = dict[str, object]


def destination_raster(
    dest: NDArray[np.uint8], kind: NDArray[np.uint8], grid: Grid, red_max_lat: float
) -> NDArray[np.uint8]:
    """Destination of every cell, water included: the Dead Sea is `dead`, sea is `med` or `red`.

    Outlet cells have a destination too (rain on the Dead Sea ends in the Dead Sea), so the shares
    are taken over every cell of the shares area.
    """
    full = dest.reshape(grid.shape).copy()
    full[kind == KIND_DEAD] = DEST_DEAD
    sea = np.flatnonzero(kind.ravel() == KIND_SEA)
    if sea.size:
        # The dividing latitude is geographic; in EPSG:2039 it is not a grid row.
        row_y = grid.y0 - (np.arange(grid.nrows, dtype=np.float64) + 0.5) * grid.cell_m
        mid_x = np.full(grid.nrows, grid.x0 + grid.ncols * grid.cell_m / 2.0)
        _, row_lat = to_delivery_crs(mid_x, row_y)
        near = np.abs(row_lat - red_max_lat) < 0.05
        code = np.where(row_lat >= red_max_lat, DEST_MED, DEST_RED).astype(np.uint8)
        rows = sea // grid.ncols
        flat = full.reshape(-1)
        flat[sea] = code[rows]
        exact = sea[near[rows]]
        if exact.size:
            _, lat = to_delivery_crs(*grid.centres(exact))
            flat[exact] = np.where(lat >= red_max_lat, DEST_MED, DEST_RED)
    return full


@dataclass(frozen=True)
class Shares:
    """The fraction of the shares area that drains to each destination."""

    area_km2: float
    by_dest: dict[int, float]

    def to_json(self) -> dict[str, object]:
        """The `shares` object of `manifest.json`."""
        return {
            "area_km2": self.area_km2,
            "by_dest": {str(code): share for code, share in self.by_dest.items()},
        }


def compute_shares(full: NDArray[np.uint8], grid: Grid, area: BaseGeometry) -> Shares:
    """Share of each destination over the cells whose centre lies in `area` (EPSG:2039)."""
    inside = rasterize_mask([area], grid)
    counts = np.bincount(full[inside], minlength=max(DESTINATIONS) + 1)
    total = int(counts[1:].sum())
    if total == 0:
        raise ValueError("the shares area covers no cell with a destination")
    return Shares(
        area_km2=round(total * grid.cell_km2, 1),
        by_dest={code: round(float(counts[code]) / total, 6) for code in DESTINATIONS},
    )


def _feature(geometry: BaseGeometry, properties: dict[str, object]) -> Feature:
    delivered = geom_to_delivery_crs(geometry)
    if not delivered.is_valid:
        delivered = shapely.make_valid(delivered)
        parts = [p for p in shapely.get_parts(delivered) if shapely.get_type_id(p) in (3, 6)]
        delivered = shapely.union_all(parts)
    if shapely.get_type_id(delivered) == 3:
        delivered = shapely.MultiPolygon([delivered])
    return {"type": "Feature", "properties": properties, "geometry": shapely.geometry.mapping(delivered)}


def _collection(items: Sequence[Feature]) -> dict[str, object]:
    return {"type": "FeatureCollection", "features": list(items)}


def basin_features(full: NDArray[np.uint8], grid: Grid, simplify_m: float) -> dict[str, object]:
    """`basins.geojson`: one MultiPolygon per destination, sea and Dead Sea included, in EPSG:4326.

    `full` is the destination raster with its water cells, the one the shares are counted on, so
    the drawn basins and the shares cover the same cells.

    The polygons are simplified together as a coverage in EPSG:2039, so a divide stays one line
    shared by the two basins it separates. Parts smaller than (2 x simplify_m)² are dropped.
    """
    parts: dict[int, list[BaseGeometry]] = {code: [] for code in DESTINATIONS}
    for shape, value in features.shapes(full, mask=full > 0, connectivity=4, transform=grid.transform):
        polygon = shapely.geometry.shape(shape)
        if polygon.area >= (2.0 * simplify_m) ** 2:
            parts[int(value)].append(polygon)
    codes = [code for code in DESTINATIONS if parts[code]]
    if not codes:
        return _collection([])
    merged = np.array([shapely.MultiPolygon(parts[code]) for code in codes], dtype=object)
    simple = shapely.coverage_simplify(merged, simplify_m)
    return _collection(
        [_feature(geometry, {"dest": code}) for code, geometry in zip(codes, simple, strict=True)]
    )


def water_features(
    ocean: Sequence[BaseGeometry],
    dead: Sequence[BaseGeometry],
    lakes: Sequence[BaseGeometry],
    domain: tuple[float, float, float, float],
    simplify_m: float,
) -> dict[str, object]:
    """`water.geojson`: sea clipped to the domain, Dead Sea and lakes. Inputs are EPSG:2039."""
    ring_x, ring_y = domain_ring(domain)
    box = shapely.Polygon(np.column_stack([ring_x, ring_y]))
    items: list[Feature] = []
    for label, polygons in (("sea", ocean), ("dead", dead), ("lake", lakes)):
        if not polygons:
            continue
        merged = shapely.intersection(shapely.union_all(list(polygons)), box)
        merged = shapely.simplify(merged, simplify_m, preserve_topology=True)
        pieces = [p for p in shapely.get_parts(merged) if shapely.get_type_id(p) == 3 and not p.is_empty]
        if pieces:
            items.append(_feature(shapely.MultiPolygon(pieces), {"kind": label}))
    return _collection(items)


def area_feature(area: BaseGeometry, simplify_m: float) -> dict[str, object]:
    """`area.geojson`: the shares area (EPSG:2039 in, EPSG:4326 out)."""
    return _collection(
        [_feature(shapely.simplify(area, simplify_m, preserve_topology=True), {"kind": "shares-area"})]
    )
