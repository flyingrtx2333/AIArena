"""Information, not strategy. Two different deals may be indistinguishable."""
import json
import shutil
import subprocess
import unittest
from copy import deepcopy
from itertools import combinations
from pathlib import Path

from checks.mafia_fixtures import pass_floor
from checks.test_mafia_dark import seats, table
from games.mafia import debrief, engine as e, knowledge, player, protocol


def request(st, me, phase="day_vote", **extra):
    view = e.agent_view(st, me, phase=phase)
    return player.prompt(view, me, phase, extra)


def section(msg, prefix):
    return json.loads(msg)[prefix]


def person(st, seat):
    return {"席位": seat, "昵称": st["_cast"]["names"][seat]}


PUBLIC = "当前桌面（公开事实）"
PRIVATE = "私人信息（本人已知）"


def calm(st, target="pass", inspected=None):
    moves = {s: {"target": target} for s in seats(st, "wolf")}
    witch = seats(st, "witch")[0]
    moves[witch] = {"action": "pass" if target == "pass" else "save"}
    if inspected:
        moves[seats(st, "seer")[0]] = {"target": inspected}
    return e.step_night(st, moves)[0]


class PublicRules(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "requires the web test runtime")
    def test_browser_and_ai_rules_match_for_every_legal_lineup(self):
        decks = []
        for size in e.ROLE_ROSTERS:
            for wolves in range(1, size // 2):
                for n in range(1, min(len(e.SPECIALS), size - wolves - 1) + 1):
                    for roles in combinations(e.SPECIALS, n):
                        deck = dict(wolves=wolves, villagers=size-wolves-n, specials=list(roles))
                        st = e.standard(1, e.default_seats(size), lineup=deck)
                        decks.append([size, deck, st["double_save"]])
        js = """
            import {readFileSync} from 'node:fs'
            import {ruleSections} from './public/games/mafia/rules.js'
            console.log(JSON.stringify(JSON.parse(readFileSync(0, 'utf8')).map(d => ruleSections(...d))))
        """
        rendered = json.loads(subprocess.check_output(
            ["node", "--input-type=module", "-e", js], cwd=Path(__file__).resolve().parents[1],
            input=json.dumps(decks), text=True))
        self.assertEqual(len(rendered), len(decks))
        for deck, actual in zip(decks, rendered):
            self.assertEqual(actual, [list(row) for row in knowledge.sections(*deck)], deck)

    def test_same_rules_for_every_seat_and_decision(self):
        for size in (6, 8, 12):
            st = table(size)
            rules = knowledge.public_rules(st)
            self.assertEqual(st["rules_version"], 2)
            self.assertIn("自刀、刀队友或空刀", rules)
            self.assertIn("用完后看不到刀口", rules)
            self.assertIn("全狼出局，优先判好人胜", rules)
            self.assertIn("后续夜晚出局无遗言", rules)
            self.assertEqual("双药自救" in rules, size == 6)
            self.assertEqual("不能自救" in rules, size != 6)
            self.assertEqual("警上单爆吞徽" in rules, size == 12)
            self.assertEqual("每天选方向" in rules, size == 12)
            self.assertEqual("中毒不能开枪" in rules, size != 6)
            for me in st["seats"]:
                v = e.agent_view(st, me)
                for phase in ("listen", "night", "whisper", "signup", "day_speech", "day_vote",
                              "direction", "farewell", "badge", "hunter_shot"):
                    self.assertTrue(player.system(v, me, phase).startswith(rules + "\n"))
                self.assertNotIn(rules, player.system(dict(v, dialogue_version=11), me, "day_vote"))

    def test_custom_deck_omits_unavailable_abilities(self):
        st = e.standard(12, e.default_seats(6), lineup=dict(wolves=1, villagers=4, specials=["hunter"]))
        text = knowledge.public_rules(st)
        self.assertIn("猎人", text)
        self.assertIn("空刀", text)
        for word in ("密议", "刀队友", "预言家", "查杀", "女巫", "药", "毒", "愚者", "上警"):
            self.assertNotIn(word, text)


class Evidence(unittest.TestCase):
    def setUp(self):
        self.st = table()
        self.me, self.target, self.other = seats(self.st, "villager")
        self.wolf, self.ally = seats(self.st, "wolf")
        self.seer = seats(self.st, "seer")[0]
        self.witch = seats(self.st, "witch")[0]

    def test_plans_passes_and_private_messages_do_not_create_public_speech(self):
        st, wolf = self.st, self.wolf
        names = st["_cast"]["names"]
        e._append_log(st, "whisper", "今晚刀他", seat=self.ally, secret=True)
        st["phase"] = "day_speech"
        e._append_log(st, "speech", "我先说", seat=self.me)
        e._append_log(st, "pass", "过麦", seat=self.target)
        st["_agency"]["minds"][wolf] = dict(self="提前记下的发言", plan="准备诈他")
        for phase in ("listen", "day_speech"):
            msg = request(st, wolf, phase)
            silent = section(msg, PUBLIC)["本局至今没公开说过话"]
            self.assertNotIn(person(st, self.me), silent)
            for s in (self.ally, self.target, wolf):
                self.assertIn(person(st, s), silent)
            self.assertNotIn("提前记下的发言", msg)
            self.assertIn("准备诈他", msg)
        move = player.validate(st, wolf, "listen", {"explode":False,"mind":{"self":"假记录","plan":"诈他"}}, {}, None)
        self.assertEqual(move["_mind"], {"plan":"诈他"})
        move = player.validate(st, wolf, "day_speech", {"speech":"他刚才说过了", "mind":{"self":"公开诈人"}}, {}, None)
        self.assertEqual(move["_mind"]["self"], "公开诈人")
        self.assertEqual(move["speech"], "他刚才说过了")

    def test_leading_mentions_are_not_the_speaker(self):
        st = self.st
        author, addressed = self.other, self.target
        st.update(day=2, phase="day_speech")
        st["_cast"]["names"].update({author:"站长", addressed:"MiniMax", self.ally:"小米"})
        st["_agency"]["humans"] = [author]
        e._append_log(st, "speech", "小米是假预言家。", seat=addressed)
        e._append_log(st, "whisper", "私聊", seat=self.ally, secret=True)
        text = "@MiniMax 我觉得@小米 是真预言家，@MiniMax 有嫌疑。"
        e._append_log(st, "speech", text, seat=author)
        st["log"][-1].update(reply_to=addressed, look_at=addressed)
        before = deepcopy(st)
        for phase in ("listen", "day_speech", "day_vote", "night"):
            msg = request(st, self.me, phase)
            rows = section(msg, "完整可见记录")
            self.assertEqual(rows[-2]["发言人"], person(st, addressed))
            self.assertEqual(rows[-1]["发言人"], person(st, author))
            self.assertEqual(rows[-1]["原话"], text)
            self.assertNotIn("回应对象", rows[-1])
            self.assertEqual(rows[-1]["提及"], [person(st, s) for s in (addressed, self.ally)])
            self.assertNotIn("看向", rows[-1])
            self.assertEqual(msg.count(text), 1)
            if phase in ("listen", "day_speech"):
                self.assertEqual(section(msg, PUBLIC)["刚才的发言"],
                                 {"记录编号":len(rows), "发言人":person(st, author)})
        self.assertEqual(st, before)

    def test_explicit_reply_suspicion_and_two_public_ballots_are_distinct(self):
        st = self.st
        st.update(phase="day_speech", sheriff=self.wolf)
        e._append_log(st, "speech", "我怀疑他。", seat=self.wolf, target=self.ally)
        st["log"][-1].update(reply_to=self.me, look_at=self.other)
        st["phase"] = "day_vote"
        st, _ = e.step_day_vote(st, {self.me: {"target": self.other}, self.other: {"target": self.me}})
        st["phase"] = "day_vote"
        st, _ = e.step_day_vote(st, {self.wolf: {"target": self.other}})
        payload = json.loads(request(st, self.me))
        speech = next(x for x in payload["完整可见记录"] if x["事件类型"] == "发言")
        self.assertEqual(speech["回应对象"], person(st, self.me))
        self.assertEqual(speech["看向"], person(st, self.other))
        self.assertEqual(speech["公开怀疑"], person(st, self.ally))
        self.assertNotIn("投给", speech)
        first, second = payload[PUBLIC]["已公布票型"]
        self.assertEqual([first["轮次"], second["轮次"]], [1, 2])
        def sheriff(ballot):
            return next(v for v in ballot["选票"] if v["投票人"]["席位"] == self.wolf)
        self.assertTrue(sheriff(first)["弃票"])
        self.assertIsNone(sheriff(first)["投给"])
        self.assertEqual(sheriff(second), {"投票人": person(st, self.wolf), "投给": person(st, self.other),
                                           "弃票": False, "票数": 1.5})
        death = next(x for x in payload["完整可见记录"] if x["事件类型"] == "death")
        self.assertEqual(death["放逐得票"], 1.5)

    def test_late_speaker_and_voter_can_check_yesterdays_claims(self):
        st = self.st
        names = st["_cast"]["names"]
        e._append_log(st, "whisper", "私下商量的计划", seat=self.wolf, secret=True)
        st["phase"] = "day_speech"
        e._append_log(st, "speech", "昨天第一句", seat=self.target)
        e._append_log(st, "speech", "我验了站长是好人", seat=self.seer)
        e._append_log(st, "speech", "我还不信", seat=self.wolf)
        for seat in (self.seer, self.target):
            e._append_log(st, "vote", "投给同一人", seat=seat, target=self.ally)
        e._append_log(st, "farewell", "这是遗言", seat=self.ally)
        st["day"] = 2
        for i, seat in enumerate((self.other, self.witch, self.target, self.me)):
            e._append_log(st, "speech", f"今天第{i+1}句", seat=seat)
        st["_agency"]["minds"][self.me] = {"seen":len(player.visible(st, self.me)), "focus":[1]}
        for phase in ("day_speech", "day_vote", "farewell"):
            msg = request(st, self.me, phase)
            self.assertNotIn("私下商量的计划", msg)
            lines = section(msg, "完整可见记录")
            self.assertEqual([(r["日"],r["事件类型"],r["原话"]) for r in lines if r["来源"]=="玩家说法"][:4],
                             [(1,"发言","昨天第一句"), (1,"发言","我验了站长是好人"),
                              (1,"发言","我还不信"), (1,"遗言","这是遗言")])
            self.assertEqual(msg.count("我验了站长是好人"), 1)
            self.assertEqual(len(section(msg, PUBLIC)["已公布票型"][0]["选票"]), 2)
        silent = section(request(st, self.me, "day_speech"), PUBLIC)["今天还没公开说过话"]
        self.assertIn(person(st, self.wolf), silent)
        self.assertNotIn(person(st, self.target), silent)
        self.assertIn("我验了站长是好人", request(st, self.me, "listen"))

    def test_every_phase_receives_the_whole_visible_log_after_reading_it(self):
        st = self.st
        e._append_log(st, "whisper", "仅狼队可见", seat=self.ally, secret=True)
        e._append_log(st, "seer", "仅预言家可见", seat=self.seer, secret=True)
        for day in range(1, 7):
            st.update(day=day, turn=day)
            for i in range(8):
                e._append_log(st, "speech", f"第{day}天原话{i}。" + "好" * 210 + "结尾", seat=self.other)
            e._append_log(st, "vote", f"第{day}天投票", seat=self.target, target=self.wolf)
        for me in (self.me, self.wolf, self.seer):
            rows = player.visible(st, me)
            st["_agency"]["minds"][me] = {"seen":len(rows), "focus":[1], "beliefs":{self.ally:"早先的判断"}}
            for phase in ("listen", "whisper", "night", "day_speech", "day_vote", "farewell",
                          "signup", "direction", "badge", "hunter_shot"):
                with self.subTest(phase=phase, me=me):
                    msg = request(st, me, phase, round=1)
                    events = section(msg, "完整可见记录")
                    self.assertEqual([r["记录编号"] for r in events], list(range(1, len(rows)+1)))
                    self.assertEqual([r["原话"] for r in events if r["事件类型"] == "发言"],
                                     [r["text"] for r in rows if r["type"] == "speech"])
                    self.assertEqual("仅狼队可见" in msg, me == self.wolf)
                    self.assertEqual("仅预言家可见" in msg, me == self.seer)
                    if me == self.me:
                        self.assertIn("早先的判断", msg)

    def test_debrief_preserves_long_entries_notes_and_all_discussion(self):
        st = self.st
        long = "这句很长" * 60 + "末尾"
        for i in range(30):
            e._append_log(st, "speech", long + str(i), seat=self.other)
        e._append_log(st, "whisper", "绝密对话", seat=self.wolf, secret=True)
        brain = st["_agency"]
        for i in range(10):
            move = player.validate(st, self.me, "listen", {
                "mind":{"plan":long + str(i), "beliefs":{self.other:long}}
            }, {}, None)
            player.remember(st, self.me, move, "listen")
        brain["minds"][self.wolf] = {"plan":"他人笔记"}
        thread = [{"seat":self.target, "text":long + str(i)} for i in range(12)]
        st.update(result="终局", win_reason="测试")
        msg = debrief.prompt(st, self.me, thread)
        rows = section(msg, "完整可见记录")
        self.assertEqual([r["原话"] for r in rows if r["事件类型"]=="发言"], [long+str(i) for i in range(30)])
        chat = section(msg, "此前讨论") + [section(msg, "现在的问题")]
        self.assertEqual(chat, [{"发言人":person(st, r["seat"]), "原话":r["text"]} for r in thread])
        self.assertEqual([n["changes"]["计划"] for n in section(msg, "当时的个人判断")],
                         [long+str(i) for i in range(10)])
        self.assertEqual(section(msg, "个人笔记（含推测，可能记错）")["身份猜测"],
                         [{"关于":person(st, self.other), "判断":long}])
        self.assertNotIn("他人笔记", msg)
        self.assertNotIn("绝密对话", msg)

    def test_saved_wolf_and_empty_attack_are_identical_to_villagers(self):
        saved = calm(self.st, self.wolf, self.wolf)
        empty = calm(self.st, inspected=self.target)
        for st in (saved, empty):
            e._append_log(st, "speech", "我是女巫，我救了他。", seat=self.witch)
            st["_agency"]["minds"][self.me] = {"seen": len(player.visible(st, self.me))}
        for phase in ("listen", "day_speech", "day_vote", "night", "farewell"):
            msg = request(saved, self.me, phase)
            self.assertEqual(msg, request(empty, self.me, phase))
            self.assertTrue(section(msg, PUBLIC)["昨晚"]["平安夜"])
            self.assertEqual(section(msg, PRIVATE)["你的身份"], "村民")
        potion = section(request(saved, self.witch), PRIVATE)
        self.assertEqual(potion["你救过"], person(saved, self.wolf))
        self.assertNotIn("你救过", section(request(empty, self.witch), PRIVATE))
        self.assertEqual(section(request(saved, self.witch), PUBLIC)["明牌"], {})
        self.assertEqual(section(request(saved, self.seer), PRIVATE)["你的查验"][0]["查验结果"], "狼")

    def test_spent_poison_is_not_a_poisoning_when_the_witch_saved_herself(self):
        st = table(6)
        witch = seats(st, "witch")[0]
        saved = calm(st, witch)
        target = seats(st, "villager")[0]
        poisoned, _ = e.step_night(st, {witch: {"action": "poison", "target": target}})
        for game in (saved, poisoned):
            game["_agency"]["minds"][witch] = {"seen": len(player.visible(game, witch))}
            other = seats(game, "seer")[0]
            self.assertNotIn("你实际用药", request(game, other))
            self.assertNotIn("你下毒的目标", request(game, other))
        outcome = section(request(saved, witch), PRIVATE)
        self.assertIn("自救耗尽，未毒人", outcome["你实际用药"]["毒药"])
        self.assertNotIn("你下毒的目标", outcome)
        self.assertEqual(section(request(poisoned, witch), PRIVATE)["你下毒的目标"], person(st, target))

    def test_true_and_false_checks_and_repeated_claims_cannot_certify_a_role(self):
        st = calm(self.st, inspected=self.wolf)
        names = st["_cast"]["names"]
        claims = [(self.wolf, "我预言家，" + names[self.target] + "查杀"),
                  (self.seer, "我才是预言家，" + names[self.wolf] + "查杀"),
                  (self.ally, "我验了他，金水"), (self.target, "我是猎人")]
        for author, text in claims:
            e._append_log(st, "speech", text, seat=author)
        st["_agency"]["minds"][self.me] = {"beliefs": {self.wolf: "法官认证预言家"}}
        before = deepcopy(st)
        for phase in ("listen", "day_speech", "day_vote", "night"):
            msg = request(st, self.me, phase)
            quotes = section(msg, "完整可见记录")
            self.assertEqual([r["原话"] for r in quotes if r["来源"] == "玩家说法"], [line for _, line in claims])
            self.assertEqual(section(msg, PUBLIC)["明牌"], {})
            private = section(msg, PRIVATE)
            private.pop("上次已读到的记录编号", None)
            self.assertEqual(private, {"你的昵称": names[self.me], "你的身份": "村民"})
            if phase != "listen":
                self.assertEqual(section(msg, "个人笔记（含推测，可能记错）")["身份猜测"][0]["判断"], "法官认证预言家")
            truth = section(request(st, self.seer, phase), PRIVATE)
            self.assertEqual(truth["你的查验"], [{"第几夜":1, "查验对象":person(st, self.wolf), "查验结果":"狼"}])
        self.assertEqual(before, st)
        # Claims do not force a vote or even eliminate the option of abstaining.
        st["phase"] = "day_vote"
        v = e.agent_view(st, self.me)
        choices = protocol.action(v, self.me, "day_vote", {})["parameters"]["properties"]["target"]["enum"]
        self.assertEqual(choices, [*e.vote_targets(st, self.me), "abstain"])

    def test_whisper_does_not_override_team_or_become_a_public_fact(self):
        st = self.st
        e._append_log(st, "whisper", "我白天跳猎人", seat=self.ally, secret=True)
        st["_agency"]["minds"][self.wolf] = {"beliefs": {self.ally: "确定猎人"}}
        msg = request(st, self.wolf, "whisper", round=2)
        self.assertIn('"密议","来源":"私聊说法"', msg)
        self.assertNotIn("确定猎人", msg)
        self.assertEqual(section(msg, PRIVATE)["狼队友"], [person(st, self.ally)])
        self.assertNotIn("我白天跳猎人", request(st, self.me))
        moves = {s: dict(target=self.wolf, note="我白天跳女巫") for s in (self.wolf, self.ally)}
        st, _ = e.step_night(st, moves)
        self.assertIn('"私聊说法":"我白天跳女巫"', request(st, self.ally))
        self.assertNotIn("我白天跳女巫", request(st, self.me))

    def test_shot_is_public_but_the_victim_and_last_words_are_not_a_reveal(self):
        hunter = seats(self.st, "hunter")[0]
        st, _ = e.step_night(self.st, {self.wolf: {"target": hunter},
                                      hunter: {"hunter_target": self.target, "hunter_note": "他肯定是狼"}})
        e.step_words(st, "别信他")
        e.step_words(st, "我才是女巫")
        st["_agency"]["minds"][self.me] = {"seen": len(player.visible(st, self.me))}
        msg = request(st, self.me)
        self.assertEqual(section(msg, PUBLIC)["明牌"], {hunter: "猎人"})
        self.assertIn('"hunter","来源":"公开事实"', msg)
        self.assertIn('"玩家说法":"他肯定是狼"', msg)
        self.assertIn('"遗言","来源":"玩家说法"', msg)
        self.assertIn("我才是女巫", msg)
        self.assertNotIn("狼刀", msg)
        self.assertNotIn("毒杀", msg)

    def test_campaign_only_sees_announced_information(self):
        st = table(12)
        me, other = seats(st, "villager")[:2]
        a = calm(st, me)
        b = calm(st)
        for x in (a, b):
            x.update(e.step_signup(x, {s: {"run": True} for s in (me, other)})[0])
            e._append_log(x, "speech", "昨晚是平安夜", seat=other)
        msg = request(a, me, "day_speech")
        self.assertEqual(msg, request(b, me, "day_speech"))
        self.assertNotIn("昨晚", section(msg, PUBLIC))
        self.assertEqual(section(msg, PUBLIC)["首夜死讯"], "尚未公布")

    def test_postgame_distinguishes_then_and_now(self):
        st = calm(self.st, inspected=self.wolf)
        e._append_log(st, "speech", "我是预言家", seat=self.wolf)
        st.update(result="好人阵营胜", win_reason="全狼出局")
        msg = debrief.prompt(st, self.me, [{"seat": self.ally, "text": "谁先跳的？"}])
        self.assertEqual(section(msg, "公共规则"), knowledge.public_rules(st))
        self.assertEqual(section(msg, "完整可见记录")[-1]["原话"], "我是预言家")
        self.assertNotIn('"事件类型":"seer"', msg)
        self.assertEqual(section(msg, "终局信息")["亮牌"][self.wolf], "狼人")

    def test_stalemate_reminder_counts_completed_days_and_never_forces_action(self):
        st = self.st
        key = "此前连续无出局或翻牌的完整天数"
        for n in range(1, 4):
            st = calm(st)
            pass_floor(st)
            st, _ = e.step_day_vote(st, {s: {"target": "abstain"} for s in st["seats"]})
            self.assertEqual(st["phase"], "night")
            public = section(request(st, self.wolf, "night"), PUBLIC)
            self.assertEqual(public.get(key), n if n >= 2 else None)
            self.assertIn("pass", protocol.action(e.agent_view(st, self.wolf), self.wolf, "night", {})
                          ["parameters"]["properties"]["target"]["enum"])
        st, _ = e.step_night(st, {self.wolf: {"target": self.target}})
        self.assertNotIn(key, section(request(st, self.me), PUBLIC))
        self.assertFalse(st["result"])
