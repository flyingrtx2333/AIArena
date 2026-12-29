"""Live rule changes never rewrite credits, held games, or historical prices."""
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from aiarena.billing import budget, wallet


class CreditRules(unittest.TestCase):
    def setUp(self):
        self.path = Path(self.enterContext(tempfile.TemporaryDirectory())) / "ledger.db"
        self.enterContext(patch.dict("os.environ", ARENA_DAILY_GIFT_LIMIT="30000"))
        self.db = self.connect()
        self.initial = wallet.rules(self.db)

    def connect(self):
        db = sqlite3.connect(self.path)
        self.addCleanup(db.close)
        wallet.initialize(db)
        return db

    def edit(self, **changes):
        with self.db:
            return wallet.set_rules(self.db, {**wallet.rules(self.db), **changes}, 123)

    def test_new_claim_weekly_target_and_persistence(self):
        self.assertEqual(self.initial, dict(version=0, welcome=100, weekly=150, giftLimit=30000, packFen=3000, basicRate=200, proRate=200))
        with self.db:
            old = wallet.read(self.db, "original", "claim")
        current = self.edit(welcome=65, weekly=80, giftLimit=900, packFen=3900)
        self.assertEqual(current, wallet.rules(self.connect()))
        self.assertEqual(wallet.read(self.db, "original", "claim")["balance"], 100)
        self.assertEqual(wallet.balance(self.db, "new")["reward"], 65)
        self.assertEqual(wallet.read(self.db, "new", "claim")["balance"], 65)
        self.edit(weekly=75)
        with patch("time.time", return_value=old["nextWeek"]):
            after = wallet.read(self.db, "new", "claim")
            self.assertEqual((after["balance"], after["entries"][0]["amount"]), (75, 10))
            self.assertEqual(wallet.read(self.db, "original", "claim")["balance"], 100)
        self.assertEqual(wallet.rules(self.db)["giftLimit"], 900)
        self.assertEqual(budget.overview(self.db, 123)["limitFen"], 5000)

    def test_invalid_values_do_not_apply_or_overwrite(self):
        for key, values in (("welcome", (-1, True, None, 1.1, "12", 1000000)),
                            ("weekly", (-1, False, 1000000)), ("giftLimit", (-1, 100000000)),
                            ("packFen", (0, -1, 0.5, 100000000)), ("basicRate", (0, -1, 0.1, False, 10001)), ("proRate", (0, "2", None)), ("version", (True, None, -1, 2**64))):
            for value in values:
                with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                    self.edit(**{key: value})
        self.assertEqual(wallet.rules(self.db), self.initial)
        saved = self.edit(welcome=0, weekly=0)
        with self.assertRaisesRegex(ValueError, "刷新"):
            self.edit(version=0, welcome=999)
        self.assertEqual(wallet.rules(self.db), saved)
        self.assertEqual(wallet.read(self.db, "new", "claim")["entries"], [])
        self.edit(welcome=10)
        result = wallet.read(self.db, "new", "claim")
        self.assertEqual(result["balance"], 10)
        self.assertEqual(wallet.balance(self.db, "new", result["nextWeek"])["reward"], 0)

    def test_usage_cap_and_price_are_checked_at_start(self):
        route = "tencent|hy4-flash"
        seat = "xiaoyu@" + route
        bindings = {"xiaoyu": {"route": route, "open": True}}
        room = dict(id="test", game="mafia", phase="lobby", matchTag="match",
                    creator="one", manager="player:one", models={"B": seat})
        wallet.read(self.db, "one", "claim")
        now = 1900000000
        with (patch.dict("aiarena.billing.pricing.MODELS", {route: "test"}),
              patch("aiarena.models.catalog.public_cast", return_value=bindings)):
            self.edit(giftLimit=0)
            with self.assertRaisesRegex(ValueError, "额度"):
                wallet.reserve(self.db, room, [seat], wallet.rules(self.db)["version"], now)
            self.edit(giftLimit=20, packFen=4500, basicRate=300)
            wallet.reserve(self.db, room, [seat], wallet.rules(self.db)["version"], now)
        room["charge"] = "metered"
        self.edit(giftLimit=40, packFen=1800, basicRate=400)
        wallet.meter(self.db, room, route, dict(input=0, output=50000))
        report = wallet.summary(self.db, days=0)
        self.assertEqual((report["limit"], report["packFen"]), (40, 1800))
        self.assertEqual(report["matches"][0]["points"], 20)
        self.assertAlmostEqual(report["matches"][0]["face"], .30)
