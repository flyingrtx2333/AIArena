"""StarOrbit diplomacy starts from what each commander has actually discovered."""

import unittest
from copy import deepcopy
from unittest.mock import patch

from games.starorbit.ai import agent
from games.starorbit.ai import brain
from games.starorbit.ai import cabinet
from games.starorbit.simulation import engine
from games.starorbit.ai import grammar
from games.starorbit.ai import strategy
from games.starorbit.simulation import world


def introduce(s, seats):
    """Set up existing diplomatic ties without sharing positions or fleets."""
    for seat in seats:
        for peer in seats:
            if seat != peer:
                s["nations"][seat]["first_contacts"][peer] = {
                    "turn": s["turn"], "via": "收到广播", "at": None,
                }
    return s


class FirstContact(unittest.TestCase):
    def setUp(self):
        self.s = world.start(42)
        self.assertEqual(world.diplomatic_peers(self.s, "A"), [])

    def test_blind_orders_are_private_and_never_establish_contact(self):
        text = "信 B 密谈\n盟 B\n换 B 矿8 能8\n互 B\n通 B\n密 B\n和 B"
        s, events, offers = brain.open_round(self.s, {"A": {"text": text}})
        self.assertFalse(offers)
        self.assertEqual(len(events), 7)
        self.assertTrue(all(e["kind"] == "invalid" and e["private"] == "A" for e in events))
        day = engine.resolve(s, {"A": ["战 B", "议 制裁 B", "解 B", "盟 B"], "B": ["盟 A"]}, offers, events)
        self.assertFalse(day["wars"] or day["allies"] or day["council"].get("ballots"))
        self.assertEqual(world.diplomatic_peers(day, "B"), [])
        self.assertNotIn("密谈", brain.talk_prompt(day, "B"))
        self.assertEqual(set(strategy.preflight(s, "A", ["战 B", "盟 B", "议 救援 C"])), {0, 1, 2})

    def test_scan_is_one_way_permanent_and_private(self):
        home = self.s["nations"]["B"]["home"]
        day = engine.resolve(self.s, {"A": [f"探 {home}"]})
        self.assertEqual(world.diplomatic_peers(day, "A"), ["B"])
        self.assertFalse(world.diplomatic_peers(day, "B"))
        before = deepcopy(day)
        s, events, offers = brain.open_round(day, {
            "A": {"text": "信 BC 禁止部分投递\n信 B 和谈\n盟 B"},
            "B": {"text": "信 A 同日不能偷看"},
        })
        self.assertEqual(day, before)
        self.assertEqual([e["body"] for e in events if e["kind"] == "mail"], ["和谈"])
        second = engine.resolve(s, {"B": ["收 A1"]}, offers, events)
        self.assertEqual(second["allies"], ["AB"])
        self.assertEqual(second["nations"]["B"]["first_contacts"]["A"]["turn"], 2)
        self.assertEqual(second["nations"]["A"]["first_contacts"]["B"]["turn"], 1)
        self.assertEqual(engine.resolve(before, {})["nations"]["A"]["first_contacts"],
                         before["nations"]["A"]["first_contacts"])

    def test_traded_report_introduces_on_delivery_not_observation(self):
        introduce(self.s, "AB")
        home = self.s["nations"]["C"]["home"]
        day = engine.resolve(self.s, {"A": [f"探 {home}"]})
        self.assertNotIn("C", world.diplomatic_peers(day, "B"))
        s, events, offers = brain.open_round(day, {
            "A": {"text": f"换 B 报{home} 矿1"},
            "B": {"text": "商 C 矿8 晶3"},
        })
        self.assertEqual(list(offers), ["A1"])
        end = engine.resolve(s, {"B": ["收 A1"]}, offers, events)
        self.assertEqual(end["nations"]["B"]["first_contacts"]["C"],
                         {"turn": 2, "via": "共享情报", "at": home})
        self.assertEqual(end["nations"]["B"]["known"][str(home)]["turn"], 1)
        self.assertIn("B1", brain.open_round(end, {"B": {"text": "商 C 矿8 晶3"}})[2])

    def test_broadcast_exposes_only_the_sender_next_day(self):
        s, events, offers = brain.open_round(self.s, {
            "A": {"text": "信 全 这里是风行"}, "B": {"text": "换 A 矿8 能8"},
        })
        self.assertFalse(offers)
        day = engine.resolve(s, {}, offers, events)
        self.assertEqual(world.diplomatic_peers(day, "A"), [])
        for c in "BCD":
            self.assertEqual(world.diplomatic_peers(day, c), ["A"])
        self.assertTrue(brain.letter(day, "B", "信 A 收到", []))
        self.assertFalse(brain.letter(day, "B", "信 C 收到", []))

    def test_command_round_does_not_request_confirmations_for_blind_offers(self):
        config = {"style": "quality", "models": dict.fromkeys("ABCD", "openai|gpt-6-luna"),
                  "limit": 256, "targetTokens": 150000}
        s = world.start(42, config)
        first = {c: {"text": "待"} for c in "ABCD"}
        first["A"] = {"text": "信 B 越权\n盟 B\n信 全 招募伙伴\n探 7"}
        day, trace = brain.turn(s, config, None, saved={"command": first})
        self.assertFalse(day["allies"])
        self.assertNotIn("confirm", trace["B"])
        self.assertEqual([e["kind"] for e in day["events"] if e.get("to")], ["broadcast"])
        self.assertEqual(world.diplomatic_peers(day, "A"), ["B"])
        self.assertEqual(world.diplomatic_peers(day, "C"), ["A"])
        second = {c: {"text": "待"} for c in "ABCD"}
        second["A"] = {"text": "盟 B\n信 B 邀请"}
        cached = {"command": second, "confirm": {"B": {"text": "收 A1"}}}
        end, trace = brain.turn(day, config, None, saved=cached)
        self.assertEqual(end["allies"], ["AB"])
        self.assertEqual((end, trace), brain.turn(day, config, None, saved=cached))
        self.assertNotIn("邀请", brain.talk_prompt(end, "D"))

    def test_unknown_sender_cannot_inject_a_trade_or_private_mail(self):
        message = {"kind": "mail", "c": "A", "to": "B", "private": "AB", "text": "越权", "at": None}
        day = engine.resolve(self.s, {"B": ["收 A1"]}, {"A1": ["A", "B", "晶5", "无"]}, [message])
        self.assertFalse(any(e["kind"] in ("trade", "mail") for e in day["events"]))
        self.assertFalse(world.diplomatic_peers(day, "B"))

    def test_fleet_and_unplanned_combat_do_not_need_diplomatic_permission(self):
        s = self.s
        world.fleet(s, "B")[0]["at"] = 2
        world.observe(s)
        self.assertEqual(s["nations"]["A"]["first_contacts"]["B"]["via"], "发现舰队")
        battle = world.start(42)
        world.fleet(battle, "B")[0]["at"] = 1
        day = engine.resolve(battle, {})
        self.assertIn("AB", day["wars"])
        self.assertIn("A", world.diplomatic_peers(day, "B"))
        self.assertIn("B", world.diplomatic_peers(day, "A"))
        self.assertNotIn("B", world.diplomatic_peers(day, "C"))

    def test_grammar_and_tools_share_the_target_list(self):
        def tools():
            return {t["function"]["name"]: t["function"]["parameters"]["properties"]
                    for t in agent.tools_for(self.s, "A", "joint")}
        self.assertEqual(tools()["send_message"]["to"]["enum"], ["全"])
        self.assertNotIn("propose_trade", tools())
        self.assertNotIn("declare_war", tools())
        self.assertIn("已接触国（无）", cabinet.packet(self.s, "A"))
        data = grammar.spec(self.s, "A", "talk")
        self.assertEqual(data["parties"], [])
        for rules in (grammar.lan_talk(data), grammar.lan_orders(data, True)):
            self.assertNotIn("party", rules)
            self.assertIn("信 全", rules)
        introduce(self.s, "AC")
        self.assertEqual(tools()["propose_trade"]["to"]["enum"], ["C"])
        self.assertEqual(tools()["declare_war"]["target"]["enum"], ["C"])
        self.assertEqual(grammar.spec(self.s, "A", "talk")["parties"], ["C"])
        self.assertEqual(agent._empire_state(self.s, "A")["other_empires"], ["C"])
        self.assertIn("已接触国（C）", brain.talk_prompt(self.s, "A"))
        self.assertIn("已接触国（C）", cabinet.packet(self.s, "A"))

    @patch("games.starorbit.simulation.world.RULESET", 19)
    def test_old_save_still_allows_immediate_diplomacy(self):
        old = world.start(42)
        self.assertNotIn("first_contacts", old["nations"]["A"])
        self.assertTrue(brain.letter(old, "A", "信 BC 旧制", []))
        day = engine.resolve(old, {"A": ["盟 B"], "B": ["盟 A"]})
        self.assertEqual(day["allies"], ["AB"])
        self.assertNotIn("first_contacts", day["nations"]["B"])
