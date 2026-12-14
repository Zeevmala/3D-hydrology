"""Download caching and the DEM warp, without the network."""

import hashlib
import json
import urllib.error
from pathlib import Path

import numpy as np
import pytest
from rasterio.transform import Affine

from hydro3d import sources
from hydro3d.config import Config
from hydro3d.dem import DemError, tile_origin, warp_to_grid
from hydro3d.grid import Grid, to_grid_crs


def test_fetch_downloads_once_and_records_the_checksum(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls: list[str] = []

    def fake_open(url: str, attempts: int = 3) -> bytes:
        calls.append(url)
        return b"elevation"

    monkeypatch.setattr(sources, "_open", fake_open)
    first = sources.fetch("https://example.invalid/a.tif", tmp_path / "a.tif")
    second = sources.fetch("https://example.invalid/a.tif", tmp_path / "a.tif")
    assert calls == ["https://example.invalid/a.tif"]
    assert first == second
    assert first.sha256 == hashlib.sha256(b"elevation").hexdigest() and first.size == 9
    assert (tmp_path / "a.tif").read_bytes() == b"elevation"
    assert json.loads((tmp_path / "a.tif.json").read_text())["sha256"] == first.sha256


def test_fetch_records_an_absent_tile_and_raises_other_errors(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def missing(url: str, attempts: int = 3) -> bytes:
        raise urllib.error.HTTPError(url, 404, "Not Found", None, None)  # type: ignore[arg-type]

    monkeypatch.setattr(sources, "_open", missing)
    absent = sources.fetch("https://example.invalid/sea.tif", tmp_path / "sea.tif", allow_missing=True)
    assert absent.path is None and absent.sha256 is None
    assert (
        sources.fetch("https://example.invalid/sea.tif", tmp_path / "sea.tif", allow_missing=True) == absent
    )
    with pytest.raises(sources.SourceError, match="HTTP 404"):
        sources.fetch("https://example.invalid/other.tif", tmp_path / "other.tif")


def test_release_and_file_listing(monkeypatch: pytest.MonkeyPatch) -> None:
    listing = (
        "<ListBucketResult><CommonPrefixes><Prefix>release/2026-10-21.0/</Prefix></CommonPrefixes>"
        "<CommonPrefixes><Prefix>release/2026-11-18.0/</Prefix></CommonPrefixes></ListBucketResult>"
    )
    monkeypatch.setattr(sources, "_list_bucket", lambda query: listing)
    assert sources.overture_release() == "2026-11-18.0"
    keys = (
        "<IsTruncated>false</IsTruncated><Key>release/r/theme=base/type=water/part-0.parquet</Key>"
        "<Key>release/r/x/_SUCCESS</Key>"
    )
    monkeypatch.setattr(sources, "_list_bucket", lambda query: keys)
    assert sources.overture_files("r", "base", "water") == [
        f"{sources.OVERTURE_BUCKET}/release/r/theme=base/type=water/part-0.parquet"
    ]
    monkeypatch.setattr(sources, "_list_bucket", lambda query: "<ListBucketResult/>")
    with pytest.raises(sources.SourceError):
        sources.overture_release()
    with pytest.raises(sources.SourceError):
        sources.overture_files("r", "base", "water")


def test_tiles_of_the_domain() -> None:
    lats, lngs = tile_origin(Config().domain)
    assert lats == [29, 30, 31, 32, 33] and lngs == [34, 35, 36]
    with pytest.raises(DemError):
        tile_origin((-1.0, 29.0, 1.0, 30.0))


def test_warp_averages_onto_the_grid_and_leaves_uncovered_cells_empty() -> None:
    # A plane in longitude, 1 arc-second pixels, covering 35.0..35.1 E and 31.0..31.1 N.
    pixel = 1.0 / 3600.0
    lng = 35.0 + (np.arange(360) + 0.5) * pixel
    source = np.tile((lng * 1000.0).astype(np.float32), (360, 1))
    transform = Affine(pixel, 0.0, 35.0, 0.0, -pixel, 31.1)
    x, y = to_grid_crs(np.array([35.0]), np.array([31.1]))
    grid = Grid(
        float(np.floor(x[0] / 50.0) * 50.0) - 500.0,
        float(np.ceil(y[0] / 50.0) * 50.0) + 500.0,
        50.0,
        120,
        120,
    )
    dem = warp_to_grid(source, transform, grid, threads=1)
    assert dem.dtype == np.float32 and dem.shape == grid.shape
    assert np.isnan(dem[0, 0]) and np.isnan(dem[5, 5])
    cells = np.array([60 * 120 + 60, 100 * 120 + 30, 30 * 120 + 100])
    from hydro3d.grid import to_delivery_crs

    cell_lng, _ = to_delivery_crs(*grid.centres(cells))
    assert np.allclose(dem.ravel()[cells], cell_lng * 1000.0, atol=0.3)


def test_warp_places_the_dem_where_the_grid_is_outside_the_israel_1993_area_of_use() -> None:
    """The warp and `grid.py` must use one datum shift everywhere in the domain.

    EPSG:2039's Helmert to WGS 84 has the area of use 34.17..35.69 E, 29.45..33.28 N. Outside it
    GDAL's warper applied no shift and the DEM sat about 77 m off the grid. Here: rasters that hold
    their own longitude and latitude, 1 unit = 1e-5° (about 1 m), around 36.3 E 33.0 N (Syria).
    """
    from hydro3d.grid import to_delivery_crs

    pixel = 1.0 / 3600.0
    west, north = 36.25, 33.05
    lng = west + (np.arange(360) + 0.5) * pixel
    lat = north - (np.arange(360) + 0.5) * pixel
    transform = Affine(pixel, 0.0, west, 0.0, -pixel, north)
    x, y = to_grid_crs(np.array([36.3]), np.array([33.0]))
    grid = Grid(
        float(np.floor(x[0] / 50.0) * 50.0) - 1500.0,
        float(np.ceil(y[0] / 50.0) * 50.0) + 1500.0,
        50.0,
        60,
        60,
    )
    cells = np.arange(grid.size)
    cell_lng, cell_lat = to_delivery_crs(*grid.centres(cells))
    lng_units = np.tile(((lng - 36.3) * 1e5).astype(np.float32), (360, 1))
    lat_units = np.tile(((lat - 33.0) * 1e5).astype(np.float32)[:, None], (1, 360))
    got_lng = warp_to_grid(lng_units, transform, grid, threads=1).ravel()
    got_lat = warp_to_grid(lat_units, transform, grid, threads=1).ravel()
    assert np.isfinite(got_lng).all() and np.isfinite(got_lat).all()
    assert np.abs(got_lng - (cell_lng - 36.3) * 1e5).max() < 5.0
    assert np.abs(got_lat - (cell_lat - 33.0) * 1e5).max() < 5.0
