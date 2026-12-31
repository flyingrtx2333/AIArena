"""Guest access is limited to the public browser game, not the programming services."""
import unittest
from urllib.parse import urlsplit
from unittest.mock import Mock

from aiarena.http import static
from aiarena.lobby import assets, pages
from aiarena.registry import PLAYER_CATALOG, PLAYER_GAMES, PLAYER_PAGES, PUBLIC_GAMES, REGISTRY


class PropHunt(unittest.TestCase):
    def test_trial_has_no_remote_runtime(self):
        self.assertTrue(REGISTRY["prophunt"].local)
        self.assertNotIn("prophunt", PUBLIC_GAMES)
        self.assertNotIn("prophunt", PLAYER_GAMES)
        self.assertIn("prophunt", PLAYER_PAGES)
        card = next(g for g in PLAYER_CATALOG if g["id"] == "prophunt")
        self.assertEqual(card["route"], "/games/prophunt")
        self.assertEqual(card["status"], "live")

    def test_guest_directory_and_localized_page(self):
        for lang, prefix in pages.LANGUAGES.items():
            home = pages.render(lang, "/", "", lambda *_a, **_k: []).decode()
            self.assertIn(f'data-game="prophunt" href="{prefix}/games/prophunt"', home)
            page = pages.render(lang, "/games/prophunt", "", lambda *_a, **_k: []).decode()
            self.assertIn('/games/prophunt/entry.js', page)
            self.assertNotIn('/api/games/', page)
            self.assertNotIn('type="importmap"', page)
            self.assertIn(f'id="home" class="icon" href="{prefix}/"', page)
            self.assertNotIn('/games/prophunt/entry.js', home)

    def test_restricted_trials_stay_closed(self):
        for path in ("/games/life", "/games/newworld", "/games/life/game.js"):
            req = Mock()
            req.server.bundles = None
            static.serve(req, "spectator", pages.page_for(path), urlsplit(path), path[1:])
            req.send_response.assert_called_once_with(303)

    def test_cache_scope(self):
        game = assets.ROOT / "games/prophunt"
        for name, ttl in (("main.js", 30), ("city/tree.glb", 3600), ("city/sky.hdr", 3600), ("index.html", None)):
            self.assertEqual(assets.lifetime(game / name), ttl)
        self.assertIsNone(assets.lifetime(assets.ROOT / "games/life/game.js"))
