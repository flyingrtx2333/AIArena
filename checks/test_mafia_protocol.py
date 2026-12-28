"""Version 11 uses real adapter payloads with a stubbed transport."""
import json
import os
import sqlite3
import tempfile
import unittest
from copy import deepcopy
from unittest.mock import patch

from aiarena.models import connections
from checks.test_mafia_dark import seats, table
from games.mafia import ai, engine as e, forum, player, protocol, recovery, room


LUNA, GEMINI = recovery.POOL[:2]


def reply(name, args, **usage):
    fn = {"name": name, "arguments": json.dumps(args)}
    return {"choices": [{"finish_reason": "tool_calls", "message": {
        "tool_calls": [{"type": "function", "function": fn}]}}], "usage": usage}


class ProtocolTest(unittest.TestCase):
    def setUp(self):
        self.st = table()
        self.me = seats(self.st, "villager")[0]
        self.wolf, self.ally = seats(self.st, "wolf")[:2]
        self.models = {self.me: LUNA, self.wolf: GEMINI}
        forum.enable(self.st, self.models)
        self.opts = dict(mode="auto", effort="low", budget=4096)
        for item in (patch("aiarena.models.connections.settings", return_value=self.opts),
                     patch("aiarena.models.connections.token_for", return_value="")):
            item.start()
            self.addCleanup(item.stop)

    def act(self, phase, responses, seat=None, extra=None):
        seat = seat or self.me
        with patch("aiarena.models.connections.call", side_effect=responses) as send:
            move, row = ai._call_model(self.st, seat, LUNA, phase, self.models, extra=extra or {})
        sent = [args.args[2] for args in send.call_args_list]
        for request in sent:
            for msg in request["messages"]:
                if msg["role"] == "user":
                    self.assertIsInstance(json.loads(msg["content"]), dict)
        return move, row, sent

    def test_same_prefix_legal_aliases_and_immutable_pack_facts(self):
        st = self.st
        st["phase"] = "day_speech"
        me = self.wolf
        st["_agency"]["minds"][me] = {"beliefs": {self.ally: "错记队友"}, "pending": "还想问"}
        e._append_log(st, "speech", "ChatGPT 说的，gemini 呢？", seat=self.me)
        st["log"][-1].update(campaign=False, defense=False)
        before = deepcopy(st)
        view = e.agent_view(st, me)
        phases = ("listen", "whisper", "night", "day_speech", "day_vote", "farewell")
        self.assertEqual(len({player.system(view, me, p) for p in phases}), 1)
        for phase in phases:
            msg = player.prompt(view, me, phase, {"round": 1, "captain": me, "floor": "base"})
            self.assertEqual(json.loads(msg)["座位昵称"], st["_cast"]["names"])
            self.assertIn("ChatGPT 说的，gemini 呢？", msg)
            self.assertIn('"chatgpt":"' + self.me + '"', msg)
            self.assertLess(msg.index("ChatGPT 说的"), msg.index("还想问"))
            self.assertEqual(json.loads(msg)["私人信息（本人已知）"]["狼队友"][0]["席位"], self.ally)
            self.assertIn('"你的身份":"狼人"', msg)
            for word in ("错记队友", "杰米尼", '"campaign":false', '"defense":false', '"refs"'):
                self.assertNotIn(word, msg)
            self.assertNotIn("狼队友", player.prompt(e.agent_view(st, self.me), self.me, phase,
                                                    {"round": 1, "captain": me}))
        self.assertEqual(st, before)

    def test_mentions_watch_and_skills_keep_independent_cursors(self):
        st = self.st
        st["phase"] = "day_speech"
        author, watching, quiet = [s for s in e.alive_seats(st) if s not in (self.me, self.wolf, self.ally)][:3]
        st["_agency"]["floor"] = dict(forum.floor(st), base=[author, self.me, quiet])
        st["_agency"]["humans"] = [author]
        st["_agency"]["minds"][watching] = {"watch": author}
        room.resolve(st, {author: {"speech": "小G 怎么投我的？"}})
        tasks = room.pending(st, {})
        self.assertEqual(set(tasks), {self.me, watching, self.wolf, self.ally})
        self.assertNotIn("skills_only", tasks[watching][2])
        self.assertNotIn("skills_only", tasks[self.me][2])
        answers = {}
        for s, (_, kind, extra) in tasks.items():
            hidden = s in (self.wolf, self.ally)
            raw = {"gesture": "nod", "mind": {"watch": None}}
            if hidden:
                self.assertTrue(extra["skills_only"])
                self.assertNotIn("gesture", protocol.action(e.agent_view(st, s), s, kind, extra)["parameters"]["properties"])
                self.assertIsNone(player.validate(st, s, kind, raw, extra, ai._validate))
                raw["explode"] = False
            answers[s] = player.validate(st, s, kind, raw, extra, ai._validate)
            self.assertEqual("gesture" in answers[s], not hidden)
        room.resolve(st, answers)
        self.assertNotIn("watch", st["_agency"]["minds"][watching])
        self.assertNotIn(quiet, st["_agency"]["minds"])
        self.assertIn("小G 怎么投我的？", player.prompt(e.agent_view(st, quiet), quiet, "day_vote", {}))
        self.assertEqual(forum.next_speaker(st), (self.me, "base"))

    def test_legal_vote_and_corrective_messages_without_model_draft(self):
        st = self.st
        st.update(phase="day_vote", pk=[self.wolf, self.ally])
        move, row, sent = self.act("day_vote", [
            reply("vote", {"target": self.me, "mind": {"plan": "BAD_DRAFT"}}),
            reply("vote", {"target": self.ally})])
        self.assertEqual(move["target"], self.ally)
        self.assertEqual(row["protocol"], "tool")
        self.assertEqual(row["attempts"][0]["issue"], "target")
        self.assertEqual(sent[0]["reasoning_effort"], "none")
        self.assertEqual(sent[0]["tool_choice"]["function"]["name"], "vote")
        schema = sent[0]["tools"][0]["function"]["parameters"]
        self.assertEqual(schema["properties"]["target"]["enum"], [self.wolf, self.ally, "abstain"])
        self.assertEqual(schema["required"], ["target"])
        self.assertEqual(sent[1]["messages"][:-1], sent[0]["messages"])
        repair = json.loads(sent[1]["messages"][-1]["content"])
        self.assertEqual(repair["待修正字段"]["target"], schema["properties"]["target"])
        self.assertNotIn("BAD_DRAFT", str([sent[1], row]))

    def test_malformed_tool_envelopes_and_speech_length(self):
        self.st.update(phase="day_speech")
        multiple = reply("speak", {"speech": "第一份"})
        multiple["choices"][0]["message"]["tool_calls"] *= 2
        broken = reply("speak", {})
        broken["choices"][0]["message"]["tool_calls"][0]["function"]["arguments"] = '{"speech":"半'
        for first, expected in [(multiple, "tool_count"), (broken, "json"),
                                (reply("vote", {"speech": "错了"}), "tool_name"),
                                (reply("speak", {"speech": 123}), "missing_speech"),
                                (reply("speak", {"speech": "   "}), "missing_speech"),
                                (reply("speak", {"pass": True, "speech": "有话"}), "ambiguous_speech"),
                                (reply("speak", {"speech": "长" * 261}), "speech_length")]:
            with self.subTest(issue=expected):
                move, row, sent = self.act("day_speech", [first, reply("speak", {"speech": "重说一遍"})])
                self.assertEqual(move["speech"], "重说一遍")
                self.assertEqual(row["attempts"][0]["issue"], expected)
                self.assertIn("260", sent[0]["messages"][-1]["content"])
                self.assertEqual(sent[0]["tools"][0]["function"]["parameters"]["properties"]["speech"]["maxLength"], 260)

    def test_speech_content_does_not_trigger_a_retry(self):
        self.st["phase"] = "day_speech"
        for line in ("B疑C", "B号 怀疑 C号，D疑E。", "暂无发言", "A号！", "局势尚不明朗",
                     "确认存活，无异常", "……", "发言内容", "B号：我验了C。\nC号：你胡说。", "长" * 260):
            with self.subTest(line=line):
                move, row, sent = self.act("day_speech", [reply("speak", {"speech": line})])
                self.assertEqual(move["speech"], line)
                self.assertFalse(row["failed"])
                self.assertEqual(len(sent), 1)
                self.assertNotIn("attempts", row)
        move, _, sent = self.act("day_speech", [reply("speak", {"pass": True, "speech": ""})])
        self.assertEqual(move["speech"], "")
        self.assertEqual(len(sent), 1)

    def test_public_rules_can_be_quoted_but_not_private_instructions(self):
        self.st["phase"] = "day_speech"
        system = player.system(e.agent_view(self.st, self.me), self.me, "day_speech")
        public = next(line for line in system.splitlines() if line.startswith("【夜间行动】"))[6:52]
        move, _, _ = self.act("day_speech", [reply("speak", {"speech": public})])
        self.assertEqual(move["speech"], public)
        private = system.splitlines()[-1][:60]
        _, row, sent = self.act("day_speech", [reply("speak", {"speech": private})])
        self.assertEqual(row["issue"], "guard")
        self.assertEqual(len(sent), 1)

    def test_witch_cannot_see_victim_after_heal_and_invalid_poison_is_not_a_pass(self):
        st = self.st
        witch = seats(st, "witch")[0]
        st["witch_potions"]["heal"] = False
        move, row, sent = self.act("night", [reply("use_potion", {"action": "poison", "target": witch}),
                                             reply("use_potion", {"action": "pass"})],
                                    witch, {"wolf_target": self.wolf})
        self.assertEqual(move["action"], "pass")
        self.assertEqual(row["attempts"][0]["issue"], "target")
        for request in sent:
            self.assertIn("解药用完后看不到刀口", request["messages"][0]["content"])
            self.assertNotIn("刀口", str(request["messages"][1:]))
        # Changing a hidden target must not change even the retry payload.
        _, _, other = self.act("night", [reply("use_potion", {"action": "poison", "target": witch}),
                                          reply("use_potion", {"action": "pass"})],
                               witch, {"wolf_target": self.ally})
        self.assertEqual(sent, other)
        props = sent[0]["tools"][0]["function"]["parameters"]["properties"]
        self.assertNotIn("save", props["action"]["enum"])
        self.assertNotIn(witch, props["target"]["enum"])
        self.st["witch_potions"]["poison"] = False
        move, row, sent = self.act("night", [reply("use_potion", {"action": "poison", "target": self.wolf}),
                                             reply("use_potion", {"action": "pass"})], witch)
        self.assertEqual(row["attempts"][0]["issue"], "action")
        self.assertIn("只能选pass", sent[1]["messages"][-1]["content"])
        self.assertEqual(move["action"], "pass")

    def test_rejected_tool_and_manual_reasoning_still_validate_json(self):
        self.st["phase"] = "day_vote"
        good = {"choices": [{"message": {"content": '{"target":"abstain"}'}}]}
        move, row, sent = self.act("day_vote", [connections.PlatformError("http", "bad", 400), good])
        self.assertEqual(row["protocol"], "fallback")
        self.assertNotIn("tools", sent[1])
        fallback = json.loads(sent[1]["messages"][1]["content"])
        self.assertEqual(fallback.pop("提交要求")["参数格式"], sent[0]["tools"][0]["function"]["parameters"])
        self.assertEqual(fallback, json.loads(sent[0]["messages"][1]["content"]))
        self.assertEqual(move["target"], "abstain")
        self.opts["mode"] = "on"
        move, row, sent = self.act("day_vote", [good])
        self.assertNotIn("tools", sent[0])
        self.assertEqual(sent[0]["reasoning_effort"], "low")
        self.assertEqual(sent[0]["response_format"]["type"], "json_object")

    def test_ignored_tool_switches_only_the_repair_to_json(self):
        self.st.update(phase="day_vote", pk=[self.wolf, self.ally])
        def text(content):
            return {"choices": [{"finish_reason": "stop", "message": {"content": content}}]}
        for target in (self.ally, self.me):
            move, row, sent = self.act("day_vote", [text("BAD_DRAFT"), text(json.dumps({"target": target}))])
            self.assertEqual(len(sent), 2)
            self.assertIn("tools", sent[0])
            self.assertNotIn("tools", sent[1])
            self.assertNotIn("tool_choice", sent[1])
            self.assertEqual(sent[1]["response_format"], {"type": "json_object"})
            self.assertNotIn("BAD_DRAFT", str([sent[1], row]))
            self.assertEqual(row["attempts"][0]["issue"], "json")
            if target == self.ally:
                self.assertEqual(move["target"], target)
            else:
                self.assertEqual(move, {})
                self.assertEqual(row["issue"], "target")
        _, _, sent = self.act("day_vote", [reply("vote", {"target": self.wolf})])
        self.assertIn("tools", sent[0])

    def test_seer_and_election_use_the_projected_legal_options(self):
        st = table(12)
        seer = seats(st, "seer")[0]
        checked = seats(st, "wolf")[0]
        st["seer_checks"] = [{"day": 1, "target": checked, "team": "wolf"}]
        view = e.agent_view(st, seer)
        inspect = protocol.action(view, seer, "night", {})
        options = inspect["parameters"]["properties"]["target"]["enum"]
        self.assertEqual(options, e.seer_targets(st, seer))
        self.assertNotIn(checked, options)
        self.assertNotIn(seer, options)
        st.update(phase="day_speech", election=[seer, checked])
        for s, keys in [(seer, ["withdraw"]), (checked, ["explode", "withdraw"])]:
            view = e.agent_view(st, s)
            schema = protocol.action(view, s, "listen", {})["parameters"]
            self.assertEqual(schema["required"], keys)
            self.assertIsNone(player.validate(st, s, "listen", {}, {}, ai._validate))
            decision = {k: k == "withdraw" for k in keys}
            self.assertTrue(player.validate(st, s, "listen", decision, {}, ai._validate)["withdraw"])

    def test_farewell_uses_the_configured_budget_on_the_first_attempt(self):
        for limit in (4096, 512, 8192):
            self.opts["budget"] = limit
            _, _, sent = self.act("farewell", [reply("farewell", {"pass": True})])
            self.assertEqual(sent[0]["max_completion_tokens"], limit)

    def test_farewell_cannot_submit_only_a_notebook_or_pass_silently(self):
        st = self.st
        st["_agency"]["minds"][self.me] = {"pending": "刚想起来"}
        move, row, sent = self.act("farewell", [reply("farewell", {"mind": {"pending": "PRIVATE"}}),
                                               reply("farewell", {"speech": "再看一眼投票", "pass": False})])
        self.assertEqual(row["attempts"][0]["issue"], "missing_speech")
        fn = sent[0]["tools"][0]["function"]
        self.assertTrue(fn["strict"])
        self.assertEqual(set(fn["parameters"]["properties"]), {"speech", "pass"})
        self.assertEqual(set(fn["parameters"]["required"]), {"speech", "pass"})
        self.assertIn("刚想起来", str(sent[0]))
        self.assertNotIn("PRIVATE", str([sent[1], row]))
        self.assertEqual(move["speech"], "再看一眼投票")

    def test_optional_listen_never_retries_invalid_truncated_or_failed_replies(self):
        self.st["phase"] = "day_speech"
        for response, kind in [(("bad json", {"_finish": "stop"}), "invalid"),
                               (("{}", {"_finish": "length"}), "limit"),
                               (connections.EmptyReply({"finish_reason": "stop"}, {}, 1024), "empty"),
                               (TimeoutError(), "timeout")]:
            with self.subTest(kind=kind), patch.object(connections, "chat", side_effect=[response]) as chat:
                move, row = ai._call_model(self.st, self.me, LUNA, "listen", self.models,
                                           can_retry=lambda: True)
                chat.assert_called_once()
                self.assertFalse(move)
                self.assertEqual(row["failure_kind"], kind)
                self.assertNotIn("attempts", row)

    def test_skill_requires_an_explicit_choice_even_on_a_retry(self):
        self.st["phase"] = "day_speech"
        move, row, sent = self.act("listen", [reply("listen_react", {"expression": "ponder"}),
                                             reply("listen_react", {"explode": False})],
                                   self.wolf, {"can_bid": False, "skills_only": True})
        self.assertEqual(row["attempts"][0]["issue"], "missing_explode")
        self.assertIn("explode", sent[1]["messages"][-1]["content"])
        self.assertNotIn("explode", move)
        self.assertFalse(move["request"])

    def test_no_expensive_request_for_an_unusable_optional_slot(self):
        called = []
        jobs = {s: (s, "listen", {}) for s in "ABCDE"}
        models = dict.fromkeys(jobs, "flyingrtx|workbuddy_4080:fixture")
        def decide(task):
            called.append(task[0])
            return {"request": False}, None
        # Even a short display deadline never applies to a skill decision.
        result = {k: move for k, move, _ in room.collect(jobs, models, decide, window=.01,
                  defer_short=True, observers={"D", "E"})}
        self.assertCountEqual(called, "ABC")
        self.assertEqual(result["D"], {"_unread": True})
        self.assertEqual(result["E"], {"_unread": True})

    def test_preserves_action_id_over_failure_and_recovery_not_between_turns(self):
        st, s = self.st, self.me
        st["phase"] = "day_speech"
        tasks = {s: (s, "day_speech", {"floor": "base"})}
        answers = {}
        def batch(responses):
            with patch("aiarena.models.connections.call", side_effect=responses):
                [(key, move, row)] = room.batch(st, tasks, self.models, [LUNA], room.bot, current=lambda: True)
            room.accept(st, answers, key, tasks[key], LUNA, move, row)
            return row
        first = batch([reply("speak", {"speech": "久" * 270}) for _ in range(2)])
        self.assertFalse(answers)
        self.assertEqual(first["attempts"][0]["action_id"], first["action_id"])
        self.assertEqual(recovery.record(st, s, tasks[s], LUNA)["speech_issue"], "speech_length")
        second = batch([reply("speak", {"speech": "继续聊"})])
        self.assertEqual(first["action_id"], second["action_id"])
        self.assertGreaterEqual(second["elapsed_ms"], first["elapsed_ms"])
        self.assertEqual(answers[s]["speech"], "继续聊")
        self.assertNotIn("retry", st["_agency"])
        answers.clear()
        self.assertNotEqual(batch([reply("speak", {"pass": True})])["action_id"], first["action_id"])


