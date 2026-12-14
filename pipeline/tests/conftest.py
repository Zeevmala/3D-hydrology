"""Shared settings and synthetic terrain for the tests."""

import numpy as np
from hypothesis import HealthCheck, settings
from numpy.typing import NDArray

from hydro3d.config import KIND_DEAD, KIND_LAND, KIND_OUTSIDE, KIND_SEA
from hydro3d.grid import Grid

# The gate must give the same verdict on every run.
settings.register_profile(
    "gate",
    derandomize=True,
    deadline=None,
    max_examples=40,
    suppress_health_check=[HealthCheck.too_slow, HealthCheck.data_too_large],
)
settings.load_profile("gate")


def make_grid(nrows: int, ncols: int, cell_m: float = 200.0) -> Grid:
    """A grid inside the real domain (near Jerusalem), so CRS conversions are realistic."""
    return Grid(x0=200_000.0, y0=640_000.0, cell_m=cell_m, nrows=nrows, ncols=ncols)


def random_terrain(seed: int, nrows: int, ncols: int) -> tuple[NDArray[np.float32], NDArray[np.uint8]]:
    """Seeded terrain with pits, flats and every kind of outlet.

    West columns are sea, a patch is Dead Sea, one corner is outside the domain; elevations are
    rounded to 1 m so that flats and ties occur.
    """
    rng = np.random.default_rng(seed)
    rr, cc = np.mgrid[0:nrows, 0:ncols].astype(np.float64)
    z = 40.0 * np.sin(rr / 3.1 + rng.uniform(0, 6)) + 40.0 * np.cos(cc / 4.3 + rng.uniform(0, 6))
    z += cc * rng.uniform(0.0, 6.0) + rng.normal(0.0, 6.0, size=(nrows, ncols))
    z = np.round(z).astype(np.float32)
    kind = np.full((nrows, ncols), KIND_LAND, dtype=np.uint8)
    sea_cols = int(rng.integers(0, 3))
    kind[:, :sea_cols] = KIND_SEA
    if rng.random() < 0.7:
        r0 = int(rng.integers(1, nrows - 2))
        c0 = int(rng.integers(max(sea_cols + 1, ncols // 2), ncols - 1))
        kind[r0 : r0 + 2, c0 : c0 + 2] = KIND_DEAD
    if rng.random() < 0.5:
        k = int(rng.integers(1, 4))
        kind[-k:, -k:] = KIND_OUTSIDE
    z[kind != KIND_LAND] = np.nan
    return z, kind


def grid_domain(grid: Grid) -> tuple[float, float, float, float]:
    """An EPSG:4326 rectangle that covers the grid, with a margin so some lookup cells fall outside."""
    from hydro3d.grid import to_delivery_crs

    xmin, ymin, xmax, ymax = grid.bounds
    lng, lat = to_delivery_crs(np.array([xmin, xmax, xmin, xmax]), np.array([ymin, ymin, ymax, ymax]))
    return (
        float(lng.min()) - 0.004,
        float(lat.min()) - 0.004,
        float(lng.max()) + 0.004,
        float(lat.max()) + 0.004,
    )
