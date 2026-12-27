"""Rules, hidden information and reproducible five-seat matches."""

import json
import random
import unittest
from collections import Counter
from unittest.mock import patch

from games import global_leaderboard
from games.sanguo import ai, engine, practice, room


def act(state, key):
    return engine.step(state, {state["active"]: key})[0]


def legal(state):
    return engine.choices(engine.view(state, state["active"]))


def table():
    st = engine.create(11)
    for p, role in zip(st["players"].values(), ("主公", "忠臣", "反贼", "反贼", "内奸")):
        hp = 4 if role == "主公" else 3
        p.update(role=role, hand=["杀"] * 4, hp=hp, max_hp=hp)
    return st


class SignalFires(unittest.TestCase):
    def test_setup_and_choice_validation(self):
        st = engine.create(11, hero="诸葛亮", role="忠臣")
        self.assertEqual(st, engine.create(11, hero="诸葛亮", role="忠臣"))
        self.assertEqual(st["players"]["A"]["skill"], "照影")
        self.assertEqual(st["players"]["A"]["role"], "忠臣")
        self.assertEqual(len({p["name"] for p in st["players"].values()}), 5)
        self.assertEqual(Counter(p["role"] for p in st["players"].values()),
                         {"主公": 1, "忠臣": 1, "反贼": 2, "内奸": 1})
        for moves in ({"B": "杀C"}, {"A": "照影D"}, {"A": []}, {"A": "杀A"},
                      {"A": "桃"}, {"A": "闪"}, {"A": "杀B", "B": "蓄势"}):
            with self.assertRaises(ValueError):
                engine.step(st, moves)
        for role in ["", "主帅", []]:
            with self.assertRaises(ValueError):
                practice.play({"action": "new", "role": role})

    def test_defense_is_a_separate_decision(self):
        st = table()
        st["players"]["C"]["hand"] = ["闪"]
        attack = act(st, "杀C")
        self.assertEqual(attack["active"], "C")
        self.assertEqual(attack["order"], "A")
        self.assertEqual(set(legal(attack)), {"承受", "闪"})
        self.assertEqual(room.pending(attack, {}), {"C": ("C", "defend", {})})
        self.assertFalse(room.pending(attack, {"C": "闪"}))
        self.assertFalse(engine.choices(room.view(attack, "B")))
        blocked = act(attack, "闪")
        self.assertEqual(blocked["active"], "B")
        self.assertEqual(blocked["players"]["C"]["hp"], 3)
        self.assertEqual(blocked["players"]["C"]["spirit"], 1)
        self.assertFalse(blocked["players"]["C"]["hand"])
        self.assertEqual(act(attack, "承受")["players"]["C"]["hp"], 2)
        self.assertEqual(attack["players"]["C"]["hp"], 3)
        self.assertEqual(st["players"]["A"]["hand"], ["杀"] * 4)

    def test_drum_consumed_on_dodge_or_hit(self):
        st = table()
        st["players"]["A"]["hand"] = ["战鼓"]
        st["players"]["C"]["hand"] = ["闪"]
        attack = act(act(st, "战鼓C"), "杀C")
        self.assertEqual(attack["attack"]["damage"], 2)
        self.assertFalse(attack["mark"])
        self.assertEqual(act(attack, "承受")["players"]["C"]["hp"], 1)
        self.assertEqual(act(attack, "闪")["players"]["C"]["hp"], 3)

    def test_peach_heals_self_and_rescue_follows_seat_order(self):
        st = table()
        st["players"]["A"].update(hand=["杀", "桃"], hp=3)
        self.assertEqual(act(st, "桃")["players"]["A"]["hp"], 4)
        st["players"]["B"].update(hand=["桃"], hp=1)
        st["players"]["D"].update(hand=["桃"])
        dying = act(st, "杀B")
        self.assertEqual(dying["phase"], "rescue")
        self.assertEqual(dying["active"], "B")
        self.assertNotIn("rescuers", engine.view(dying, "A"))
        self.assertEqual(set(legal(dying)), {"桃", "不救"})
        saved = act(dying, "桃")
        self.assertEqual(saved["players"]["B"]["hp"], 1)
        self.assertEqual(saved["active"], "B")
        passed = act(dying, "不救")
        self.assertEqual(passed["active"], "D")
        self.assertEqual(act(passed, "桃")["players"]["B"]["hp"], 1)
        passed = act(passed, "不救")
        self.assertEqual(passed["active"], "A")
        fallen = act(passed, "不救")
        self.assertEqual(fallen["active"], "C")
        self.assertFalse(fallen["players"]["B"]["alive"])
        self.assertFalse(fallen["players"]["B"]["hand"])
        self.assertEqual(room.view(fallen, "E")["players"]["B"]["role"], "忠臣")
        self.assertNotIn("杀B", legal(fallen))

    def test_victory_after_last_rescue_includes_dead_teammates(self):
        for dead, src, dst, winner in [
            ("D", "C", "A", "C,D"), ("BCD", "E", "A", "E"),
            ("BCD", "A", "E", "A,B"), ("CE", "A", "D", "A,B"),
        ]:
            st = table()
            st.update(order=src, active=src)
            for s in dead:
                st["players"][s].update(alive=False, hp=0, hand=[])
            st["players"][dst].update(hp=1, hand=["桃"])
            dying = act(st, "杀" + dst)
            self.assertFalse(dying["result"])
            self.assertFalse(act(dying, "桃")["result"])
            result = act(dying, "不救")
            self.assertEqual(result["winner"], winner)
            self.assertTrue(result["result"])
            self.assertFalse(legal(result))
            self.assertFalse(room.pending(result, {}))
            self.assertTrue(all("role" in p for p in room.view(result, "C")["players"].values()))
            match = {**result, "config": {"models": {s:s for s in engine.SEATS}}}
            board = global_leaderboard([], [], [], sanguo_matches=[match])
            self.assertEqual(sum(row["matches_breakdown"]["sanguo"] for row in board), 5)
            self.assertEqual({row["model_key"] for row in board if row["games_breakdown"]["sanguo"]},
                             set(winner.split(",")))

    def test_round_boundary_waits_for_defense(self):
        st = table()
        st.update(round=engine.ROUNDS, order="E", active="E")
        st["players"]["A"]["hand"] = ["闪"]
        attack = act(st, "杀A")
        self.assertFalse(attack["result"])
        held = act(attack, "闪")
        self.assertEqual(held["result"], "平局")
        self.assertFalse(held["winner"])
        with self.assertRaises(ValueError):
            act(held, "蓄势")

    def test_scout_does_not_leak_to_other_seats(self):
        st = engine.create(91, hero="诸葛亮", role="主公")
        st["players"]["A"]["spirit"] = 2
        st = act(st, "照影B")
        self.assertEqual(st["players"]["A"]["spirit"], 0)
        self.assertEqual(st["players"]["B"]["hp"], 2)
        for seat in [*engine.SEATS, None]:
            visible = room.view(st, seat)
            self.assertNotIn("deck", visible)
            for s, p in visible["players"].items():
                self.assertNotIn("known", p)
                self.assertEqual("hand" in p, s == seat)
                self.assertEqual("role" in p, s == "A" or s == seat or (seat, s) == ("A", "B"))
            self.assertNotIn(st["players"]["B"]["role"], visible["log"][0]["text"])

    def test_cloud_receives_masked_legal_menu_and_invalid_reply_falls_back(self):
        st = engine.create(9, role="主公")
        cfg = {"models": {"A": "fixture|bot"}}
        model = ai.connections
        with patch.object(model, "token_for", return_value=""), patch.object(
            model, "chat", return_value=("2", {"prompt_tokens": 15, "completion_tokens": 2})
        ) as chat:
            row = ai.decide_turn(st, cfg)["A"]
            self.assertEqual(row["action"], list(legal(st))[1])
            self.assertEqual(row["input_tokens"], 15)
            visible = json.loads(chat.call_args.kwargs["messages"][1]["content"])["局势"]
            self.assertEqual(visible, room.view(st, "A"))
            self.assertNotIn("role", visible["players"]["B"])
            chat.return_value = ("0", {})
            row = ai.decide_turn(st, cfg)["A"]
            self.assertIn("本地接管", row["failed"])
            self.assertEqual(row["action"], ai.best_move(visible, legal(st)))

    def test_private_resume_and_stale_move(self):
        with patch.object(ai.connections, "chat", side_effect=AssertionError("cloud call")):
            data = practice.play({"action": "new", "hero": "曹操", "role": "内奸"})
            body = dict(action="move", token=data["token"], turn=0, choice="杀B")
            frames = practice.play(body)["frames"]
            for frame in frames:
                self.assertNotIn("deck", frame)
                self.assertNotIn("hand", frame["players"]["B"])
            with self.assertRaises(ValueError):
                practice.play(body)
            current = practice.play({"action": "resume", "token": data["token"]})
            self.assertEqual(current["frames"][0], frames[-1])
            self.assertEqual(current["frames"][0]["players"]["A"]["name"], "曹操")
            self.assertEqual(current["frames"][0]["active"], "A")
            with self.assertRaises(ValueError):
                practice.play({"action": "resume", "token": "unrelated"})

    def test_random_and_local_games_end_without_invalid_targets(self):
        for seed in range(100):
            rng = random.Random(seed)
            st = engine.create(seed)
            while not st["result"]:
                self.assertLess(st["turn"], 7 * 5 * engine.ROUNDS)
                seat = st["active"]
                self.assertTrue(st["players"][seat]["alive"])
                menu = legal(st)
                self.assertEqual(menu, engine.choices(st))
                obs = engine.view(st, seat)
                key = rng.choice(list(menu)) if seed % 2 else ai.best_move(obs, menu)
                before = st["turn"]
                st = act(st, key)
                self.assertEqual(before + 1, st["turn"])
                for p in st["players"].values():
                    self.assertTrue(0 <= p["hp"] <= p["max_hp"])
                    self.assertTrue(0 <= p["spirit"] <= 2)
                    self.assertLessEqual(len(p["hand"]), 4)
                    if not p["alive"]:
                        self.assertEqual(p["hp"], 0)
                        self.assertFalse(p["hand"])
            self.assertFalse(st["active"])
            self.assertTrue(st["winner"] or st["round"] == engine.ROUNDS)


if __name__ == "__main__":
    unittest.main()
