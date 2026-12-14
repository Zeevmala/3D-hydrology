"""A small synthetic terrain for the offline gate: seeded, deterministic, never deployed.

The terrain sits inside the real domain (34.7-35.5° E, 31.2-31.8° N) so the web map shows it over
real ground. It has a coast, a ridge, a Dead-Sea-like sink below -400 m, a lake that is not an
outlet, a corner that leaves through "Egypt" and an eastern plateau that leaves the map. Every
name in it is made up.
"""

from itertools import pairwise

import numpy as np
import shapely
from numpy.typing import NDArray
from shapely.geometry.base import BaseGeometry

from hydro3d.config import DEST_DEAD, DEST_MED, DEST_OTHER, DEST_SINAI, Checkpoint, Config
from hydro3d.flow import compute_flow
from hydro3d.formats import VERTEX_SCALE
from hydro3d.geometry import geoms_to_grid_crs
from hydro3d.grid import Grid, to_delivery_crs
from hydro3d.localities import LocalityRow
from hydro3d.network import build_network
from hydro3d.outlets import PointCheck, build_outlets
from hydro3d.pipeline import Inputs, RawWaterways

SEED = 20261214
GENERATED_AT = "2026-01-01T00:00:00Z"

FIXTURE_CONFIG = Config(
    domain=(34.7, 31.2, 35.5, 31.8),
    cell_m=200.0,
    stream_km2=6.0,
    simplify_m=20.0,
    name_tol_m=300.0,
    lookup_deg=0.005,
    geo_simplify_m=200.0,
    lake_min_km2=5.0,
    through_min_km=5.0,
    validation_step_m=100.0,
)

_SINK = (0.82, 0.45, 0.035, 0.25)
_LAKE = (0.82, 0.88, 0.035)

_STREAM_NAMES: tuple[tuple[str | None, str | None, str], ...] = (
    ("נחל אלף", "Alef Stream", "stream"),
    ("נהר בית", "Bet River", "river"),
    ("נחל גימל", "Gimel Stream", "stream"),
    ("נחל דלת", "Dalet Stream", "stream"),
    ("נחל הא", None, "stream"),
    (None, "Vav Creek", "stream"),
)


def _lnglat(u: float, v: float) -> tuple[float, float]:
    west, south, east, north = FIXTURE_CONFIG.domain
    return (west + u * (east - west), south + v * (north - south))


def _coast(v: NDArray[np.float64]) -> NDArray[np.float64]:
    """Where the sea ends, as a fraction of the domain's width; negative south of the coast's end."""
    shore = 0.10 + 0.02 * np.sin(6.0 * v)
    return np.asarray(
        np.where(v >= 0.33, shore, np.where(v <= 0.27, -0.08, -0.08 + (v - 0.27) / 0.06 * (shore + 0.08)))
    )


def _terrain(u: NDArray[np.float64], v: NDArray[np.float64], rng: np.random.Generator) -> NDArray[np.float32]:
    coast = _coast(v)
    floor = -428.0 + 1500.0 * np.maximum(0.0, np.abs(v - _SINK[1]) - _SINK[3])
    west = 800.0 * np.clip((u - coast) / (0.5 - coast), 0.0, 1.0) ** 0.9
    east = floor + (800.0 - floor) * np.clip((0.80 - u) / 0.30, 0.0, 1.0) ** 1.1
    rise = floor + (700.0 - floor) * np.clip((u - 0.84) / 0.09, 0.0, 1.0)
    plateau = 700.0 - 100.0 * np.clip((u - 0.93) / 0.07, 0.0, 1.0)
    z = np.where(u < 0.5, west, np.where(u < 0.82, east, np.where(u < 0.93, rise, plateau)))
    for _ in range(6):
        ku, kv = rng.uniform(8.0, 40.0, size=2)
        z = z + rng.uniform(4.0, 14.0) * np.sin(ku * u + rng.uniform(0, 6.28)) * np.sin(
            kv * v + rng.uniform(0, 6.28)
        )
    z = z + rng.uniform(-1.5, 1.5, size=z.shape)
    lake = np.hypot(u - _LAKE[0], (v - _LAKE[1]) * 0.75) / _LAKE[2]
    z = np.where(lake < 1.0, z - 60.0 * (1.0 - lake**2), z)
    sink = np.hypot((u - _SINK[0]) / _SINK[2], (v - _SINK[1]) / _SINK[3])
    z = np.where(sink < 1.12, -428.0, np.maximum(z, -426.0))
    return np.asarray(
        np.where(u < coast, 0.0, np.where(sink < 1.12, z, np.where(z > 0.5, z, np.maximum(z, -426.0)))),
        dtype=np.float32,
    )


