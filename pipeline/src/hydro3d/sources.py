"""Downloads, checksums and the cache; the real inputs of `hydro3d build`.

Nothing here touches govmap. Hosts: the Copernicus DEM bucket, the Overture bucket and
raw.githubusercontent.com for Natural Earth. Downloaded content is data: it is parsed, never executed.
"""

import hashlib
import json
import logging
import re
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

import duckdb
import numpy as np
import shapely
from shapely.geometry.base import BaseGeometry

from hydro3d.config import CHECKPOINTS, DEST_DEAD, REFERENCE_AREA_KM2, REFERENCE_SHARES, Config
from hydro3d.dem import load_dem, tile_origin
from hydro3d.grid import Grid
from hydro3d.localities import KINDS, LocalityRow
from hydro3d.outlets import PointCheck
from hydro3d.pipeline import Inputs, RawWaterways

log = logging.getLogger(__name__)

COPERNICUS_BUCKET = "https://copernicus-dem-30m.s3.amazonaws.com"
OVERTURE_BUCKET = "https://overturemaps-us-west-2.s3.amazonaws.com"
# Pinned so that a rebuild reads the same polygons; the manifest records it with the file's sha256.
NATURAL_EARTH_COMMIT = "ca96624a56bd078437bca8184e78163e5039ad19"
NATURAL_EARTH_URL = (
    f"https://raw.githubusercontent.com/nvkelso/natural-earth-vector/{NATURAL_EARTH_COMMIT}"
    "/geojson/ne_10m_admin_0_countries.geojson"
)
SHARES_AREA_CODES = ("ISR", "PSX")
EGYPT_CODE = "EGY"
LOCALITY_COUNTRIES = ("IL", "XW", "XG")

# Points whose kind does not depend on any name in the data.
POINT_CHECKS: tuple[PointCheck, ...] = (
    PointCheck("Mediterranean off Tel Aviv", 34.60, 32.10, "sea"),
    PointCheck("Gulf of Aqaba off Eilat", 34.93, 29.45, "sea"),
    PointCheck("Dead Sea, northern basin", 35.50, 31.55, "dead"),
    PointCheck("Dead Sea, southern basin, Jordanian pans", 35.47, 31.16, "dead"),
    PointCheck("Dead Sea, southern basin, Israeli pans", 35.40, 31.05, "dead"),
    PointCheck("Kinneret, which is not an outlet", 35.59, 32.82, "land", DEST_DEAD, 100.0),
)


class SourceError(RuntimeError):
    """A source could not be fetched or is not what was expected."""


@dataclass(frozen=True)
class Download:
    """A cached file. `path` and `sha256` are None when the server has no such object."""

    url: str
    path: Path | None
    sha256: str | None
    size: int
    fetched_at: str


def _now() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _open(url: str, attempts: int = 3) -> bytes:
    for attempt in range(1, attempts + 1):
        try:
            with urllib.request.urlopen(url, timeout=120) as response:
                return bytes(response.read())
        except urllib.error.HTTPError:
            raise
        except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
            if attempt == attempts:
                raise SourceError(f"{url}: {error}") from error
            log.warning("retrying %s after %s", url, error)
            time.sleep(2.0 * attempt)
    raise SourceError(f"{url}: no attempt was made")


def fetch(url: str, path: Path, allow_missing: bool = False) -> Download:
    """Download `url` to `path` once; later calls reuse the file and its recorded checksum.

    With `allow_missing`, HTTP 404 is recorded as an absent object instead of raised.
    """
    record = path.with_name(path.name + ".json")
    if record.exists():
        meta = json.loads(record.read_text())
        if meta["url"] == url and (meta["sha256"] is None or path.exists()):
            return Download(
                url, path if meta["sha256"] else None, meta["sha256"], meta["size"], meta["fetched_at"]
            )
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        payload = _open(url)
    except urllib.error.HTTPError as error:
        if error.code == 404 and allow_missing:
            done = Download(url, None, None, 0, _now())
            record.write_text(
                json.dumps({"url": url, "sha256": None, "size": 0, "fetched_at": done.fetched_at})
            )
            return done
        raise SourceError(f"{url}: HTTP {error.code}") from error
    temporary = path.with_name(path.name + ".part")
    temporary.write_bytes(payload)
    temporary.replace(path)
    done = Download(url, path, hashlib.sha256(payload).hexdigest(), len(payload), _now())
    record.write_text(
        json.dumps({"url": url, "sha256": done.sha256, "size": done.size, "fetched_at": done.fetched_at})
    )
    log.info("fetched %s (%.1f MB)", url, done.size / 1e6)
    return done


