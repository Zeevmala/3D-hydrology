"""Writers and readers of the binary contract return what was written, byte for byte."""

import gzip
import struct
from pathlib import Path

import numpy as np
import pytest
from hypothesis import given
from hypothesis import strategies as st

from hydro3d.formats import (
    FormatError,
    Lookup,
    Network,
    lookup_bytes,
    network_bytes,
    parse_lookup,
    parse_network,
    read_lookup,
    read_network,
    write_lookup,
    write_network,
)

NAME = st.fixed_dictionaries(
    {
        "he": st.none() | st.text(alphabet="אבגדהוזחטיכלמנסעפצקרשת \"'", min_size=1, max_size=12),
        "en": st.none() | st.text(min_size=1, max_size=12),
    }
)


def make_network(seed: int, n_seg: int, names: list[dict[str, str | None]]) -> Network:
    rng = np.random.default_rng(seed)
    counts = rng.integers(2, 6, size=n_seg)
    vert_start = np.concatenate([[0], np.cumsum(counts)]).astype(np.uint32)
    n_vert = int(vert_start[-1])
    return Network(
        vert_start=vert_start,
        next=rng.integers(-1, max(n_seg, 1), size=n_seg).astype(np.int32),
        name=rng.integers(-1, max(len(names), 1), size=n_seg).astype(np.int32)
        if names
        else np.full(n_seg, -1, np.int32),
        uparea_km2=rng.random(n_seg).astype(np.float32) * 1e4,
        length_km=rng.random(n_seg).astype(np.float32),
        outlet_km=rng.random(n_seg).astype(np.float32) * 400,
        dest=rng.integers(1, 6, size=n_seg).astype(np.uint8),
        strahler=rng.integers(1, 9, size=n_seg).astype(np.uint8),
        verts=rng.integers(2_900_000, 3_700_000, size=(n_vert, 2)).astype(np.int32),
        names=names,
    )


def make_lookup(seed: int, height: int, width: int) -> Lookup:
    rng = np.random.default_rng(seed)
    shape = (height, width)
    return Lookup(
        lng0=34.0,
        lat0=33.7,
        cell_deg=0.0025,
        seg=rng.integers(-2, 1000, size=shape).astype(np.int32),
        join=rng.integers(0, 65536, size=shape).astype(np.uint16),
        dist=rng.integers(0, 65536, size=shape).astype(np.uint16),
        dest=rng.integers(0, 6, size=shape).astype(np.uint8),
    )


def same_network(a: Network, b: Network) -> bool:
    return (
        all(
            np.array_equal(getattr(a, f), getattr(b, f)) and getattr(a, f).dtype == getattr(b, f).dtype
            for f in (
                "vert_start",
                "next",
                "name",
                "uparea_km2",
                "length_km",
                "outlet_km",
                "dest",
                "strahler",
                "verts",
            )
        )
        and a.names == b.names
    )


@given(seed=st.integers(0, 10_000), n_seg=st.integers(0, 40), names=st.lists(NAME, max_size=5))
def test_network_round_trip(seed: int, n_seg: int, names: list[dict[str, str | None]]) -> None:
    """Domain: 0..40 segments of 2..5 vertices, any field values, Hebrew and arbitrary Unicode names."""
    network = make_network(seed, n_seg, names)
    data = network_bytes(network)
    assert same_network(parse_network(data), network)
    assert network_bytes(parse_network(data)) == data


@given(seed=st.integers(0, 10_000), height=st.integers(1, 30), width=st.integers(1, 30))
def test_lookup_round_trip(seed: int, height: int, width: int) -> None:
    """Domain: lookups of 1..30 by 1..30 cells with any field values, including odd cell counts."""
    lookup = make_lookup(seed, height, width)
    data = lookup_bytes(lookup)
    back = parse_lookup(data)
    assert (back.lng0, back.lat0, back.cell_deg) == (lookup.lng0, lookup.lat0, lookup.cell_deg)
    for field in ("seg", "join", "dist", "dest"):
        assert np.array_equal(getattr(back, field), getattr(lookup, field))
        assert getattr(back, field).dtype == getattr(lookup, field).dtype
    assert lookup_bytes(back) == data


def test_network_layout_matches_the_contract() -> None:
    network = make_network(1, 3, [{"he": "נחל", "en": None}])
    data = network_bytes(network)
    n_vert = network.n_vert
    assert data[:4] == b"HYN1"
    assert struct.unpack_from("<III", data, 4) == (3, n_vert, len('[{"he":"נחל","en":null}]'.encode()))
    assert struct.unpack_from("<4I", data, 16) == tuple(network.vert_start.tolist())
    at = 16 + 4 * 4
    assert struct.unpack_from("<3i", data, at) == tuple(network.next.tolist())
    at += 3 * 4 * 5
    assert data[at : at + 3] == network.dest.tobytes() and data[at + 3] == 0
    assert data[at + 4 : at + 7] == network.strahler.tobytes() and data[at + 7] == 0
    at += 8
    assert struct.unpack_from("<2i", data, at) == tuple(network.verts[0].tolist())
    at += 8 * n_vert
    assert data[at:].decode("utf-8") == '[{"he":"נחל","en":null}]'


def test_lookup_layout_matches_the_contract() -> None:
    lookup = make_lookup(2, 3, 5)
    data = lookup_bytes(lookup)
    assert data[:4] == b"HYL1"
    assert struct.unpack_from("<III", data, 4) == (5, 3, 0)
    assert struct.unpack_from("<ddd", data, 16) == (34.0, 33.7, 0.0025)
    assert struct.unpack_from("<15i", data, 40) == tuple(lookup.seg.ravel().tolist())
    assert struct.unpack_from("<15H", data, 100) == tuple(lookup.join.ravel().tolist())
    assert struct.unpack_from("<15H", data, 132) == tuple(lookup.dist.ravel().tolist())
    assert data[164:179] == lookup.dest.tobytes()
    assert len(data) == 180


def test_files_are_gzip_and_deterministic(tmp_path: Path) -> None:
    network, lookup = make_network(5, 20, [{"he": "ירדן", "en": "Jordan"}]), make_lookup(5, 7, 9)
    for name in ("a", "b"):
        write_network(tmp_path / f"{name}.net.gz", network)
        write_lookup(tmp_path / f"{name}.lookup.gz", lookup)
    assert (tmp_path / "a.net.gz").read_bytes() == (tmp_path / "b.net.gz").read_bytes()
    assert (tmp_path / "a.lookup.gz").read_bytes() == (tmp_path / "b.lookup.gz").read_bytes()
    assert gzip.decompress((tmp_path / "a.net.gz").read_bytes()) == network_bytes(network)
    assert same_network(read_network(tmp_path / "a.net.gz"), network)
    assert np.array_equal(read_lookup(tmp_path / "a.lookup.gz").seg, lookup.seg)


def test_readers_reject_files_outside_the_contract() -> None:
    data = network_bytes(make_network(1, 3, []))
    with pytest.raises(FormatError):
        parse_network(b"XXXX" + data[4:])
    with pytest.raises(FormatError):
        parse_network(data[:-1])
    with pytest.raises(FormatError):
        parse_network(data + b"\0")
    with pytest.raises(FormatError):
        parse_lookup(b"HYN1" + lookup_bytes(make_lookup(1, 2, 2))[4:])
    with pytest.raises(FormatError):
        parse_lookup(lookup_bytes(make_lookup(1, 2, 2))[:-4])
