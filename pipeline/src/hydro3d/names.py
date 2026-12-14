"""Names for segments, from OSM waterway lines (through Overture).

A segment takes the name that covers the largest share of its length within `tol_m`, if that share
is at least `min_share`. Overture rows are pieces of OSM ways, so cover is summed per name, not per row.
"""

import logging
import re
from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np
import shapely
from numpy.typing import NDArray
from shapely.geometry.base import BaseGeometry

from hydro3d.formats import Name
from hydro3d.geometry import clean_lines, geoms_to_grid_crs
from hydro3d.grid import Grid
from hydro3d.network import Chains

log = logging.getLogger(__name__)

_HEBREW = re.compile(r"[֐-׿]")


@dataclass
class Waterways:
    """OSM waterway lines in EPSG:2039. All arrays have one entry per line."""

    geometry: NDArray[np.object_]
    he: NDArray[np.object_]
    en: NDArray[np.object_]
    klass: NDArray[np.object_]
    named: NDArray[np.bool_]

    @property
    def size(self) -> int:
        return int(self.geometry.size)


def _text(value: object) -> str | None:
    if isinstance(value, str) and value.strip():
        return value.strip()
    return None


def display_names(primary: object, he: object, en: object) -> tuple[str | None, str | None]:
    """(he, en) as shipped: Hebrew from the Hebrew name, else from a primary name in Hebrew letters;
    English from the English name only."""
    hebrew = _text(he)
    main = _text(primary)
    if hebrew is None and main is not None and _HEBREW.search(main):
        hebrew = main
    return hebrew, _text(en)


def clean_waterways(
    geometries: Sequence[BaseGeometry | None],
    primary: Sequence[object],
    he: Sequence[object],
    en: Sequence[object],
    klass: Sequence[object],
) -> Waterways:
    """Waterway rows in EPSG:4326 to `Waterways` in EPSG:2039.

    Rows without geometry, with empty geometry or with geometry that is not linear are dropped and
    counted in the log; invalid lines are repaired first.
    """
    cleaned, _ = clean_lines(geometries, "waterways")
    keep = [i for i, geometry in enumerate(cleaned) if geometry is not None]
    lines = geoms_to_grid_crs([cleaned[i] for i in keep])
    shown = [display_names(primary[i], he[i], en[i]) for i in keep]
    return Waterways(
        geometry=np.array(lines, dtype=object) if lines else np.empty(0, dtype=object),
        he=np.array([s[0] for s in shown], dtype=object),
        en=np.array([s[1] for s in shown], dtype=object),
        klass=np.array([str(klass[i]) for i in keep], dtype=object),
        named=np.array(
            [_text(primary[i]) is not None or s != (None, None) for i, s in zip(keep, shown, strict=True)],
            dtype=np.bool_,
        ),
    )


def assign_names(
    chains: Chains, grid: Grid, waterways: Waterways, tol_m: float, min_share: float = 0.5
) -> tuple[list[Name], NDArray[np.int32]]:
    """The names block and each segment's index into it (-1 for none).

    Length is measured on the D8 chain in EPSG:2039: every step between two cell centres counts
    with its own length and is tested at its midpoint.
    """
    n_seg = chains.n_seg
    index = np.full(n_seg, -1, dtype=np.int32)
    has_name = np.array(
        [h is not None or e is not None for h, e in zip(waterways.he, waterways.en, strict=True)],
        dtype=np.bool_,
    )
    if n_seg == 0 or not has_name.any():
        return [], index
    keys = sorted(
        {(h, e) for h, e in zip(waterways.he[has_name], waterways.en[has_name], strict=True)},
        key=lambda k: (k[0] or "", k[1] or ""),
    )
    key_id = {key: i for i, key in enumerate(keys)}
    line_name = np.array(
        [key_id[(h, e)] for h, e in zip(waterways.he[has_name], waterways.en[has_name], strict=True)],
        dtype=np.int64,
    )

    x, y = grid.centres(chains.cells)
    owner = np.repeat(np.arange(n_seg), np.diff(chains.cell_start))
    same = owner[1:] == owner[:-1]
    mid_x = ((x[1:] + x[:-1]) / 2.0)[same]
    mid_y = ((y[1:] + y[:-1]) / 2.0)[same]
    step = np.hypot(x[1:] - x[:-1], y[1:] - y[:-1])[same]
    step_seg = owner[1:][same]
    seg_length = np.bincount(step_seg, weights=step, minlength=n_seg)

    tree = shapely.STRtree(waterways.geometry[has_name])
    point_idx, line_idx = tree.query(shapely.points(mid_x, mid_y), predicate="dwithin", distance=tol_m)
    if point_idx.size == 0:
        return [], index
    n_names = len(keys)
    # A step near several pieces of the same named way counts once for that name.
    pairs = np.unique(point_idx.astype(np.int64) * n_names + line_name[line_idx])
    pair_point, pair_name = np.divmod(pairs, n_names)
    combo, inverse = np.unique(step_seg[pair_point] * n_names + pair_name, return_inverse=True)
    covered = np.bincount(inverse, weights=step[pair_point])
    combo_seg, combo_name = np.divmod(combo, n_names)
    share = covered / seg_length[combo_seg]
    best = np.lexsort((combo_name, -share, combo_seg))
    first = best[np.concatenate([[True], combo_seg[best][1:] != combo_seg[best][:-1]])]
    first = first[share[first] >= min_share]

    used = np.unique(combo_name[first])
    remap = np.full(n_names, -1, dtype=np.int32)
    remap[used] = np.arange(used.size, dtype=np.int32)
    index[combo_seg[first]] = remap[combo_name[first]]
    names: list[Name] = [{"he": keys[k][0], "en": keys[k][1]} for k in used]
    log.info(
        "names: %d of %d segments named from %d distinct names", int((index >= 0).sum()), n_seg, len(names)
    )
    return names, index