def copernicus_tiles(config: Config, cache: Path) -> dict[tuple[int, int], Download]:
    """The GLO-30 tiles that cover the domain, keyed by the (lat, lng) of their south-west corner."""
    lats, lngs = tile_origin(config.domain)
    tiles = {}
    for lat in lats:
        for lng in lngs:
            name = f"Copernicus_DSM_COG_10_N{lat:02d}_00_E{lng:03d}_00_DEM"
            tiles[(lat, lng)] = fetch(
                f"{COPERNICUS_BUCKET}/{name}/{name}.tif",
                cache / "copernicus" / f"{name}.tif",
                allow_missing=True,
            )
    return tiles


def _list_bucket(query: str) -> str:
    return _open(f"{OVERTURE_BUCKET}/?{query}").decode("utf-8")


def overture_release() -> str:
    """The latest Overture release in the bucket. Only about two releases stay online."""
    releases = re.findall(
        r"<Prefix>release/([0-9][^/<]+)/</Prefix>", _list_bucket("prefix=release/&delimiter=/")
    )
    if not releases:
        raise SourceError("no Overture release found in the bucket listing")
    return str(max(releases))


def overture_files(release: str, theme: str, kind: str) -> list[str]:
    """HTTPS URLs of the parquet files of one Overture type. `s3://` needs credentials; HTTPS does not."""
    listing = _list_bucket(f"prefix=release/{release}/theme={theme}/type={kind}/&max-keys=1000")
    if "<IsTruncated>true</IsTruncated>" in listing:
        raise SourceError(f"listing of {theme}/{kind} is truncated")
    keys = [key for key in re.findall(r"<Key>([^<]+)</Key>", listing) if key.endswith(".parquet")]
    if not keys:
        raise SourceError(f"no parquet files for {theme}/{kind} in release {release}")
    return [f"{OVERTURE_BUCKET}/{key}" for key in keys]


def _connection() -> duckdb.DuckDBPyConnection:
    # The extensions come from PyPI wheels; INSTALL would call a host that build machines may block.
    from duckdb_extensions import import_extension

    import_extension("httpfs")
    import_extension("spatial")
    connection = duckdb.connect()
    # geometry_always_xy: coordinates are (lng, lat) whatever the CRS authority says.
    connection.execute(
        "LOAD httpfs; LOAD spatial; SET enable_progress_bar=false; SET geometry_always_xy=true;"
    )
    return connection


_NAMES = "names.\"primary\" AS name, names.common['he'] AS name_he, names.common['en'] AS name_en"


def overture_extract(release: str, config: Config, cache: Path) -> tuple[Path, Path]:
    """Water features and localities inside the domain, as two cached parquet files with WKB geometry."""
    west, south, east, north = config.domain
    folder = cache / "overture" / release
    folder.mkdir(parents=True, exist_ok=True)
    tag = f"{west}_{south}_{east}_{north}"
    water, places = folder / f"water2_{tag}.parquet", folder / f"localities_{tag}.parquet"
    inside = f"bbox.xmin <= {east} AND bbox.xmax >= {west} AND bbox.ymin <= {north} AND bbox.ymax >= {south}"
    connection = _connection()
    if not water.exists():
        files = overture_files(release, "base", "water")
        temporary = water.with_suffix(".part")
        connection.execute(
            f"COPY (SELECT id, {_NAMES}, subtype, class, is_intermittent, ST_AsWKB(geometry) AS wkb "
            f"FROM read_parquet({files!r}) WHERE {inside}) "
            f"TO '{temporary}' (FORMAT parquet, COMPRESSION zstd)"
        )
        temporary.replace(water)
        log.info("overture %s: water extract written", release)
    if not places.exists():
        files = overture_files(release, "divisions", "division")
        kinds = ", ".join(f"'{k}'" for k in KINDS)
        countries = ", ".join(f"'{c}'" for c in LOCALITY_COUNTRIES)
        temporary = places.with_suffix(".part")
        connection.execute(
            f"COPY (SELECT id, {_NAMES}, class, country, ST_X(geometry) AS lng, ST_Y(geometry) AS lat "
            f"FROM read_parquet({files!r}) WHERE {inside} AND subtype = 'locality' AND class IN ({kinds}) "
            f"AND country IN ({countries}) ORDER BY id) TO '{temporary}' (FORMAT parquet, COMPRESSION zstd)"
        )
        temporary.replace(places)
        log.info("overture %s: localities extract written", release)
    connection.close()
    return water, places


def _geometries(blobs: list[bytes | None]) -> list[BaseGeometry | None]:
    """WKB to geometries; a blob that cannot be parsed becomes None and is counted by the cleaning."""
    return list(shapely.from_wkb(np.array(blobs, dtype=object), on_invalid="ignore"))


