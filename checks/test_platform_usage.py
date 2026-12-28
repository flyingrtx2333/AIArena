import os
import sqlite3
import tempfile
import threading
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from aiarena.models.usage import UsageStore, copy_usage
from aiarena.models import router_pricing, usage_audit


class PlatformUsage(unittest.TestCase):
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
