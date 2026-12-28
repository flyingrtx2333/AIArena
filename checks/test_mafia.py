"""Unit tests for Shadow Council (Werewolf / Mafia) engine, AI, and SQLite runner."""

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from games import CATALOG, global_leaderboard
from games.mafia import ai as mafia_ai
from games.mafia import engine as mafia_engine
from games.mafia.names import roster, speaker_text, view_frame, view_response


class TestMafiaEngine(unittest.TestCase):
    def test_edge_victory_only_after_eliminating_a_whole_group(self):
        for keep, expected in (("ABCE", ""), ("ABD", "屠民"), ("BC", "神民全灭"), ("E", "全狼出局")):
            with self.subTest(keep=keep):
                st = mafia_engine.standard(4041)
                for seat, p in st["players"].items():
                    p["alive"] = seat in keep
                mafia_engine.check_winner(st)
                self.assertEqual(st["win_reason"], expected)

    def test_no_phantom_actions_on_an_empty_night(self):
        for size in (6, 8, 12):
            state = mafia_engine.standard(4041, mafia_engine.default_seats(size))
            actions = {s: {} for s in state["seats"]}
            self.assertIsNone(mafia_engine.choose_wolf_target(state, actions))
            after, _ = mafia_engine.step_night(state, actions)
            self.assertEqual(after["wolf_history"], [])
            self.assertEqual(after["seer_checks"], [])
            self.assertEqual(after["last_night"]["killed"], [])

    def test_witch_last_poison_precedes_edge_and_no_day_limit(self):
        st = mafia_engine.standard(4041)
        st["players"]["D"]["alive"] = st["players"]["B"]["alive"] = False
        nxt, _ = mafia_engine.step_night(st, {"C":{"target":"A"}, "A":{"action":"poison","target":"C"}})
        self.assertEqual((nxt["winner_team"],nxt["win_reason"]), ("good","全狼出局"))
        st.update(day=8, phase="day_vote")
        nxt, _ = mafia_engine.step_day_vote(st, {})
        self.assertEqual((nxt["winner_team"],nxt["day"]), ("",9))
        nxt, _ = mafia_engine.step_day_vote(st, {"C":{"target":"A"}})
        self.assertEqual(nxt["win_reason"], "屠神")

    def test_hunter_can_save_last_edge_but_poison_blocks_shot(self):
        st = mafia_engine.standard(77, mafia_engine.default_seats(8))
        hunter = mafia_engine.alive_seats(st, role="hunter")[0]
        wolf = mafia_engine.alive_seats(st, role="wolf")[0]
        witch = mafia_engine.alive_seats(st, role="witch")[0]
        for s, p in st["players"].items():
            p["alive"] = s in (hunter, wolf) or p["role"] == "villager"
        actions = {wolf: {"target": hunter}, hunter: {"hunter_target": wolf}}
        nxt, _ = mafia_engine.step_night(st, actions)
        self.assertEqual(nxt["winner_team"], "good")
        st["players"][witch]["alive"] = True
        actions[witch] = {"action":"poison","target":hunter}
        nxt, _ = mafia_engine.step_night(st, actions)
        self.assertTrue(nxt["players"][wolf]["alive"])
        self.assertEqual(nxt["players"][hunter]["death_cause"], "毒杀")
        victim = mafia_engine.alive_seats(st, role="villager")[0]
        actions[witch]["target"] = victim
        view = mafia_ai._hunter_view(st, hunter, actions=actions)
        self.assertIsNone(mafia_ai._validate(view, hunter, "hunter_shot", {"target":victim}))
        self.assertEqual(mafia_ai._validate(view, hunter, "hunter_shot", {"target":"pass"})["target"], "")
        self.assertTrue(st["players"][victim]["alive"])

    def test_double_save_only_spends_both_on_six_player_opening(self):
        st = mafia_engine.standard(4041)
        witch = mafia_engine.alive_seats(st, role="witch")[0]
        actions = {s: {"target": witch} for s in mafia_engine.alive_seats(st, role="wolf")}
        actions[witch] = {"action": "save"}
        parsed = mafia_ai._validate(st, witch, "night", actions[witch], {"wolf_target": witch})
        self.assertEqual(parsed["action"], "save")
        self.assertEqual(parsed["target"], witch)
        result, events = mafia_engine.step_night(st, actions)
        self.assertTrue(result["players"][witch]["alive"])
        self.assertEqual(result["witch_potions"], {"heal":False,"poison":False})
        self.assertEqual(result["last_night"]["saved"], witch)
        self.assertTrue(any(e.get("self_save") for e in events))
        self.assertFalse(any("双药" in row["text"] for row in result["log"] if not row["secret"]))
        for case in ("old", "late", "no_poison", "eight"):
            with self.subTest(case=case):
                st = mafia_engine.standard(4041, mafia_engine.default_seats(8 if case == "eight" else 6))
                if case == "old":
                    st.pop("double_save")
                if case == "late":
                    st["day"] = 2
                if case == "no_poison":
                    st["witch_potions"]["poison"] = False
                witch = mafia_engine.alive_seats(st, role="witch")[0]
                actions = {s: {"target":witch} for s in mafia_engine.alive_seats(st,role="wolf")}
                actions[witch] = {"action":"save"}
                parsed = mafia_ai._validate(st, witch, "night", actions[witch], {"wolf_target":witch})
                self.assertEqual(parsed["action"], "pass")
                result, _ = mafia_engine.step_night(st, actions)
                self.assertFalse(result["players"][witch]["alive"])
                self.assertTrue(result["witch_potions"]["heal"])

    def test_no_rule_player_or_dialogue_on_model_failure(self):
        state = mafia_engine.standard(4041)
        with patch.object(mafia_ai.connections, "chat", side_effect=OSError("offline")) as chat, \
                patch.object(mafia_ai.connections, "token_for", return_value=""):
            for key in (None, "", "local", "unknown", "provider|", "|model"):
                with self.assertRaises(ValueError):
                    mafia_ai._call_model(state, "A", key, "day_speech", {})
            chat.assert_not_called()
            for phase in ("day_speech", "day_vote", "farewell"):
                state["phase"] = phase
                if phase == "farewell":
                    state = mafia_engine.standard(4041, list("ABCDEF"))
                    mafia_engine.begin_words(state, ["A"])
                move, row = mafia_ai._call_model(state, "A", "openai|test", phase, {"A": "openai|test"})
                self.assertEqual(move, {})
                self.assertTrue(row["failed"])
                self.assertEqual(json.loads(row["response"]), {})

    def test_night_does_not_stream_even_the_actor_or_retry(self):
        api = mafia_ai.connections
        st = mafia_engine.standard(4041)
        signals = []
        with patch.object(api, "token_for", return_value=""), \
                patch.object(api, "chat", side_effect=[("", {"_finish": "length"}),
                    ('{"target":"E"}', {"_thought": "PRIVATE"})]) as send:
            move, row = mafia_ai._call_model(st, "D", "openai|test", "night", {},
                                            on_stream=lambda *args: signals.append(args))
            self.assertEqual(move["target"], "E")
            self.assertEqual(send.call_count, 2)
            self.assertTrue(all(c.kwargs["publish"] is None for c in send.call_args_list))
            self.assertEqual(signals, [])
            self.assertEqual(row["thought"], "")

    def test_only_speaker_lights_up_in_mixed_wave(self):
        from games.mafia import room

        jobs = {s: (s, phase, {}) for s, phase in zip("ABCDE",
                ("night", "listen", "hunter_shot", "whisper", "day_speech"))}
        signals = []
        list(room.collect(jobs, dict.fromkeys(jobs, "openai|test"), lambda task: ({}, None),
                          acting=lambda *args: signals.append(args)))
        self.assertEqual(signals, [("E", ""), ("E", None)])
        signals.clear()
        list(room.collect(jobs, dict.fromkeys(jobs, "openai|test"), lambda task: ({}, None),
                          acting=lambda *args: signals.append(args), cancelled=set(jobs)))
        self.assertEqual(signals, [("E", ""), ("E", None)])

    @patch.dict("games.mafia.runner.MODELS", {"openai|test":"test", "openai|other":"other"}, clear=True)
    def test_historical_failure_is_redacted_without_losing_retry_status(self):
        from games.mafia.runner import MafiaManager

        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {"ORBIT_MAFIA_DB": str(Path(tmp)/"mafia.db")}):
            mgr = MafiaManager()
            try:
                mid = mgr.create(4041, dict.fromkeys("ABCDEF", "openai|test"))
                mgr._record_calls(mid, 0, [{"failed": msg} for msg in
                    ("PRIVATE，已重试", "响应超时，PRIVATE", "请求受限，保留行动，自动重试")])
                calls = mgr.calls(mid)
                self.assertNotIn("PRIVATE", str(calls))
                self.assertEqual([c["retried"] for c in calls], [True, False, True])
                self.assertEqual(calls[-1]["failed"], "请求受限，保留行动，自动重试")
            finally:
                mgr.db.close()

    def test_role_distribution_and_determinism(self):
        s1 = mafia_engine.standard(4041, mafia_engine.default_seats(6))
        s2 = mafia_engine.standard(4041, mafia_engine.default_seats(6))
        roles1 = [s1["players"][s]["role"] for s in s1["seats"]]
        roles2 = [s2["players"][s]["role"] for s in s2["seats"]]
        self.assertEqual(roles1, roles2)
        self.assertEqual(sorted(roles1), sorted(mafia_engine.ROLE_ROSTERS[6]))

        s8 = mafia_engine.standard(77, mafia_engine.default_seats(8))
        roles8 = [s8["players"][s]["role"] for s in s8["seats"]]
        self.assertEqual(sorted(roles8), sorted(mafia_engine.ROLE_ROSTERS[8]))
        self.assertIn("hunter", roles8)

    def test_hunter_shot_on_exile_and_wolf_win(self):
        st = mafia_engine.standard(77, mafia_engine.default_seats(8))
        hunter = mafia_engine.alive_seats(st, role="hunter")[0]
        wolves = mafia_engine.alive_seats(st, team="wolf")
        goods = mafia_engine.alive_seats(st, team="good")
        st["phase"] = "day_vote"

        # Leave only 2 wolves, hunter, and 1 other good
        keep = {wolves[0], wolves[1], hunter}
        other_good = next(s for s in goods if s != hunter)
        keep.add(other_good)
        for s in st["seats"]:
            if s not in keep:
                st["players"][s]["alive"] = False

        votes = {s: {"target": hunter, "reason": "放逐测试"} for s in keep if s != hunter}
        nxt, evs = mafia_engine.step_day_vote(
            st, votes, hunter_shot={"target": other_good, "note": "误伤"}
        )
        self.assertFalse(nxt["players"][hunter]["alive"])
        self.assertFalse(nxt["players"][other_good]["alive"])
        self.assertEqual(nxt["players"][other_good]["death_cause"], "猎人带走")
        self.assertEqual(nxt["winner_team"], "wolf")
        self.assertEqual(nxt["phase"], "done")

    def test_spoken_names_leave_decision_ids_intact(self):
        models = dict(zip("ABCDEFGH", [
            "fly|dashscope:deepseek-v4.1", "fly|moonshot:kimi-k3", "fly|tencent:HY4-flash",
            "fly|zhipu:GLM-5.4", "openai|gpt-5", "gemini|gemini-3.5", "x|grok-4", "fly|qwen3",
        ]))
        render = speaker_text(models)
        self.assertEqual(list(roster(models).values()), ["蓝色大肥鱼", "Kimi", "混元四", "智谱", "GPT", "Gemini", "Grok", "千问"])
        self.assertEqual(render("A号跟B，C号位投D。E、F、G 号，AB双狼？"), "蓝色大肥鱼跟Kimi，混元四投智谱。GPT、Gemini、Grok，蓝色大肥鱼、Kimi双狼？")
        self.assertEqual(render("GPT、AI、PK、Kimi和HY4聊GLM-5.4"), "GPT、AI、PK、Kimi和混元四聊智谱")
        self.assertEqual(render("一号查杀2号"), "蓝色大肥鱼查杀Kimi")
        frame = {"state": {"log":[{"seat":"A","target":"D","text":"投给 D 号"}],
                           "last_speeches":[{"seat":"B","text":"G，被我逮到了吧？"}],
                           "wolf_history":[{"seat":"C","target":"B","note":"刀B"}]},
                 "events":[{"type":"speech","seat":"B","text":"G，被我逮到了吧？"}]}
        view_frame(frame,models)
        self.assertEqual(frame["state"]["log"][0], {"seat":"A","target":"D","text":"投给智谱"})
        self.assertEqual(frame["state"]["last_speeches"][0]["text"], frame["events"][0]["text"])
        self.assertEqual(frame["state"]["wolf_history"][0]["note"], "刀Kimi")
        response = json.loads(view_response('{"speech":"点E","suspect":"E"}',render))
        self.assertEqual(response, {"speech":"点GPT", "suspect":"E"})
        self.assertEqual(len(set(roster(dict.fromkeys("ABCDEFGH",models["A"])).values())),8)

