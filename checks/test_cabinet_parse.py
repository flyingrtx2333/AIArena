"""A cabinet reuses one decoded decision for every branch of the same turn."""

from unittest import TestCase
from unittest.mock import patch

from checks.test_civilizations import contact, fresh, meeting
from games.starorbit.ai import directives, sovereign


class CabinetParse(TestCase):
    def apply_once(self, s, text):
        events = []
        with patch.object(directives, "unpack", wraps=directives.unpack) as unpack:
            sovereign.apply(s, "A", text, "复盘", events)
            unpack.assert_called_once_with(text, ruleset=s["ruleset"])
        return s["nations"]["A"]["agent"], events

    def test_policy_letter_and_admiralty_share_one_decode(self):
        text = (
            '{"策":"远征","研":"舰工","计":"守卫矿脉","交":"盟B",'
            '"信":{"B":"请协防"},"复":"允C","军略":"巨舰大炮"}'
        )
        for version in (33, 34, 35):
            with self.subTest(ruleset=version):
                s, _ = meeting(fresh())
                contact(s)
                s["ruleset"] = version
                a, events = self.apply_once(s, text)
                self.assertEqual((a["policy"], a["school"]), ("远征", "舰工"))
                self.assertEqual(a["strategy"]["doctrine"], "巨舰大炮")
                self.assertEqual(a["strategy"]["objective"], "守卫矿脉")
                self.assertEqual(a["mandate"], ["盟", "B"])
                self.assertEqual(a["reply"], ["允", "C"])
                self.assertEqual(
                    [e["body"] for e in events if e["kind"] == "mail"], ["请协防"]
                )

    def test_founding_uses_same_rows_even_without_charter_flag(self):
        s = fresh()
        s["age"].pop("charters", None)
        text = '```json\n{"名":"新星 机械 自由","策":"科研","编队":"逐日 青羽"}\n```'
        a, _ = self.apply_once(s, text)
        n = s["nations"]["A"]
        self.assertEqual((n["nick"], n["civil"]["kind"]), ("新星", "机械"))
        self.assertEqual(a["strategy"]["name"], "逐日")

    def test_admiralty_data_cannot_supply_a_missing_charter(self):
        s = fresh()
        self.apply_once(s, '{"策":"科研","编队":"逐日 机械 自由"}')
        self.assertNotEqual(s["nations"]["A"]["nick"], "逐日")

    def test_legacy_lines_remain_available_after_policy_normalization(self):
        s, _ = meeting(fresh())
        contact(s)
        text = "【国策】方针=科研 路线=舰工3 自动 光束 力场 甲\n计划 务实\n军略 巨舰大炮\n外交 盟 B"
        a, _ = self.apply_once(s, text)
        self.assertEqual((a["school"], a["goal"]), ("舰工", "务实"))
        self.assertEqual(a["mandate"], ["盟", "B"])
        self.assertEqual(a["strategy"]["doctrine"], "巨舰大炮")

    def test_invalid_json_is_not_reinterpreted_as_legacy_lines(self):
        s = fresh()
        text = '{"策":true,\n国策 科研 工业\n外交 战 B'
        with patch.object(directives, "unpack", wraps=directives.unpack) as unpack:
            with self.assertRaisesRegex(ValueError, "国策格式无效"):
                sovereign.apply(s, "A", text, "复盘", [])
            unpack.assert_called_once_with(text, ruleset=s["ruleset"])