class SupervisorTest(unittest.TestCase):
    @patch.dict("games.mafia.runner.MODELS", {"openai|test":"test"})
    def test_transient_read_keeps_frame_and_private_diagnostics(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {"ORBIT_MAFIA_DB": tmp+"/trial.db"}):
            from games.mafia.runner import MafiaManager
            manager = MafiaManager()
            try:
                mid = manager.create(9001, dict.fromkeys("ABCDEFGH", "openai|test"))
                manager.status.update(running=True)
                class ReadOk(BaseException):
                    pass
                with patch.object(manager, "active_id", side_effect=[sqlite3.OperationalError("transient"), mid]), \
                        patch.object(manager, "_advance", side_effect=ReadOk) as advance, \
                        self.assertLogs("games.mafia.runner", level="WARNING"), self.assertRaises(ReadOk):
                    manager._loop()
                self.assertTrue(manager.status["running"])
                self.assertEqual(advance.call_args.args[1]["turn"], 0)
                manager._record_calls(mid, 1, [dict(seat="A", model="test", phase="night", protocol="tool",
                                                    issue="target", action_id="sample", elapsed_ms=124)])
                saved = manager.db.execute("SELECT diagnostics FROM calls WHERE match_id=?", (mid,)).fetchone()[0]
                self.assertEqual(json.loads(saved)["issue"], "target")
                self.assertNotIn("action_id", str(manager.calls(mid)))
                self.assertNotIn("diagnostics", str(manager.frame(mid, 0)))
            finally:
                manager.db.close()