class TestMafiaRunnerAndHub(unittest.TestCase):
    @patch.dict("games.mafia.runner.MODELS", {"openai|test":"test", "openai|other":"other"}, clear=True)
    def test_both_retired_formats_are_read_only(self):
        from games.mafia.runner import MafiaManager

        with patch.dict(os.environ, {"ORBIT_MAFIA_DB": ":memory:"}):
            mgr = MafiaManager()
            self.addCleanup(mgr.db.close)
            for autonomous in (False, True):
                mid = mgr.create(4041, dict.fromkeys("ABCDEF", "openai|test"))
                cfg = mgr.match_info(mid)["config"]
                cfg.pop("dark")
                state = mafia_engine.standard(4041)
                state.pop("dark")
                if not autonomous:
                    state.pop("_agency")
                    state.pop("autonomous")
                mgr.db.execute("UPDATE matches SET config=? WHERE id=?", (json.dumps(cfg), mid))
                mgr.db.execute("UPDATE frames SET state=? WHERE match_id=?", (json.dumps(state), mid))
                self.assertEqual(mgr.frame(mid, 0)["state"]["log"], state["log"])
                for action in ("resume", "play", "step", "seat_model"):
                    with self.assertRaisesRegex(ValueError, "仅供回看"):
                        mgr.control({"action": action, "target": mid})
                self.assertFalse(mgr.status["running"])
                with self.assertRaisesRegex(ValueError, "仅供回看"):
                    mafia_ai._call_model(state, "A", "openai|test", "night", cfg["models"])

    def test_catalog_and_leaderboard_support_mafia(self):
        mafia = next(item for item in CATALOG if item["id"] == "mafia")
        self.assertEqual(mafia["status"], "live")
        self.assertEqual(mafia["route"], "/games/mafia")
        lb = global_leaderboard(
            [],
            [],
            [],
            labels={"m1": "Model 1"},
            mafia_matches=[
                {
                    "winner": "A,C",
                    "result": "狼人阵营胜",
                    "config": {"models": {"A": "m1", "B": "m2", "C": "m3"}},
                }
            ],
        )
        m1 = next(r for r in lb if r["model_key"] == "m1")
        self.assertEqual(m1["wins"], 1)
        self.assertEqual(m1["games_breakdown"]["mafia"], 1)

    @patch.dict("games.mafia.runner.MODELS", {"openai|test":"test", "openai|other":"other"}, clear=True)
    def test_runner_sqlite_crud_and_step(self):
        with tempfile.TemporaryDirectory() as tmp:
            old = os.environ.get("ORBIT_MAFIA_DB")
            os.environ["ORBIT_MAFIA_DB"] = str(Path(tmp) / "mafia.db")
            try:
                from games.mafia.runner import MafiaManager

                mgr = MafiaManager()
                seats = mafia_engine.default_seats(6)
                mid = mgr.create(999, {s: "openai|test" for s in seats}, max_days=6)
                f0 = mgr.frame(mid, 0)
                self.assertEqual(f0["state"]["phase"], "night")
                self.assertEqual(f0["state"]["win_rule"], "edge")
                with self.assertRaisesRegex(ValueError, "胜利条件"):
                    mgr.control({"action":"new", "models":dict.fromkeys(seats,"openai|test"), "win_rule":"typo"})
                self.assertEqual(mid, mgr.active_id())
                self.assertEqual(len(f0["state"]["seats"]), 6)

                payload = mgr.status_payload(include_models=True)
                self.assertEqual(payload["id"], mid)
                self.assertTrue(any(m["id"] == mid for m in payload["matches"]))

                # Verify delete falls back cleanly
                mgr.control({"action": "delete", "target": mid})
                self.assertNotEqual(mgr.active_id(), mid)
                with self.assertRaises(ValueError):
                    mgr.control({"action": "play"})
                valid = dict.fromkeys("ABCDEFGH", "openai|test")
                for bad in ({}, {"C":"openai|test"}, *[dict(valid, C=k) for k in ("local", "", None, "gone|model")]):
                    with self.assertRaises(ValueError):
                        mgr.control({"action":"new", "count":8, "models":bad})
                self.assertFalse(mgr.status["running"])
                for alt in ({"win_rule":"city"}, {"win_rule":"parity"}, {"free_interruption":True}):
                    with self.assertRaisesRegex(ValueError, "标准暗牌"):
                        mgr.control({"action": "new", "count": 8, "models":valid, **alt})
                mgr.control({"action": "new", "count": 8, "models":valid})
                self.assertTrue(mgr.match_info(mgr.active_id())["config"]["dark"])
                self.assertEqual(mgr.frame(mgr.active_id(),0)["state"]["win_rule"], "edge")
                self.assertTrue(mgr.status["running"])
                mgr.control({"action": "pause"})
                old_id = mgr.active_id()
                other_id = mgr.create(33, dict.fromkeys(seats, "openai|test"))
                mgr.control({"action": "select", "target": old_id})
                mgr.control({"action": "delete", "target": 1})
                self.assertEqual(mgr.active_id(), old_id)
                with self.assertRaisesRegex(ValueError, "另一窗口"):
                    mgr.control({"action": "play", "id": other_id})
                mgr.db.close()
            finally:
                if old is None:
                    os.environ.pop("ORBIT_MAFIA_DB", None)
                else:
                    os.environ["ORBIT_MAFIA_DB"] = old


if __name__ == "__main__":
    unittest.main()
