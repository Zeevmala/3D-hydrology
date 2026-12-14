"""The binary files of the data contract: their in-memory form, writers and readers.

Layouts are in docs/designs/3d-hydrology.md, "Data contract". Files are gzip streams of
little-endian data with every array 4-byte aligned. Writers are deterministic: same input, same bytes.
"""

import gzip
import io
import json
import struct
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from numpy.typing import NDArray

NETWORK_MAGIC = b"HYN1"
LOOKUP_MAGIC = b"HYL1"
VERTEX_SCALE = 1e5
DIST_UNIT_KM = 0.1
DIST_MAX = 65535

Name = dict[str, str | None]


class FormatError(ValueError):
    """A file does not follow the data contract."""


@dataclass
class Network:
    """`network.bin.gz`. Vertices are EPSG:4326 (lng, lat) times 1e5, upstream to downstream."""

    vert_start: NDArray[np.uint32]
    next: NDArray[np.int32]
    name: NDArray[np.int32]
    uparea_km2: NDArray[np.float32]
    length_km: NDArray[np.float32]
    outlet_km: NDArray[np.float32]
    dest: NDArray[np.uint8]
    strahler: NDArray[np.uint8]
    verts: NDArray[np.int32]
    names: list[Name]

    @property
    def n_seg(self) -> int:
        return int(self.next.size)

    @property
    def n_vert(self) -> int:
        return int(self.verts.shape[0])


@dataclass
class Lookup:
    """`lookup.bin.gz`. Rows run north to south; arrays are (height, width)."""

    lng0: float
    lat0: float
    cell_deg: float
    seg: NDArray[np.int32]
    join: NDArray[np.uint16]
    dist: NDArray[np.uint16]
    dest: NDArray[np.uint8]

    @property
    def height(self) -> int:
        return int(self.seg.shape[0])

    @property
    def width(self) -> int:
        return int(self.seg.shape[1])


def _pad(buffer: io.BytesIO) -> None:
    buffer.write(b"\0" * (-buffer.tell() % 4))


def _put(buffer: io.BytesIO, array: NDArray[np.generic], dtype: str) -> None:
    buffer.write(np.ascontiguousarray(array, dtype=np.dtype(dtype)).tobytes())
    _pad(buffer)


def _gzip(path: Path, payload: bytes) -> None:
    # mtime=0 and an empty name keep the gzip header free of anything that varies between runs.
    with (
        path.open("wb") as raw,
        gzip.GzipFile(filename="", mode="wb", compresslevel=9, fileobj=raw, mtime=0) as out,
    ):
        out.write(payload)


