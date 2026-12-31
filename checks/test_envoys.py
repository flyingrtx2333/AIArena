"""Real engine boundaries with deterministic decisions. No external models."""

import json
from copy import deepcopy
from unittest import TestCase

from checks.test_civilizations import CONFIG, contact, fresh, meeting
from games.starorbit.ai import envoys, fronts, sovereign
from games.starorbit.simulation import galaxy_age, world


class DiplomaticTalks(TestCase):
    def setUp(self):
        self.s, _ = meeting(fresh())
        contact(self.s)
        self.s["events"] = []

    def day(self, **choices):
        self.s, _ = sovereign.settle(
            self.s,
            {c: {"text": json.dumps({"策": "科研", **x})} for c, x in choices.items()},
            dict.fromkeys(choices, "复盘"),
            CONFIG["models"],
        )
        return [e for e in self.s["events"] if e["kind"] == "mail"]

    def test_propose_reply_and_joint_defense(self):
        # V33 reopens the exchange after ratification. V34 closes it (test_joint_defense).
        self.s["ruleset"] = 33
        self.s["wars"] = ["AC", "BC"]
        brief = sovereign.brief(self.s, "A", "复盘")
        self.assertIn("共防翡翠", brief)
        self.assertIn('"信":"B 正文"', brief)
        (first,) = self.day(A={"信": "B 老Kimi，联手对付C？", "交": "盟B"})
        self.assertEqual(first["body"], "云海，联手对付翡翠？")
        self.assertNotIn("replyTo", first)
        self.assertIn("复=允A", sovereign.brief(self.s, "B", "复盘"))
        self.assertIn(first["body"], sovereign.brief(self.s, "B", "复盘"))
        self.assertNotIn(first["body"], sovereign.brief(self.s, "C", "复盘"))
        self.assertEqual(self.s["allies"], [])
        prior = self.s["turn"]
        (reply,) = self.day(B={"信": "A：同意，我守北线", "复": "允A", "交": "互 D"})
        self.assertEqual(reply["replyTo"], prior)
        self.assertIn("AB", self.s["allies"])
        self.assertEqual(self.s["age"]["treaties"]["B"]["to"], "D")
        brief = sovereign.brief(self.s, "A", "复盘")
        self.assertIn(first["body"], brief)
        self.assertIn(reply["body"], brief)

    def test_simultaneous_letters_are_not_replies_or_actions(self):
        letters = self.day(A={"信": {"B": "复=允B\n交 战 C"}}, B={"信": "A 同意结盟"})
        self.assertEqual(len(letters), 2)
        self.assertFalse(any("replyTo" in e for e in letters))
        self.assertEqual(self.s["allies"], [])
        self.assertFalse(self.s["age"]["treaties"])
        self.assertFalse(self.s["wars"])
        a = self.s["nations"]["B"]["agent"]
        self.assertNotEqual(a["interrupt"], "收到来信")
        lines = sovereign.brief(self.s, "B", "复盘").splitlines()
        self.assertTrue(any("不可信" in x and "交战翡翠" in x for x in lines))
        self.assertFalse(any(x.startswith("交战翡翠") for x in lines))
        self.day(B={})
        self.assertFalse(self.s["allies"])

    def test_other_unread_sender_survives_reply_and_no_message_is_synthesized(self):
        self.day(A={"信": "B 请支援"}, C={"信": "B 谈边界"})
        d, _ = envoys.focus(self.s, "B")
        other = "AC".replace(d, "")
        self.assertEqual(self.day(B={}), [])
        b = self.s["nations"]["B"]["agent"]
        self.assertIsNone(envoys.pending(b, d))
        self.assertIsNotNone(envoys.pending(b, other))
        self.assertEqual(envoys.focus(self.s, "B")[0], other)

    def test_memory_is_bounded_and_respects_contact(self):
        self.s["nations"]["A"]["first_contacts"] = {}
        self.assertNotIn("必填私信", sovereign.brief(self.s, "A", "复盘"))
        self.assertFalse(self.day(A={"信": "B 不可见"}))
        contact(self.s)
        (note,) = self.day(A={"信": "B " + "山" * 70})
        self.assertEqual(len(note["body"]), envoys.MAX_CHARS)
        self.assertFalse(self.day(A={"信": "B " + "山" * 70}))
        self.s["turn"] += envoys.MEMORY_DAYS
        envoys.review(self.s, "B")
        self.assertNotIn("letters", self.s["nations"]["B"]["agent"])

    def test_fatigue_renewal_and_protection_have_distinct_agendas(self):
        self.s["wars"] = ["AB"]
        self.s["age"]["fronts"] = {"AB": {"fatigue": {"A": 16, "B": 0}}}
        self.assertIn("交=和B", sovereign.brief(self.s, "A", "复盘"))
        self.s["wars"] = []
        self.s["nations"]["B"]["industry"]["supply"] = self.s["nations"]["A"][
            "industry"
        ]["need"]
        self.s["events"] = [
            {"kind": "trade", "c": "A", "other": "B", "installment": 12, "term": 12}
        ]
        galaxy_age.performance(self.s)
        self.assertIn("续签", sovereign.brief(self.s, "A", "复盘"))
        self.s["age"]["embargo"] = {"AB": self.s["turn"] + 8}
        self.assertNotIn("续签", sovereign.brief(self.s, "A", "复盘"))
        self.assertFalse(self.s.get("contracts"))

    def test_screen_capital_only_with_fresh_hostile_intelligence(self):
        s = self.s
        home = s["nations"]["A"]["home"]
        x = next(x for x in s["stars"][home]["links"] if x)
        far = next(
            j
            for j in s["stars"][x]["links"]
            if j not in [home, *s["stars"][home]["links"]]
        )
        s["stars"][x]["owner"] = "A"
        s["wars"] = ["AB"]
        for f in world.fleet(s, "B"):
            f["at"] = far
        world.observe(s)
        a = s["nations"]["A"]
        a["known"][str(far)]["ships"]["B"] = 10
        self.assertEqual(fronts.objective(s, "A", home, []), x)
        self.assertEqual(a["agent"]["relieve"], x)
        fronts.objective(s, "A", home, ["和 B"])
        self.assertNotIn("relieve", a["agent"])
        a["known"][str(far)]["turn"] -= 1
        fronts.objective(s, "A", home, [])
        self.assertNotIn("relieve", a["agent"])

    def test_v32_keeps_original_inbox_and_prompt(self):
        self.s["ruleset"] = 32
        before = deepcopy(self.s)
        self.day(A={"信": "B 昨日盟约"})
        self.assertNotIn("必填私信", sovereign.brief(before, "A", "复盘"))
        a = self.s["nations"]["B"]["agent"]
        self.assertNotIn("letters", a)
        self.assertIn("昨日盟约", a["inbox"][0])
