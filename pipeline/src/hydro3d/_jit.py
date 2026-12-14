"""Typed wrapper around numba.njit so that compiled functions keep their signatures under mypy."""

from collections.abc import Callable
from typing import Any, cast

import numba


def jit[F: Callable[..., Any]](fn: F) -> F:
    """Compile `fn` in nopython mode with an on-disk cache."""
    return cast(F, numba.njit(cache=True, nogil=True)(fn))
