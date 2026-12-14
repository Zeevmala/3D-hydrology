"""The stages from a DEM on the grid to the files of the data contract.

`run` is the only code path: `hydro3d build` feeds it real inputs and `hydro3d fixture` synthetic
ones. It writes every file, reads the binary files back, and raises if they break the contract or
if a place of known destination traces to the wrong one.
"""

import hashlib
import json
import logging
import resource
import time
from collections.abc import Iterator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from numpy.typing import NDArray
from shapely.geometry.base import BaseGeometry

from hydro3d.basins import area_feature, basin_features, compute_shares, destination_raster, water_features
from hydro3d.config import DELIVERY_CRS, DESTINATIONS, GRID_CRS, SCHEMA, Checkpoint, Config
from hydro3d.flow import compute_flow
from hydro3d.formats import read_lookup, read_network, write_lookup, write_network
from hydro3d.geometry import clean_polygons, geoms_to_grid_crs
from hydro3d.grid import Grid
from hydro3d.localities import LocalityRow, clean_localities
from hydro3d.lookup import build_lookup
from hydro3d.names import assign_names, clean_waterways
from hydro3d.network import build_network
from hydro3d.outlets import PointCheck, build_outlets, check_kinds, check_through_flow
from hydro3d.validate import check_lookup, check_network, known_destinations, osm_agreement, share_differences

log = logging.getLogger(__name__)

FILES = (
    "network.bin.gz",
    "lookup.bin.gz",
    "basins.geojson",
    "water.geojson",
    "area.geojson",
    "localities.json",
    "validation.json",
)


class PipelineError(RuntimeError):
    """The run finished but its output fails a contract invariant or a known destination."""


@dataclass
class RawWaterways:
    """Waterway rows as they come from the source, EPSG:4326, one entry per row in every list."""

    geometry: Sequence[BaseGeometry | None]
    primary: Sequence[object]
    he: Sequence[object]
    en: Sequence[object]
    klass: Sequence[object]


@dataclass
class Inputs:
    """Everything `run` needs. `dem` is on `grid` (EPSG:2039), NaN where there is no elevation, and
    is consumed by the run. All vector inputs are EPSG:4326 and unchecked. `water_intermittent` has one
    entry per water polygon."""

    grid: Grid
    dem: NDArray[np.float32]
    ocean: Sequence[BaseGeometry | None]
    water: Sequence[BaseGeometry | None]
    water_intermittent: Sequence[bool]
    egypt: BaseGeometry | None
    area: BaseGeometry
    waterways: RawWaterways
    localities: Sequence[LocalityRow]
    checkpoints: Sequence[Checkpoint]
    point_checks: Sequence[PointCheck]
    reference_shares: Mapping[int, float] | None
    reference_area_km2: float | None
    sources: Sequence[Mapping[str, object]]
    synthetic: bool


def peak_rss_mb() -> float:
    """Peak resident memory of this process in MB (Linux reports kilobytes)."""
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0


@contextmanager
def stage(name: str, timings: dict[str, float]) -> Iterator[None]:
    """Log a stage with its duration and the peak memory so far."""
    started = time.perf_counter()
    log.info("%s: start", name)
    yield
    timings[name] = round(time.perf_counter() - started, 2)
    log.info("%s: %.2f s, peak RSS %.0f MB", name, timings[name], peak_rss_mb())


def _write_json(path: Path, payload: object, indent: int | None = None) -> None:
    text = json.dumps(payload, ensure_ascii=False, indent=indent, separators=None if indent else (",", ":"))
    path.write_text(text + "\n", encoding="utf-8")


def _valid_polygons(raw: Sequence[BaseGeometry | None], label: str) -> list[BaseGeometry]:
    cleaned, _ = clean_polygons(raw, label)
    return geoms_to_grid_crs([g for g in cleaned if g is not None])


