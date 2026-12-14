"""The outlet raster on terrain where the right answer is known."""

import numpy as np
import pytest
import shapely
from conftest import make_grid

from hydro3d.config import DEST_DEAD, DEST_MED, KIND_DEAD, KIND_LAND, KIND_OUTSIDE, KIND_SEA, Config
from hydro3d.grid import Grid, to_delivery_crs
from hydro3d.outlets import OutletError, PointCheck, build_outlets, check_kinds, check_through_flow

NROWS, NCOLS, CELL = 40, 60, 100.0


def setup() -> tuple[Grid, Config]:
    grid = make_grid(NROWS, NCOLS, cell_m=CELL)
    xmin, ymin, xmax, ymax = grid.bounds
    lng, lat = to_delivery_crs(np.array([xmin, xmax, xmin, xmax]), np.array([ymin, ymin, ymax, ymax]))
    # The domain is a touch smaller than the grid, so the grid's rim is outside it.
    domain = (
        float(lng.min()) + 0.003,
        float(lat.min()) + 0.003,
        float(lng.max()) - 0.003,
        float(lat.max()) - 0.003,
    )
    return grid, Config(domain=domain, cell_m=CELL, water_min_km2=0.05, lake_min_km2=0.2)


def box(grid: Grid, row0: int, row1: int, col0: int, col1: int) -> shapely.Polygon:
    return shapely.box(
        grid.x0 + col0 * CELL, grid.y0 - row1 * CELL, grid.x0 + col1 * CELL, grid.y0 - row0 * CELL
    )


def terrain() -> np.ndarray:
    z = np.full((NROWS, NCOLS), 300.0, dtype=np.float32)
    z[:, :12] = 0.0  # open sea as the DEM has it
    z[10:20, 30:40] = -427.0  # the terminal lake, flat
    z[10:20, 40:42] = -390.0  # its exposed shore
    z[25:32, 30:38] = -210.0  # a lake well above the threshold
    return z


def test_masks_follow_polygons_and_grow_over_the_dem_water_surface() -> None:
    grid, config = setup()
    ocean = [box(grid, 0, NROWS, 0, 9)]  # stops three cells short of the DEM's coast
    # The terminal lake, a lake, a pond below the size that counts, and a "bay" that is a name for sea.
    water = [
        box(grid, 11, 19, 31, 38),
        box(grid, 25, 32, 30, 38),
        box(grid, 2, 3, 50, 51),
        box(grid, 0, NROWS, 0, 14),
    ]
    outlets = build_outlets(terrain(), grid, ocean, water, config)
    kind = outlets.kind
    assert (kind[5:35, 5:12] == KIND_SEA).all()
    assert (kind[10:20, 30:40] == KIND_DEAD).all()
    assert (kind[10:20, 40:42] == KIND_LAND).all()
    assert (kind[25:32, 30:38] == KIND_LAND).all()
    assert (kind[0, :] == KIND_OUTSIDE).all() and (kind[:, -1] == KIND_OUTSIDE).all()
    assert len(outlets.dead_polygons) == 1 and len(outlets.lake_polygons) == 1
    # A body that is dry most of the time is not listed as a lake.
    dry = build_outlets(terrain(), grid, ocean, water, config, [False, True, False, False])
    assert len(dry.dead_polygons) == 1 and dry.lake_polygons == []
    assert np.array_equal(dry.kind, kind)
    assert outlets.stats["dead_level_m"] == -427.0
    assert outlets.stats["sea_grown_cells"] > 0 and outlets.stats["dead_grown_cells"] > 0
    assert outlets.stats["sea_level_cells_left_inland"] == 0
    assert outlets.stats["dead_cover_below_low_elev"] == 1.0


def test_sea_level_cells_away_from_the_sea_stay_land() -> None:
    grid, config = setup()
    z = terrain()
    z[30:33, 50:53] = 0.0
    outlets = build_outlets(z, grid, [box(grid, 0, NROWS, 0, 9)], [box(grid, 11, 19, 31, 38)], config)
    assert (outlets.kind[30:33, 50:53] == KIND_LAND).all()
    assert outlets.stats["sea_level_cells_left_inland"] == 9


def test_low_ground_without_a_polygon_is_an_error() -> None:
    grid, config = setup()
    with pytest.raises(OutletError, match="Dead Sea mask covers"):
        build_outlets(terrain(), grid, [box(grid, 0, NROWS, 0, 9)], [], config)


def test_missing_elevation_inside_the_domain_is_an_error_but_not_on_its_rim() -> None:
    grid, config = setup()
    z = terrain()
    inside = (
        build_outlets(z, grid, [box(grid, 0, NROWS, 0, 9)], [box(grid, 11, 19, 31, 38)], config).kind
        != KIND_OUTSIDE
    )
    rim_row = int(np.flatnonzero(inside.any(axis=1))[0])
    z[rim_row, :] = np.nan
    again = build_outlets(z, grid, [box(grid, 0, NROWS, 0, 9)], [box(grid, 11, 19, 31, 38)], config)
    assert (again.kind[rim_row, :] == KIND_OUTSIDE).all()
    assert again.stats["rim_cells_without_elevation"] > 0
    z[22, 22] = np.nan
    with pytest.raises(OutletError, match="no elevation"):
        build_outlets(z, grid, [box(grid, 0, NROWS, 0, 9)], [box(grid, 11, 19, 31, 38)], config)


def test_point_checks_report_each_mismatch() -> None:
    grid, config = setup()
    outlets = build_outlets(terrain(), grid, [box(grid, 0, NROWS, 0, 9)], [box(grid, 11, 19, 31, 38)], config)

    def at(row: int, col: int) -> tuple[float, float]:
        lng, lat = to_delivery_crs(
            np.array([grid.x0 + (col + 0.5) * CELL]), np.array([grid.y0 - (row + 0.5) * CELL])
        )
        return float(lng[0]), float(lat[0])

    checks = [
        PointCheck("sea", *at(20, 5), "sea"),
        PointCheck("sink", *at(15, 35), "dead"),
        PointCheck("lake", *at(28, 34), "land", DEST_DEAD, 1.0),
        PointCheck("wrong", *at(28, 34), "dead"),
        PointCheck("far", 10.0, 10.0, "land"),
    ]
    problems = check_kinds(outlets.kind, grid, checks)
    assert len(problems) == 2 and "wrong" in problems[0] and "outside" in problems[1]

    dest = np.full(grid.size, DEST_MED, dtype=np.uint8)
    dist = np.full(grid.size, 5000.0, dtype=np.float32)
    assert len(check_through_flow(dest, dist, grid, checks[:3])) == 1
    dest[:] = DEST_DEAD
    assert check_through_flow(dest, dist, grid, checks[:3]) == []
    dist[:] = 500.0
    assert len(check_through_flow(dest, dist, grid, checks[:3])) == 1
