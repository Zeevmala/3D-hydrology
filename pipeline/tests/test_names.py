"""Naming segments from waterway lines, and cleaning those lines."""

from collections.abc import Sequence

import numpy as np
import shapely
from conftest import make_grid
from shapely.geometry.base import BaseGeometry

from hydro3d.grid import Grid, to_delivery_crs
from hydro3d.names import Waterways, assign_names, clean_waterways, display_names
from hydro3d.network import Chains

GRID = make_grid(20, 40, cell_m=100.0)
ROW_Y = GRID.y0 - 5.5 * GRID.cell_m


def row_chain(cols: int = 21) -> Chains:
    """One segment along row 5, columns 0..cols-1: 2 km long at 100 m cells."""
    cells = (5 * GRID.ncols + np.arange(cols)).astype(np.int32)
    return Chains(
        np.array([0, cols]),
        cells,
        cells,
        np.zeros(cols, np.int32),
        np.zeros(cols, np.uint16),
        np.empty((0, 2)),
    )


def line(col0: float, col1: float, offset_m: float = 0.0) -> BaseGeometry:
    return shapely.LineString(
        [(GRID.x0 + col0 * 100.0, ROW_Y + offset_m), (GRID.x0 + col1 * 100.0, ROW_Y + offset_m)]
    )


def waterways(rows: Sequence[tuple[BaseGeometry, str | None, str | None]]) -> Waterways:
    return Waterways(
        geometry=np.array([r[0] for r in rows], dtype=object),
        he=np.array([r[1] for r in rows], dtype=object),
        en=np.array([r[2] for r in rows], dtype=object),
        klass=np.array(["stream"] * len(rows), dtype=object),
        named=np.array([True] * len(rows)),
    )


def test_a_name_covering_most_of_a_segment_is_taken() -> None:
    names, index = assign_names(
        row_chain(), GRID, waterways([(line(0.5, 14.0, 60.0), "נחל א", "Stream A")]), 150.0
    )
    assert names == [{"he": "נחל א", "en": "Stream A"}]
    assert index.tolist() == [0]


def test_a_name_covering_less_than_half_is_not_taken() -> None:
    names, index = assign_names(row_chain(), GRID, waterways([(line(0.5, 6.0), "נחל א", "Stream A")]), 150.0)
    assert names == [] and index.tolist() == [-1]


def test_a_line_beyond_the_tolerance_does_not_name() -> None:
    names, index = assign_names(
        row_chain(), GRID, waterways([(line(0.5, 20.5, 151.0), "נחל א", None)]), 150.0
    )
    assert names == [] and index.tolist() == [-1]


def test_pieces_of_one_named_way_add_up_and_overlaps_count_once() -> None:
    pieces = [
        (line(0.5, 5.0), "נחל א", None),
        (line(4.0, 9.0), "נחל א", None),
        (line(8.0, 12.0), "נחל א", None),
    ]
    names, index = assign_names(row_chain(), GRID, waterways(pieces), 50.0)
    assert names == [{"he": "נחל א", "en": None}] and index.tolist() == [0]
    # The same three pieces under three names: none reaches half.
    split = [(g, f"נחל {i}", None) for i, (g, _, _) in enumerate(pieces)]
    names, index = assign_names(row_chain(), GRID, waterways(split), 50.0)
    assert names == [] and index.tolist() == [-1]


def test_the_larger_share_wins() -> None:
    rows = [(line(0.5, 12.5), "נחל קצר", None), (line(4.5, 20.5), "נחל ארוך", "Long")]
    names, index = assign_names(row_chain(), GRID, waterways(rows), 20.0)
    assert names == [{"he": "נחל ארוך", "en": "Long"}] and index.tolist() == [0]


def test_no_named_lines_and_no_segments() -> None:
    names, index = assign_names(row_chain(), GRID, waterways([]), 150.0)
    assert names == [] and index.tolist() == [-1]
    empty = Chains(
        np.array([0]),
        np.empty(0, np.int32),
        np.empty(0, np.int32),
        np.empty(0, np.int32),
        np.empty(0, np.uint16),
        np.empty((0, 2)),
    )
    names, index = assign_names(empty, GRID, waterways([(line(0, 5), "נחל א", None)]), 150.0)
    assert names == [] and index.size == 0


def test_display_names_fall_back_as_documented() -> None:
    assert display_names("נחל שורק", None, None) == ("נחל שורק", None)
    assert display_names("وادي الصرار", None, None) == (None, None)
    assert display_names("Sorek", None, None) == (None, None)
    assert display_names("وادي", "נחל שורק", "Nahal Sorek") == ("נחל שורק", "Nahal Sorek")
    assert display_names(None, "  ", "") == (None, None)


def lnglat_line(grid: Grid, points: list[tuple[float, float]]) -> BaseGeometry:
    xs, ys = zip(*points, strict=True)
    lng, lat = to_delivery_crs(np.array(xs), np.array(ys))
    return shapely.LineString(np.column_stack([lng, lat]))


def test_clean_waterways_drops_what_is_not_a_usable_line() -> None:
    good = lnglat_line(GRID, [(GRID.x0, ROW_Y), (GRID.x0 + 1000.0, ROW_Y)])
    multi = shapely.MultiLineString(
        [good, lnglat_line(GRID, [(GRID.x0, ROW_Y + 500), (GRID.x0 + 500, ROW_Y + 500)])]
    )
    mixed = shapely.GeometryCollection([shapely.Point(35.0, 31.0), good])
    rows: list[BaseGeometry | None] = [
        good,
        None,
        shapely.LineString(),
        shapely.Point(35.0, 31.5),
        shapely.box(35.0, 31.0, 35.1, 31.1),
        multi,
        mixed,
        shapely.LineString([(35.0, 31.0), (35.0, 31.0)]),
    ]
    n = len(rows)
    cleaned = clean_waterways(rows, ["נחל א"] * n, [None] * n, ["A"] * n, ["stream"] * (n - 1) + ["river"])
    assert cleaned.size == 3
    assert [shapely.get_type_id(g) for g in cleaned.geometry] == [1, 5, 1]
    assert cleaned.he.tolist() == ["נחל א"] * 3 and cleaned.en.tolist() == ["A"] * 3
    assert cleaned.named.all()
    # Converted to EPSG:2039: the first line is 1 km long there.
    assert abs(cleaned.geometry[0].length - 1000.0) < 0.5
