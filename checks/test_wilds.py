"""Cloudcape boundary tests. No provider receives a request."""

import json
import sqlite3
import threading
import unittest
from contextlib import closing
from types import SimpleNamespace
from unittest.mock import Mock, patch

from aiarena.http import auth, games
from aiarena.lobby import pages
from aiarena.matches import history_store
from aiarena.models import connections, usage_audit
from aiarena.registry import PLAYER_CATALOG, PUBLIC_GAMES
from games.wilds import guide, runner, snapshot


class Residents(unittest.TestCase):
    def setUp(self):
        self.body = {
            "model": guide.FREE,
            "scenario": "free",
            "state": {
                "name": guide.PLAYERS[0],
                "bag": {"石": 32, "木": 22, "灯": 3},
                "players": [],
                "stock": {"石": 63, "木": 63},
                "land": ["空草地"],
                "memory": [],
            },
            "turn": 1,
        }
        self.enterContext(
            patch.object(connections, "labels", return_value={guide.FREE: "Mock", guide.KIMI: "Kimi Mock"})
        )
        self.enterContext(patch.object(connections, "token_for", return_value=""))
        self.enterContext(
            patch.object(connections, "game_settings", return_value={"budget": 4096, "mode": "on"})
        )

    def test_page_and_player_catalog(self):
        self.assertIn("wilds", PUBLIC_GAMES)
        self.assertEqual(next(g for g in PLAYER_CATALOG if g["id"] == "wilds")["route"], "")
        for lang in pages.LANGUAGES:
            html = pages.render(
                lang, "/games/wilds", "replay&match=1", lambda *_a, **_k: [], spectator=False
            )
            self.assertIn(b"/games/wilds/game.js", html)
            self.assertIn(b"/api/games/wilds/status", html)

    def test_locked_to_owner(self):
        req = Mock(path="/api/games/wilds/plan")
        req.headers.get_content_type.return_value = "application/json"
        req.app.controls = {}
        access = req.server.access
        for audience in ["deny", "spectator", "owner"]:
            access.role.return_value = audience
            self.assertEqual(auth.authorize(req, req.path, False), audience == "owner")
        access.same_origin.return_value = False
        self.assertFalse(auth.authorize(req, req.path, False))

    def test_invalid_state_never_calls(self):
        chat = Mock()
        for bad in [
            {"model": "wrong"},
            {"scenario": "unknown"},
            {"turn": True},
            {"turn": 10000},
            {"model": guide.FREE.removesuffix(":free")},
            {"state": self.body["state"] | {"name": "陌生人"}},
            {"state": self.body["state"] | {"memory": ["a" * 9000]}},
            {"state": self.body["state"] | {"个人愿望": "建造"}},
        ]:
            with self.assertRaises(ValueError):
                guide.choose(self.body | bad, chat=chat)
        chat.assert_not_called()

    def test_no_goal_leaks(self):
        for mode in set(guide.SCENARIOS) - set(guide.RUNNABLE):
            chat = Mock()
            state = self.body["state"] | ({"life": {}} if mode in guide.LIFE else {})
            with self.assertRaises(ValueError):
                guide.choose(self.body | {"scenario": mode, "state": state}, chat=chat)
            chat.assert_not_called()
        for mode in guide.EXPERIMENTS:
            for name in guide.PLAYERS:
                scene = self.body["state"] | {"name": name}
                if mode in guide.LIFE:
                    scene["life"] = {}
                chat = Mock(return_value=('{"act":"wait"}', {}))
                guide.choose(self.body | {"scenario": mode, "state": scene}, chat=chat)
                prompts = chat.call_args.kwargs["messages"]
                for term in ("城堡", "共同愿望", "个人愿望", "庆祝搬到海湾"):
                    self.assertNotIn(term, str(prompts))
                self.assertEqual(chat.call_args.args[2], "nvidia/nemotron-3.5-super-vl:free")
                self.assertTrue(chat.call_args.kwargs["single_attempt"])
        chat = Mock(return_value=('{"act":"wait"}', {}))
        joint_state = self.body["state"] | {"land": ["各行x范围:从底到顶，_是空", "z=-1 -2~0:石石木"]}
        guide.choose(
            self.body | {"model": guide.KIMI, "scenario": "joint", "state": joint_state},
            chat=chat,
        )
        prompts = chat.call_args.kwargs["messages"]
        self.assertIn("城堡", prompts[0]["content"])
        self.assertEqual(chat.call_args.args[2], "workbuddy_4080:kimi-k3.2-flash")
        self.assertEqual(chat.call_args.kwargs["response_format"], {"type": "json_object"})
        payload = json.loads(prompts[1]["content"])
        self.assertIn("map", payload)
        self.assertIn("z=-1 ....333......", payload["map"])
        self.assertEqual(chat.call_args.args[5]["mode"], "on")
        guide.choose(
            self.body | {"model": guide.KIMI, "scenario": "joint", "state": joint_state, "retry": True},
            chat=chat,
        )
        self.assertEqual(chat.call_args.args[5]["mode"], "off")
        self.assertEqual(chat.call_args.args[5]["budget"], 2048)

    def test_validation(self):
        for invalid in [
            {"act": "build", "boxes": [[1, 2, 7, 1, 2, 1, "木"]]},
            {"act": "remove", "boxes": [[1, 1, 1, 1, 0, 1, "石"]]},
            {"act": "build", "boxes": [[1, 1, 1, 1, 1, 1, "灯"]] * 9},
            {"act": "go", "at": [False, 0]},
            {"act": "give", "mat": "石", "count": 2, "to": guide.PLAYERS[0]},
            {"act": "give", "mat": "灯", "count": 0, "to": guide.PLAYERS[1]},
            {"act": "gather", "mat": "灯"},
            {"act": "castle"},
            ["wait"],
        ]:
            with self.assertRaises(ValueError):
                guide.choose(self.body, chat=Mock(return_value=(json.dumps(invalid), {})))
        with self.assertRaises(ValueError):
            guide.choose(self.body, chat=Mock(return_value=('{"act":"wait"}', {"_finish": "length"})))
        self.assertEqual(
            guide.decision({"act": "go", "at": [0, -8], "thought": "secret"}, guide.PLAYERS[1]),
            {"act": "go", "at": [0, -8], "note": "", "plan": "", "say": ""},
        )

    def test_daily_choices(self):
        offer = {
            "act": "offer",
            "to": "阿澈",
            "mat": "果",
            "count": 1,
            "want": "木",
            "price": 4,
            "eat": False,
        }
        chat = Mock(return_value=(json.dumps(offer), {}))
        daily = self.body | {"scenario": "days", "turn": 15, "state": self.body["state"] | {"life": {}}}
        for invalid in [
            daily | {"turn": 16},
            daily | {"state": self.body["state"]},
            daily | {"scenario": "free", "turn": 1},
        ]:
            with self.assertRaises(ValueError):
                guide.choose(invalid, chat=chat)
        chat.assert_not_called()
        choice = guide.choose(daily, chat=chat)
        self.assertEqual(choice, offer | {"plan": "", "note": "", "say": ""})
        for action in [
            offer,
            {"act": "accept", "to": "阿澈"},
            {"act": "forage"},
            {"act": "rest"},
            {"act": "give", "mat": "果", "to": "阿澈", "count": 2},
        ]:
            with self.assertRaises(ValueError):
                guide.decision(action, "小栎")
            self.assertEqual(guide.decision(action, "小栎", days=True)["act"], action["act"])
        for action in [
            offer | {"to": "小栎"},
            offer | {"price": 0},
            offer | {"price": True},
            offer | {"want": "果"},
            offer | {"eat": "true"},
            {"act": "build", "boxes": [[0, 0, 1, 1, 1, 1, "果"]]},
            {"act": "accept", "to": "别人"},
        ]:
            with self.assertRaises(ValueError):
                guide.decision(action, "小栎", days=True)

    def test_no_assigned_identity_or_goal(self):
        action = {"act": "wait", "aim": "", "nature": "我的自述", "moment": 15, "eat": True}
        chat = Mock(return_value=(json.dumps(action), {}))
        for name in guide.PLAYERS:
            state = self.body["state"] | {"name": name, "life": {}}
            body = self.body | {"scenario": "lives", "state": state}
            self.assertEqual(guide.choose(body, chat=chat), action | {"say": "", "plan": "", "note": ""})
            prompts = chat.call_args.kwargs["messages"]
            self.assertEqual(json.loads(prompts[1]["content"]), state | {"turn": 1})
            for phrase in ["城堡", "合作", "小屋", "分工", "乔迁", "个人愿望", "共同愿望"]:
                self.assertNotIn(phrase, prompts[0]["content"])
            self.assertEqual(chat.call_args.args[5]["mode"], "on")
        for turn, retry, mode in [(1, True, "off"), (6, False, "on"), (25, False, "off")]:
            guide.choose(body | {"turn": turn, "retry": retry}, chat=chat)
            self.assertEqual(chat.call_args.args[5]["mode"], mode)
            self.assertEqual(
                chat.call_args.kwargs["response_format"], {"type": "json_object"} if retry else None
            )
        chat.reset_mock()
        with self.assertRaises(ValueError):
            guide.choose(body | {"turn": 26}, chat=chat)
        chat.assert_not_called()
        for invalid in [{"nature": []}, {"moment": 16}, {"moment": True}, {"aim": 42}]:
            with self.assertRaises(ValueError):
                guide.decision(action | invalid, name, days=True, continuation_turn=1)
        edge = {"act": "build", "boxes": [[6, 0, 8, 0, 1, 1, "石"]]}
        self.assertEqual(guide.decision(edge, name, days=True, continuation_turn=1)["boxes"], edge["boxes"])
        with self.assertRaises(ValueError):
            guide.decision(edge, name, days=True)
        edge["boxes"][0][2] = 9
        with self.assertRaises(ValueError):
            guide.decision(edge, name, days=True, continuation_turn=1)
        blank = guide.decision({"act": "wait"}, name, days=True, continuation_turn=1)
        self.assertNotIn("aim", blank)
        self.assertNotIn("nature", blank)

    def test_local_observation_and_optional_lesson(self):
        chat = Mock(return_value=('{"act":"wait"}', {}))
        state = self.body["state"] | {"life": {"听到": [], "受挫记录": [], "自己的经验": ""}}
        body = self.body | {"scenario": "nearby", "state": state}
        self.assertEqual(guide.choose(body, chat=chat), {"act": "wait", "say": "", "plan": "", "note": ""})
        prompt, data = chat.call_args.kwargs["messages"]
        self.assertEqual(json.loads(data["content"]), state | {"turn": 1})
        for word in ["城堡", "小屋", "合作", "分工", "邀请", "主动交流", *guide.PLAYERS]:
            self.assertNotIn(word, prompt["content"])
        self.assertEqual(chat.call_args.kwargs["response_format"], {"type": "json_object"})
        for lesson in ["", "留意脚下", "测" * 41]:
            chat.return_value = (json.dumps({"act": "rest", "moment": 40, "lesson": lesson}), {})
            self.assertEqual(guide.choose(body, chat=chat)["lesson"], lesson[:40])
        for invalid in [{"moment": 41}, {"lesson": None}, {"lesson": ["内容"]}]:
            chat.return_value = (json.dumps({"act": "rest", **invalid}), {})
            with self.assertRaises(ValueError):
                guide.choose(body, chat=chat)
        chat.return_value = ('{"act":"rest","moment":64}', {})
        self.assertEqual(guide.choose(body | {"turn": 25}, chat=chat)["moment"], 64)

        older = guide.decision(
            {"act": "rest", "moment": 40, "lesson": "ok"},
            "小栎",
            days=True,
            continuation_turn=1,
            nearby=True,
        )
        self.assertEqual(older["lesson"], "ok")

    def test_traces_do_not_assign_a_story(self):
        state = self.body["state"] | {"life": {"往来": [], "眼前留言": []}}
        body = self.body | {"scenario": "traces", "state": state}
        chat = Mock(return_value=('{"act":"wait"}', {}))
        self.assertEqual(guide.choose(body, chat=chat), {"act": "wait", "say": "", "plan": "", "note": ""})
        prompt, scene = chat.call_args.kwargs["messages"]
        for word in ["城堡", "庭院", "合作", "约定", "邀请", "帮忙", *guide.PLAYERS]:
            self.assertNotIn(word, prompt["content"])
        self.assertEqual(json.loads(scene["content"]), state | {"turn": 1})
        for sign in ["", "文字", "字" * 42]:
            chat.return_value = (json.dumps({"act": "rest", "sign": sign, "moment": 65}), {})
            self.assertEqual(guide.choose(body, chat=chat)["sign"], sign[:32])
        for invalid in [{"sign": []}, {"sign": None}, {"moment": 66}]:
            chat.return_value = (json.dumps({"act": "wait", **invalid}), {})
            with self.assertRaises(ValueError):
                guide.choose(body, chat=chat)

    def test_each_replay_is_bounded(self):
        from aiarena.paths import PUBLIC

        raw = (PUBLIC / "games/wilds/replays.js").read_text()
        data = json.loads(raw.partition("export const replays = ")[2])
        self.assertEqual(set(data), set(guide.SCENARIOS))
        for scenario, group in data.items():
            self.assertEqual(
                len(group),
                guide.CONTINUATION
                if scenario in guide.PREVIOUS_TURNS
                else 15
                if scenario in guide.LIFE
                else 8,
            )
            for number, turn in enumerate(group, 1):
                self.assertEqual(len(turn), 3)
                for name, action in zip(guide.PLAYERS, turn):
                    if scenario == "team" and number == 8 and name == guide.PLAYERS[0]:
                        self.assertIsNone(action)
                        continue
                    self.assertEqual(
                        guide.decision(
                            action,
                            name,
                            days=scenario in guide.LIFE,
                            scenario=scenario,
                            continuation_turn=number if scenario in guide.PREVIOUS_TURNS else None,
                        ),
                        action | {"note": "", "plan": ""},
                    )

    def test_manager_unlimited_turns_and_manual_finish(self):
        import tempfile
        from pathlib import Path

        with tempfile.TemporaryDirectory() as tmp:
            mgr = runner.WildsManager(Path(tmp) / "wilds.db")
            try:
                mid = mgr.active_id()
                self.assertEqual(mgr.match_info(mid)["config"]["max_turns"], 0)
                cur = mgr.frame(mid, 0)["state"]
                for _ in range(9):
                    actions = {
                        name: {"act": "build", "boxes": [[-5, i - 4, -5, i - 4, 1, 1, "石"]], "say": ""}
                        if cur["turn"] == i
                        else {"act": "wait", "say": ""}
                        for i, name in enumerate(guide.PLAYERS)
                    }
                    nxt, _ = mgr.simulate(cur, actions)
                    self.assertEqual(nxt["result"], "")
                    with mgr.db:
                        mgr.db.execute(
                            "INSERT OR REPLACE INTO frames(match_id,turn,state,events) VALUES(?,?,?,?)",
                            (mid, nxt["turn"], json.dumps(nxt, ensure_ascii=False), "[]"),
                        )
                        mgr.db.execute("UPDATE matches SET latest=? WHERE id=?", (nxt["turn"], mid))
                    cur = nxt
                self.assertEqual(cur["turn"], 9)
                self.assertGreater(cur["site"]["blocks"], 0)
                # Before manual finish, it must NOT appear in finished recent matches.
                self.assertEqual(history_store.recent_matches({"wilds": mgr.listing()}), [])
                # Manual finish marks it done and exposes it in recent matches.
                mgr.control({"action": "finish"})
                info = mgr.match_info(mid)
                self.assertIn("手动结束", info["result"])
                recent = history_store.recent_matches({"wilds": mgr.listing()})
                self.assertEqual(len(recent), 1)
                self.assertEqual(recent[0]["game"], "wilds")
                self.assertEqual(recent[0]["turns"], 9)
            finally:
                mgr.close()

    def test_open_world_bounds_and_self_correcting_retry(self):
        import tempfile
        from pathlib import Path

        # Legacy mode still rejects out-of-bounds coordinates.
        with self.assertRaises(ValueError):
            guide.decision({"act": "build", "boxes": [[10, -10, 10, -10, 7, 7, "石"]]}, guide.PLAYERS[0])
        with self.assertRaises(ValueError):
            guide.decision({"act": "go", "at": [25, -30]}, guide.PLAYERS[0])
        # Open-world mode accepts wide coordinates and heights > 6.
        far_build = guide.decision(
            {"act": "build", "boxes": [[25, -30, 25, -30, 12, 12, "石"]]},
            guide.PLAYERS[0],
            open_world=True,
        )
        self.assertEqual(far_build["boxes"][0][4], 12)
        far_go = guide.decision({"act": "go", "at": [25, -30]}, guide.PLAYERS[0], open_world=True)
        self.assertEqual(far_go["at"], [25, -30])
        # choose_seat passes json_object for free mode and includes last_error on retry.
        with patch.object(connections, "chat", return_value=('{"act":"wait"}', {})) as mock_chat:
            guide.choose_seat(
                guide.KIMI,
                "free",
                1,
                self.body["state"],
                retry=True,
                last_error="无效方块",
            )
            self.assertEqual(mock_chat.call_args.kwargs["response_format"], {"type": "json_object"})
            self.assertIn("无效方块", mock_chat.call_args.kwargs["messages"][1]["content"])
        # Open-world simulate handles moving and building beyond old limits (and h > 6).
        with tempfile.TemporaryDirectory() as tmp:
            mgr = runner.WildsManager(Path(tmp) / "wilds.db")
            try:
                mid = mgr.create(906, mgr.default_models(), max_turns=0, scenario="free")
                cur = mgr.frame(mid, 0)["state"]
                self.assertTrue(cur["open"])
                actions = {
                    guide.PLAYERS[0]: {
                        "act": "build",
                        "boxes": [[0, -4, 0, -4, 1, 8, "石"]],
                        "say": "高塔",
                    },
                    guide.PLAYERS[1]: {"act": "go", "at": [14, -4], "say": "去东边"},
                    guide.PLAYERS[2]: {"act": "wait", "say": ""},
                }
                nxt, _ = mgr.simulate(cur, actions)
                self.assertEqual(nxt["site"]["highest"], 8)
                self.assertEqual(nxt["site"]["blocks"], 8)
                self.assertNotIn("超出施工范围", nxt["players"][guide.PLAYERS[0]]["result"])
                # Rich open-world palette + terrain perception + chat history + open gather.
                for mat in ("瓦", "白石", "樱花"):
                    self.assertEqual(
                        guide.decision(
                            {"act": "build", "boxes": [[0, 0, 0, 0, 1, 1, mat]]},
                            guide.PLAYERS[0],
                            open_world=True,
                        )["boxes"][0][6],
                        mat,
                    )
                    with self.assertRaises(ValueError):
                        guide.decision(
                            {"act": "build", "boxes": [[0, 0, 0, 0, 1, 1, mat]]},
                            guide.PLAYERS[0],
                        )
                self.assertEqual(
                    guide.decision({"act": "gather", "mat": "瓦"}, guide.PLAYERS[0], open_world=True)[
                        "mat"
                    ],
                    "瓦",
                )
                obs_far = nxt["observations"][guide.PLAYERS[1]]
                obs_near = nxt["observations"][guide.PLAYERS[2]]
                self.assertIn("nearby_terrain", obs_far)
                self.assertIn("landmarks", obs_far)
                self.assertIn("heard", obs_far)
                self.assertIn("time", obs_far)
                self.assertIn("notebook", obs_far)
                # Distance-limited say (<=10): player 2 (near) hears it, player 1 (at [14,-4]) does not.
                self.assertFalse(
                    any(m["by"] == guide.PLAYERS[0] and m["text"] == "高塔" for m in obs_far["heard"])
                )
                self.assertTrue(
                    any(m["by"] == guide.PLAYERS[0] and m["text"] == "高塔" for m in obs_near["heard"])
                )
                nxt2, _ = mgr.simulate(
                    nxt,
                    {
                        guide.PLAYERS[0]: {"act": "gather", "mat": "瓦", "say": ""},
                        guide.PLAYERS[1]: {"act": "go", "at": [0, -24], "say": ""},
                        guide.PLAYERS[2]: {"act": "wait", "say": ""},
                    },
                )
                self.assertIn("取材 16 块瓦", nxt2["players"][guide.PLAYERS[0]]["result"])
                self.assertIn("前方是海面不可走", nxt2["players"][guide.PLAYERS[1]]["result"])
                # Test spatial sound (whisper privacy, say range, shout island-wide),
                # ground signs, approach, mood, and private notebooks.
                social = mgr.simulate(
                    nxt2,
                    {
                        guide.PLAYERS[0]: {
                            "act": "approach",
                            "to": guide.PLAYERS[1],
                            "whisper_to": guide.PLAYERS[1],
                            "whisper": "秘密暗号",
                            "sign": "路过留字",
                            "mood": "开心",
                            "self_note": "我的私密日记",
                            "impressions": {guide.PLAYERS[1]: "挺靠谱"},
                            "say": "",
                        },
                        guide.PLAYERS[1]: {
                            "act": "go",
                            "at": [20, 0],
                            "shout": "大家听见了吗",
                            "say": "小声说",
                        },
                        guide.PLAYERS[2]: {"act": "wait", "say": ""},
                    },
                )[0]
                obs0 = social["observations"][guide.PLAYERS[0]]
                obs1 = social["observations"][guide.PLAYERS[1]]
                obs2 = social["observations"][guide.PLAYERS[2]]
                # Whisper delivered to speaker & target (if within 4) and NEVER to 3rd player.
                self.assertFalse(any(m.get("text") == "秘密暗号" for m in obs2["heard"]))
                # Shout heard by everyone regardless of distance.
                for o in (obs0, obs1, obs2):
                    self.assertTrue(
                        any(
                            m.get("kind") == "shout" and m.get("text") == "大家听见了吗" for m in o["heard"]
                        )
                    )
                # Private notebook is NOT leaked to others.
                self.assertEqual(obs0["notebook"]["self"], "我的私密日记")
                self.assertEqual(obs0["notebook"]["people"].get(guide.PLAYERS[1]), "挺靠谱")
                self.assertEqual(obs1["notebook"]["self"], "")
                self.assertEqual(obs2["notebook"]["self"], "")
                # Ground sign recorded.
                self.assertTrue(any(s["text"] == "路过留字" for s in social["signs"]))
                # Decision validation for whisper/approach/impressions.
                self.assertEqual(
                    guide.decision(
                        {
                            "act": "approach",
                            "to": guide.PLAYERS[1],
                            "whisper_to": guide.PLAYERS[1],
                            "whisper": "hi",
                        },
                        guide.PLAYERS[0],
                        open_world=True,
                    )["whisper_to"],
                    guide.PLAYERS[1],
                )
                with self.assertRaises(ValueError):
                    guide.decision(
                        {"act": "wait", "whisper_to": guide.PLAYERS[0], "whisper": "hi"},
                        guide.PLAYERS[0],
                        open_world=True,
                    )
                # Verify queued finish works while busy and 3 consecutive all-wait turns auto-pause.
                mgr.status["busy"] = True
                mgr.status["running"] = True
                mgr.control({"action": "finish"})
                self.assertFalse(mgr.status["running"])
                self.assertTrue(mgr._finish_after)
                nxt3, _ = mgr.simulate(nxt2, {name: {"act": "wait", "say": ""} for name in guide.PLAYERS})
                self.assertIn("手动结束", nxt3["result"])
                self.assertFalse(mgr._finish_after)
                mgr.status.update(busy=False, running=True, error="")
                idle = nxt2
                for _ in range(3):
                    idle, _ = mgr.simulate(
                        idle, {name: {"act": "wait", "say": ""} for name in guide.PLAYERS}
                    )
                self.assertFalse(mgr.status["running"])
                self.assertIn("连续 3 轮全员停留", mgr.status["error"])
            finally:
                mgr.close()
        # Verify anti-repetition nudge triggers when recent chat repeats idle platitudes.
        with patch.object(connections, "chat", return_value=('{"act":"wait"}', {})) as mock_chat:
            guide.choose_seat(
                guide.KIMI,
                "free",
                5,
                self.body["state"] | {"heard": [{"turn": 4, "by": "小栎", "text": "夜深灯暖，静静陪着"}]},
            )
            self.assertIn("换个真实行动", mock_chat.call_args.kwargs["messages"][1]["content"])

    def test_cache_metering_shapes_and_vision_snapshot(self):
        import tempfile
        from pathlib import Path

        # 1) Cache & reasoning tokens extracted from nested OpenAI-compatible usage details.
        counters = {
            "prompt_tokens": 1200,
            "completion_tokens": 200,
            "prompt_tokens_details": {"cached_tokens": 800},
            "completion_tokens_details": {"reasoning_tokens": 90},
        }
        with patch.object(connections, "chat", return_value=('{"act":"wait"}', counters)):
            res = guide.choose_seat(guide.KIMI, "free", 1, self.body["state"])
        self.assertEqual(res["cached_tokens"], 800)
        self.assertEqual(res["reasoning_tokens"], 90)
        self.assertEqual(res["input_tokens"], 1200)
        self.assertEqual(res["output_tokens"], 200)

        # 2) Pure-stdlib isometric PNG snapshot renders valid PNG bytes.
        png = snapshot.render_isometric_png(
            [[0, 0, 1, "白石"], [0, 0, 2, "瓦"], [2, 0, 1, "樱花"]],
            {"小栎": [1, 1, 1]},
            size=192,
        )
        self.assertTrue(png.startswith(b"\x89PNG\r\n\x1a\n"))

        # 3) Vision image_url payload + graceful fallback to text on 400 rejection.
        calls = []

        def fake_chat(*args, **kwargs):
            calls.append(kwargs["messages"][-1]["content"])
            if len(calls) == 1:
                raise RuntimeError("400 image_url not supported")
            return '{"act":"wait"}', counters

        with patch.object(connections, "chat", side_effect=fake_chat):
            out = guide.choose_seat(guide.KIMI, "free", 2, self.body["state"], image_b64="AAAA")
        self.assertTrue(out["vision_unsupported"])
        self.assertIsInstance(calls[0], list)
        self.assertEqual(calls[0][1]["type"], "image_url")
        self.assertIsInstance(calls[1], str)

        # 4) Geometric shapes (hollow / roof / arch) validate and simulate properly.
        for shape in ("solid", "hollow", "roof", "arch"):
            self.assertEqual(
                guide.decision(
                    {"act": "build", "boxes": [[0, 0, 4, 4, 1, 3, "白石", shape]]},
                    guide.PLAYERS[0],
                    open_world=True,
                )["boxes"][0][7],
                shape,
            )
        with tempfile.TemporaryDirectory() as tmp:
            mgr = runner.WildsManager(Path(tmp) / "wilds.db")
            try:
                cur = mgr.frame(mgr.active_id(), 0)["state"]
                nxt, _ = mgr.simulate(
                    cur,
                    {
                        guide.PLAYERS[0]: {
                            "act": "build",
                            "boxes": [[-5, -5, -1, -1, 1, 2, "白石", "hollow"]],
                            "say": "",
                        },
                        guide.PLAYERS[1]: {
                            "act": "build",
                            "boxes": [[1, -1, 5, 3, 1, 3, "瓦", "roof"]],
                            "say": "",
                        },
                        guide.PLAYERS[2]: {
                            "act": "build",
                            "boxes": [[1, -6, 5, -6, 1, 3, "石", "arch"]],
                            "say": "",
                        },
                    },
                )
                # Hollow 5x5x2 perimeter = 16 * 2 = 32 blocks (< 40 solid).
                self.assertEqual(nxt["players"][guide.PLAYERS[0]]["built"], 32)
                self.assertGreater(nxt["players"][guide.PLAYERS[1]]["built"], 0)
                self.assertEqual(nxt["players"][guide.PLAYERS[2]]["built"], 13)  # 5x3=15 minus 2 doorway
            finally:
                mgr.close()

    def test_island_rules_and_reconstruction(self):
        settings = {"scenario": "island", "open_world": True}
        a, b, c = guide.PLAYERS
        self.assertEqual(
            guide.decision({"act": "give", "to": b, "mat": "果", "count": 1}, a, **settings)["mat"], "果"
        )
        for invalid in [
            {"act": "kick", "at": [0, 92]},
            {"act": "wait", "eat": "true"},
            {"act": "forage", "at": [1]},
            {"act": "gather", "mat": "灯"},
            {"act": "build", "boxes": [[-85, -85, 85, 85, 1, 4, "木"]]},
        ]:
            with self.assertRaises(ValueError):
                guide.decision(invalid, a, **settings)
        with self.assertRaises(ValueError):
            guide.decision({"act": "kick", "at": [0, 1]}, a, open_world=True, scenario="free")
        payload = {"scenario": "island", "seed": 906}
        initial = runner._run_sim(payload)
        obs = initial["observations"][a]
        self.assertEqual(obs["weather"]["天"], "小雨")
        chat = Mock(return_value=('{"act":"kick","at":[3,1]}', {}))
        out = guide.choose_seat(guide.FREE, "island", 1, obs | {"memory": [{"result": "休息"}]}, chat=chat)
        messages = chat.call_args.kwargs["messages"]
        self.assertNotIn("城堡", messages[0]["content"])
        self.assertNotIn("不妨", messages[1]["content"])
        self.assertFalse(out["failed"])
        wait = {"act": "wait"}
        first = runner._run_sim(payload | {"next_decisions": [out["action"], wait, wait]})
        self.assertEqual(first["ball"], [3, 1])
        self.assertIn("截住", first["players"][c]["result"])
        self.assertEqual(first["weather"], initial["next_weather"])
        self.assertGreater(first["players"][b]["wet"], 0)
        replay = runner._run_sim(payload | {"history_turns": first["all_turns"]})
        for key in ["players", "observations", "ball", "weather", "next_weather"]:
            self.assertEqual(replay[key], first[key])

    def test_metered_route(self):
        db = self.enterContext(closing(sqlite3.connect(":memory:")))
        usage = SimpleNamespace(db=db, lock=threading.Lock())
        req = Mock(path="/api/games/wilds/plan")
        req.app.usage = usage
        result = {
            "act": "build",
            "boxes": [[-1, 2, 1, 2, 1, 3, "石"]],
            "say": "放一排石头",
            "plan": "加高",
            "note": "材料充足",
        }
        with patch.object(
            connections,
            "chat",
            return_value=(json.dumps(result), {"prompt_tokens": 12, "completion_tokens": 8}),
        ) as chat:
            games.post(req, req.path, self.body)
            self.assertTrue(chat.call_args.kwargs["single_attempt"])
            req.send.assert_called_once_with(result, cache="no-store")
        with patch.object(connections, "chat", side_effect=OSError("offline")), self.assertRaises(OSError):
            games.post(req, req.path, self.body)
        data = usage_audit.batch({"extra": (db, usage.lock)})
        self.assertEqual(len(data["rows"]), 2)
        rows = [dict(zip(data["fields"], row)) for row in data["rows"]]
        self.assertEqual([row["failed"] for row in rows], [1, 0])
        self.assertEqual((rows[1]["game"], rows[1]["input"], rows[1]["output"]), ("wilds", 12, 8))
        self.assertNotIn(self.body["state"]["land"][0], repr(rows))
        self.assertNotIn(result["say"], repr(rows))
