"""V34 diplomacy, formation safety, and actual simultaneous combat. No inference."""

import json
from copy import deepcopy
from unittest import TestCase

from checks.test_civilizations import CONFIG, contact, fresh, meeting
from games.starorbit.ai import admiralty, envoys, fronts, sovereign
from games.starorbit.simulation import engine, joint, world


class Diplomacy(TestCase):
    def setUp(self):
        self.s, _ = meeting(fresh())
        contact(self.s)
        self.s["events"] = []

    def day(self, **directives):
        self.s, _ = sovereign.settle(
            self.s,
            {
                c: {"text": json.dumps({"策": "科研", **request})}
                for c, request in directives.items()
            },
            dict.fromkeys(directives, "复盘"),
            CONFIG["models"],
        )
        return [e for e in self.s["events"] if e["kind"] == "mail"]

    def test_quote_from_signed_order_in_both_directions(self):
        (request,) = self.day(
            A={"交": "长贸 B 矿8 晶3", "信": "B 贵国可否互补，8矿换8晶"}
        )
        self.assertEqual(request["body"], "贵国可否互补")
        self.assertEqual(request["terms"], "12日提案 · 每日我付矿8，收晶3")
        (reply,) = self.day(B={"复": "允A", "信": "A 同意长期互供，八晶换八矿"})
        self.assertEqual(reply["terms"], "12日合约 · 每日我付晶3，收矿8")
        self.assertEqual(reply["replyTo"], 2)
        self.assertEqual(self.s["contracts"]["AB"]["goods"], {"A": "矿8", "B": "晶3"})
        self.assertNotIn("八晶", reply["text"])
        self.assertFalse(envoys.pending(self.s["nations"]["A"]["agent"], "B"))
        self.assertFalse(self.day(A={"信": "B 长贸如约交割"}))

    def test_no_order_from_letter_and_no_wrong_names(self):
        self.assertFalse(self.day(A={"信": "B 我方愿与翡翠共防"}))
        (letter,) = self.day(A={"信": "B 贵国愿与我方共同抵御翡翠吗？"})
        self.assertIn("翡翠", letter["body"])
        self.assertFalse(self.s["allies"])
        self.assertNotIn("terms", letter)
        self.assertFalse(self.s["age"].get("wings"))
        self.assertFalse(self.s["age"]["treaties"])

    def test_signed_charter_closes_conversation(self):
        self.s["wars"] = ["AC", "BC"]
        self.assertIn("共防翡翠", sovereign.brief(self.s, "A", "复盘"))
        self.day(A={"交": "盟B", "信": "B 共防翡翠"})
        (reply,) = self.day(B={"复": "允A", "信": "A 我方同意共防"})
        self.assertEqual(reply["replyTo"], 2)
        self.assertIn("AB", self.s["allies"])
        for a, b in ("AB", "BA"):
            self.assertIsNone(envoys.pending(self.s["nations"][a]["agent"], b))
            self.assertEqual(envoys.agenda(self.s, a, b), (0, ""))
        self.assertNotIn(reply["body"], sovereign.brief(self.s, "A", "复盘"))

    def test_rejected_proposal_closes_but_fresh_offer_can_reopen(self):
        self.day(A={"交": "盟B", "信": "B 守望相助"})
        self.day(B={"复": "拒A", "信": "A 暂缓"})
        self.assertFalse(self.s["allies"])
        self.assertEqual(envoys.agenda(self.s, "A", "B"), (0, ""))
        self.s["age"]["treaties"]["B"] = {"op": "通", "to": "A", "until": 10}
        self.assertIn("答复通", envoys.agenda(self.s, "A", "B")[1])

    def test_unbound_reply_is_not_an_endless_request(self):
        self.day(A={"信": "B 贵国有何打算"})
        (reply,) = self.day(B={"信": "A 我方将开拓南方"})
        self.assertEqual(reply["replyTo"], 2)
        self.assertIsNone(envoys.pending(self.s["nations"]["A"]["agent"], "B"))
        self.assertFalse(self.s["age"]["treaties"])

    def test_large_council_does_not_wake_for_every_letter(self):
        s = world.start(
            31223,
            dict(
                CONFIG,
                models=dict.fromkeys("ABCDEFGHIJKL", "local"),
                mode="eternal",
                size=257,
                width=21,
            ),
        )
        a = s["nations"]["A"]["agent"]
        a.update(last=16, interrupt="收到外交提案")
        self.assertEqual(admiralty.interval(s, "A"), 6)
        a["interrupt"] = "首次接触"
        self.assertEqual(admiralty.interval(s, "A"), 12)


