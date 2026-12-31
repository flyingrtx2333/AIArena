"""Platform-only metering. Public game calls stay in each game's own archive."""

import os
import sqlite3
import threading
from contextlib import closing
from pathlib import Path

from aiarena.models import router_pricing, usage_audit
from aiarena.paths import RETIRED_ARCHIVES, database_path

_FIELDS = "seq,kind,model,created,seconds,failed,input,output,cached,reasoning,total"


def locations():
    legacy = Path(os.environ.get("ORBIT_LEGACY_USAGE_DB") or database_path("starorbit"))
    return legacy, database_path("usage", "usage.sqlite3")


def copy_usage(source, target):
    """Copy from a read-only snapshot. Reject divergent histories instead of renumbering cursors."""
    if not source.is_file():
        return
    target.execute("ATTACH DATABASE ? AS previous", (source.resolve().as_uri() + "?mode=ro",))
    try:
        with target:
            target.execute("BEGIN")
            tables = {
                r[0] for r in target.execute("SELECT name FROM previous.sqlite_master WHERE type='table'")
            }
            if "usage_extra" not in tables:
                return
            usage_audit.initialize_usage_extra(target)
            router_pricing.initialize_router_billing(target)
            if "usage_debug" in tables:
                usage_audit.initialize_debug(target)
            if "usage_room" in tables:
                usage_audit.initialize_room(target)
            for table, fields, where in (
                ("usage_extra", _FIELDS, ""),
                ("usage_room", "seq,match_key", ""),
                ("usage_debug", "seq,event,phase,turn", ""),
                ("router_billing", "extra,seq,data", " WHERE extra=1"),
            ):
                if table not in tables:
                    continue
                prior = f"SELECT {fields} FROM previous.{table}{where}"
                current = f"SELECT {fields} FROM main.{table}{where}"
                target.execute(f"INSERT OR IGNORE INTO main.{table}({fields}) {prior}")
                # Compare every field, including NULLs, receipts and original timestamps.
                if target.execute(f"{prior} EXCEPT {current} LIMIT 1").fetchone():
                    raise ValueError(f"{table} 用量记录冲突，已取消迁移")
    finally:
        target.execute("DETACH DATABASE previous")


class UsageStore:
    def __init__(self, sources):
        legacy, path = locations()
        self.sources = {game: (s.db, s.lock) for game, s in sources.items()}
        self.lock = threading.RLock()
        if str(path) != ":memory:":
            if path.resolve() == legacy.resolve():
                raise ValueError("平台用量库与旧库不能使用同一路径")
            path.parent.mkdir(parents=True, exist_ok=True)
        self.retired = []
        self.db = sqlite3.connect(path, uri=True, check_same_thread=False, timeout=15)
        try:
            self.db.execute("PRAGMA journal_mode=WAL")
            if str(path) != ":memory:":
                copy_usage(legacy, self.db)
            for game, filename in RETIRED_ARCHIVES.items():
                if game in self.sources:
                    continue
                if db := usage_audit.open_retired(game, database_path(game, filename)):
                    self.retired.append(db)
                    self.sources[game] = db, threading.RLock()
        except BaseException:
            self.close()
            raise
        self.sources["extra"] = self.db, self.lock
        self.snapshots = usage_audit.SnapshotCache(self.sources)

    def close(self):
        for db in self.retired:
            db.close()
        self.db.close()


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="停服回退前，将平台用量增量同步到原库")
    parser.add_argument("--restore-legacy", required=True, action="store_true")
    parser.parse_args()
    legacy, path = locations()
    if not path.is_file() or not legacy.is_file() or path.samefile(legacy):
        parser.error("请确认新旧用量库均存在且路径不同")
    with closing(sqlite3.connect(legacy, uri=True)) as db:
        copy_usage(path, db)
