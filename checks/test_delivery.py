"""Request scope, cache isolation and relative URL preservation for public assets."""
import json
import re
import sqlite3
import tempfile
import threading
import unittest
from unittest.mock import patch

from aiarena.lobby import assets, delivery, pages
from aiarena.media import gallery


class Summary(unittest.TestCase):
    def test_refresh_only_changed_games(self):
        stats = gallery.LobbyStats()
        with tempfile.TemporaryDirectory() as tmp:
            path = tmp + "/game.db"
            first, other = sqlite3.connect(path), sqlite3.connect(path)
            try:
                first.executescript("""
                    CREATE TABLE matches(id, created, latest, result, winner, config);
                    CREATE TABLE calls(model, input_tokens, output_tokens);
                    INSERT INTO matches VALUES(1, 42, 3, 'won', 'A',
                        '{"models":{"A":"model"},"private":"hidden"}');
                    INSERT INTO calls VALUES('model', 6, 2);
                """)
                def read():
                    return stats.read("tetris", first)

                rows, totals = read()
                self.assertEqual(totals, {"model": 8})
                self.assertNotIn("private", rows[0]["config"])
                self.assertIs(read()[0], rows)
                first.execute("UPDATE matches SET latest=4")
                first.commit()
                self.assertEqual(read()[0][0]["latest"], 4)
                other.execute("INSERT INTO calls VALUES('model', 3, NULL)")
                other.commit()
                self.assertEqual(read()[1], {"model": 11})
                first.execute("DELETE FROM matches")
                self.assertFalse(read()[0])
                first.rollback()
                self.assertEqual(len(read()[0]), 1)
            finally:
                first.close()
                other.close()


class BrowserDialogs(unittest.TestCase):
    def test_pages_use_site_dialogs(self):
        native = re.compile(r"\b(?:alert|confirm|prompt)\s*(?:\?\.)?\s*\(")
        for source in assets.ROOT.rglob("*"):
            if source.suffix in {".js", ".html"} and not source.name.endswith(".min.js"):
                self.assertIsNone(native.search(source.read_text(encoding="utf-8")), str(source))


