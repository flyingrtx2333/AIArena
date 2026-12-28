"""Regressions for the last-action decision, shipbuilding, and isolated replay."""

import unittest
from copy import deepcopy
from unittest.mock import Mock

from games.starorbit.ai import agent
from games.starorbit.ai import brain
from games.starorbit.ai import cabinet
from games.starorbit.simulation import campaign
from games.starorbit.tools import counterplay
from games.starorbit.simulation import frontier
from games.starorbit.ai import strategy
from games.starorbit.simulation.engine import resolve
from checks.test_first_contact import introduce
from games.starorbit.simulation.world import emit, fleet, observe, start


class Planning(unittest.TestCase):
    def setUp(self):
        self.cfg = {
            "models": dict.fromkeys("ABCD", "openai|gpt-6-luna"),
            "limit": 256,
            "style": "quality",
        }
        self.s = start(12252, self.cfg)

    def step(self, **orders):
        saved = {
            "command": {c: {"text": orders.get(c, "待")} for c in self.cfg["models"]}
        }
        s, t = brain.turn(self.s, self.cfg, None, saved=saved)
        return {"state": s, "trace": t}

    def test_first_research_launches_a_different_design(self):
        for tech, (name, values) in frontier.PROTOTYPES.items():
            self.assertIn(name, cabinet.packet(self.s, "A"))
            frame = self.step(A=f"科 {tech}\n造 1 1 {name}")
            s = frame["state"]
            n = s["nations"]["A"]
            self.assertEqual(n["prototype"], name)
            self.assertEqual(n["tech"][name], list(values))
            self.assertEqual(len(fleet(s, "A")), 6)
            self.assertEqual(fleet(s, "A")[-1]["name"], name)
            other = next(x for x in frontier.PROTOTYPES if x != tech)
            n["bank"] = [100, 100, 100]
            self.assertEqual(
                len(resolve(s, {"A": ["科 " + other]})["nations"]["A"]["tech"]), 2
            )
        self.s["ruleset"] = 3
        old = self.step(A="科 导弹")["state"]
        self.assertEqual(list(old["nations"]["A"]["tech"]), ["标准"])

    def test_new_design_in_battle_and_trade(self):
        s = introduce(self.s, "BC")
        for i, c in [(5, "A"), (24, "D")]:
            s["stars"][i].update(owner=c, linked=True)
        observe(s)
        fr = self.step(
            A="科 激光\n造 5 3 突袭舰\n进 5 24 3 突击",
            B="科 导弹\n造 7 2 长弓舰",
            C="科 护盾\n造 13 1 重盾舰",
            D="科 导弹\n造 24 2 长弓舰",
        )
        s = fr["state"]
        self.assertFalse(any(e["kind"] == "invalid" for e in s["events"]))
        battle = next(e for e in s["events"] if e["kind"] == "battle")
        self.assertEqual(battle["at"], 24)
        self.assertEqual(battle["forces"], {"A": 3, "D": 2})
        self.assertTrue(battle["lost"])
        s = resolve(
            s, {"C": ["收 B1", "造 13 1 长弓舰"]}, {"B1": ["B", "C", "图长弓舰", "能8"]}
        )
        self.assertTrue(any(e["kind"] == "trade" for e in s["events"]))
        self.assertEqual(fleet(s, "C")[-1]["name"], "长弓舰")
        self.assertEqual(s["nations"]["C"]["prototype"], "重盾舰")

    def test_prototype_cannot_replace_existing_blueprint(self):
        self.s["nations"]["A"]["tech"]["突袭舰"] = [1] * 5
        n = self.step(A="科 激光")["state"]["nations"]["A"]
        self.assertEqual(n["tech"]["突袭舰"], [1] * 5)
        self.assertEqual(n["prototype"], "突袭舰2")

    def crisis(self):
        s = self.s
        s["turn"] = 21
        s["ships"] = [f for f in s["ships"] if f["of"] != "A"]
        for i in (5, 23, 24):
            s["stars"][i].update(owner="D", linked=True)
        s["stars"][1]["linked"] = True
        for c in ("A", "D"):
            s["nations"][c].update(
                branches=list(campaign.BRANCHES), bank=[100, 100, 100]
            )
        s["wars"] = ["AD"]
        s["nations"]["D"]["progress"] = {"科技胜利": 2}
        observe(s)

    def test_last_action_brief_uses_only_visible_intel(self):
        self.s["ruleset"] = 16  # Archived campaign rules.
        self.crisis()
        s = self.s
        req = cabinet.request(s, "A")
        packet = req["messages"][1]["content"]
        self.assertIn("今天是最后行动", packet)
        self.assertIn("1>5须先造", packet)
        props = req["tools"][0]["function"]["parameters"]["properties"]
        self.assertFalse({"moves", "tomorrow", "after"} & props.keys())
        self.assertNotIn("◆23敌", packet)
        s["stars"][23].update(owner="B", guard=49)
        self.assertEqual(req, cabinet.request(s, "A"))
        s["truces"]["AD"] = {"until": 22, "payer": ""}
        self.assertNotIn("1>5", cabinet.countdown(s, "A"))
        s["nations"]["A"]["agents"] = {"5": "D"}
        self.assertIn("已渗透可破坏", cabinet.countdown(s, "A"))
        s["nations"]["A"]["bank"][1] = 1
        self.assertNotIn("可破坏", cabinet.countdown(s, "A"))

    def test_unaffordable_route_not_offered(self):
        self.s["nations"]["A"]["bank"] = [1000, 1, 100]
        self.assertEqual(cabinet.ready(self.s, "A", 1), 0)
        self.assertEqual(cabinet.ship_limit(self.s, "A", launch=True), 0)
        req = cabinet.request(self.s, "A")
        self.assertNotIn(
            "moves", req["tools"][0]["function"]["parameters"]["properties"]
        )
        self.s["nations"]["A"]["bank"][1] = 7
        self.assertEqual(cabinet.ready(self.s, "A", 1), 3)
        self.assertEqual(cabinet.ship_limit(self.s, "A", launch=True), 1)

    def test_preorders_uninterrupted_by_remote_war(self):
        introduce(self.s, "BC")
        answer = agent.tool_calls_to_dsl(
            [
                {
                    "name": "submit_turn",
                    "arguments": {
                        "orders": ["科 导弹"],
                        "tomorrow": ["科 航母"],
                        "after": ["造 1 1 长弓舰"],
                    },
                }
            ],
            phase="command",
        )
        s = self.step(A=answer, B="战 C")["state"]
        self.assertFalse(strategy.wake(s, "A"))
        ai = Mock()
        ai.batch.side_effect = lambda prompts, *_: {d: {"text": "待"} for d in prompts}
        for _ in range(2):
            s, t = brain.turn(s, self.cfg, ai)
            self.assertNotIn("A", ai.batch.call_args.args[0])
            self.assertEqual(t["A"]["executed"], 1)
        self.assertEqual(len(fleet(s, "A")), 6)

    def test_alarm_for_race_partner_or_route(self):
        s = self.step(A="明日 进 1 5 1")["state"]
        self.assertFalse(strategy.wake(s, "A"))
        emit(s, "war", "远方交战", "B", other="D", at=17)
        self.assertFalse(strategy.wake(s, "A"))
        s["allies"] = ["AB"]
        self.assertEqual(strategy.wake(s, "A"), "远方交战")
        s["allies"] = []
        s["events"][-1]["at"] = 5
        self.assertEqual(strategy.wake(s, "A"), "远方交战")
        s["events"] = []
        s["nations"]["B"]["progress"] = {"经济胜利": 1}
        self.assertEqual(strategy.wake(s, "A"), "胜利倒计时")

    def test_precheck_still_records_failed_order(self):
        self.s["stars"][2]["owner"] = "A"
        observe(self.s)
        frame = self.step(A="科 激光\n进 2 1 3")
        self.assertIn("仅余0艘", frame["trace"]["A"]["local_check"])
        self.assertTrue(any(e["kind"] == "invalid" for e in frame["state"]["events"]))
        self.assertNotIn("retry", frame["trace"]["A"])
        self.assertEqual(frame["state"]["nations"]["A"]["branches"], ["激光"])
        self.crisis()
        self.assertTrue(
            strategy.needs_correction(
                self.s, ["探 2", "进 1 5 1"], {1: "1星仅余0艘待命"}
            )
        )

    def test_declaration_guard_and_no_repeat_alert(self):
        s = self.s
        s["stars"][5]["owner"] = "D"
        observe(s)
        active = resolve(s, {"A": ["战 D 5"]})
        repeat = resolve(active, {"A": ["战 D 5"]})
        self.assertFalse(any(e["kind"] == "war" for e in repeat["events"]))
        self.assertEqual(
            strategy.preflight(s, "A", ["战 D 2"]), {0: "目标必须是已知对方星系"}
        )
        s["truces"]["AD"] = {"until": 3, "payer": ""}
        self.assertEqual(strategy.preflight(s, "A", ["战 D 5"]), {0: "停战保护期内"})

    def test_replay_stops_victory_without_touching_the_original(self):
        self.s["ruleset"] = 16  # Archived campaign rules.
        self.crisis()
        fleet(self.s, "D")[0]["at"] = 24
        fleet(self.s, "D")[1]["at"] = 24
        observe(self.s)
        frame = self.step(A="造 1 6\n探 22\n进 1 3 1 侦察", D="进 24 5 2 防御")
        self.assertEqual(
            frame["state"]["result"], {"winners": "D", "reason": "科技胜利"}
        )
        frozen = deepcopy((self.s, frame))
        out = counterplay.variants(self.s, frame, "A", 2, 5)
        self.assertEqual(len(out["variants"]), 6)
        self.assertEqual(out["variants"][0]["result"], frame["state"]["result"])
        self.assertFalse(out["variants"][1]["linked"])
        self.assertFalse(out["variants"][1]["result"])
        self.assertEqual(out["variants"][-1]["owner"], "A")
        self.assertEqual(out["variants"][-1]["lost"], 0)
        same = counterplay.variants(self.s, frame, "A", 2, 3)
        self.assertEqual(same["actual"], same["variants"][0])
        self.assertEqual(frozen, (self.s, frame))

    def test_replay_rejects_illegal_routes_and_protects_other_orders(self):
        frame = self.step(A="进 1 3 1\n进 1 2 3")
        self.assertEqual(
            len(counterplay.variants(self.s, frame, "A", 0, 5)["variants"]), 2
        )
        for key, index, destination in (
            ("B", 0, 2),
            ("A", 0, 15),
            ("X", 0, 2),
            ("A", -1, 2),
        ):
            with self.assertRaises(ValueError):
                counterplay.variants(self.s, frame, key, index, destination)
        frame["state"]["wars"].append("AC")
        with self.assertRaisesRegex(ValueError, "原局校验"):
            counterplay.variants(self.s, frame, "A", 0, 5)