def run(inputs: Inputs, config: Config, out_dir: Path, generated_at: str) -> dict[str, object]:
    """Write the data directory and return the manifest. Raises `PipelineError` on a failed check."""
    out_dir.mkdir(parents=True, exist_ok=True)
    grid = inputs.grid
    timings: dict[str, float] = {}
    failures: list[str] = []
    log.info(
        "grid: %d rows x %d cols of %.0f m (%s), %.1f M cells",
        grid.nrows,
        grid.ncols,
        grid.cell_m,
        GRID_CRS,
        grid.size / 1e6,
    )

    with stage("outlets", timings):
        ocean = _valid_polygons(inputs.ocean, "ocean polygons")
        if len(inputs.water_intermittent) != len(inputs.water):
            raise PipelineError("water_intermittent must have one entry per water polygon")
        cleaned, _ = clean_polygons(inputs.water, "water polygons")
        usable = [i for i, geometry in enumerate(cleaned) if geometry is not None]
        water = geoms_to_grid_crs([cleaned[i] for i in usable])
        intermittent = [bool(inputs.water_intermittent[i]) for i in usable]
        area_parts = _valid_polygons([inputs.area], "shares area")
        if not area_parts:
            raise PipelineError("the shares area has no polygon")
        area = area_parts[0]
        egypt_parts = _valid_polygons([inputs.egypt], "Egypt") if inputs.egypt is not None else []
        egypt = egypt_parts[0] if egypt_parts else None
        outlets = build_outlets(inputs.dem, grid, ocean, water, config, intermittent)
        failures += check_kinds(outlets.kind, grid, inputs.point_checks)

    with stage("flow", timings):
        flow = compute_flow(
            inputs.dem, outlets.kind, grid, egypt, config.red_max_lat, south_lat=config.domain[1]
        )
        del inputs.dem
        log.info(
            "flow: %d outlets, %d cells filled, deepest fill %.1f m, largest upstream area %.0f km²",
            flow.pits.size,
            flow.filled_cells,
            flow.max_fill_m,
            float(flow.acc.max()) * grid.cell_km2,
        )
        failures += check_through_flow(flow.dest, flow.dist_m, grid, inputs.point_checks)

    with stage("network", timings):
        network, chains = build_network(flow, config.stream_km2, config.simplify_m)
        log.info(
            "network: %d segments, %d vertices from %d stream cells",
            network.n_seg,
            network.n_vert,
            chains.stream_cells.size,
        )

    with stage("names", timings):
        raw = inputs.waterways
        waterways = clean_waterways(raw.geometry, raw.primary, raw.he, raw.en, raw.klass)
        network.names, network.name = assign_names(chains, grid, waterways, config.name_tol_m)

    with stage("lookup", timings):
        lookup = build_lookup(flow, chains, config.domain, config.lookup_deg)
        log.info("lookup: %d x %d cells of %.4f°", lookup.width, lookup.height, lookup.cell_deg)

    with stage("write network and lookup", timings):
        write_network(out_dir / "network.bin.gz", network)
        write_lookup(out_dir / "lookup.bin.gz", lookup)

    with stage("basins and shares", timings):
        full = destination_raster(flow.dest, outlets.kind, grid, config.red_max_lat)
        shares = compute_shares(full, grid, area)
        _write_json(out_dir / "basins.geojson", basin_features(full, grid, config.geo_simplify_m))
        del full
        _write_json(
            out_dir / "water.geojson",
            water_features(
                ocean, outlets.dead_polygons, outlets.lake_polygons, config.domain, config.geo_simplify_m
            ),
        )
        _write_json(out_dir / "area.geojson", area_feature(area, config.geo_simplify_m))
        log.info("shares over %.0f km²: %s", shares.area_km2, shares.by_dest)

    with stage("localities", timings):
        localities = clean_localities(inputs.localities, config.domain, config.locality_dedupe_m)
        _write_json(out_dir / "localities.json", localities)

    with stage("validation", timings):
        shipped_network = read_network(out_dir / "network.bin.gz")
        shipped_lookup = read_lookup(out_dir / "lookup.bin.gz")
        failures += [f"network.bin.gz: {p}" for p in check_network(shipped_network)]
        failures += [f"lookup.bin.gz: {p}" for p in check_lookup(shipped_lookup, shipped_network)]
        places = known_destinations(shipped_lookup, shipped_network, inputs.checkpoints)
        for place in places:
            if not place["ok"]:
                failures.append(
                    f"known destination: {place['key']} traces to {place['got']}, "
                    f"expected {place['expected']}"
                )
        known = {"passed": sum(1 for p in places if p["ok"]), "total": len(places), "places": places}
        validation = {
            "schema": SCHEMA,
            "osm_agreement": osm_agreement(
                chains,
                shipped_network,
                grid,
                waterways,
                area,
                config.tolerances_m,
                config.precision_min_km2,
                config.validation_step_m,
            ),
            "known_destinations": known,
            "shares": share_differences(
                shares.by_dest, inputs.reference_shares, inputs.reference_area_km2, shares.area_km2
            ),
            "outlets": {
                key: (int(value) if float(value).is_integer() else round(float(value), 4))
                for key, value in outlets.stats.items()
            },
            "failures": failures,
        }
        _write_json(out_dir / "validation.json", validation, indent=2)

    files: dict[str, dict[str, object]] = {}
    sizes: dict[str, int] = {}
    for name in FILES:
        payload = (out_dir / name).read_bytes()
        sizes[name] = len(payload)
        files[name] = {"bytes": len(payload), "sha256": hashlib.sha256(payload).hexdigest()}
    manifest: dict[str, object] = {
        "schema": SCHEMA,
        "generated_at": generated_at,
        "synthetic": inputs.synthetic,
        "params": {
            **config.params(),
            "grid": {"x0": grid.x0, "y0": grid.y0, "nrows": grid.nrows, "ncols": grid.ncols},
        },
        "crs": {"grid": GRID_CRS, "delivery": DELIVERY_CRS},
        "domain": list(config.domain),
        "destinations": {str(code): key for code, key in DESTINATIONS.items()},
        "shares": shares.to_json(),
        "counts": {
            "segments": network.n_seg,
            "vertices": network.n_vert,
            "named_segments": int((network.name >= 0).sum()),
            "localities": len(localities),
        },
        "sources": [dict(source) for source in inputs.sources],
        "files": files,
    }
    _write_json(out_dir / "manifest.json", manifest, indent=2)
    log.info("files: %s; total %.2f MB", sizes, sum(sizes.values()) / 1e6)
    log.info("timings (s): %s; peak RSS %.0f MB", timings, peak_rss_mb())
    if failures:
        raise PipelineError("; ".join(failures))
    return manifest
