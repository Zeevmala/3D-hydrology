#!/usr/bin/env bash
# Runs once before the agent starts. Install what the gate needs; nothing else.
# Mirrors .github/workflows/ci.yml: uv for the pipeline, npm ci for the web app.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"

if ! command -v uv >/dev/null 2>&1; then
  python -m pip install --quiet uv
fi
cd "$root/pipeline"
uv sync --frozen

cd "$root/web"
npm ci
