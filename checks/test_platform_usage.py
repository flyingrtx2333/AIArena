import os
import sqlite3
import tempfile
import threading
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from aiarena.matches.database import open_match_database
from aiarena.models.usage import UsageStore, copy_usage
from aiarena.models import router_pricing, usage_audit


class PlatformUsage(unittest.TestCase):
    def test_retired_usage_is_read_only_and_does_not_create_archives(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict(
            os.environ, {"ORBIT_DB": str(Path(folder) / "matches.sqlite3")}, clear=True
        ):
            path = Path(folder) / "sanguo-identity.db"
            with closing(open_match_database(path, call_columns={})) as db, db:
                db.execute("""INSERT INTO calls(match_id,turn,seat,model,created,input_tokens,output_tokens)
                            VALUES(1,2,'A','fixture',1234,12,3)""")
            with closing(UsageStore({})) as store:
                rows = usage_audit.batch(store.sources)["rows"]
                self.assertEqual([(r[0], r[7], r[8]) for r in rows], [("sanguo", 12, 3)])
                with self.assertRaises(sqlite3.OperationalError):
                    store.sources["sanguo"][0].execute("DELETE FROM calls")
            self.assertFalse((Path(folder) / "tiandao.db").exists())

    def test_invalid_retired_archive_does_not_block_the_audit(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict(
            os.environ, {"ORBIT_DB": str(Path(folder) / "matches.sqlite3")}, clear=True
        ):
            (Path(folder) / "tiandao.db").write_bytes(b"unreadable")
            with self.assertLogs(usage_audit.logger, level="WARNING"), closing(UsageStore({})) as store:
                self.assertEqual(usage_audit.batch(store.sources)["rows"], [])

    def test_migrate_restart_page_and_rollback(self):
        with tempfile.TemporaryDirectory() as folder:
            old = Path(folder) / "old.db"
            path = Path(folder) / "usage.sqlite3"
            with (
                patch.dict(os.environ, {"ORBIT_DB": str(old)}, clear=True),
                closing(sqlite3.connect(old, uri=True)) as db,
                patch.object(usage_audit, "PAGE_SIZE", 1),
            ):
                for i in range(3):
                    usage_audit.record_extra(
                        db,
                        threading.Lock(),
                        "strike",
                        "openrouter|unit",
                        {"input_tokens": i},
                        1,
                        False,
                        billing={"cost": i},
                    )
                with db:
                    router_pricing.save(db, 1, "openrouter|unit", {"billing": {"cost": 7}})
                page = usage_audit.batch({"extra": (db, threading.Lock())})
                self.assertEqual(page["next"], "extra:2")
                for _ in range(2):
                    with closing(UsageStore({})) as store:
                        self.assertEqual(usage_audit.batch(store.sources), page)
                        self.assertEqual(
                            store.db.execute("SELECT count(*) FROM router_billing").fetchone()[0], 3
                        )
                        self.assertEqual(usage_audit.batch(store.sources, page["next"])["next"], "extra:1")
                with closing(UsageStore({})) as store:
                    usage_audit.record_extra(store.db, store.lock, "test", "x", {}, 0, True)
                self.assertEqual(db.execute("SELECT count(*) FROM usage_extra").fetchone()[0], 3)
                copy_usage(path, db)
                self.assertEqual(db.execute("SELECT count(*) FROM usage_extra").fetchone()[0], 4)
                with db:
                    db.execute("UPDATE router_billing SET data='{}' WHERE extra=1 AND seq=1")
                    db.execute("DELETE FROM usage_extra WHERE seq=4")
                with self.assertRaisesRegex(ValueError, "冲突"):
                    copy_usage(path, db)
                self.assertEqual(db.execute("SELECT count(*) FROM usage_extra").fetchone()[0], 3)
