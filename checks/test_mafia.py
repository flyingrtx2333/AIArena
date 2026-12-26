"""Unit tests for Shadow Council (Werewolf / Mafia) engine, AI, and SQLite runner."""

import os
import tempfile
import unittest
from pathlib import Path

from games import CATALOG, global_leaderboard
from games.mafia import ai as mafia_ai
from games.mafia import engine as mafia_engine


class TestMafiaEngine(unittest.TestCase):
    def test_role_distribution_and_determinism(self):
        s1 = mafia_engine.new_state(4041, mafia_engine.default_seats(6))
        s2 = mafia_engine.new_state(4041, mafia_engine.default_seats(6))
        roles1 = [s1["players"][s]["role"] for s in s1["seats"]]
        roles2 = [s2["players"][s]["role"] for s in s2["seats"]]
        self.assertEqual(roles1, roles2)
        self.assertEqual(sorted(roles1), sorted(mafia_engine.ROLE_ROSTERS[6]))

        s8 = mafia_engine.new_state(77, mafia_engine.default_seats(8))
        roles8 = [s8["players"][s]["role"] for s in s8["seats"]]
        self.assertEqual(sorted(roles8), sorted(mafia_engine.ROLE_ROSTERS[8]))
        self.assertIn("hunter", roles8)

    def test_full_cycle_witch_save_seer_and_vote_win(self):
        st = mafia_engine.new_state(4041, mafia_engine.default_seats(6))
        wolves = mafia_engine.alive_seats(st, team="wolf")
        goods = mafia_engine.alive_seats(st, team="good")
        seer = mafia_engine.alive_seats(st, role="seer")[0]
        witch = mafia_engine.alive_seats(st, role="witch")[0]
        target = next(s for s in goods if s != witch)

        actions = {
            wolves[0]: {"target": target, "note": "首刀"},
            wolves[1]: {"target": target, "note": "同意"},
            seer: {"target": wolves[0], "note": "验狼"},
            witch: {"action": "save", "target": "", "note": "救人"},
        }
        nxt, evs = mafia_engine.step_night(st, actions)
        self.assertEqual(nxt["phase"], "day_speech")
        self.assertEqual(nxt["last_night"]["saved"], target)
        self.assertEqual(nxt["last_night"]["killed"], [])
        self.assertFalse(nxt["witch_potions"]["heal"])
        self.assertEqual(nxt["seer_checks"][0]["target"], wolves[0])
        self.assertEqual(nxt["seer_checks"][0]["team"], "wolf")

        speeches = [{"seat": s, "speech": "测试发言", "suspect": wolves[0]} for s in nxt["seats"]]
        nxt, _ = mafia_engine.step_day_speech(nxt, speeches)
        self.assertEqual(nxt["phase"], "day_vote")

        votes = {s: {"target": wolves[0], "reason": "查杀"} for s in nxt["seats"] if s != wolves[0]}
        nxt, _ = mafia_engine.step_day_vote(nxt, votes)
        self.assertFalse(nxt["players"][wolves[0]]["alive"])
        self.assertEqual(nxt["phase"], "night")
        self.assertEqual(nxt["day"], 2)

        # Witch poisons second wolf on night 2 -> good wins
        actions2 = {
            wolves[1]: {"target": target, "note": "继续"},
            witch: {"action": "poison", "target": wolves[1], "note": "毒狼"},
        }
        nxt, _ = mafia_engine.step_night(nxt, actions2)
        self.assertEqual(nxt["phase"], "done")
        self.assertEqual(nxt["winner_team"], "good")
        self.assertEqual(nxt["result"], "好人阵营胜")

    def test_hunter_shot_on_exile_and_wolf_win(self):
        st = mafia_engine.new_state(77, mafia_engine.default_seats(8))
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

    def test_heuristic_simulation_finishes_cleanly(self):
        st = mafia_engine.new_state(1234, mafia_engine.default_seats(6), max_days=8)
        cfg = {"models": {s: "local" for s in st["seats"]}}
        for _ in range(30):
            if st["phase"] == "done":
                break
            if st["phase"] == "night":
                actions, _ = mafia_ai.decide_night(st, cfg)
                st, _ = mafia_engine.step_night(st, actions)
            elif st["phase"] == "day_speech":
                speeches, _ = mafia_ai.decide_day_speech(st, cfg)
                st, _ = mafia_engine.step_day_speech(st, speeches)
            elif st["phase"] == "day_vote":
                votes, shot, _ = mafia_ai.decide_day_vote(st, cfg)
                st, _ = mafia_engine.step_day_vote(st, votes, hunter_shot=shot)
        self.assertEqual(st["phase"], "done")
        self.assertIn(st["winner_team"], ("good", "wolf", "draw"))

    def test_system_prompt_is_static_and_names_models(self):
        st = mafia_engine.new_state(4041, mafia_engine.default_seats(6))
        models = {
            "A": "openai|gpt-5",
            "B": "deepseek|deepseek-chat",
            "C": "local",
            "D": "local",
            "E": "local",
            "F": "local",
        }
        p1 = mafia_ai._build_system_prompt(st, "A", models)
        st["day"] = 3
        st["turn"] = 7
        p2 = mafia_ai._build_system_prompt(st, "A", models)
        self.assertEqual(p1, p2)
        self.assertIn("gpt-5", p1)
        self.assertIn("deepseek-chat", p1)


class TestMafiaRunnerAndHub(unittest.TestCase):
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

    def test_runner_sqlite_crud_and_step(self):
        with tempfile.TemporaryDirectory() as tmp:
            old = os.environ.get("ORBIT_MAFIA_DB")
            os.environ["ORBIT_MAFIA_DB"] = str(Path(tmp) / "mafia.db")
            try:
                from games.mafia.runner import MafiaManager

                mgr = MafiaManager()
                seats = mafia_engine.default_seats(6)
                mid = mgr.create(999, {s: "local" for s in seats}, max_days=6)
                f0 = mgr.frame(mid, 0)
                self.assertEqual(f0["state"]["phase"], "night")
                self.assertEqual(len(f0["state"]["seats"]), 6)

                payload = mgr.status_payload(include_models=True)
                self.assertEqual(payload["id"], mid)
                self.assertTrue(any(m["id"] == mid for m in payload["matches"]))

                # Verify delete falls back cleanly
                mgr.control({"action": "delete", "target": mid})
                self.assertNotEqual(mgr.active_id(), mid)
                mgr.db.close()
            finally:
                if old is None:
                    os.environ.pop("ORBIT_MAFIA_DB", None)
                else:
                    os.environ["ORBIT_MAFIA_DB"] = old


if __name__ == "__main__":
    unittest.main()
