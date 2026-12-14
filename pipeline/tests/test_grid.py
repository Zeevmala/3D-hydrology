"""The grid and the CRS boundary."""

import numpy as np
from hypothesis import given
from hypothesis import strategies as st
from rasterio.warp import transform as warp_transform

from hydro3d.config import Config
from hydro3d.grid import Grid, domain_ring, to_delivery_crs, to_grid_crs

WEST, SOUTH, EAST, NORTH = Config().domain


@given(lng=st.floats(WEST, EAST), lat=st.floats(SOUTH, NORTH))
def test_crs_round_trip(lng: float, lat: float) -> None:
    """Domain: the hydrology domain, longitude 34.0..36.6, latitude 29.3..33.7 (EPSG:4326)."""
    x, y = to_grid_crs(np.array([lng]), np.array([lat]))
    back_lng, back_lat = to_delivery_crs(x, y)
    assert abs(back_lng[0] - lng) <= 1e-6 and abs(back_lat[0] - lat) <= 1e-6


def test_axis_order_is_lng_lat_and_easting_northing() -> None:
    x, y = to_grid_crs(np.array([35.2045]), np.array([31.7344]))
    # The origin of the Israel TM Grid is near Jerusalem, at about (219529, 626907).
    assert abs(x[0] - 219_529) < 100 and abs(y[0] - 626_907) < 100


def test_warp_and_pyproj_agree_on_the_datum_shift() -> None:
    lng = np.array([34.0, 35.0, 36.6, 35.5])
    lat = np.array([29.3, 31.5, 33.7, 32.8])
    x, y = to_grid_crs(lng, lat)
    wx, wy = warp_transform("EPSG:4326", "EPSG:2039", lng.tolist(), lat.tolist())
    assert np.abs(np.array(wx) - x).max() < 0.05 and np.abs(np.array(wy) - y).max() < 0.05


@given(cell_m=st.sampled_from([30.0, 50.0, 100.0, 250.0]))
def test_grid_covers_the_domain(cell_m: float) -> None:
    """Domain: the hydrology domain at cell sizes 30..250 m."""
    grid = Grid.from_domain(Config().domain, cell_m)
    x, y = domain_ring(Config().domain)
    xmin, ymin, xmax, ymax = grid.bounds
    assert xmin <= x.min() and xmax >= x.max() and ymin <= y.min() and ymax >= y.max()
    assert xmin > x.min() - cell_m and ymax < y.max() + cell_m
    assert grid.x0 % cell_m == 0 and grid.y0 % cell_m == 0
    assert (grid.index_of(x, y) >= 0).all()


@given(idx=st.lists(st.integers(0, 30 * 40 - 1), min_size=1, max_size=20))
def test_centres_and_index_are_inverse(idx: list[int]) -> None:
    """Domain: any cell of a 30 by 40 grid of 50 m cells."""
    grid = Grid(180_000.0, 650_000.0, 50.0, 30, 40)
    cells = np.array(idx)
    assert np.array_equal(grid.index_of(*grid.centres(cells)), cells)
    assert grid.index_of(np.array([grid.x0 - 1.0]), np.array([grid.y0 - 1.0]))[0] == -1
