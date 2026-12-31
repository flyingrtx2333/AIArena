"""V35 letters display only current, relevant, ledger-backed trade terms."""

import json
from unittest import TestCase

from checks.test_civilizations import CONFIG, contact, fresh, meeting
from games.starorbit.ai import sovereign


class LetterTerms(TestCase):
    def setUp(self):
        self.s, _ = meeting(fresh())
        self.s["ruleset"] = 35
        contact(self.s)

    def day(self, **decisions):
        self.s, _ = sovereign.settle(
            self.s,
            {
                c: {"text": json.dumps({"策": "科研", **request})}
                for c, request in decisions.items()
            },
            dict.fromkeys(decisions, "复盘"),
            CONFIG["models"],
        )
        return {e["c"]: e for e in self.s["events"] if e["kind"] == "mail"}

    def test_signing_is_bilateral_but_unrelated_letters_are_not_quotes(self):
        proposal = self.day(A={"交": "长贸 B 矿8 晶3", "信": "B 可否互供"})
        self.assertEqual(proposal["A"]["terms"], "12日提案 · 每日我付矿8，收晶3")
        signed = self.day(A={"信": "B 请守住北线"}, B={"复": "允A", "信": "A 同意"})
        self.assertNotIn("terms", signed["A"])
        self.assertEqual(signed["B"]["terms"], "12日合约 · 每日我付晶3，收矿8")
        later = self.day(A={"信": "B 北线告急"}, B={"信": "A 派舰保护商路"})
        self.assertIn("AB", self.s["contracts"])
        for c in "AB":
            self.assertNotIn("terms", later[c])
            self.assertNotIn("每日我付", later[c]["text"])

    def test_pure_military_messages_never_receive_parallel_trade_prices(self):
        offered = self.day(A={"交": "贸 B 矿8 晶3", "信": "B 请求出兵"})
        self.assertNotIn("terms", offered["A"])
        accepted = self.day(B={"交": "允A", "信": "A 请守住北线"})
        self.assertIn("AB", self.s["contracts"])
        self.assertNotIn("terms", accepted["B"])

    def test_only_fresh_offers_and_changes_are_annotated(self):
        self.day(A={"交": "贸 B 矿8 晶3"})
        unchanged = self.day(A={"交": "贸 B 矿8 晶3", "信": "B 上次报价可行吗"})
        self.assertNotIn("terms", unchanged["A"])
        changed = self.day(
            A={"交": "长贸 B 矿9 晶4", "信": "B 请看新报价"},
            B={"复": "允A", "信": "A 接受"},
        )
        self.assertNotIn("AB", self.s.get("contracts", {}))
        self.assertNotIn("terms", changed["B"])
        self.assertEqual(changed["A"]["terms"], "12日提案 · 每日我付矿9，收晶4")

    def test_two_matching_quotes_show_the_final_deal_in_each_direction(self):
        signed = self.day(
            A={"交": "贸 B 矿8 晶3", "信": "B 互补所需"},
            B={"交": "贸 A 晶3 矿8", "信": "A 同意互换"},
        )
        self.assertEqual(signed["A"]["terms"], "3日合约 · 每日我付矿8，收晶3")
        self.assertEqual(signed["B"]["terms"], "3日合约 · 每日我付晶3，收矿8")

    def test_duration_only_change_and_third_party_mail(self):
        self.day(A={"交": "长贸 B 矿8 晶3"})
        changed = self.day(A={"交": "贸 B 矿8 晶3", "信": "B 改为三天"})
        self.assertEqual(changed["A"]["terms"], "3日提案 · 每日我付矿8，收晶3")
        separate = self.day(B={"复": "允A", "信": "C 我方另有报价"})
        self.assertIn("AB", self.s["contracts"])
        self.assertNotIn("terms", separate["B"])

    def test_legacy_replay_retains_the_old_display(self):
        self.s["ruleset"] = 34
        self.day(A={"交": "长贸 B 矿8 晶3"}, B={"交": "长贸 A 晶3 矿8"})
        later = self.day(A={"信": "B 请守住北线"})
        self.assertEqual(later["A"]["terms"], "12日合约 · 每日我付矿8，收晶3")