def _polygon(points: list[tuple[float, float]]) -> BaseGeometry:
    return shapely.Polygon([_lnglat(u, v) for u, v in points])


def _ocean() -> BaseGeometry:
    """The sea polygon stops short of the DEM's coast, as OSM coastlines do against Copernicus."""
    vs = np.linspace(0.30, 1.05, 60)
    shore = [(float(c) - 0.015, float(v)) for c, v in zip(_coast(vs), vs, strict=True)]
    return _polygon([(-0.05, 0.30), *shore, (-0.05, 1.05)])


def _ellipse(u0: float, v0: float, ru: float, rv: float) -> BaseGeometry:
    t = np.linspace(0.0, 2.0 * np.pi, 48, endpoint=False)
    return _polygon([(u0 + ru * float(np.cos(a)), v0 + rv * float(np.sin(a))) for a in t])


def _main_stems(
    dem: NDArray[np.float32], grid: Grid, ocean: BaseGeometry, water: list[BaseGeometry], egypt: BaseGeometry
) -> list[BaseGeometry]:
    """Lines along the largest streams of the terrain, to play the part of OSM waterways.

    They are traced with the pipeline's own flow and network functions on a copy of the terrain,
    longest upstream branch first, and returned in EPSG:4326.
    """
    outlets = build_outlets(dem, grid, geoms_to_grid_crs([ocean]), geoms_to_grid_crs(water), FIXTURE_CONFIG)
    flow = compute_flow(
        dem.copy(),
        outlets.kind,
        grid,
        geoms_to_grid_crs([egypt])[0],
        FIXTURE_CONFIG.red_max_lat,
        south_lat=FIXTURE_CONFIG.domain[1],
    )
    network, _ = build_network(flow, FIXTURE_CONFIG.stream_km2, FIXTURE_CONFIG.simplify_m)
    feeders: dict[int, list[int]] = {}
    for seg, down in enumerate(network.next.tolist()):
        if down >= 0:
            feeders.setdefault(down, []).append(seg)
    roots = [s for s in np.argsort(-network.uparea_km2, kind="stable").tolist() if network.next[s] == -1]
    stems: list[BaseGeometry] = []
    for root in roots[: len(_STREAM_NAMES)]:
        chain = [root]
        while chain[-1] in feeders:
            chain.append(max(feeders[chain[-1]], key=lambda s: (float(network.uparea_km2[s]), -s)))
        coords = np.concatenate(
            [
                network.verts[int(network.vert_start[s]) : int(network.vert_start[s + 1])]
                for s in reversed(chain)
            ]
        )
        stems.append(shapely.LineString(coords / VERTEX_SCALE))
    return stems