class Mobilization(TestCase):
    def setUp(self):
        s, _ = meeting(fresh())
        self.s = s
        contact(s)
        s["allies"] = ["AB"]
        s["wars"] = ["BC"]
        self.a = s["nations"]["A"]
        self.b = s["nations"]["B"]
        self.front = self.b["home"]
        self.a["bank"][1] = 100
        s["ships"] = []
        for c, i, count in [
            ("A", self.a["home"], 12),
            ("B", self.front, 4),
            ("C", self.front, 3),
        ]:
            for _ in range(count):
                world.new_ship(s, c, i, "标准", [3, 3, 3, 1, 1])
        s["events"] = []
        world.observe(s)

    def test_real_fleet_rendezvous_with_enemy_and_no_double_orders(self):
        s, orders, events = sovereign.prepare(self.s, {}, {})
        ids, energy = joint.duty(s, "A")
        self.assertEqual((len(ids), energy), (4, 20))
        self.assertEqual(s["nations"]["B"]["agent"]["relieve"], self.front)
        for line in orders["A"]:
            if line.startswith("进 "):
                self.assertFalse(ids.intersection(map(int, line.split()[4].split(","))))
        # The enemy may leave on the same day. A jump cannot track their order.
        exit_star = s["stars"][self.front]["links"][0]
        left = engine.resolve(
            s, {**orders, "C": [f"进 {self.front} {exit_star} 3 侦察"]}, messages=events
        )
        self.assertFalse(
            any(e["kind"] == "battle" and e["at"] == self.front for e in left["events"])
        )
        self.assertEqual(len(world.fleet(left, "A", self.front)), 4)
        new = engine.resolve(s, {**orders, "C": ["待"]}, messages=events)
        (event,) = [e for e in new["events"] if e["kind"] == "support"]
        self.assertEqual(set(event["units"]), ids)
        self.assertTrue(engine.visible(new, "B", event))
        self.assertFalse(engine.visible(new, "C", event))
        self.assertNotIn("_joint", new)
        fight = next(
            e for e in new["events"] if e["kind"] == "battle" and e["at"] == self.front
        )
        self.assertEqual(fight["forces"]["A"], 4)
        self.assertIn("B", fight["forces"])
        self.assertIn("C", fight["forces"])

    def test_energy_and_return_of_survivors_on_expiry(self):
        s = self.s
        joint.plan(s)
        ids, cost = joint.duty(s, "A")
        home = self.a["home"]
        s["turn"] += 1
        joint.resolve(s)
        self.assertEqual(self.a["bank"][1], 100 - cost)
        self.assertEqual(len(world.fleet(s, "A", home)), 12 - len(ids))
        dead = min(ids)
        s["ships"] = [f for f in s["ships"] if f["id"] != dead]
        s["turn"] += joint.TOUR
        joint.resolve(s)
        self.assertEqual(len(world.fleet(s, "A", home)), 11)
        self.assertEqual(set(s["events"][-1]["units"]), ids - {dead})
        self.assertEqual(s["events"][-1]["relation"], "撤回")
        self.assertEqual(self.a["bank"][1], 100 - cost)
        world.observe(s)
        joint.plan(s)
        self.assertEqual(joint.duty(s, "A"), (set(), 0))

    def test_never_breach_truce_or_act_on_stale_or_relayed_information(self):
        for case in ("truce", "source", "stale", "short", "screen", "noPact"):
            with self.subTest(case):
                s = deepcopy(self.s)
                n = s["nations"]["A"]
                v = n["known"][str(self.front)]
                if case == "truce":
                    s["truces"]["AC"] = {"until": 20}
                if case == "source":
                    v["source"] = "D"
                if case == "stale":
                    v["turn"] -= 1
                if case == "short":
                    n["bank"][1] = 10
                if case == "screen":
                    for f in world.fleet(s, "A"):
                        f["formation"] = 999
                if case == "noPact":
                    s["allies"] = []
                joint.plan(s)
                self.assertEqual(joint.duty(s, "A"), (set(), 0))

    def test_same_day_peace_or_dissolution_cancels_before_battle(self):
        for orders in ({"A": ["解 B"]}, {"B": ["和 C"], "C": ["和 B"]}):
            s = deepcopy(self.s)
            joint.plan(s)
            self.assertIn("A", s["_joint"])
            new = engine.resolve(s, orders)
            self.assertFalse(new["age"].get("wings"))
            self.assertFalse(any(e["kind"] == "support" for e in new["events"]))

    def test_recall_on_peace(self):
        s = self.s
        joint.plan(s)
        s["turn"] += 1
        joint.resolve(s)
        s["wars"] = []
        s["turn"] += 1
        joint.resolve(s)
        self.assertEqual(len(world.fleet(s, "A", self.a["home"])), 12)
        self.assertFalse(s["age"]["wings"])

    def test_shared_front_requires_common_war_and_real_lanes(self):
        s = self.s
        s["turn"] = 20
        s["wars"] = ["AC", "BC"]
        s["ships"] = []
        x = next(x for x in s["stars"] if not x["owner"] and len(x["links"]) >= 2)
        x["owner"] = "C"
        for c, i in zip("AB", x["links"]):
            s["stars"][i]["owner"] = c
            s["nations"][c]["agent"].update(policy="远征", target=None)
        world.observe(s)
        for c, d in ("AB", "BA"):
            self.assertEqual(fronts.objective(s, c, x["id"], []), x["id"])
            self.assertEqual(s["nations"][c]["agent"]["front"]["ally"], d)
        fronts.objective(s, "A", self.a["home"], ["和 C"])
        self.assertNotIn("ally", self.a["agent"].get("front", {}))
