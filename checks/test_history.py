"""History page lifecycle, redaction and compatibility with older archives."""

import sqlite3
import threading
import unittest
from datetime import datetime
from unittest.mock import patch
from urllib.parse import urlencode

from aiarena.matches import history, history_store
from aiarena.lobby import pages
from aiarena.lobby.summaries import PublicArchive


class History(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.executescript("""
            CREATE TABLE matches(id INTEGER PRIMARY KEY, created, latest, result, config);
            CREATE TABLE calls(match_id, turn, created, stamp);
            CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
            CREATE TABLE current(id INTEGER);
            INSERT INTO meta VALUES('active','1');
            INSERT INTO current VALUES(1);
            INSERT INTO matches VALUES(1,100,2,'', '{"models":{"A":"private|org/gpt","B":"local"}}');
            INSERT INTO matches VALUES(2,110,1,'won','{"demo":true,"models":{"A":"secret"}}');
            INSERT INTO matches VALUES(3,120,0,'','{"models":{"A":"not-started"}}');
        """)
        history_store.track_finishes("mafia", self.db)

    def test_pause_resume_finish_and_delete(self):
        history_store.track_finishes("mafia", self.db)
        rows = history_store.headers("mafia", self.db)
        self.assertEqual([m["id"] for m in rows], [1])
        self.assertEqual(rows[0]["players"], ["gpt", "local"])
        flags = {"running": False, "busy": False}
        self.assertEqual(history_store.current(rows, flags)[0]["status"], "paused")
        flags["busy"] = True
        self.assertEqual(history_store.current(rows, flags)[0]["status"], "live")
        self.assertNotIn("status", rows[0])
        self.db.execute("UPDATE matches SET result='won' WHERE id=1")
        self.db.rollback()
        self.assertIsNone(history_store.headers("mafia", self.db)[0]["ended"])
        with self.db:
            self.db.execute("UPDATE matches SET result='won' WHERE id=1")
        finished = history_store.current(history_store.headers("mafia", self.db), flags)[0]
        self.assertTrue(finished["finished"])
        self.assertGreater(finished["ended"], 100)
        self.assertFalse(finished["estimated"])
        self.db.execute("DELETE FROM matches WHERE id=1")
        self.assertFalse(self.db.execute("SELECT * FROM match_finishes").fetchall())

    def test_public_index_tracks_status_commits_and_private_scope(self):
        archive = PublicArchive("mafia", self.db, threading.RLock())
        archive.CHECK_INTERVAL = 0
        flags = dict(running=False, busy=False)
        paused = archive.history_index(flags)
        self.assertIs(archive.history_index(flags), paused)
        self.assertEqual(paused.groups[0][0]["status"], "paused")
        flags["busy"] = True
        live = archive.history_index(flags)
        self.assertEqual(live.groups[0][0]["status"], "live")
        self.assertEqual(paused.groups[0][0]["status"], "paused")
        private = dict(id=-1, created=150, game="mafia", turns=3, players=["真人", "private-only"])
        combined = live.with_private([private])
        for index, visible in ((combined, True), (archive.history_index(flags), False)):
            html = pages.history_content("zh-CN", "game=mafia", lambda *a, **kw: index)
            self.assertEqual("private-only" in html, visible)
            self.assertEqual("?match=-1" in html, visible)
        with self.db:
            self.db.execute("UPDATE matches SET result='won' WHERE id=1")
        self.assertTrue(archive.history_index(flags).groups[0][0]["finished"])
        with self.db:
            self.db.execute("DELETE FROM matches")
        self.assertFalse(archive.history_index(flags).models)

    def test_participant_scope_precedes_pagination_and_composes_with_filters(self):
        def row(game, mid, created, model):
            return dict(game=game, id=mid, created=created, turns=4, players=["真人", model])

        public = history.Index([row("junqi", i, 1000+i, "public-only") for i in range(1, 22)])
        combined = public.with_private([row("junqi", -i, i, "xiaoyu") for i in range(1, 17)])
        other = history.Index([row("mafia", -1, 90, "xiaobai")])

        def fetch(game, *, limit):
            return {"junqi": combined, "mafia": other}.get(game, [])

        first = pages.history_content("zh-CN", "", fetch)
        self.assertEqual(first.count('class="mine"'), 15)
        self.assertLess(first.index("mafia?match=-1"), first.index("junqi?match=-16"))
        second = pages.history_content("zh-CN", "page=2", fetch, fragment=True)
        self.assertLess(second.index("junqi?match=-1"), second.index("junqi?match=21"))
        query = "game=junqi&status=finished&model=xiaoyu&mine=1"
        scoped = pages.history_content("en", query, fetch)
        self.assertIn("16 matches", scoped)
        self.assertIn(">Mine</small>", scoped)
        self.assertNotIn("public-only", scoped)
        self.assertIn(query.replace("&", "&amp;") + "&amp;page=2", scoped)
        self.assertIn('name="mine" value="1" form="history-query"', scoped)
        self.assertIn('href="/en/history?game=junqi&amp;status=finished&amp;model=xiaoyu"', scoped)
        empty = pages.history_content("zh-CN", "game=junqi&mine=1", lambda *a, **kw: public)
        self.assertIn("0 场", empty)
        self.assertNotIn('class="record"', empty)
        self.assertNotIn("xiaoyu", empty)
        guest = pages.history_content("zh-CN", "mine=1", lambda *a, **kw: public)
        self.assertIn("还没有参与的对局", guest)
        self.assertNotIn('class="record"', guest)

    def test_page_merges_tied_games_without_resorting_all_headers(self):
        groups = {game: history.Index([dict(game=game, id=i, created=100, players=["local"],
                                           turns=1) for i in range(1, 13)])
                  for game in ("mafia", "junqi")}
        with patch.object(history, "search", side_effect=AssertionError("unfiltered scan")):
            html = pages.history_content("zh-CN", "page=2", lambda g, **kw: groups.get(g, []))
        self.assertIn("24 场", html)
        self.assertEqual(html.count('class="record"'), 9)
        self.assertIn("/games/junqi?match=5", html)
        self.assertNotIn("/games/mafia?match=5", html)
        self.assertLess(html.index("/games/mafia?match=4"), html.index("/games/junqi?match=4"))

    def test_cup_is_one_searchable_event_separate_from_same_number_replay(self):
        from games.tank.cups import _SCHEMA

        archive = PublicArchive("tank", self.db, threading.RLock())
        archive.CHECK_INTERVAL = 0
        flags = dict(running=False, busy=False)
        self.assertEqual(archive.cups(), [])
        self.db.executescript(_SCHEMA + """
            UPDATE matches SET result='win' WHERE id=1;
            INSERT INTO tank_cups VALUES(1,'春季杯 <test>',200,'[123]','running','secret');
            INSERT INTO cup_players(cup,player,model,label,phase,cast_model) VALUES
                (1,0,'secret|gpt-6-luna','private','ready','grok@secret|gpt-6-luna'),
                (1,1,'secret|kimi-k3','private','ready',NULL),
                (1,2,'secret|qwen','private','skipped',NULL);
            INSERT INTO cup_games(cup,number,round,seed,a,b,result) VALUES
                (1,1,1,123,0,1,'win'),(1,2,2,123,1,0,'');
        """)
        cup, = archive.cups()
        self.assertEqual(cup["players"], ["grok", "kimi"])
        self.assertNotIn("secret", str(cup))
        self.assertEqual([r["id"] for r in archive.history(flags)], [1])
        self.assertEqual([r["id"] for r in archive.matches()], [1])
        index = archive.history_index(flags)
        self.assertIs(archive.history_index(flags), index)

        def page(query="", lang="zh-CN"):
            return pages.history_content(lang, "game=tank&" + query,
                                         lambda *a, **kw: archive.history_index(flags), fragment=True)

        html = page()
        self.assertEqual(html.count("?cup=1"), 1)
        self.assertLess(html.index("?cup=1"), html.index("?match=1&amp;replay"))
        self.assertIn("春季杯 &lt;test&gt;", html)
        self.assertIn("1/2 局", html)
        self.assertNotIn("secret", html)
        self.assertIn("?cup=1", page("q=锦标赛+春季杯&model=grok&status=live"))
        self.assertNotIn("?cup=1", page("status=finished"))
        self.assertNotIn("?cup=1", page("model=qwen"))
        with self.db:
            self.db.execute("UPDATE cup_games SET result='draw' WHERE number=2")
            self.db.execute("UPDATE tank_cups SET status='finished'")
        self.assertIn('/en/games/tank?cup=1', page("q=tournament&status=finished", "en"))
        self.assertIn('2 局', page("status=finished"))
        self.assertNotIn("?cup=1", page("status=live"))

    def test_legacy_clocks_and_json_null(self):
        self.db.executescript("""
            INSERT INTO matches VALUES(4,100,2,'won','{"models":{"A":"gemini"}}');
            INSERT INTO calls VALUES(4,1,500,510), (4,2,210,220), (4,2,150,160), (4,3,800,810);
            UPDATE matches SET result='null' WHERE id=1;
        """)
        for game, stamp in (("starorbit", 220), ("tetris", 210)):
            rows = history_store.headers(game, self.db)
            old = next(row for row in rows if row["id"] == 4)
            self.assertEqual(old["ended"], stamp)
            self.assertTrue(old["estimated"])
            self.assertIsNone(next(row for row in rows if row["id"] == 1)["ended"])
        self.db.execute("UPDATE matches SET result='{}' WHERE id=1")
        self.assertTrue(history_store.headers("starorbit", self.db)[0]["ended"])

    def test_room_times_and_live_links(self):
        record = dict(id=-1, created=85000, latest=5, result="won",
                      config={"models": {"A": "真人", "B": "private|org/kimi"}})
        records = [record, dict(record, id=-2, started_at=84000)]
        rooms = history_store.private_matches("mafia", records)
        self.assertEqual({r["id"]: (r["started"], r["ended"]) for r in rooms},
                         {-1: (None, 85000), -2: (84000, 85000)})

        def fetch(game, **filters):
            rows = history_store.headers(game, self.db)
            return history_store.current(rows, dict(running=True, busy=False)) + rooms

        zh = pages.history_content("zh-CN", "game=mafia", fetch)
        self.assertIn('href="/games/mafia"', zh)
        self.assertIn('href="/games/mafia?match=-2&amp;replay"', zh)
        self.assertIn("结束时间", zh)
        self.assertIn("当前状态", zh)
        self.assertIn("进行中", zh)
        self.assertNotIn("private|", zh)
        en = pages.history_content("en", "game=mafia", fetch, fragment=True)
        self.assertIn('href="/en/games/mafia"', en)
        self.assertIn("Ended", en)
        self.assertIn("Finished", en)
        self.assertNotIn("开局", en)

    def test_model_search_uses_shared_character_names_and_brands(self):
        models = {
            "deepseek-v4-1-flash": ("蓝色大肥鱼", "蓝色小肥鱼", "深度求索"),
            "hy4-flash": ("混元四", "腾讯"),
            "mimo-v2.6-pro": ("小米", "Xiaomi"),
            "muse-ember-1.1": ("Meta",),
            "solar-mini-4-5": ("Upstage",),
            "local": ("本地模拟", "本地电脑"),
        }
        rows = [dict(game="tank", id=i, created=i, players=[name])
                for i, name in enumerate(models, 1)]
        for model, aliases in models.items():
            for alias in aliases:
                with self.subTest(alias=alias):
                    hits = history.search(rows, alias, {"tank": "坦克大战"})
                    self.assertEqual([m["players"] for m in hits], [[model]])
                    self.assertIn(history.normalize(alias), history.model_terms(model))

    def test_public_and_room_model_filters_use_public_ids(self):
        self.db.execute("""UPDATE matches SET config='{"models":{
            "A":"provider|org/kimi-k2:free","B":"server|workbuddy_4080:qwen3:35b"}}' WHERE id=1""")
        room = dict(id=-1, created=150, latest=2, result="won",
                    config={"models": {"A": "真人", "B": "secret|vendor/kimi-k2:free"}})
        rows = history_store.headers("mafia", self.db) + history_store.private_matches("mafia", [room])
        self.assertEqual(rows[0]["players"], ["kimi-k2", "qwen3"])
        fetch = lambda game, **kwargs: rows
        html = pages.history_content("zh-CN", "game=mafia&model=kimi-k2", fetch)
        self.assertIn("2 场", html)
        self.assertEqual(html.count('name="model" value="kimi-k2" aria-current="true"'), 1)
        self.assertNotIn('name="model" value="真人"', html)
        for private in ("secret", "workbuddy", "provider|", "not-started"):
            self.assertNotIn(private, html)
        unknown = pages.history_content("zh-CN", "game=mafia&model=%22%3E%3Cimg%3E", fetch)
        self.assertNotIn("<img>", unknown)
        self.assertNotIn('data-model="&quot;', unknown)
        self.assertIn("没有找到匹配的对局", unknown)

    @patch("aiarena.matches.history.time.time", return_value=2_000_000)
    def test_combined_filters_run_before_pagination(self, clock):
        def row(mid, age=60, model="gpt-6", **fields):
            return dict(id=mid, created=clock.return_value-age, game="tank", turns=1,
                        players=[model, "gemini-4"], **fields)

        rows = [row(i) for i in range(1, 17)] + [
            row(17, status="live"), row(18, status="paused"), row(19, model="gpt-6-luna"),
            row(20, age=86401), row(21, age=86400),
        ]
        calls = []

        def fetch(game, *, limit):
            calls.append((game, limit))
            return rows if game == "tank" else []

        query = "q=google&game=tank&status=finished&period=24h&model=gpt-6&category=action"
        html = pages.history_content("en", query, fetch)
        self.assertEqual(calls, [("tank", None)])
        self.assertIn("17 matches", html)
        self.assertIn('/en/history?' + query.replace("&", "&amp;") + "&amp;page=2", html)
        self.assertNotIn('data-filter="mafia"', html)
        second = pages.history_content("en", query + "&page=2", fetch, fragment=True)
        self.assertEqual(second.count('class="record"'), 2)
        self.assertIn("match=21&amp;replay", second)
        self.assertIn('class="reset" href="/en/history"', second)
        calls.clear()
        action = "game=mafia&status=paused&category=action"
        paused = pages.history_content("zh-CN", action, fetch)
        self.assertEqual(calls, [("tank", None), ("moto", None)])
        calls.clear()
        pages.history_content("zh-CN", action, fetch, spectator=False)
        available = set(history.CATEGORIES["action"]).intersection(pages.PUBLIC_GAMES)
        self.assertIn("hideseek", available)
        self.assertCountEqual(calls, [(game, None) for game in available])
        self.assertEqual(paused.count('class="record"'), 1)
        self.assertIn("match=18&amp;replay", paused)
        live = pages.history_content("zh-CN", "game=tank&status=live", fetch)
        self.assertEqual(live.count('class="record"'), 1)
        self.assertIn('href="/games/tank"', live)

    def test_strategy_tournaments_are_searchable_as_one_replay(self):
        with self.db:
            self.db.execute("""UPDATE matches SET config=json_set(config, '$.rounds', 4,
                              '$.decision_mode', 'program'), result='won' WHERE id=1""")
        for game in ("hideseek", "island"):
            rows = history_store.headers(game, self.db)
            self.assertEqual(rows[0]["rounds"], 4)
            self.assertNotIn("private|", str(rows))
            for lang, query, label in (("zh-CN", "锦标赛", "锦标赛 · 4 轮"), ("en", "tournament", "Tournament · 4 rounds")):
                html = pages.history_content(lang, f"game={game}&q={query}&category=strategy",
                                             lambda *a, **kw: rows, spectator=False)
                self.assertIn(label, html)
                self.assertIn(f"/games/{game}?match=1&amp;replay", html)
                self.assertNotIn("?cup=", html)

    def test_custom_dates_include_end_day_in_viewers_zone(self):
        # The spring transition in New York makes this a 23-hour calendar day.
        start = datetime.fromisoformat("2026-03-08T05:00:00+00:00").timestamp()
        end = start + 23 * 3600
        def fetch(game, **kwargs):
            return [dict(game=game, id=i, created=t, turns=1, players=["local"])
                    for i, t in enumerate([start-1, start, end-1, end], 1)]

        def render(first, last, zone="America/New_York"):
            query = urlencode({"game": "tank", "from": first, "to": last, "tz": zone})
            return pages.history_content("zh-CN", query, fetch)

        html = render("2026-03-08", "2026-03-08")
        self.assertEqual(html.count('class="record"'), 2)
        self.assertIn("match=2&amp;replay", html)
        self.assertIn("match=3&amp;replay", html)
        self.assertIn("tz=America%2FNew_York", html)
        self.assertIn("3 场", render("2026-03-08", ""))
        self.assertIn("3 场", render("2026-03-08", "2026-03-07"))
        self.assertIn("4 场", render("2026-02-31", "nonsense"))
        self.assertIn("tz=UTC", render("2026-03-08", "", "Not/AZone"))
