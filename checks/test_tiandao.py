"""Exercise the cultivation rules without opening a match or using cloud credentials."""

import unittest
from copy import deepcopy
from unittest.mock import patch

import games
from games.tiandao import ai
from games.tiandao import engine as g


def advance(state, **orders):
    actions = {s: {"move": orders.get(s, "采药")} for s in g.SEATS}
    return g.step(state, actions)


class Tiandao(unittest.TestCase):
    def test_four_seats_and_legal_actions(self):
        with self.assertRaises(ValueError):
            g.create(43, "AB")
        state = g.create(43)
        self.assertTrue(all(p["realm"] == "炼气" for p in state["players"].values()))
        for move in ["攻A", "买B", "渡劫", "天门", "伏魔"]:
            with self.assertRaises(ValueError):
                advance(state, A=move)
        for _ in range(3):
            state, _ = advance(state, A="闭关")
        self.assertEqual(state["players"]["A"]["score"], 24)
        self.assertNotIn("闭关", g.choices(state, "A"))

    def test_contested_site_expires(self):
        state = g.create(0)
        state["sites"]["藏剑峰"] = 1
        nxt, events = advance(state, A="藏剑峰", B="藏剑峰", C="藏剑峰")
        self.assertEqual(nxt["sites"]["藏剑峰"], 0)
        self.assertNotIn("藏剑峰", g.choices(nxt, "B"))
        self.assertEqual(sum(e["type"] == "contest" for e in events), 2)
        self.assertEqual(sum(e["type"] in ("trap", "loot") for e in events), 1)
        self.assertEqual(state["sites"]["藏剑峰"], 1)

    def test_omens(self):
        state = g.create(13)
        seen = set()
        for turn in range(1, 19):
            next_sky = state["sky"]
            old = state["players"]["A"]["score"]
            state, _ = advance(state)
            self.assertEqual(state["weather"], next_sky)
            if turn % 4 == 0:
                seen.add(next_sky)
            if next_sky == g.DEMONS:
                self.assertEqual(state["players"]["A"]["score"], max(0, old - 2))
            if next_sky == g.PALACE:
                self.assertEqual(state["sites"]["天门"], int(turn % 4 == 0))
        self.assertEqual(seen, set(g.OMENS) - {g.CALM})
        state = g.create(7)
        state["turn"] = 3
        state["sky"] = g.PALACE
        state, _ = advance(state, A="天门", B="天门")
        self.assertNotIn("天门", g.choices(state, "C"))
        self.assertLess(g.training(state["players"]["A"], g.DROUGHT), 8)

    def test_single_pill_goes_to_one_buyer(self):
        state, _ = advance(g.create(3), A="炼丹")
        state, events = advance(state, B="买A", C="买A", A="闭关")
        self.assertEqual(sum(e["type"] == "trade" for e in events), 1)
        self.assertEqual(state["players"]["A"]["stock"], 0)
        self.assertEqual(state["players"]["A"]["stones"], 7)
        self.assertEqual(sorted(state["players"][t]["stones"] for t in "BC"), [6, 9])

    def test_alliance_and_betrayal(self):
        state = g.create(7)
        actions = {s: {"move": "采药"} for s in g.SEATS}
        actions["A"]["invite"] = "B"
        state, _ = g.step(state, actions)
        actions["A"].pop("invite")
        actions["B"]["invite"] = "A"
        state, _ = g.step(state, actions)
        self.assertEqual(state["players"]["A"]["ally"], "B")
        self.assertEqual(state["players"]["B"]["ally"], "A")
        state, events = advance(state, A="攻B")
        self.assertEqual(events[0]["type"], "betray")
        self.assertFalse(state["players"]["A"]["ally"])
        self.assertFalse(state["players"]["B"]["ally"])

    def test_joint_strike_beats_ascension(self):
        state = g.create(7)
        for p in state["players"].values():
            p.update(score=72, realm="化神", gear=["惊鸿剑", "山河印"])
        state, events = advance(state, A="渡劫", B="攻A", C="攻A", D="攻A")
        self.assertFalse(state["winner"])
        self.assertIn("interrupt", {e["type"] for e in events})
        self.assertEqual(state["players"]["A"]["realm"], "元婴")

    def test_only_one_winner_and_no_score_victory(self):
        state = g.create(4, max_turns=1)
        for p in state["players"].values():
            p.update(score=88, realm="化神")
        drawn, _ = advance(state)
        self.assertTrue(drawn["result"])
        self.assertFalse(drawn["winner"])
        final, events = advance(state, **dict.fromkeys(g.SEATS, "渡劫"))
        self.assertEqual(len(final["winner"]), 1)
        self.assertEqual(sum(e["type"] == "near" for e in events), 3)
        self.assertEqual(sum(e["type"] == "ascend" for e in events), 1)
        with self.assertRaises(ValueError):
            advance(final)
        matches = [
            {
                "result": final["result"],
                "winner": final["winner"],
                "config": {"models": dict(zip(g.SEATS, g.SEATS))},
            }
        ]
        board = games.global_leaderboard([], [], [], tiandao_matches=matches)
        self.assertEqual(board[0]["model_key"], final["winner"])
        self.assertEqual(board[0]["games_breakdown"]["tiandao"], 1)

    def test_seed_replay_and_public_data(self):
        with patch.object(ai.connections, "chat", side_effect=AssertionError):
            for seed in range(12):
                frames = ai.exhibition(seed)
                self.assertEqual(frames, ai.exhibition(seed))
                self.assertEqual(len(frames[-1]["state"]["winner"]), 1)
                for frame in frames:
                    state = frame["state"]
                    for s, p in state["players"].items():
                        self.assertGreaterEqual(
                            min(p[k] for k in ("score", "stones", "stock", "herbs")), 0
                        )
                        if p["ally"]:
                            self.assertEqual(state["players"][p["ally"]]["ally"], s)
        with self.assertRaises(ValueError):
            ai.exhibition(-1)

    def test_providers_have_independent_moves_and_record_invalid_command(self):
        state = g.create(17)
        untouched = deepcopy(state)
        config = {"models": {s: "test|" + s for s in g.SEATS}}

        def chat(platform, token, model, system, budget, opts, stream, messages):
            self.assertIn("你是" + model, messages[1]["content"])
            self.assertNotIn("private", messages[1]["content"])
            stream("private")
            return {"A": "闭关 盟B", "B": "炼丹 盟A", "C": "碧灵潭", "D": "渡劫"}[
                model
            ], {"prompt_tokens": 123, "completion_tokens": 9, "_thought": "private"}

        done = {}
        streamed = {}
        with (
            patch.object(ai.connections, "token_for", return_value=""),
            patch.object(
                ai.connections,
                "settings",
                return_value={"mode": "auto", "budget": 1024},
            ),
            patch.object(ai.connections, "chat", side_effect=chat),
        ):
            results = ai.decide_turn(
                state, config, streamed.__setitem__, done.__setitem__
            )
        self.assertEqual(state, untouched)
        self.assertEqual(done, results)
        self.assertEqual(streamed, dict.fromkeys(g.SEATS, "private"))
        self.assertIn("本地接管", results["D"]["failed"])
        self.assertEqual(results["A"]["input_tokens"], 123)
        nxt, events = g.step(state, {s: d["action"] for s, d in results.items()})
        self.assertEqual(nxt["players"]["A"]["ally"], "B")
        self.assertTrue(nxt["players"]["D"]["failed"])
        self.assertNotIn("private", str((nxt, events)))