def network_bytes(network: Network) -> bytes:
    """The uncompressed bytes of `network.bin.gz`."""
    n_seg, n_vert = network.n_seg, network.n_vert
    if network.vert_start.size != n_seg + 1 or network.verts.shape != (n_vert, 2):
        raise FormatError("vert_start or verts has the wrong shape")
    for field in ("name", "uparea_km2", "length_km", "outlet_km", "dest", "strahler"):
        if getattr(network, field).size != n_seg:
            raise FormatError(f"{field} has {getattr(network, field).size} entries for {n_seg} segments")
    names = json.dumps(network.names, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    buffer = io.BytesIO()
    buffer.write(NETWORK_MAGIC)
    buffer.write(struct.pack("<III", n_seg, n_vert, len(names)))
    _put(buffer, network.vert_start, "<u4")
    _put(buffer, network.next, "<i4")
    _put(buffer, network.name, "<i4")
    _put(buffer, network.uparea_km2, "<f4")
    _put(buffer, network.length_km, "<f4")
    _put(buffer, network.outlet_km, "<f4")
    _put(buffer, network.dest, "u1")
    _put(buffer, network.strahler, "u1")
    _put(buffer, network.verts, "<i4")
    buffer.write(names)
    return buffer.getvalue()


def write_network(path: Path, network: Network) -> None:
    """Write `network.bin.gz`."""
    _gzip(path, network_bytes(network))


class _Cursor:
    def __init__(self, data: bytes) -> None:
        self.data = data
        self.at = 0

    def take(self, dtype: str, count: int) -> NDArray[np.generic]:
        kind = np.dtype(dtype)
        end = self.at + kind.itemsize * count
        if end > len(self.data):
            raise FormatError(f"file ends at byte {len(self.data)}, array needs byte {end}")
        out = np.frombuffer(self.data, dtype=kind, count=count, offset=self.at).copy()
        self.at = end + (-end % 4)
        return out


def parse_network(data: bytes) -> Network:
    """Decode the uncompressed bytes of `network.bin.gz`."""
    if data[:4] != NETWORK_MAGIC:
        raise FormatError(f"bad network magic {data[:4]!r}")
    n_seg, n_vert, names_bytes = struct.unpack_from("<III", data, 4)
    cursor = _Cursor(data)
    cursor.at = 16
    vert_start = cursor.take("<u4", n_seg + 1).astype(np.uint32)
    nxt = cursor.take("<i4", n_seg).astype(np.int32)
    name = cursor.take("<i4", n_seg).astype(np.int32)
    uparea = cursor.take("<f4", n_seg).astype(np.float32)
    length = cursor.take("<f4", n_seg).astype(np.float32)
    outlet = cursor.take("<f4", n_seg).astype(np.float32)
    dest = cursor.take("u1", n_seg).astype(np.uint8)
    strahler = cursor.take("u1", n_seg).astype(np.uint8)
    verts = cursor.take("<i4", 2 * n_vert).astype(np.int32).reshape(n_vert, 2)
    end = cursor.at + names_bytes
    if end != len(data):
        raise FormatError(f"names block ends at byte {end}, file has {len(data)}")
    names = json.loads(data[cursor.at : end].decode("utf-8"))
    if not isinstance(names, list):
        raise FormatError("names block is not a JSON array")
    return Network(vert_start, nxt, name, uparea, length, outlet, dest, strahler, verts, names)


def read_network(path: Path) -> Network:
    """Read `network.bin.gz`."""
    with gzip.open(path, "rb") as handle:
        return parse_network(handle.read())


def lookup_bytes(lookup: Lookup) -> bytes:
    """The uncompressed bytes of `lookup.bin.gz`."""
    shape = lookup.seg.shape
    for field in ("join", "dist", "dest"):
        if getattr(lookup, field).shape != shape:
            raise FormatError(f"{field} has shape {getattr(lookup, field).shape}, seg has {shape}")
    buffer = io.BytesIO()
    buffer.write(LOOKUP_MAGIC)
    buffer.write(struct.pack("<III", lookup.width, lookup.height, 0))
    buffer.write(struct.pack("<ddd", lookup.lng0, lookup.lat0, lookup.cell_deg))
    _put(buffer, lookup.seg, "<i4")
    _put(buffer, lookup.join, "<u2")
    _put(buffer, lookup.dist, "<u2")
    _put(buffer, lookup.dest, "u1")
    return buffer.getvalue()


def write_lookup(path: Path, lookup: Lookup) -> None:
    """Write `lookup.bin.gz`."""
    _gzip(path, lookup_bytes(lookup))


def parse_lookup(data: bytes) -> Lookup:
    """Decode the uncompressed bytes of `lookup.bin.gz`."""
    if data[:4] != LOOKUP_MAGIC:
        raise FormatError(f"bad lookup magic {data[:4]!r}")
    width, height, reserved = struct.unpack_from("<III", data, 4)
    if reserved != 0:
        raise FormatError(f"reserved field is {reserved}, expected 0")
    lng0, lat0, cell_deg = struct.unpack_from("<ddd", data, 16)
    cursor = _Cursor(data)
    cursor.at = 40
    count = width * height
    seg = cursor.take("<i4", count).astype(np.int32).reshape(height, width)
    join = cursor.take("<u2", count).astype(np.uint16).reshape(height, width)
    dist = cursor.take("<u2", count).astype(np.uint16).reshape(height, width)
    dest = cursor.take("u1", count).astype(np.uint8).reshape(height, width)
    if cursor.at != len(data):
        raise FormatError(f"lookup ends at byte {cursor.at}, file has {len(data)}")
    return Lookup(lng0, lat0, cell_deg, seg, join, dist, dest)


def read_lookup(path: Path) -> Lookup:
    """Read `lookup.bin.gz`."""
    with gzip.open(path, "rb") as handle:
        return parse_lookup(handle.read())