class Hints(unittest.TestCase):
    def render(self, query="", **options):
        def fetch(game, **filters):
            return [dict(game=game, id=7, created=42, turns=11,
                         players=["gpt-6-luna", "gemini-3.5-flash-lite"])]

        return pages.render("zh-CN", "/games/tetris", query, fetch, **options).decode()

    def test_replay(self):
        html = self.render("match=7&replay")
        self.assertEqual(html.count("frame?id=7&amp;turn=0"), 1)
        self.assertNotIn("frame?id=", self.render("match=7&replay&turn=123"))
        for name in ("openai", "gemini"):
            self.assertEqual(html.count(f'/actors/{name}.webp'), 1)
        self.assertNotIn("/actors/openai.webp", self.render("match=7&replay&portraits=3d"))

    def test_public_only(self):
        def active(game):
            self.assertEqual(game, "tetris")
            return ["local", "gpt-6"]

        html = self.render(active=active)
        self.assertNotIn("danger", assets.portrait_hints(['../../danger"']))
        self.assertEqual(assets.portrait_hints(["gpt-6", "gpt-6"]).count("/actors/openai.webp"), 1)
        self.assertIn("/actors/compact/mimo.webp", assets.portrait_hints(["fly|workbuddy_4080:mimo-v2.6-pro"]))
        hints = assets.portrait_hints(["openrouter|meta/muse-ember-1.1", "upstage/solar-mini-4-5:free",
                                       "openrouter|thinkingmachines/inkling-2-mini"])
        for key in ("meta", "solar", "inkling"):
            self.assertIn(f"/actors/compact/{key}.webp", hints)
            self.assertIn(f"/actors/{key}.webp", hints)
        self.assertNotIn("/actors/openai.webp", self.render(active=lambda game: ["gpt-6"] * 8))
        self.assertEqual(html.count("/actors/openai.webp"), 1)
        self.assertIn("/actors/deepseek.webp", html)
        for query in ("room=1", "play", "match=123&match=4&replay", "replay&match=-1"):
            page = self.render(query, active=active)
            self.assertNotIn("/actors/openai.webp", page)
            self.assertNotIn("frame?id=", page)
        self.assertNotIn("/actors/openai.webp", self.render(active=active, save_data=True))

    def test_public_replay_cursor(self):
        query = "match=7&replay&turn=4&paused=1"
        self.assertIn('frame?id=7&amp;turn=4&amp;rail=1"', self.render(query))
        self.assertIn('frame?id=7&amp;turn=4"', self.render(query, spectator=False))
        for extra in ("&room=x", "&play", "&demo=1", "&turn=1"):
            self.assertNotIn("frame?id=", self.render(query + extra))
        for turn in ("-1", "4.5", "12", "0%22", "9" * 50):
            self.assertNotIn("frame?id=", self.render(f"match=7&replay&turn={turn}"))
        self.assertNotIn("frame?id=", self.render(query, save_data=True))
        for game in pages.PUBLIC_GAMES:
            def render(turn):
                return pages.render("zh-CN", "/games/" + game, f"match=7&replay&turn={turn}",
                                    lambda *a, **kw: [dict(game=game, id=7, created=42, turns=11,
                                                            players=["local", "local"])]).decode()
            html = render(4)
            self.assertEqual(html.count("/frame?id=7&amp;turn=4"), 1, game)
            if game == "mafia":
                self.assertIn("/timeline?id=7&amp;turn=11", html)
                self.assertNotIn("/timeline?", render(11))
            elif game == "starorbit":
                self.assertIn('href="/api/games/starorbit/timeline?id=7"', html)
            else:
                self.assertNotIn("/timeline?", html)

    def test_initial_requests(self):
        for game in pages.PUBLIC_GAMES:
            route = "/games/" + game
            html = pages.render("zh-CN", route, "", lambda *args, **kwargs: []).decode()
            api = "/api" + route
            self.assertEqual(html.count(f'href="{api}/status"'), 1, game)
            if game in ("junqi", "sanguo"):
                path = "map" if game == "junqi" else "rules"
                self.assertIn(f'href="{api}/{path}"', html)
        self.assertIn("compact/openai.webp", self.render("match=7&replay"))

    def test_no_node(self):
        with patch("aiarena.lobby.delivery.build", side_effect=FileNotFoundError):
            bundle = delivery.Bundles()
        html = self.render(delivery=bundle)
        self.assertNotIn("/_assets/", html)
        self.assertIn("/games/tetris/tetris.js", html)

    def test_first_build_does_not_hold_requests_or_start_twice(self):
        started, release = threading.Event(), threading.Event()

        def build(previous):
            self.assertIsNone(previous)
            started.set()
            release.wait(5)
            group = delivery.Group({"/built.js": b"built"}, {"/rooms": ("packed", "")}, set())
            return delivery.Build({"lobby": group}, {})

        with patch("aiarena.lobby.delivery.build", side_effect=build) as pack:
            bundle = delivery.Bundles(background=True)
            try:
                self.assertTrue(started.wait(2))
                self.assertIsNone(bundle.prepare("/rooms"))
                self.assertIsNone(bundle.lookup("/built.js"))
                self.assertIn("/games/tetris/tetris.js", self.render(delivery=bundle))
            finally:
                release.set()
            self.assertTrue(bundle.lock.acquire(timeout=2))
            bundle.lock.release()
            self.assertEqual(bundle.prepare("/rooms"), ("packed", ""))
            self.assertEqual(bundle.lookup("/built.js"), b"built")
            pack.assert_called_once()

    def test_failed_refresh_keeps_last_good_assets(self):
        first = delivery.Group({"/first.js": b"first"}, {"page": ("ok", "")}, set())
        second = delivery.Group({"/second.js": b"second"}, {"page": ("new", "")}, set())
        initial = delivery.Build({"lobby": first}, {})
        latest = delivery.Build({"lobby": second}, {})
        with patch("aiarena.lobby.delivery.build", side_effect=[initial, ValueError(), latest]):
            bundle = delivery.Bundles()
            bundle.refresh()
            self.assertEqual(bundle.prepare("page"), ("ok", ""))
            bundle.refresh()
        self.assertEqual(bundle.lookup("/first.js"), b"first")
        self.assertEqual(bundle.lookup("/second.js"), b"second")


