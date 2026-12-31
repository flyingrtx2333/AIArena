"""Language and indexing contract for the public arena, without starting any game."""

import json
import re
import sqlite3
import unittest
from datetime import datetime
from html.parser import HTMLParser
from urllib.parse import urlsplit
from xml.etree import ElementTree

from aiarena.lobby import pages
from aiarena.matches import history_store
from aiarena.media import gallery


class EnglishCopy(HTMLParser):
    def __init__(self):
        super().__init__()
        self.untranslated = set()

    def check(self, text):
        if text and re.search("[一-鿿]", text) and text.strip() not in ("简体中文", "繁體中文"):
            self.untranslated.add(text.strip()[:80])

    def handle_starttag(self, tag, attrs):
        for name, value in attrs:
            if name in ("aria-label", "alt", "placeholder", "title"):
                self.check(value)

    def handle_data(self, data):
        if self.lasttag not in ("script", "style"):
            self.check(data)


class ArenaPages(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.execute(
            "CREATE TABLE matches(id INTEGER, created INTEGER, latest INTEGER, result TEXT, config TEXT)"
        )
        config = {
            "models": {"A": "private|vendor/model-one", "B": "local"},
            "private": "DO-NOT-PUBLISH",
        }
        self.db.executemany(
            "INSERT INTO matches VALUES (?, 42, ?, ?, ?)",
            [
                (i, turn, result, json.dumps(dict(config, demo=demo)))
                for i, turn, result, demo in (
                    (1, 0, "A", False),
                    (2, 4, "null", False),
                    (3, 4, None, False),
                    (4, 4, "", False),
                    (5, 4, "A", True),
                    (6, 4, "A", False),
                )
            ],
        )

    def fetch(self, game, **options):
        return history_store.public_matches(game, self.db, **options) if game == "tank" else []

    def page(self, path, *, owner=False):
        url = urlsplit(path)
        return pages.render(*pages.page_for(url.path), url.query, self.fetch, spectator=not owner).decode()

    def test_public_list_limits_ids_before_sorting_by_creation_time(self):
        self.db.executemany(
            "INSERT INTO matches SELECT ?, ?, latest, result, config FROM matches WHERE id=6",
            [(7, 71), (8, 70), (9, 70), (10, 63)],
        )
        self.assertEqual([m["id"] for m in self.fetch("tank", limit=3)], [9, 8, 10])
        self.assertEqual([m["id"] for m in self.fetch("tank", limit=None)], [7, 9, 8, 10, 6])
        self.assertEqual(self.fetch("tank", mid=5), [])

    def test_sitemap_and_language_pairs(self):
        rows = self.fetch("tank")
        self.assertEqual([row["id"] for row in rows], [6])
        xml = pages.sitemap(rows + [dict(rows[0], game="strike")])
        urls = [node.text for node in ElementTree.fromstring(xml).iterfind(".//{*}loc")]
        self.assertEqual(len(set(urls)), len(pages.LANGUAGES) * (len(pages.PLAYER_GAMES) + 3 + len(gallery.published_films())))
        self.assertNotIn(b"strike", xml)
        self.assertNotIn(b"/games/tycoon", xml)
        self.assertIn(b"/games/tank", xml)
        self.assertIn(b"/games/tetris", xml)
        self.assertIn(b"match=6&amp;replay", xml)
        self.assertIn((pages.ORIGIN + "/sitemap.xml").encode(), pages.ROBOTS)
        for entry in ElementTree.fromstring(xml).iterfind(".//{*}url"):
            loc = entry.find("{*}loc").text
            path = loc.removeprefix(pages.ORIGIN)
            lang, _ = pages.page_for(urlsplit(path).path)
            path = path.removeprefix(pages.LANGUAGES[lang])
            links = {link.get("hreflang"): link.get("href")
                     for link in entry.findall("{http://www.w3.org/1999/xhtml}link")
                     if link.get("rel") == "alternate"}
            self.assertEqual(links, {tag: pages.ORIGIN + prefix + path
                                     for tag, prefix in {**pages.LANGUAGES, "x-default": ""}.items()})
            self.assertTrue(set(links.values()).issubset(urls))
        for url in urls:
            with self.subTest(url=url):
                path = url.removeprefix(pages.ORIGIN)
                lang, _ = pages.page_for(urlsplit(path).path)
                html = self.page(path)
                self.assertIn(f'<html lang="{lang}"', html)
                self.assertEqual(html.count('id="arena-locale"'), 1)
                self.assertEqual(html.count('rel="canonical"'), 1)
                self.assertIn(
                    'rel="canonical" href="' + url.replace("&", "&amp;") + '"', html
                )
                self.assertEqual(html.count('rel="alternate"'), len(pages.LANGUAGES) + 1)
                self.assertIn('name="description"', html)
                self.assertIn('property="og:title"', html)
                self.assertNotIn("noindex", html)
                data = json.loads(
                    re.search(
                        r'<script type="application/ld\+json">(.*?)</script>', html
                    )[1]
                )
                self.assertEqual(data["url"], url)
                self.assertEqual(data["inLanguage"], lang)
                self.assertIn(f'property="og:image" content="{data["image"]}"', html)
                self.assertIn(f'name="twitter:image" content="{data["image"]}"', html)
                self.assertEqual(data["isPartOf"]["@type"], "WebSite")
                if path not in tuple(prefix + "/" for prefix in pages.LANGUAGES.values()):
                    trail = data["breadcrumb"]["itemListElement"]
                    self.assertEqual(trail[-1]["item"], url)
                    self.assertEqual(trail[0]["item"], pages.ORIGIN + pages.LANGUAGES[lang] + "/")
                if "/watch/" in path:
                    video = data["mainEntity"]
                    self.assertEqual(video["thumbnailUrl"], data["image"])
                    self.assertEqual(video["url"], url)
                    self.assertTrue(datetime.fromisoformat(video["uploadDate"]))
                    clips = video["hasPart"]
                    offsets = [clip["startOffset"] for clip in clips]
                    self.assertEqual(offsets, sorted(set(offsets)))
                    for clip in clips:
                        self.assertEqual(clip["url"], f'{url}?t={clip["startOffset"]}')
                        if lang == "en":
                            self.assertNotRegex(clip["name"], "[一-鿿]")
                if lang == "en":
                    parser = EnglishCopy()
                    parser.feed(html)
                    self.assertFalse(parser.untranslated)
                    self.assertIn(pages.EN_URL, html)
                    self.assertNotRegex(
                        html, r'(?:src|href)="/en/[^"]+\.(?:css|js|webp|svg|png)"'
                    )
                else:
                    self.assertNotIn(pages.EN_URL, html)

    def test_search_lobby_and_game_titles(self):
        for prefix, keyword, heading in (
            ("", "AI游戏大厅", "AI游戏大厅"),
            ("/en", "AI Game Lobby", "AI Game Lobby"),
            ("/zh-hant", "AI遊戲大廳", "AI遊戲大廳"),
        ):
            home = self.page(prefix + "/")
            title = re.search(r"<title>(.*?)</title>", home)[1]
            self.assertIn(keyword, title)
            self.assertIn(f'<h2 id="all-games-title">{heading}</h2>', home)
            data = [json.loads(raw) for raw in re.findall(
                r'<script type="application/ld\+json">(.*?)</script>', home
            )]
            site = next(item for item in data if item["@type"] == "WebSite")
            self.assertIn(keyword, site["alternateName"])
            self.assertEqual(site["url"], pages.ORIGIN + "/")
            for game in pages.PLAYER_GAMES:
                html = self.page(prefix + "/games/" + game)
                title = re.search(r"<title>(.*?)</title>", html)[1]
                self.assertIn("AI", title)
                if prefix != "/en":
                    self.assertIn(keyword, title)

    def test_traditional_display_and_route_integrity(self):
        self.assertEqual(pages.page_for("/zh-hant/games/tank/index.html"), ("zh-Hant", "/games/tank"))
        self.assertIsNone(pages.page_for("/zh-hant/api/login"))
        home = self.page("/zh-hant/")
        self.assertIn('href="/zh-hant/games/tank"', home)
        self.assertIn('href="/en/"', home)
        self.assertIn('href="/"', home)
        self.assertIn('繁體中文', home)
        self.assertIn(pages.HANT_URL, home)
        html = pages.hant.markup('<div data-title="简体" title="设置">游戏大厅</div><input value="简体">'
                                 '<script type="application/json">{"title":"简体"}</script>'
                                 '<div translate="no">简体中文</div>')
        self.assertIn('data-title="简体" title="設定">遊戲大廳', html)
        self.assertIn('value="简体"', html)
        self.assertIn('{"title":"简体"}', html)
        self.assertIn('translate="no">简体中文', html)
        self.assertIn('href="/zh-hant/"', self.page("/zh-hant/games/tank"))
        self.assertIn('歷史對局', self.page("/zh-hant/history"))

    def test_shareable_film(self):
        films = gallery.lobby_films()
        film = films[0]
        path = "/watch/" + film["id"]
        html = self.page(path + "?t=30")
        self.assertIn(f'rel="canonical" href="{pages.ORIGIN}{path}"', html)
        self.assertIn('id="film"', html)
        self.assertIn('playsinline preload="none"', html)
        self.assertIn(f'href="/api/films/discussion?id={film["id"]}"', html)
        self.assertNotIn('/api/films/discussion', self.page("/watch/does-not-exist"))
        self.assertIn('id="account"', html)
        self.assertIn('id="comments"', html)
        self.assertNotIn(f'<a href="{path}"', html)
        if len(films) > 1:
            self.assertIn(f'<a href="/watch/{films[1]["id"]}"', html)
        self.assertNotIn('id="film"', self.page("/watch/does-not-exist"))
        malicious = dict(film, title='</script><img src=x onerror=oops()>')
        html = pages.render("zh-CN", path, "", self.fetch, films=[malicious]).decode()
        self.assertNotIn(malicious["title"], html)

    def test_lobby_film_links_without_scripts(self):
        films = gallery.lobby_films()
        for prefix in ("", "/en"):
            html = self.page(prefix + "/")
            self.assertEqual(html.count('class="episode"'), min(2, len(films)))
            for film in films:
                self.assertIn(f'href="{prefix}/watch/{film["id"]}"', html)
        unsafe = dict(films[0], title='</script><img onerror="bad">')
        home = ([], [unsafe], "{}")
        self.assertNotIn(unsafe["title"], pages.render("zh-CN", "/", "", self.fetch, home=home).decode())

    def test_preload_only_static_dependencies(self):
        lobby = self.page("/")
        links = re.findall(r'<link rel="modulepreload" href="([^"]+)"', lobby)
        self.assertIn("/hub-draw.js", links)
        self.assertIn("/shared/avatars.js", links)
        self.assertEqual(len(links), len(set(links)))
        self.assertFalse(any(path.startswith("/games/") for path in links))
        self.assertIn('as="image" fetchpriority="low" href="/highlights/', lobby)
        self.assertNotIn('as="video"', lobby)
        # avatars.js imports the public cast from model-names.js on the home page.
        self.assertIn("/shared/model-names.js", links)
        self.assertEqual(lobby.count('as="json" href="/shared/model-names.json"'), 1)
        duel = self.page("/games/tetris")
        self.assertIn('as="json" href="/shared/model-names.json"', duel)
        self.assertEqual(duel.count('href="/api/games/tetris/status"'), 1)
        self.assertNotIn('href="/api/games/mafia/status"', self.page("/games/mafia?play"))
        # The Junqi room reads its own authenticated status and map before entry.
        room = self.page("/games/junqi?room=1")
        self.assertIn('href="/api/games/junqi/status"', room)
        self.assertNotIn("/actors/compact/", room)
        for route in pages.PAGES:
            html = self.page(route)
            paths = re.findall(r'<link rel="modulepreload" href="([^"]+)"', html)
            self.assertEqual(len(paths), len(set(paths)), route)
            for path in paths:
                self.assertTrue((pages.ROOT / path.lstrip("/")).is_file(), path)
                if route != "/games/strike":
                    self.assertNotIn("/games/strike/game.js", path)

    def test_lobby_preview(self):
        html = self.page("/")
        self.assertEqual(html.count('href="/api/hub/summary"'), 1)
        self.assertEqual(html.count('id="arena-public"'), 1)
        data = json.loads(re.search(r'id="arena-public">(.*?)</script>', html)[1])
        self.assertEqual(set(data), {"catalog", "films", "recent"})
        self.assertEqual(data["recent"], self.fetch("tank"))
        self.assertEqual(set(data["recent"][0]), {"game", "id", "created", "turns", "players"})
        self.assertNotIn("DO-NOT-PUBLISH", html)
        self.assertNotIn("private|", html)

    def test_guest_home_reuses_public_records_and_escapes_labels(self):
        shared = dict(films=[], live={}, can_login=True, mailReady=False, roomGames=[], account="private")
        leader = dict(label="</script><img onerror>", model_key="private|vendor", matches=1, wins=1,
                      win_rate=1, tokens=8, games_breakdown={"tank": 1, "junqi": 0},
                      matches_breakdown={"tank": 1}, tokens_breakdown={"tank": 8})
        rows = self.fetch("tank")
        packet = pages.guest_home(shared, rows, [leader])
        def unexpected_read(*args, **kwargs):
            self.fail("guest home should not read the match archives twice")
        html = pages.render("zh-CN", "/", "", unexpected_read, home=packet).decode()
        self.assertNotIn('href="/api/hub/summary"', html)
        self.assertNotIn("</script><img", html)
        self.assertNotIn("private", html)
        data = json.loads(re.search(r'id="arena-public">(.*?)</script>', html)[1])
        self.assertEqual(data["leaderboard"][0]["games_breakdown"], {"tank": 1})
        self.assertEqual(data["leaderboard"][0]["label"], leader["label"])
        self.assertEqual(data["recent"], rows)
        self.assertIn('href="/games/tank?match=6&amp;replay"', html)

    def test_cup_links_in_guest_and_account_home_keep_replay_payload_separate(self):
        cup = dict(game="tank", cup=True, id=6, name="春季赛</script>", created=50, maps=1,
                   players=["grok", "kimi"], status="failed", done=1, total=2)
        shared = dict(films=[], live={}, can_login=True, mailReady=False, roomGames=[], cups=[cup])
        packet = pages.guest_home(shared, self.fetch("tank"), [])
        for options in (dict(home=packet), dict(cups=[cup])):
            html = pages.render("zh-CN", "/", "", self.fetch, **options).decode()
            data = json.loads(re.search(r'id="arena-public">(.*?)</script>', html)[1])
            self.assertEqual(data["recent"], self.fetch("tank"))
            self.assertEqual(data["cups"], [cup])
            self.assertNotIn(cup["name"], html)
            self.assertIn("春季赛&lt;/script&gt;", html)
            self.assertIn("待处理", html)
            self.assertLess(html.index('href="/games/tank?cup=6"'), html.index('href="/games/tank?match=6&amp;replay"'))

    def test_platform_navigation(self):
        for prefix in ("", "/en"):
            for route in ("/", "/history", "/rooms"):
                html = self.page(prefix + route)
                for key in ("btn-rooms", "btn-leaderboard", "arena-locale", "account", "search", "login", "lb-modal"):
                    self.assertEqual(html.count(f'id="{key}"'), 1)
                self.assertIn(f'href="{prefix}/rooms"', html)
                self.assertIn(f'href="{prefix}/history"', html)
                self.assertIn(f'action="{prefix}/history"', html)
                if route != "/":
                    self.assertIn(f'href="{prefix}{route}" aria-current="page"', html)
                if route == "/rooms":
                    self.assertIn("noindex", html)
                    self.assertNotIn("canonical", html)
                if prefix:
                    parser = EnglishCopy()
                    parser.feed(html)
                    self.assertFalse(parser.untranslated)
        filtered = self.page("/history?game=tank&q=one")
        self.assertIn('name="game" value="tank"', filtered)
        self.assertIn('value="one"', filtered)
        self.assertEqual(filtered.count('role="search"'), 1)

    def test_featured_and_all_games(self):
        for prefix in ("", "/en"):
            lobby = self.page(prefix + "/")
            self.assertEqual(re.findall(r'class="dock-card" data-game="(\w+)"', lobby),
                             ["junqi", "mafia", "tank", "tetris"])
            cards = re.findall(r'<a data-game="(\w+)" (.*?)</a>', lobby)
            self.assertEqual({key for key, body in cards if 'href=' in body}, {"junqi", "mafia", "tank", "tetris", "prophunt"})
            for key, body in cards:
                if key not in ("junqi", "mafia", "tank", "tetris", "prophunt"):
                    self.assertIn('aria-disabled="true"', body)
                    self.assertIn("Coming soon" if prefix else "敬请期待", body)
            owner = self.page(prefix + "/", owner=True)
            self.assertEqual(re.findall(r'class="dock-card" data-game="(\w+)"', owner),
                             ["tetris", "tank", "mafia", "junqi"])
            self.assertEqual(lobby.count('id="all-games"'), 1)
            self.assertLess(lobby.index('id="all-games"'), lobby.index('id="gallery"'))
            self.assertNotIn('href="' + prefix + '/games/strike"', lobby)
            self.assertCountEqual(re.findall(r'src="/game-previews/(\w+)\.webp"', lobby),
                                  [g["id"] for g in pages.CATALOG])
            self.assertNotIn("/hub-stars.js", lobby)
        self.assertIn("<title>坦克大战 · 反弹射击", self.page("/games/tank"))
        self.assertIn("<title>狼人杀 · ", self.page("/games/mafia"))
        self.assertIn("<title>Werewolf – ", self.page("/en/games/mafia"))

    def test_responsive_game_previews(self):
        for lang in ("zh-CN", "en"):
            lobby = pages.render(lang, "/", "", self.fetch).decode()
            compact = pages.render(lang, "/", "", self.fetch, save_data=True).decode()
            for game in pages.CATALOG:
                base = f'/game-previews/{game["id"]}'
                self.assertIn(f'src="{base}.webp" srcset="{base}-128.webp 128w, {base}-224.webp 224w, ', lobby)
                self.assertIn(f'src="{base}-128.webp" alt=""', compact)
                self.assertNotIn(f'{base}-224.webp', compact)
                for size in (128, 224):
                    self.assertTrue((pages.ROOT / f"{base[1:]}-{size}.webp").is_file())

    def test_directory_and_legacy_links(self):
        self.assertEqual(pages.page_for("/index.html"), ("zh-CN", "/games/starorbit"))
        self.assertEqual(
            pages.page_for("/en/games/tank/index.html"), ("en", "/games/tank")
        )
        self.assertIsNone(pages.page_for("/en/api/login"))
        self.assertIsNone(pages.page_for("/en/missing"))
        hub = self.page("/en/", owner=True)
        self.assertIn('action="/en/history"', hub)
        self.assertIn('href="/en/history"', hub)
        for game in pages.PUBLIC_GAMES:
            self.assertIn(f'href="/en/games/{game}"', hub)
        self.assertIn('href="/en/games/tank?match=6&amp;replay"', hub)
        self.assertIn('href="/en/"', self.page("/en/games/tank/"))
        self.assertIn("model-one", hub)
        self.assertNotIn("DO-NOT-PUBLISH", hub)
        self.assertNotIn("private|", hub)

    def test_history_search_and_public_fields(self):
        for query in ("model+one", "%236", "坦克大战", "钢铁防线", "Model-One+本地", "local+Tank"):
            with self.subTest(query=query):
                html = self.page("/history?q=" + query)
                self.assertEqual(html.count('class="record"'), 1)
                self.assertIn('href="/games/tank?match=6&amp;replay"', html)
                self.assertIn('content="noindex,follow"', html)
                self.assertNotIn("DO-NOT-PUBLISH", html)
                self.assertNotIn("private|", html)
        for query in ("game=mafia", "q=%235", "q=private", "q=unknown", "q=%232"):
            self.assertNotIn('class="record"', self.page("/history?" + query))
        self.assertNotIn("strike", self.page("/history"))
        self.assertIn("CollectionPage", self.page("/history"))

    def test_history_model_pairs_and_pagination(self):
        pair = json.dumps(
            {"models": {"A": "provider|gpt-6.1-terra", "B": "gemini-3.5-flash-lite"}}
        )
        self.db.executemany(
            "INSERT INTO matches VALUES (?, ?, 50, 'B', ?)",
            [(i, 100 + i, pair) for i in range(7, 25)],
        )
        html = self.page("/en/history?q=GPT+vs+Gemini&game=tank")
        self.assertIn("18 matches", html)
        self.assertEqual(html.count('class="record"'), 15)
        self.assertLess(html.index("match=24"), html.index("match=23"))
        self.assertIn(
            'href="/en/history?q=GPT+vs+Gemini&amp;game=tank&amp;page=2"', html
        )
        page2 = self.page("/en/history?q=GPT+vs+Gemini&game=tank&page=2")
        self.assertEqual(page2.count('class="record"'), 3)
        self.assertIn('href="/en/games/tank?match=7&amp;replay"', page2)
        for prefix in ("", "/en"):
            page = self.page(prefix + "/history?page=2")
            self.assertIn(f'rel="canonical" href="{pages.ORIGIN}{prefix}/history?page=2"', page)
            self.assertIn(f'hreflang="en" href="{pages.ORIGIN}/en/history?page=2"', page)
            self.assertIn(f'hreflang="zh-CN" href="{pages.ORIGIN}/history?page=2"', page)
            self.assertNotEqual(page.split("</title>")[0], self.page(prefix + "/history").split("</title>")[0])
        self.assertIn("noindex", page2)
        self.assertIn(b"noindex", pages.render("en", "/history", "page=2", self.fetch, public_history=False))
        self.assertNotIn('class="record"', self.page("/history?q=gpt+local"))
        self.assertIn("18 场", self.page("/history?q=gpt6.1+谷歌"))

    def test_history_escapes_queries_and_models(self):
        self.db.execute(
            "UPDATE matches SET config=? WHERE id=6",
            (
                json.dumps(
                    {"models": {"A": 'team|"><img onerror=evil>', "B": "glm-5.4"}}
                ),
            ),
        )
        html = self.page("/history?q=智谱")
        self.assertNotIn("<img onerror", html)
        self.assertIn("&lt;img onerror", html)
        html = self.page("/history?q=%22%3E%3Cscript%3Ex%3C%2Fscript%3E")
        self.assertNotIn("<script>x", html)
        self.assertIn("&lt;script&gt;x", html)

    def test_replay_metadata_and_escaping(self):
        self.db.execute(
            "UPDATE matches SET config=? WHERE id=6",
            (
                json.dumps(
                    {"models": {"A": "vendor|<img onerror=alert(1)>", "B": "GPT"}}
                ),
            ),
        )
        html = self.page("/en/games/tank?turn=3&match=6&replay&paused=1")
        self.assertIn("Tank Arena #6 Replay", html)
        self.assertIn('href="/games/tank?match=6&amp;replay"', html)
        # Only the data preload uses the cursor. Language and canonical URLs stay stable.
        self.assertEqual(html.count("turn=3"), 1)
        self.assertIn('href="/api/games/tank/frame?id=6&amp;turn=3&amp;rail=1"', html)
        self.assertNotIn("<img onerror", html)
        self.assertIn("&lt;img onerror", html)
        self.assertNotIn("<img onerror", self.page("/"))

    def test_control_and_unavailable_pages_are_not_indexable(self):
        for path in (
            "/?login=junqi",
            "/history?page=9999",
            "/history?page=1&page=2",
            "/games/mafia?room=lobby",
            "/games/tank?room=one&match=6&replay",
            "/games/tycoon?invite=private",
            "/games/junqi?play",
            *(["/games/strike"] if "strike" in pages.GAMES else []),
            *(["/games/tycoon?play"] if "tycoon" in pages.GAMES else []),
            "/games/tank?providers",
            "/games/tank?match=6",
            "/games/tank?replay&match=6&match=2",
            *(
                f"/games/tank?match={mid}&replay"
                for mid in ("2", "5", "88", "-6", "9" * 25)
            ),
        ):
            for prefix in ("", "/en"):
                with self.subTest(path=prefix + path):
                    html = self.page(prefix + path)
                    self.assertIn('content="noindex,follow"', html)
                    self.assertNotIn('rel="canonical"', html)
