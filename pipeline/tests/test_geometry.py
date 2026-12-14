"""Empty, invalid and mixed-type geometries, and masks on the grid."""

import numpy as np
import shapely
from conftest import make_grid

from hydro3d.geometry import (
    clean_lines,
    clean_polygons,
    geom_to_delivery_crs,
    geoms_to_grid_crs,
    rasterize_mask,
    window_of,
)


def test_clean_polygons_handles_each_kind_of_bad_input() -> None:
    bowtie = shapely.Polygon([(0, 0), (2, 2), (2, 0), (0, 2)])
    assert not bowtie.is_valid
    mixed = shapely.GeometryCollection(
        [shapely.box(0, 0, 1, 1), shapely.LineString([(0, 0), (5, 5)]), shapely.Point(9, 9)]
    )
    cleaned, counts = clean_polygons(
        [
            shapely.box(0, 0, 1, 1),
            None,
            shapely.Polygon(),
            bowtie,
            shapely.LineString([(0, 0), (1, 1)]),
            mixed,
            shapely.MultiPolygon([shapely.box(0, 0, 1, 1), shapely.box(2, 2, 3, 3)]),
        ],
        "test",
    )
    assert counts == {"input": 7, "missing_or_empty": 2, "repaired": 1, "wrong_type": 1}
    assert [g is None for g in cleaned] == [False, True, True, False, True, False, False]
    kept = [g for g in cleaned if g is not None]
    assert all(g.is_valid and shapely.get_type_id(g) in (3, 6) for g in kept)
    assert abs(kept[1].area - 2.0) < 1e-9
    assert abs(kept[2].area - 1.0) < 1e-9


def test_clean_lines_keeps_only_lines() -> None:
    cleaned, counts = clean_lines(
        [
            shapely.LineString([(0, 0), (1, 1)]),
            shapely.box(0, 0, 1, 1),
            shapely.Point(0, 0),
            shapely.LineString(),
        ],
        "test",
    )
    assert [g is None for g in cleaned] == [False, True, True, True]
    assert counts["wrong_type"] == 2 and counts["missing_or_empty"] == 1


def test_mask_is_by_cell_centre() -> None:
    grid = make_grid(10, 10, cell_m=100.0)
    # Covers the centres of columns 2..4 and rows 1..2 only; it touches column 5 without reaching its centre.
    box = shapely.box(grid.x0 + 200.0, grid.y0 - 300.0, grid.x0 + 540.0, grid.y0 - 100.0)
    mask = rasterize_mask([box], grid)
    expected = np.zeros((10, 10), dtype=bool)
    expected[1:3, 2:5] = True
    assert np.array_equal(mask, expected)
    row0, row1, col0, col1 = window_of(box, grid)
    assert (row0, row1, col0, col1) == (1, 3, 2, 6)
    assert np.array_equal(rasterize_mask([box], grid, (row0, row1, col0, col1)), expected[1:3, 2:6])
    assert not rasterize_mask([], grid).any()
    assert not rasterize_mask([shapely.Polygon()], grid).any()


def test_geometry_crs_round_trip() -> None:
    box = shapely.box(35.0, 31.0, 35.1, 31.1)
    there = geoms_to_grid_crs([box])[0]
    assert 80e6 < there.area < 120e6
    back = geom_to_delivery_crs(there)
    assert np.abs(shapely.get_coordinates(back) - shapely.get_coordinates(box)).max() <= 1e-5
    assert geoms_to_grid_crs([]) == []