@unittest.skipUnless((delivery.PACK.parent / "node_modules/esbuild").is_dir(), "npm ci --prefix tools/web")
class Packed(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with patch.object(delivery.subprocess, "run", wraps=delivery.subprocess.run) as run:
            cls.bundle = delivery.Bundles()
        cls.dispatches = run.call_args_list

    def test_builds_both_graphs_in_one_call_and_skips_unchanged_sources(self):
        self.assertEqual(len(self.dispatches), 1)
        self.assertEqual(len(json.loads(self.dispatches[0].kwargs["input"])["groups"]), 2)
        current = self.bundle.current
        with patch.object(delivery, "_pack") as pack:
            self.assertIs(delivery.build(current), current)
            pack.assert_not_called()

    def test_rebuild_only_affected_groups(self):
        current = self.bundle.current
        for source, expected in (
            ("shared/navigation.html", {"lobby"}),
            ("games/mafia/rules.json", {"games"}),
            ("shared/locale.js", {"lobby", "games"}),
        ):
            path = assets.ROOT / source
            older = current.inputs[path] - 1
            with self.subTest(source=source), patch.dict(current.inputs, {path: older}):
                updated = delivery.build(current)
                refreshed = {key for key, group in updated.groups.items() if group is not current.groups[key]}
                self.assertEqual(refreshed, expected)
                self.assertEqual(updated.templates, current.templates)
                self.assertEqual(updated.files, current.files)
                self.assertIs(delivery.build(updated), updated)

    def test_incomplete_batch_is_rejected(self):
        with patch.object(delivery.subprocess, "run") as run:
            run.return_value.stdout = b"[{}]"
            with self.assertRaisesRegex(ValueError, "incomplete asset groups"):
                delivery.build()

    def test_public_entries(self):
        for route in pages.PAGES:
            result = self.bundle.prepare(route)
            if route == "/games/strike":
                self.assertIsNone(result)
                continue
            html, hints = result
            sheets = re.findall(r'<link rel="stylesheet" href="([^"]+)"', html)
            has_shell = route.startswith("/games/") and 'href="/shared/arena.css"' in pages.shell(route)
            self.assertEqual(len(sheets), 2 if has_shell else 1, route)
            self.assertEqual(len(sheets), len(set(sheets)), route)
            urls = re.findall(r'(?:src|href)="(/_assets/[^"]+)"', html + hints)
            self.assertGreater(len(urls), 2)
            for url in urls:
                self.assertRegex(url, r"^/_assets/(app|part)-[A-Z0-9]+\.(css|js)$")
                self.assertTrue(self.bundle.lookup(url))
        self.assertIsNone(self.bundle.lookup("/_assets/../games/strike/game.js"))
        self.assertIsNone(self.bundle.lookup("/_assets/private.json"))

    def test_lobby_controls_exclude_game_shell_and_match_dialogs(self):
        for route in ("/", "/history", "/rooms", "/watch"):
            html, _ = self.bundle.prepare(route)
            css = self.bundle.lookup(re.search(r'<link rel="stylesheet" href="([^"]+)"', html)[1])
            self.assertIn(b".ar-modal-card", css)
            self.assertIn(b".pm-vendors", css)
            self.assertIn(b".seat-mini-btn", css)
            for selector in (b".arena-shell", b"#matches-modal", b"#shared-usage-modal"):
                self.assertNotIn(selector, css, route)
        html, _ = self.bundle.prepare("/games/mafia")
        css = self.bundle.lookup(delivery.STYLE.findall(html)[0])
        for selector in (b".ar-modal-card", b".arena-shell", b"#matches-modal", b"#shared-usage-modal"):
            self.assertIn(selector, css)

    def test_public_navigation_leaves_the_model_editor_lazy(self):
        for route in ("/", "/history", "/rooms", "/watch"):
            with self.subTest(route=route):
                markup = "".join(self.bundle.prepare(route))
                self.assertIn('media="print" id="arena-dialogs"', markup)
                self.assertIn(".ar-skeleton", markup)
                self.assertIn("@keyframes ar-spin", markup)
                # Intent templates can share dependencies, but are inert on initial load.
                markup = re.sub(r"<template .*?</template>", "", markup)
                urls = re.findall(r'(/_assets/[^"]+\.js)"', markup)
                scripts = [self.bundle.lookup(url) for url in urls]
                self.assertFalse(any(b"providers-modal" in body for body in scripts))
                self.assertNotIn("/shared/providers-modal.js", assets.preload_modules(pages.shell(route)))
                # The locale module is already shared by the page entry.
                self.assertEqual(len(urls), len(set(urls)) + 1)  # page script and its preload

    def test_guest_cards_only_on_direct_hall_visits(self):
        games = {"mafia": dict(title="狼人杀", sizes=[8, 6, 12])}

        def render(lang="zh-CN", query="", **options):
            return pages.render(lang, "/rooms", query, lambda *a: [], delivery=self.bundle,
                                guest={"games": games}, **options).decode()

        html = render()
        self.assertIn('data-game="mafia" aria-haspopup="dialog" disabled', html)
        self.assertIn('<strong>狼人杀</strong><small>6 / 8 / 12 人</small>', html)
        self.assertIn('class="room-loading" hidden', html)
        self.assertNotIn("/api/rooms/index", html)
        self.assertIn('<strong>Werewolf</strong><small>6 / 8 / 12 players</small>', render("en"))
        self.assertNotIn("srcset=", render(save_data=True))
        for query in ("id=abc", "game=mafia"):
            self.assertNotIn('data-game="mafia"', render(query=query))
        private = pages.render("zh-CN", "/rooms", "", lambda *a: [], delivery=self.bundle).decode()
        self.assertIn("/api/rooms/index", private)
        self.assertNotIn('data-game="mafia"', private)

    def test_navigation_templates_only_warm_missing_public_assets(self):
        for name, target in (("history", "rooms"), ("rooms", "history")):
            html = pages.render("zh-CN", "/" + name, "", lambda *a, **kw: [],
                                delivery=self.bundle).decode()
            self.assertNotIn(f'id="{name}-imports"', html)
            urls = re.search(f'<template id="{target}-imports">(.*?)</template>', html)[1]
            self.assertNotIn("/api/", urls)
            active = re.sub(r"<template .*?</template>", "", html)
            self.assertIn('rel="modulepreload"', urls)
            for url in re.findall(r'href="([^"]+)"', urls):
                self.assertTrue(self.bundle.lookup(url))
                self.assertNotIn(url, active)

    def test_room_covers_only_for_hall(self):
        def render(query="", **options):
            return pages.render("zh-CN", "/rooms", query, lambda *args: [],
                                delivery=self.bundle, **options).decode()

        pattern = r'as="image" href="/shared/compact/room-(\w+)\.webp"'
        self.assertCountEqual(re.findall(pattern, render()), set(pages.ROOM_GAMES) & set(pages.PLAYER_GAMES))
        html = render(spectator=False)
        covers = re.findall(pattern, html)
        self.assertCountEqual(covers, pages.ROOM_GAMES)
        for game in covers:
            original = assets.ROOT / f"shared/room-{game}.webp"
            compact = original.parent / "compact" / original.name
            small = compact.with_stem(f"{compact.stem}-240")
            self.assertLess(small.stat().st_size, compact.stat().st_size)
            self.assertLess(compact.stat().st_size, original.stat().st_size)
            self.assertIn(f'imagesrcset="/shared/compact/{small.name} 240w, /shared/compact/{original.name} 480w, '
                          f'/shared/{original.name} 840w"', html)
        for markup in (render("game=mafia"), render("id=abc"), render(save_data=True)):
            self.assertNotIn('as="image" href="/shared/compact/room-', markup)

    def test_lobby_shares_one_ui_chunk_and_keeps_cast_off_history(self):
        shared = None
        for route in ("/", "/rooms", "/history", "/watch"):
            html, hints = self.bundle.prepare(route)
            markup = re.sub(r"<template .*?</template>", "", html + hints)
            urls = set(re.findall(r'(?:src|href)="(/_assets/[^"]+\.js)"', markup))
            self.assertLessEqual(len(urls), 5, route)
            shared = urls if shared is None else shared & urls
        self.assertTrue(any(b"arena.language" in self.bundle.lookup(url) for url in shared))
        for name in ("model-text", "dialog", "avatars", "room-links", "member-cloud", "game-icons", "locale"):
            self.assertIn(assets.ROOT / f"shared/{name}.js", self.bundle.current.inputs)
        self.assertNotIn("/shared/model-names.json", assets.preload_modules(pages.shell("/history")))

    def test_game_scripts_share_boot_code_and_watch_physical_sources(self):
        shared = None
        shell = set()
        for game in ("junqi", "mafia", "tank", "tetris"):
            html, hints = self.bundle.prepare("/games/" + game)
            urls = set(re.findall(r'(?:src|href)="(/_assets/[^"]+\.js)"', html + hints))
            shell.add(delivery.STYLE.findall(html)[0])
            self.assertLessEqual(len(urls), 5, game)
            shared = urls if shared is None else shared & urls
        self.assertTrue(any(b"arena.language" in self.bundle.lookup(url) for url in shared))
        self.assertEqual(len(shell), 1)
        self.assertIn(b".arena-shell", self.bundle.lookup(shell.pop()))
        inputs = self.bundle.current.groups["games"].inputs
        for name in ("animated-seats", "seat-cues", "speed-menu"):
            self.assertIn(assets.ROOT / f"shared/{name}.js", inputs)
        self.assertFalse(any("?" in path.name for path in inputs))

    def test_media_and_lazy_imports(self):
        html, hints = self.bundle.prepare("/games/mafia")
        self.assertIn(assets.ROOT / "games/mafia/reactions.json", self.bundle.current.inputs)
        self.assertIn(assets.ROOT / "games/mafia/rules.json", self.bundle.current.inputs)
        self.assertIn(assets.ROOT / "shared/voice-presets.json", self.bundle.current.inputs)
        self.assertNotIn("sigils.webp", html)
        self.assertIn("actor.frag", hints)
        css = self.bundle.lookup(delivery.STYLE.findall(html)[-1])
        self.assertIn(b"/games/mafia/hall.webp", css)
        lobby = "".join(self.bundle.prepare("/"))
        scripts = b"".join(self.bundle.lookup(url) for url in re.findall(r'(/_assets/[^"]+\.js)"', lobby))
        self.assertNotIn(b"/games/strike/game.js", scripts)
        self.assertNotIn(b"actor.frag", scripts)
        self.assertIn(b"/hub-boards.js", scripts)
        self.assertNotIn("three.module.min.js", lobby)
