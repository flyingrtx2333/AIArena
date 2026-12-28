"""Account isolation, stale device protection and persistence for private formations."""

import tempfile
import unittest
from pathlib import Path

from aiarena.identity.members import Members
from games.junqi import deployment, saved_formations


class SavedFormations(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.base = Path(directory.name) / "member"
        self.store = Members(self.base)
        self.addCleanup(self.store.db.close)
        with self.store.db:
            self.store.db.execute(
                "INSERT INTO players VALUES(?,?,?,?,?,?,?)",
                ("one", "one@example.org", "one", "cat", b"", b"", 1),
            )
        self.ref = self.call("list")["ref"]

    def call(self, action, actor="one", **fields):
        return saved_formations.handle(self.store, actor, {"action": action, **fields})

    def test_private_across_sessions_and_removed_with_account(self):
        self.assertEqual(self.call("list", None), {"ref": None})
        self.assertRaises(ValueError, self.call, "save", None, ref=self.ref)
        for name in ("1", "2"):
            self.call("save", ref=self.ref, name=name, pieces=deployment.parse(name))
        self.assertEqual(self.call("list", "owner")["items"], [])
        self.assertEqual(self.call("list", "two")["items"], [])
        second = Members(self.base)
        self.addCleanup(second.db.close)
        items = saved_formations.handle(second, "one", {"action": "list"})["items"]
        self.assertEqual([i["name"] for i in items], ["2", "1"])
        for action in ("load", "delete", "save"):
            with self.assertRaises(ValueError):
                self.call(action, "two", ref=self.ref, **items[0])
            with self.assertRaises(ValueError):
                self.call(action, "two", ref=self.call("list", "two")["ref"], **items[0])
        with self.store.db:
            self.store.db.execute("DELETE FROM players WHERE id='one'")
        self.assertEqual(self.call("list")["items"], [])

    def test_validation_same_name_overwrite_and_stale_delete(self):
        for name, pieces in [(" ", deployment.parse("1")), ("x", ["旗"] * 25), ("x", [])]:
            with self.assertRaises(ValueError):
                self.call("save", ref=self.ref, name=name, pieces=pieces)
        self.call("save", ref=self.ref, name="甲", pieces=deployment.parse("1"))
        old = self.call("list")["items"][0]
        self.call("save", ref=self.ref, pieces=deployment.parse("2"), **old)
        with self.assertRaises(ValueError):
            self.call("delete", ref=self.ref, **old)
        new, = self.call("list")["items"]
        self.assertEqual(self.call("load", ref=self.ref, **new)["pieces"], deployment.parse("2"))
        self.call("delete", ref=self.ref, **new)
        self.assertFalse(self.call("list")["items"])