def natural_earth(cache: Path) -> tuple[Download, BaseGeometry, BaseGeometry]:
    """(download, shares area, Egypt) from Natural Earth 10 m countries, EPSG:4326, unrepaired."""
    download = fetch(
        NATURAL_EARTH_URL,
        cache / "natural-earth" / f"ne_10m_admin_0_countries-{NATURAL_EARTH_COMMIT[:12]}.geojson",
    )
    if download.path is None:
        raise SourceError("Natural Earth countries file is missing")
    collection = json.loads(download.path.read_text(encoding="utf-8"))
    by_code = {
        feature["properties"]["ADM0_A3"]: shapely.geometry.shape(feature["geometry"])
        for feature in collection["features"]
    }
    missing = [code for code in (*SHARES_AREA_CODES, EGYPT_CODE) if code not in by_code]
    if missing:
        raise SourceError(f"Natural Earth has no feature for {missing}")
    area = shapely.union_all([shapely.make_valid(by_code[code]) for code in SHARES_AREA_CODES])
    return download, area, by_code[EGYPT_CODE]


def real_inputs(config: Config, cache: Path) -> Inputs:
    """Fetch (or reuse) every source and put the DEM on the grid."""
    started = time.perf_counter()
    grid = Grid.from_domain(config.domain, config.cell_m)
    tiles = copernicus_tiles(config, cache)
    dem = load_dem(
        {k: d.path for k, d in tiles.items()},
        {k: d.sha256 for k, d in tiles.items()},
        config.domain,
        grid,
        cache,
    )
    log.info("dem: %.1f s", time.perf_counter() - started)

    started = time.perf_counter()
    release = overture_release()
    water_path, places_path = overture_extract(release, config, cache)
    connection = duckdb.connect()
    rows = connection.execute(
        f"SELECT name, name_he, name_en, subtype, class, wkb, is_intermittent "
        f"FROM read_parquet('{water_path}') ORDER BY id"
    ).fetchall()
    place_rows = connection.execute(
        f"SELECT name, name_he, name_en, class, lng, lat FROM read_parquet('{places_path}') ORDER BY id"
    ).fetchall()
    connection.close()
    geometries = _geometries([None if row[5] is None else bytes(row[5]) for row in rows])
    type_ids = [-1 if g is None else int(shapely.get_type_id(g)) for g in geometries]
    lines = [i for i, t in enumerate(type_ids) if t in (1, 5)]
    polygons = [i for i, t in enumerate(type_ids) if t in (3, 6)]
    ocean = [geometries[i] for i in polygons if rows[i][3] == "ocean"]
    inland = [i for i in polygons if rows[i][3] != "ocean"]
    water = [geometries[i] for i in inland]
    waterways = RawWaterways(
        geometry=[geometries[i] for i in lines],
        primary=[rows[i][0] for i in lines],
        he=[rows[i][1] for i in lines],
        en=[rows[i][2] for i in lines],
        klass=[rows[i][4] for i in lines],
    )
    localities = [LocalityRow(r[0], r[1], r[2], float(r[4]), float(r[5]), str(r[3])) for r in place_rows]
    log.info(
        "overture %s: %d waterway lines, %d ocean and %d inland water polygons, %d localities; %.1f s",
        release,
        len(lines),
        len(ocean),
        len(water),
        len(localities),
        time.perf_counter() - started,
    )

    earth, area, egypt = natural_earth(cache)
    present = [d for d in tiles.values() if d.path is not None]
    sources: list[dict[str, object]] = [
        {
            "id": "copernicus-glo30",
            "name": "Copernicus DEM GLO-30",
            "url": COPERNICUS_BUCKET,
            "licence": "Copernicus DEM licence (free use with attribution)",
            "attribution": "produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and "
            "© Airbus Defence and Space "
            "GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved",
            "fetched_at": max(d.fetched_at for d in present),
            "version": "GLO-30 DSM COG, EGM2008 heights",
            "files": [{"url": d.url, "sha256": d.sha256, "bytes": d.size} for d in tiles.values()],
        },
        {
            "id": "overture",
            "name": "Overture Maps: base/water and divisions/division (OpenStreetMap data)",
            "url": f"{OVERTURE_BUCKET}/release/{release}/",
            "licence": "ODbL-1.0",
            "attribution": "© OpenStreetMap contributors, Overture Maps Foundation",
            "fetched_at": datetime.fromtimestamp(water_path.stat().st_mtime, UTC).strftime(
                "%Y-%m-%dT%H:%M:%SZ"
            ),
            "version": release,
        },
        {
            "id": "natural-earth",
            "name": "Natural Earth 10 m admin 0 countries",
            "url": earth.url,
            "licence": "Public domain",
            "attribution": "Made with Natural Earth",
            "fetched_at": earth.fetched_at,
            "version": NATURAL_EARTH_COMMIT,
            "sha256": earth.sha256,
        },
    ]
    return Inputs(
        grid=grid,
        dem=dem,
        ocean=ocean,
        water=water,
        water_intermittent=[rows[i][6] is True for i in inland],
        egypt=egypt,
        area=area,
        waterways=waterways,
        localities=localities,
        checkpoints=CHECKPOINTS,
        point_checks=POINT_CHECKS,
        reference_shares=REFERENCE_SHARES,
        reference_area_km2=REFERENCE_AREA_KM2,
        sources=sources,
        synthetic=False,
    )
