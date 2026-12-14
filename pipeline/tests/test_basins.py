"""Shares, basins and the polygons shipped with them."""

import numpy as np
import shapely
from conftest import make_grid

from hydro3d.basins import area_feature, basin_features, compute_shares, destination_raster, water_features
from hydro3d.config import DEST_DEAD, DEST_MED, DEST_OTHER, KIND_DEAD, KIND_LAND, KIND_SEA, Config
from hydro3d.grid import Grid, to_delivery_crs, to_grid_crs

NROWS, NCOLS = 40, 60


def scene() -> tuple[Grid, np.ndarray, np.ndarray]:
    """Sea in columns 0..4, `med` to column 29, `dead` beyond, with a Dead Sea block inside it."""
    grid = make_grid(NROWS, NCOLS, cell_m=100.0)
    kind = np.full((NROWS, NCOLS), KIND_LAND, dtype=np.uint8)
    kind[:, :5] = KIND_SEA
    kind[15:25, 45:50] = KIND_DEAD
    dest = np.zeros((NROWS, NCOLS), dtype=np.uint8)
    dest[:, 5:30] = DEST_MED
    dest[:, 30:] = DEST_DEAD
    dest[kind != KIND_LAND] = 0
    return grid, kind, dest.ravel()


def cell_box(grid: Grid, row0: int, row1: int, col0: int, col1: int) -> shapely.Polygon:
    return shapely.box(
        grid.x0 + col0 * 100.0, grid.y0 - row1 * 100.0, grid.x0 + col1 * 100.0, grid.y0 - row0 * 100.0
    )


def test_water_cells_take_the_destination_of_their_water() -> None:
    grid, kind, dest = scene()
    full = destination_raster(dest, kind, grid, 30.5)
    assert (full[:, :5] == DEST_MED).all()
    assert (full[15:25, 45:50] == DEST_DEAD).all()
    assert (full[:, 5:30] == DEST_MED).all()
    # Sea south of the dividing latitude is `red`: the same scene with the line moved north of it.
    assert (destination_raster(dest, kind, grid, 40.0)[:, :5] == 3).all()


def test_shares_match_the_analytic_split() -> None:
    grid, kind, dest = scene()
    full = destination_raster(dest, kind, grid, 30.5)
    # Rows 10..29, columns 2..49: 3 sea columns and 25 land columns of med, 20 columns of dead.
    shares = compute_shares(full, grid, cell_box(grid, 10, 30, 2, 50))
    assert shares.area_km2 == round(20 * 48 * 0.01, 1)
    by_dest = shares.by_dest
    assert abs(by_dest[1] - 28 / 48) < 1e-6 and abs(by_dest[2] - 20 / 48) < 1e-6
    assert by_dest[3] == 0 and by_dest[4] == 0 and by_dest[5] == 0
    assert abs(sum(by_dest.values()) - 1.0) < 1e-5
    assert shares.to_json() == {"area_km2": 9.6, "by_dest": {str(k): v for k, v in by_dest.items()}}


def test_basins_are_one_multipolygon_per_destination_sharing_the_divide() -> None:
    grid, kind, dest = scene()
    dest = dest.copy().reshape(NROWS, NCOLS)
    dest[0:3, 55:60] = DEST_OTHER
    dest[20, 10] = DEST_DEAD  # a speck, below the size that is kept
    full = destination_raster(dest.ravel(), kind, grid, 30.5)
    collection = basin_features(full, grid, 100.0)
    features = collection["features"]
    assert isinstance(features, list)
    assert [f["properties"]["dest"] for f in features] == [DEST_MED, DEST_DEAD, DEST_OTHER]
    assert all(f["geometry"]["type"] == "MultiPolygon" for f in features)
    shapes = [shapely.geometry.shape(f["geometry"]) for f in features]
    assert all(s.is_valid for s in shapes)
    assert len(shapes[1].geoms) == 1
    # In EPSG:2039 the areas are those of the cells, and the two basins meet without overlap.
    back = [shapely.transform(s, lambda c: np.column_stack(to_grid_crs(c[:, 0], c[:, 1]))) for s in shapes]
    # `med` holds its 5 sea columns and `dead` its Dead Sea block (DECISIONS 2026-12-14, "Sea and Dead Sea").
    assert abs(back[0].area - (40 * 30 - 1) * 1e4) / back[0].area < 0.01
    sea_x, sea_y = grid.centres(np.array([20 * NCOLS + 2]))
    assert back[0].contains(shapely.Point(float(sea_x[0]), float(sea_y[0])))
    dead_x, dead_y = grid.centres(np.array([20 * NCOLS + 47]))
    assert back[1].contains(shapely.Point(float(dead_x[0]), float(dead_y[0])))
    assert abs(back[1].area - (40 * 30 - 15) * 1e4) / back[1].area < 0.01
    assert back[0].intersection(back[1]).area < 50.0
    assert back[0].intersection(back[1]).length > 3900.0
    lng = shapely.get_coordinates(shapes[0])[:, 0]
    assert np.allclose(lng, np.round(lng, 5))


def test_water_and_area_features() -> None:
    grid, _, _ = scene()
    xmin, ymin, xmax, ymax = grid.bounds
    lng, lat = to_delivery_crs(np.array([xmin, xmax]), np.array([ymin, ymax]))
    domain = (float(lng[0]), float(lat[0]), float(lng[1]), float(lat[1]))
    sea = [cell_box(grid, -20, 60, -30, 5), cell_box(grid, 0, 40, 3, 5)]
    water = water_features(sea, [cell_box(grid, 15, 25, 45, 50)], [], domain, 100.0)
    features = water["features"]
    assert isinstance(features, list)
    assert [f["properties"]["kind"] for f in features] == ["sea", "dead"]
    sea_shape = shapely.geometry.shape(features[0]["geometry"])
    assert sea_shape.bounds[0] >= domain[0] - 1e-4 and sea_shape.bounds[1] >= domain[1] - 1e-4
    area = area_feature(cell_box(grid, 10, 30, 2, 50), 100.0)["features"]
    assert isinstance(area, list) and area[0]["geometry"]["type"] == "MultiPolygon"
    assert Config().geo_simplify_m == 100.0
