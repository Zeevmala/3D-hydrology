"""The `hydro3d` command: `build` from real data, `fixture` from synthetic terrain."""

import argparse
import logging
import sys
from collections.abc import Sequence
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path

from hydro3d.config import Config
from hydro3d.pipeline import PipelineError, run

log = logging.getLogger("hydro3d")


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="hydro3d", description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    build = commands.add_parser("build", help="everything, from the network; inputs are cached")
    build.add_argument("--out", type=Path, required=True, help="directory to write the data files to")
    build.add_argument("--cache", type=Path, default=Path(".cache"), help="download and intermediate cache")
    defaults = Config()
    build.add_argument("--cell-m", type=float, default=defaults.cell_m)
    build.add_argument("--stream-km2", type=float, default=defaults.stream_km2)
    build.add_argument("--simplify-m", type=float, default=defaults.simplify_m)
    build.add_argument("--lookup-deg", type=float, default=defaults.lookup_deg)
    fixture = commands.add_parser("fixture", help="small synthetic dataset, offline, deterministic")
    fixture.add_argument("--out", type=Path, required=True, help="directory to write the data files to")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    """Run a command; return 0 on success and 1 when a check on the output fails."""
    args = _parser().parse_args(argv)
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
        datefmt="%H:%M:%S",
        stream=sys.stderr,
    )
    try:
        if args.command == "fixture":
            from hydro3d.fixture import FIXTURE_CONFIG, GENERATED_AT, fixture_inputs

            run(fixture_inputs(), FIXTURE_CONFIG, args.out, GENERATED_AT)
        else:
            from hydro3d.sources import real_inputs

            config = replace(
                Config(),
                cell_m=args.cell_m,
                stream_km2=args.stream_km2,
                simplify_m=args.simplify_m,
                lookup_deg=args.lookup_deg,
            )
            generated_at = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
            run(real_inputs(config, args.cache), config, args.out, generated_at)
    except PipelineError as error:
        log.error("output failed its checks: %s", error)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
