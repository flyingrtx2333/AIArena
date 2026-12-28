"""Filesystem defaults shared by the server, games and offline commands."""

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
RUNS = ROOT / "runs"
MODEL_PATH = Path(os.environ.get("ORBIT_MODEL_PATH", ROOT / "model"))


def database_path(game, filename=None):
    """An explicit game override takes precedence over the shared storage location."""
    main = os.getenv("ORBIT_DB")
    if game == "starorbit":
        return Path(main) if main else RUNS / "matches.sqlite3"
    override = os.getenv(f"ORBIT_{game.upper()}_DB")
    if override:
        return Path(override)
    if main == ":memory:":
        return Path(main)
    return (Path(main).parent if main else RUNS) / (filename or f"{game}.db")
