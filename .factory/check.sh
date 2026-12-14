#!/usr/bin/env bash
# The gate. Deterministic and offline: tests marked slow or network are excluded.
# Order matters: the pipeline writes the synthetic fixture that the web contract test reads.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"

cd "$root/pipeline"
uv run ruff check .
uv run ruff format --check .
uv run mypy
uv run pytest -q -m "not slow and not network"
uv run hydro3d fixture --out "$root/web/public/fixture"

cd "$root/web"
npm run check