def _waterways(stems: list[BaseGeometry]) -> RawWaterways:
    geometry: list[BaseGeometry | None] = []
    primary: list[object] = []
    he: list[object] = []
    en: list[object] = []
    klass: list[object] = []
    for stem, (name_he, name_en, kind) in zip(stems, _STREAM_NAMES, strict=False):
        # Like OSM ways, each stream comes in pieces that share a name.
        coords = shapely.get_coordinates(stem)
        cuts = [0, max(1, len(coords) * 2 // 5), max(2, len(coords) * 3 // 4), len(coords) - 1]
        for a, b in pairwise(cuts):
            if b <= a:
                continue
            geometry.append(shapely.LineString(coords[a : b + 1]))
            primary.append(name_he or name_en)
            he.append(name_he)
            en.append(name_en)
            klass.append(kind)
    # Rows the cleaning must cope with: no geometry, empty geometry, a point, and a nameless ditch.
    extras: list[tuple[BaseGeometry | None, str | None, str]] = [
        (None, "חסר", "stream"),
        (shapely.LineString(), "ריק", "stream"),
        (shapely.Point(*_lnglat(0.4, 0.4)), "נקודה", "stream"),
        (shapely.LineString([_lnglat(0.30, 0.50), _lnglat(0.31, 0.51)]), None, "ditch"),
    ]
    for extra, name, kind in extras:
        geometry.append(extra)
        primary.append(name)
        he.append(None)
        en.append(None)
        klass.append(kind)
    return RawWaterways(geometry, primary, he, en, klass)


def _localities() -> list[LocalityRow]:
    places: list[tuple[str | None, str | None, float, float, str]] = [
        ("חוף דוגמה", "Hof Dugma", 0.16, 0.62, "city"),
        ("מעלה דוגמה", "Ma'ale Dugma", 0.47, 0.55, "city"),
        ("עין דוגמה", "Ein Dugma", 0.74, 0.40, "town"),
        ("כפר דוגמה", "Kfar Dugma", 0.30, 0.80, "village"),
        ("נווה דוגמה", "Neve Dugma", 0.22, 0.12, "village"),
        ("רמת דוגמה", "Ramat Dugma", 0.95, 0.50, "town"),
        ("גבעת דוגמה", None, 0.60, 0.75, "village"),
    ]
    rows = [LocalityRow(he or en, he, en, *_lnglat(u, v), kind) for he, en, u, v, kind in places]
    lng, lat = _lnglat(0.4701, 0.5501)
    rows.append(LocalityRow("מעלה דוגמה", "מעלה דוגמה", "Ma'ale Dugma", lng, lat, "town"))
    rows.append(LocalityRow("חוות דוגמה", "חוות דוגמה", "Havat Dugma", *_lnglat(0.5, 0.2), "hamlet"))
    rows.append(LocalityRow(None, None, None, *_lnglat(0.5, 0.3), "village"))
    return rows


def _checkpoint(key: str, u: float, v: float, dest: int, why: str) -> Checkpoint:
    lng, lat = _lnglat(u, v)
    return Checkpoint(key, f"נקודה {key}", f"Point {key}", round(lng, 5), round(lat, 5), dest, why)


def fixture_inputs() -> Inputs:
    """The synthetic inputs, identical on every call."""
    config = FIXTURE_CONFIG
    grid = Grid.from_domain(config.domain, config.cell_m)
    west, south, east, north = config.domain
    lng, lat = to_delivery_crs(*grid.centres(np.arange(grid.size)))
    u = (lng - west) / (east - west)
    v = (lat - south) / (north - south)
    dem = _terrain(u, v, np.random.default_rng(SEED)).reshape(grid.shape)
    # Cells outside the domain rectangle carry no elevation, as after a warp.
    dem[((u < 0) | (u > 1) | (v < 0) | (v > 1)).reshape(grid.shape)] = np.nan

    ocean = _ocean()
    sink = _ellipse(_SINK[0], _SINK[1], _SINK[2], _SINK[3])
    lake = _ellipse(_LAKE[0], _LAKE[1], _LAKE[2] * 0.8, _LAKE[2] * 0.8 / 0.75)
    egypt = _polygon([(-0.05, -0.05), (0.30, -0.05), (0.30, 0.31), (-0.05, 0.31)])
    area = _polygon([(0.12, 0.08), (0.80, 0.08), (0.86, 0.50), (0.80, 0.92), (0.12, 0.92)])
    # A dry playa on the plateau: mapped as water, large enough to be a lake, and not one.
    playa = _ellipse(0.955, 0.25, 0.025, 0.06)
    water: list[BaseGeometry] = [sink, lake, playa]
    stems = _main_stems(dem, grid, ocean, water, egypt)

    checkpoints = (
        _checkpoint("west", 0.30, 0.60, DEST_MED, "west slope of the ridge"),
        _checkpoint("east", 0.65, 0.45, DEST_DEAD, "east slope, above the sink"),
        _checkpoint("north-valley", 0.82, 0.97, DEST_DEAD, "valley floor above the lake"),
        _checkpoint(
            "south-west", 0.15, 0.10, DEST_SINAI, "south of the coast's end, inside the Egypt polygon"
        ),
        _checkpoint("plateau", 0.97, 0.50, DEST_OTHER, "eastern plateau, tilted off the map"),
    )
    coast_u = float(_coast(np.array([0.7]))[0])
    point_checks = (
        PointCheck("open sea", *_lnglat(0.03, 0.7), "sea"),
        PointCheck("sea between polygon and DEM coast", *_lnglat(coast_u - 0.006, 0.7), "sea"),
        PointCheck("sink centre", *_lnglat(_SINK[0], _SINK[1]), "dead"),
        PointCheck("sink shore outside its polygon", *_lnglat(_SINK[0] + _SINK[2] * 1.06, _SINK[1]), "dead"),
        PointCheck(
            "lake that is not an outlet",
            *_lnglat(_LAKE[0], _LAKE[1]),
            "land",
            DEST_DEAD,
            config.through_min_km,
        ),
    )
    sources = [
        {
            "id": "synthetic",
            "name": "Synthetic terrain and made-up names",
            "url": None,
            "licence": "MIT",
            "attribution": "3D-hydrology fixture, not real data",
            "fetched_at": GENERATED_AT,
            "version": f"seed {SEED}",
        }
    ]
    return Inputs(
        grid=grid,
        dem=dem,
        ocean=[ocean],
        water=water,
        water_intermittent=[False, False, True],
        egypt=egypt,
        area=area,
        waterways=_waterways(stems),
        localities=_localities(),
        checkpoints=checkpoints,
        point_checks=point_checks,
        reference_shares=None,
        reference_area_km2=None,
        sources=sources,
        synthetic=True,
    )
