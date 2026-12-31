"""Private correspondence uses only the recipient shown to this cabinet."""

import json
from copy import deepcopy
from unittest import TestCase
from unittest.mock import Mock, patch

from checks.test_civilizations import CONFIG, contact, fresh, meeting
from games.starorbit.ai import directives, envoys, sovereign


def decision(**values):
    return {"text": json.dumps({"策": "科研", **values})}


def mail(events):
    return [e for e in events if e["kind"] == "mail"]


class CabinetDelivery(TestCase):
    def setUp(self):
        self.s, _ = meeting(fresh())
        self.s["ruleset"] = 36
        contact(self.s)
        self.s["events"] = []
        self.s["age"]["treaties"]["B"] = {"op": "盟", "to": "A", "until": 12}
        self.s["nations"]["A"]["agent"]["letters"] = {
            "B": {"received": {"day": 1, "body": "请共守北线", "unread": True}}
        }

    def prepare(self, **values):
        state, _, events = sovereign.prepare(
            self.s, {"A": decision(**values)["text"]}, {"A": "复盘"}
        )
        return state, mail(events)

    def test_bare_reply_is_private_and_never_consent(self):
        with patch.object(directives, "unpack", wraps=directives.unpack) as parse:
            state, (event,) = self.prepare(信="同意结盟，共守北线。")
            self.assertEqual(parse.call_count, 1)
        self.assertEqual((event["c"], event["to"], event["replyTo"]), ("A", "B", 1))
        self.assertEqual(event["private"], "AB")
        self.assertEqual(event["body"], "同意结盟，共守北线。")
        self.assertFalse(state["allies"])
        self.assertIn("B", state["age"]["treaties"])

    def test_ambiguous_address_and_conflicting_orders_never_redirect(self):
        for values in (
            {"信": "Z 你好"},
            {"信": "Z：你好"},
            {"信": "C你好"},
            {"信": "Γ，来援"},
            {"信": "翡翠，请支援"},
            {"信": "致远方盟国，请支援"},
            {"信": "公开：请支援"},
            {"信": "全体请支援"},
            {"信": "请支援", "交": "互 C"},
            {"信": "请支援", "复": "允C"},
            {"信": "请支援", "复": "允Z"},
            {"信": "请支援", "交": "盟Z"},
            {"信": "请支援", "交": "盟B", "复": "拒C"},
            {"信": "请支援\n交 战 C"},
        ):
            with self.subTest(values):
                self.assertFalse(self.prepare(**values)[1])
        self.assertEqual(self.prepare(信="请支援", 复="允B")[1][0]["to"], "B")
        self.assertEqual(self.prepare(信="请支援", 交="盟B")[1][0]["to"], "B")

    def test_explicit_destination_wins_and_legacy_formats_stay_unchanged(self):
        with patch.object(envoys, "focus", side_effect=AssertionError):
            for note in ("C 请支援", {"C": "请支援"}):
                self.assertEqual(self.prepare(信=note, 复="允B")[1][0]["to"], "C")
            _, _, events = sovereign.prepare(
                self.s,
                {"A": "国策 科研 工业 自动 光束 力场 甲\n信 请支援"},
                {"A": "复盘"},
            )
            self.assertFalse(mail(events))
            self.s["ruleset"] = 35
            self.assertFalse(self.prepare(信="请支援")[1])

    def test_silence_when_no_topic_or_duplicate(self):
        self.s["nations"]["A"]["first_contacts"] = {}
        self.assertFalse(self.prepare(信="请支援")[1])
        contact(self.s)
        a = self.s["nations"]["A"]["agent"]
        a["letters"]["B"]["sent"] = {"day": 1, "body": "请支援"}
        self.s["age"]["treaties"].clear()
        self.assertFalse(self.prepare(信="请支援")[1])

    def test_new_outreach_needs_an_address_or_matching_order(self):
        self.s["nations"]["A"]["agent"].pop("letters")
        self.assertEqual(self.prepare(信="容我考虑")[1][0]["to"], "B")
        self.s["age"]["treaties"].clear()
        d, _ = envoys.focus(self.s, "A")
        self.assertFalse(self.prepare(信="愿与贵国互通有无")[1])
        self.assertEqual(
            self.prepare(信="愿与贵国互通有无", 交="互 " + d)[1][0]["to"], d
        )

    def test_live_reuses_each_topic_and_replay_uses_unmodified_morning(self):
        self.s["nations"]["C"]["agent"]["letters"] = {
            "D": {"received": {"day": 1, "body": "请共守南线", "unread": True}}
        }
        self.s["nations"]["D"]["first_contacts"] = {}
        decisions = {c: decision(信="请支援") for c in "DCA"}
        original = deepcopy(self.s)
        ai = Mock(remaining=None)
        ai.batch.return_value = decisions
        with (
            patch.object(
                sovereign,
                "cause",
                side_effect=lambda s, c: "复盘" if c in decisions else "",
            ),
            patch.object(envoys, "focus", wraps=envoys.focus) as focus,
        ):
            live = sovereign.govern(self.s, CONFIG, ai, lambda _: None, {})
            self.assertEqual(focus.call_count, 3)
            self.assertEqual(ai.batch.call_count, 1)
            ai.batch.reset_mock()
            focus.reset_mock()
            replay = sovereign.govern(
                self.s, CONFIG, ai, lambda _: None, dict(reversed(decisions.items()))
            )
            ai.batch.assert_not_called()
            self.assertEqual(focus.call_count, 3)
            self.assertTrue(
                all(call.args[0] is self.s for call in focus.call_args_list)
            )
            self.assertEqual(live, replay)
        self.assertEqual(self.s, original)
        self.assertEqual(
            {(event["c"], event["to"]) for event in mail(live[0]["events"])},
            {("A", "B"), ("C", "D")},
        )
