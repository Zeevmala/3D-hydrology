"""The EPSG:2039 grid and the one place where coordinates change CRS."""

from dataclasses import dataclass
from functools import cache

import numpy as np
from numpy.typing import NDArray
from pyproj import Transformer
from rasterio.transform import Affine

from hydro3d.config import DELIVERY_CRS, GRID_CRS

FloatArray = NDArray[np.float64]


@cache
def _to_grid() -> Transformer:
    # always_xy: EPSG:4326 is (lng, lat) and EPSG:2039 is (easting, northing) in every call.
    return Transformer.from_crs(DELIVERY_CRS, GRID_CRS, always_xy=True)


@cache
def _to_delivery() -> Transformer:
    return Transformer.from_crs(GRID_CRS, DELIVERY_CRS, always_xy=True)


def to_grid_crs(lng: FloatArray, lat: FloatArray) -> tuple[FloatArray, FloatArray]:
    """EPSG:4326 (lng, lat) to EPSG:2039 (x, y) in metres."""
    x, y = _to_grid().transform(np.asarray(lng, dtype=np.float64), np.asarray(lat, dtype=np.float64))
    return np.asarray(x, dtype=np.float64), np.asarray(y, dtype=np.float64)


def to_delivery_crs(x: FloatArray, y: FloatArray) -> tuple[FloatArray, FloatArray]:
    """EPSG:2039 (x, y) in metres to EPSG:4326 (lng, lat)."""
    lng, lat = _to_delivery().transform(np.asarray(x, dtype=np.float64), np.asarray(y, dtype=np.float64))
    return np.asarray(lng, dtype=np.float64), np.asarray(lat, dtype=np.float64)


def domain_ring(
    domain: tuple[float, float, float, float], per_edge: int = 256
) -> tuple[FloatArray, FloatArray]:
    """The domain rectangle as a closed, densified ring in EPSG:2039.

    The rectangle is straight in EPSG:4326 and curved in EPSG:2039, so each edge is sampled.
    """
    west, south, east, north = domain
    t = np.linspace(0.0, 1.0, per_edge, endpoint=False)
    lng = np.concatenate(
        [
            west + (east - west) * t,
            np.full(per_edge, east),
            east - (east - west) * t,
            np.full(per_edge, west),
            [west],
        ]
    )
    lat = np.concatenate(
        [
            np.full(per_edge, south),
            south + (north - south) * t,
            np.full(per_edge, north),
            north - (north - south) * t,
            [south],
        ]
    )
    return to_grid_crs(lng, lat)


@dataclass(frozen=True)
class Grid:
    """A north-up raster of square cells in EPSG:2039. (x0, y0) is the outer north-west corner."""

    x0: float
    y0: float
    cell_m: float
    nrows: int
    ncols: int

    @classmethod
    def from_domain(cls, domain: tuple[float, float, float, float], cell_m: float) -> "Grid":
        """The smallest grid aligned to multiples of `cell_m` that covers the domain."""
        x, y = domain_ring(domain)
        x0 = float(np.floor(x.min() / cell_m) * cell_m)
        y0 = float(np.ceil(y.max() / cell_m) * cell_m)
        ncols = int(np.ceil((x.max() - x0) / cell_m))
        nrows = int(np.ceil((y0 - y.min()) / cell_m))
        return cls(x0=x0, y0=y0, cell_m=float(cell_m), nrows=nrows, ncols=ncols)

    @property
    def shape(self) -> tuple[int, int]:
        return (self.nrows, self.ncols)

    @property
    def size(self) -> int:
        return self.nrows * self.ncols

    @property
    def cell_km2(self) -> float:
        return self.cell_m * self.cell_m / 1e6

    @property
    def transform(self) -> Affine:
        return Affine(self.cell_m, 0.0, self.x0, 0.0, -self.cell_m, self.y0)

    @property
    def bounds(self) -> tuple[float, float, float, float]:
        """(xmin, ymin, xmax, ymax) in EPSG:2039."""
        return (self.x0, self.y0 - self.nrows * self.cell_m, self.x0 + self.ncols * self.cell_m, self.y0)

    def centres(self, idx: NDArray[np.integer]) -> tuple[FloatArray, FloatArray]:
        """Cell-centre coordinates (EPSG:2039) of linear cell indices."""
        rows, cols = np.divmod(np.asarray(idx, dtype=np.int64), self.ncols)
        return self.x0 + (cols + 0.5) * self.cell_m, self.y0 - (rows + 0.5) * self.cell_m

    def index_of(self, x: FloatArray, y: FloatArray) -> NDArray[np.int64]:
        """Linear index of the cell containing each EPSG:2039 point, or -1 outside the grid."""
        cols = np.floor((np.asarray(x) - self.x0) / self.cell_m).astype(np.int64)
        rows = np.floor((self.y0 - np.asarray(y)) / self.cell_m).astype(np.int64)
        inside = (rows >= 0) & (rows < self.nrows) & (cols >= 0) & (cols < self.ncols)
        return np.where(inside, rows * self.ncols + cols, -1)
