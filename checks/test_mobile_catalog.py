import json
import unittest

from aiarena.registry import CATALOG, PLAYER_GAMES, REGISTRY, SYNC_GAMES
from aiarena.http.lobby import game_catalog
from ios.Tools.catalog_snapshot import OUTPUT, snapshot


class MobileCatalogTest(unittest.TestCase):
    def test_snapshot_matches_guest_policy(self):
        guest = snapshot()
        self.assertEqual(json.loads(OUTPUT.read_text()), guest)
        self.assertEqual(len(guest), len({card["mobile"]["order"] for card in guest}))
        for card in guest:
            key = card["id"]
            self.assertEqual(card["status"] == "live", key in PLAYER_GAMES)
            self.assertEqual(card["player"], key in PLAYER_GAMES)
            self.assertEqual(card["sync"], key in SYNC_GAMES)
            self.assertEqual(bool(card["sizes"]), key in PLAYER_GAMES and REGISTRY[key].rooms)
            self.assertEqual(card["roomHistory"], REGISTRY[key].room_history)

    def test_owner_access_does_not_grant_guest_access(self):
        for card in game_catalog(CATALOG):
            key = card["id"]
            self.assertEqual(card["player"], key in PLAYER_GAMES)
            self.assertEqual(card["sync"], REGISTRY[key].public)
            self.assertEqual(card["status"], REGISTRY[key].card["status"])
