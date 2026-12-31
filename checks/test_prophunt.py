"""Prop Hunt remains visible in the directory while only the owner can play."""
import unittest
from urllib.parse import urlsplit
from unittest.mock import Mock

from aiarena.http import static
from aiarena.lobby import assets, pages
from aiarena.registry import PLAYER_CATALOG, PLAYER_GAMES, PLAYER_PAGES, PUBLIC_GAMES, REGISTRY


class PropHunt(unittest.TestCase):
    def test_owner_preview_only(self):
        self.assertTrue(REGISTRY["prophunt"].local)
        self.assertNotIn("prophunt", PUBLIC_GAMES)
        self.assertNotIn("prophunt", PLAYER_GAMES)
        self.assertNotIn("prophunt", PLAYER_PAGES)
        self.assertEqual(REGISTRY["prophunt"].card["route"], "/games/prophunt")
        card = next(g for g in PLAYER_CATALOG if g["id"] == "prophunt")
        self.assertEqual((card["status"], card["route"], card["badge"]), ("soon", "", "SOON"))

    def test_guest_directory_and_localized_page(self):
        for lang, prefix in pages.LANGUAGES.items():
            home = pages.render(lang, "/", "", lambda *_a, **_k: []).decode()
            self.assertIn('data-game="prophunt" aria-disabled="true"', home)
            self.assertNotIn(f'href="{prefix}/games/prophunt"', home)
            page = pages.render(lang, "/games/prophunt", "", lambda *_a, **_k: [], spectator=False).decode()
            self.assertIn('/games/prophunt/entry.js', page)
            self.assertNotIn('/api/games/', page)
            self.assertNotIn('type="importmap"', page)
            self.assertIn(f'id="home" class="icon" href="{prefix}/"', page)
            self.assertNotIn('/games/prophunt/entry.js', home)

    def test_restricted_trials_stay_closed(self):
        for role in ("spectator", "player"):
            for path in ("/games/life", "/games/newworld", "/games/life/game.js",
                         "/games/prophunt", "/games/prophunt/index.html", "/games/prophunt/entry.js",
                         "/games/prophunt/main.js", "/en/games/prophunt", "/zh-hant/games/prophunt"):
                with self.subTest(role=role, path=path):
                    req = Mock()
                    req.server.bundles = None
                    static.serve(req, role, pages.page_for(path), urlsplit(path), path[1:])
                    req.send_response.assert_called_once_with(303)
                    req.send_header.assert_any_call("Location", path.split("/games/")[0] + "/#all-games")
                    req.send_header.assert_any_call("Cache-Control", "no-store")

    def test_cache_scope(self):
        game = assets.ROOT / "games/prophunt"
        for name in ("main.js", "city/tree.glb", "city/sky.hdr", "index.html"):
            self.assertIsNone(assets.lifetime(game / name))
        self.assertIsNone(assets.lifetime(assets.ROOT / "games/life/game.js"))
