"""Localities for the search box: cities, towns and villages with Hebrew and English names."""

import logging
from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np

from hydro3d.grid import to_grid_crs
from hydro3d.names import display_names

log = logging.getLogger(__name__)

KINDS = ("city", "town", "village")


@dataclass(frozen=True)
class LocalityRow:
    """One Overture division point. Coordinates are EPSG:4326."""

    primary: str | None
    he: str | None
    en: str | None
    lng: float
    lat: float
    kind: str


def _plain(name: str | None) -> str | None:
    """A name reduced to its letters and digits, so that spellings like באר-שבע and באר שבע match."""
    if name is None:
        return None
    return "".join(ch for ch in name.casefold() if ch.isalnum()) or None


def clean_localities(
    rows: Sequence[LocalityRow], domain: tuple[float, float, float, float], dedupe_m: float
) -> list[dict[str, object]]:
    """`localities.json`: named cities, towns and villages inside the domain, without duplicates.

    Two rows are one place when they lie within `dedupe_m` of each other in EPSG:2039 and share a
    Hebrew or an English name, compared by letters and digits only; the higher kind is kept. Rows
    with no Hebrew and no English name, with another kind, or with coordinates that are not finite
    or outside the domain are dropped and counted in the log.
    """
    west, south, east, north = domain
    kept: list[tuple[int, str, str, float, float, str | None, str | None]] = []
    dropped = {"kind": 0, "unnamed": 0, "outside": 0}
    for row in rows:
        if row.kind not in KINDS:
            dropped["kind"] += 1
            continue
        he, en = display_names(row.primary, row.he, row.en)
        if he is None and en is None:
            dropped["unnamed"] += 1
            continue
        if not (
            np.isfinite(row.lng)
            and np.isfinite(row.lat)
            and west <= row.lng <= east
            and south <= row.lat <= north
        ):
            dropped["outside"] += 1
            continue
        kept.append((KINDS.index(row.kind), he or "", en or "", row.lng, row.lat, he, en))
    kept.sort()
    out: list[dict[str, object]] = []
    seen: dict[tuple[str, str], list[tuple[float, float]]] = {}
    duplicates = 0
    xs, ys = to_grid_crs(np.array([k[3] for k in kept]), np.array([k[4] for k in kept]))
    for (rank, _, _, lng, lat, he, en), x, y in zip(kept, xs.tolist(), ys.tolist(), strict=True):
        keys = [
            (language, plain)
            for language, plain in (("he", _plain(he)), ("en", _plain(en)))
            if plain is not None
        ]
        if any(np.hypot(x - px, y - py) <= dedupe_m for key in keys for px, py in seen.get(key, [])):
            duplicates += 1
            continue
        for key in keys:
            seen.setdefault(key, []).append((x, y))
        out.append({"he": he, "en": en, "lng": round(lng, 5), "lat": round(lat, 5), "kind": KINDS[rank]})
    log.info(
        "localities: %d kept; dropped %d of another kind, %d unnamed, %d outside the domain, %d duplicates",
        len(out),
        dropped["kind"],
        dropped["unnamed"],
        dropped["outside"],
        duplicates,
    )
    return out
