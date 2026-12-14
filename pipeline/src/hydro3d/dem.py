"""The DEM on the grid: a mosaic of Copernicus GLO-30 tiles warped once to EPSG:2039."""

import hashlib
import logging
from collections.abc import Mapping
from pathlib import Path

import numpy as np
import rasterio
from numpy.typing import NDArray
from rasterio.transform import Affine
from rasterio.warp import Resampling, reproject

from hydro3d.config import DELIVERY_CRS
from hydro3d.grid import Grid

log = logging.getLogger(__name__)

TILE_PIXELS = 3600

# EPSG:2039 with the Helmert of "Israel 1993 to WGS 84 (2)" (EPSG:1073) written out, in the
# position-vector form that +towgs84 takes. Given "EPSG:2039", GDAL's warper applies that shift only
# inside its area of use (34.17..35.69 E, 29.45..33.28 N) and none outside, which put the DEM about
# 77 m off the grid there. pyproj in `grid.py` applies it everywhere; this string makes the warp do
# the same. `test_sources.py` holds the two together.
WARP_GRID_CRS = (
    "+proj=tmerc +lat_0=31.7343936111111 +lon_0=35.2045169444444 +k=1.0000067 "
    "+x_0=219529.584 +y_0=626907.39 +ellps=GRS80 "
    "+towgs84=23.772,17.49,17.859,-0.3132,-1.85274,1.67299,-5.4262 +units=m +no_defs"
)


class DemError(ValueError):
    """A DEM tile is not what the mosaic expects."""


def tile_origin(domain: tuple[float, float, float, float]) -> tuple[list[int], list[int]]:
    """South-west corners (lats, lngs) of the 1° tiles that cover the domain, north and east only."""
    west, south, east, north = domain
    if west < 0 or south < 0:
        raise DemError("tile naming is implemented for the north-east quadrant only")
    lats = list(range(int(np.floor(south)), int(np.ceil(north))))
    lngs = list(range(int(np.floor(west)), int(np.ceil(east))))
    return lats, lngs


def mosaic(
    tiles: Mapping[tuple[int, int], Path | None], domain: tuple[float, float, float, float]
) -> tuple[NDArray[np.float32], Affine]:
    """One EPSG:4326 array from the tiles, north up, with its transform.

    `tiles` maps (lat, lng) of a tile's south-west corner to its file, or to None where Copernicus
    publishes no tile because the square is all sea; those squares are filled with 0 m, the value
    every other sea pixel has. Tiles are pixel-is-point: their bounds sit half a pixel off the degree lines.
    """
    lats, lngs = tile_origin(domain)
    pixel = 1.0 / TILE_PIXELS
    out = np.zeros((len(lats) * TILE_PIXELS, len(lngs) * TILE_PIXELS), dtype=np.float32)
    north = max(lats) + 1
    for lat in lats:
        for lng in lngs:
            path = tiles[(lat, lng)]
            if path is None:
                log.info("dem: no tile at N%02d E%03d (all sea), filled with 0 m", lat, lng)
                continue
            with rasterio.open(path) as source:
                expected = Affine(pixel, 0.0, lng - pixel / 2, 0.0, -pixel, lat + 1 + pixel / 2)
                if (source.width, source.height) != (
                    TILE_PIXELS,
                    TILE_PIXELS,
                ) or not source.transform.almost_equals(expected, precision=1e-9):
                    raise DemError(f"{path.name}: unexpected size or georeferencing {source.transform}")
                if source.crs is None or source.crs.to_epsg() != 4326:
                    raise DemError(f"{path.name}: CRS is {source.crs}, expected EPSG:4326")
                if source.nodata is not None:
                    raise DemError(f"{path.name}: declares nodata {source.nodata}; GLO-30 tiles have none")
                row = (north - 1 - lat) * TILE_PIXELS
                col = (lng - min(lngs)) * TILE_PIXELS
                out[row : row + TILE_PIXELS, col : col + TILE_PIXELS] = source.read(1)
    return out, Affine(pixel, 0.0, min(lngs) - pixel / 2, 0.0, -pixel, north + pixel / 2)


def warp_to_grid(
    source: NDArray[np.float32], transform: Affine, grid: Grid, threads: int = 4
) -> NDArray[np.float32]:
    """Warp an EPSG:4326 elevation array to the grid with average resampling; NaN where uncovered.

    Average, because the grid cell (50 m) is larger than the source pixel (about 30 m): every source
    pixel under a cell contributes, where bilinear would sample four.
    """
    out = np.full(grid.shape, np.nan, dtype=np.float32)
    reproject(
        source=source,
        destination=out,
        src_transform=transform,
        src_crs=DELIVERY_CRS,
        dst_transform=grid.transform,
        dst_crs=WARP_GRID_CRS,
        dst_nodata=np.nan,
        resampling=Resampling.average,
        num_threads=threads,
    )
    return out


def load_dem(
    tiles: Mapping[tuple[int, int], Path | None],
    tile_hashes: Mapping[tuple[int, int], str | None],
    domain: tuple[float, float, float, float],
    grid: Grid,
    cache: Path,
) -> NDArray[np.float32]:
    """The DEM on the grid, from the cache when tiles and grid are unchanged."""
    key = hashlib.sha256(
        repr(
            (
                sorted((k, v) for k, v in tile_hashes.items()),
                domain,
                grid.x0,
                grid.y0,
                grid.cell_m,
                grid.shape,
                WARP_GRID_CRS,
            )
        ).encode()
    ).hexdigest()[:16]
    cached = cache / f"dem-{int(grid.cell_m)}m-{key}.npy"
    if cached.exists():
        dem = np.load(cached)
        if dem.shape == grid.shape and dem.dtype == np.float32:
            log.info("dem: reused %s", cached.name)
            return np.asarray(dem, dtype=np.float32)
        raise DemError(f"{cached} does not match the grid; delete it")
    source, transform = mosaic(tiles, domain)
    log.info("dem: mosaic %d x %d pixels, %.0f MB", source.shape[1], source.shape[0], source.nbytes / 1e6)
    dem = warp_to_grid(source, transform, grid)
    del source
    cache.mkdir(parents=True, exist_ok=True)
    temporary = cached.with_suffix(".tmp.npy")
    np.save(temporary, dem)
    temporary.replace(cached)
    return dem
