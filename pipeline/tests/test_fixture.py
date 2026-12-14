"""The fixture goes through the build's code path and is the same on every run."""

import json
import time
from dataclasses import replace
from pathlib import Path

import numpy as np
import pytest

from hydro3d.cli import main
from hydro3d.config import DEST_DEAD, DEST_MED, DESTINATIONS, Config
from hydro3d.fixture import FIXTURE_CONFIG, GENERATED_AT, fixture_inputs
from hydro3d.formats import read_lookup, read_network
from hydro3d.pipeline import FILES, PipelineError, run
from hydro3d.validate import check_lookup, check_network


@pytest.fixture(scope="module")
def written(tmp_path_factory: pytest.TempPathFactory) -> Path:
    out = tmp_path_factory.mktemp("fixture")
    assert main(["fixture", "--out", str(out)]) == 0
    return out


def test_every_file_of_the_contract_is_written(written: Path) -> None:
    assert sorted(p.name for p in written.iterdir()) == sorted([*FILES, "manifest.json"])
    manifest = json.loads((written / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["schema"] == 1 and manifest["synthetic"] is True
    assert manifest["generated_at"] == GENERATED_AT
    assert manifest["crs"] == {"grid": "EPSG:2039", "delivery": "EPSG:4326"}
    assert manifest["domain"] == list(FIXTURE_CONFIG.domain)
    assert manifest["destinations"] == {str(k): v for k, v in DESTINATIONS.items()}
    assert set(manifest["files"]) == set(FILES)
    for name, entry in manifest["files"].items():
        assert entry["bytes"] == (written / name).stat().st_size
    for source in manifest["sources"]:
        assert {"id", "name", "url", "licence", "attribution", "fetched_at"} <= set(source)
        assert "version" in source or "sha256" in source
    assert abs(sum(manifest["shares"]["by_dest"].values()) - 1.0) < 1e-5
    assert manifest["params"]["cell_m"] == FIXTURE_CONFIG.cell_m


def test_the_fixture_sits_inside_the_real_domain() -> None:
    west, south, east, north = FIXTURE_CONFIG.domain
    real = Config().domain
    assert real[0] < west < east < real[2] and real[1] < south < north < real[3]


def test_network_and_lookup_hold_the_contract(written: Path) -> None:
    network = read_network(written / "network.bin.gz")
    lookup = read_lookup(written / "lookup.bin.gz")
    assert check_network(network) == []
    assert check_lookup(lookup, network) == []
    assert 200 <= network.n_seg <= 900
    assert len(set(network.dest.tolist())) >= 3
    assert {DEST_MED, DEST_DEAD} <= set(network.dest.tolist())
    assert len({int(d) for d in np.unique(lookup.dest) if d > 0}) >= 3
    named = [network.names[i] for i in np.unique(network.name[network.name >= 0])]
    assert len(named) >= 4
    assert any(n["he"] and n["en"] for n in named)
    assert any(n["he"] and not n["en"] for n in named) and any(n["en"] and not n["he"] for n in named)
    manifest = json.loads((written / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["counts"] == {
        "segments": network.n_seg,
        "vertices": network.n_vert,
        "named_segments": int((network.name >= 0).sum()),
        "localities": 7,
    }


def test_geojson_and_localities(written: Path) -> None:
    basins = json.loads((written / "basins.geojson").read_text(encoding="utf-8"))
    assert len(basins["features"]) >= 3
    assert all(
        f["geometry"]["type"] == "MultiPolygon" and f["properties"]["dest"] in DESTINATIONS
        for f in basins["features"]
    )
    water = json.loads((written / "water.geojson").read_text(encoding="utf-8"))
    assert [f["properties"]["kind"] for f in water["features"]] == ["sea", "dead", "lake"]
    # The dry playa of the fixture is mapped as water but is not shipped as a lake.
    assert len(water["features"][2]["geometry"]["coordinates"]) == 1
    area = json.loads((written / "area.geojson").read_text(encoding="utf-8"))
    assert len(area["features"]) == 1
    localities = json.loads((written / "localities.json").read_text(encoding="utf-8"))
    assert len(localities) == 7
    assert all(set(p) == {"he", "en", "lng", "lat", "kind"} for p in localities)
    assert all(p["kind"] in ("city", "town", "village") for p in localities)
    west, south, east, north = FIXTURE_CONFIG.domain
    assert all(west <= p["lng"] <= east and south <= p["lat"] <= north for p in localities)


def test_validation_report(written: Path) -> None:
    report = json.loads((written / "validation.json").read_text(encoding="utf-8"))
    assert report["failures"] == []
    assert report["known_destinations"]["passed"] == report["known_destinations"]["total"] == 5
    assert report["osm_agreement"]["tolerances_m"] == [100.0, 150.0, 300.0]
    assert report["osm_agreement"]["recall"]["all"]["within"]["300"] > 0.9
    assert report["shares"]["reference"] is None
    assert report["outlets"]["sea_grown_cells"] > 0 and report["outlets"]["dead_grown_cells"] > 0


def test_repeated_runs_are_byte_identical_and_fast(written: Path, tmp_path: Path) -> None:
    started = time.perf_counter()
    assert main(["fixture", "--out", str(tmp_path)]) == 0
    elapsed = time.perf_counter() - started
    for name in [*FILES, "manifest.json"]:
        assert (tmp_path / name).read_bytes() == (written / name).read_bytes(), name
    assert elapsed < 5.0


def test_only_generated_at_changes_with_the_timestamp(written: Path, tmp_path: Path) -> None:
    run(fixture_inputs(), FIXTURE_CONFIG, tmp_path, "2030-05-05T05:05:05Z")
    for name in FILES:
        assert (tmp_path / name).read_bytes() == (written / name).read_bytes(), name
    ours = json.loads((tmp_path / "manifest.json").read_text(encoding="utf-8"))
    theirs = json.loads((written / "manifest.json").read_text(encoding="utf-8"))
    assert ours.pop("generated_at") == "2030-05-05T05:05:05Z" and theirs.pop("generated_at") == GENERATED_AT
    assert ours == theirs


def test_a_missed_known_destination_fails_the_run(tmp_path: Path) -> None:
    inputs = fixture_inputs()
    wrong = replace(inputs.checkpoints[0], dest=DEST_DEAD)
    inputs.checkpoints = (wrong, *inputs.checkpoints[1:])
    with pytest.raises(PipelineError, match="known destination: west traces to med, expected dead"):
        run(inputs, FIXTURE_CONFIG, tmp_path, GENERATED_AT)
    report = json.loads((tmp_path / "validation.json").read_text(encoding="utf-8"))
    assert report["known_destinations"]["passed"] == 4 and len(report["failures"]) == 1


def test_a_wrong_outlet_kind_fails_the_run(tmp_path: Path) -> None:
    inputs = fixture_inputs()
    # The sink's polygon is lost: its floor is low ground with no mask.
    inputs.water, inputs.water_intermittent = [inputs.water[1]], [False]
    with pytest.raises(Exception, match="Dead Sea mask covers"):
        run(inputs, FIXTURE_CONFIG, tmp_path, GENERATED_AT)


def test_an_empty_network_still_writes_a_valid_dataset(tmp_path: Path) -> None:
    config = replace(FIXTURE_CONFIG, stream_km2=1e6)
    inputs = fixture_inputs()
    inputs.checkpoints = ()
    manifest = run(inputs, config, tmp_path, GENERATED_AT)
    assert manifest["counts"] == {"segments": 0, "vertices": 0, "named_segments": 0, "localities": 7}
    network = read_network(tmp_path / "network.bin.gz")
    lookup = read_lookup(tmp_path / "lookup.bin.gz")
    assert network.n_seg == 0 and (lookup.seg < 0).all() and (lookup.seg == -2).any()
    assert check_lookup(lookup, network) == []
