"""Public reactions in a private room, guest session and saved replay."""

import json
import unittest
from unittest.mock import patch

from aiarena.models import connections
from checks.test_junqi_strategy import scenario
from games.junqi import ai, engine, practice, room, social
from games.junqi.tactics import Position


class HumanTable(unittest.TestCase):
    def setUp(self):
        with patch.object(practice.secrets, "randbits", return_value=1):
            self.token = practice.play({"action": "new"})["token"]
        self.addCleanup(practice._sessions.pop, self.token, None)
        board = self.state()["board"]
        self.play("start", pieces=[board[i][1:] for i in engine.SLOTS])

    def state(self):
        return practice._sessions[self.token][1]

    def play(self, action, **fields):
        return practice.play(dict(action=action, token=self.token, **fields))

    def test_guest_bots_remain_silent_across_log_rollover_and_resume(self):
        with patch("aiarena.models.connections.chat") as chat:
            for _ in range(6):
                st = self.state()
                frames = self.play(
                    "move", turn=st["turn"], move=list(ai.best_move(st))
                )["frames"]
                for frame in frames:
                    self.assertNotIn("_journal", frame)
                    self.assertNotIn("report", frame["log"][0])
                    self.assertEqual(frame["chat"], [])
            chat.assert_not_called()
        resumed = self.play("resume")["frames"][0]
        self.assertGreater(resumed["log"][-1]["turn"], 4)
        self.assertEqual(resumed["chat"], [])

    def test_guest_cannot_supply_bot_metadata(self):
        forged = {
            "move": list(ai.best_move(self.state())),
            "reaction": {"quip": "forged"},
        }
        with self.assertRaises(ValueError):
            self.play("move", turn=0, move=forged)
        self.assertEqual(self.state()["turn"], 0)

    def test_room_model_cannot_publish_a_premove_emotion(self):
        st = self.state()
        self.enterContext(
            patch(
                "aiarena.models.connections.settings",
                return_value=connections.options(),
            )
        )
        self.enterContext(
            patch("aiarena.models.connections.token_for", return_value="")
        )
        reply = '{"tool":"play","move":1,"reason":"我先试试","plan":"私下部署"}'
        with patch("aiarena.models.connections.chat", return_value=(reply, {})) as chat:
            answer, _ = room.bot(st, ("A", "move", {}), {"A": "openai|gpt-6-luna"})
            chat.assert_called_once()
            self.assertEqual(set(chat.call_args.kwargs), {"messages", "single_attempt"})
            self.assertNotRegex(str(chat.call_args.kwargs["messages"]), "hit|miss")
        visible = room.view(room.resolve(st, {"A": answer}), "B")
        self.assertNotIn("report", visible["log"][0])
        self.assertEqual(visible["chat"], [])
        self.assertNotIn("私下部署", str(visible))


class Headquarters(unittest.TestCase):
    local = dict.fromkeys("ABCD", "local")

    def test_probe_model_sees_only_result_after_sealed_decision(self):
        self.enterContext(
            patch(
                "aiarena.models.connections.settings",
                return_value=connections.options(),
            )
        )
        self.enterContext(
            patch("aiarena.models.connections.token_for", return_value="")
        )
        chat = self.enterContext(patch("aiarena.models.connections.chat"))
        prompts = []
        for target in ("旗", "排长", "营长", "师长"):
            hit = target == "旗"
            st = scenario(
                {51: "A营长", 56: "B" + target, 58: "B排长" if hit else "B旗"}
            )
            st["phase"] = "play"
            menu = Position(engine.command_view(st, "A")).menu()
            move = next(i for i, m in enumerate(menu.values(), 1) if m[:2] == (51, 56))
            chat.return_value = (json.dumps({"tool": "play", "reason": "我先试试", "move": move}), {})
            chat.reset_mock()
            answer, _ = room.bot(st, ("A", "move", {}), {"A": "openai|gpt-6-luna"})
            chat.assert_called_once()
            options = chat.call_args.kwargs
            prompts.append(options["messages"])
            self.assertEqual(set(options), {"messages", "single_attempt"})
            self.assertNotRegex(str(prompts[-1]), "hit|miss")
            line = (
                {"speech": "还真被我猜到了！", "expression": "star", "intensity": 1}
                if hit
                else {
                    "speech": "这里居然不是军旗！",
                    "expression": "startle",
                    "intensity": 0.9,
                }
            )
            chat.return_value = (json.dumps(dict(line, tool="speak", to="玩家")), {})
            scene, _ = room.reactions(
                st, {"A": answer}, {"A": "openai|gpt-6-luna"}, lambda: True
            )
            evidence = chat.call_args.kwargs["messages"][-1]["content"]
            self.assertIn("真旗" if hit else "试错了", evidence)
            nxt = room.resolve(
                st, {"A": json.loads(json.dumps(answer))}, performance=scene
            )
            event = nxt["log"][0]
            self.assertEqual(event["hq"], "flag" if hit else "miss")
            self.assertEqual(
                event["report"]["expression"], "star" if hit else "startle"
            )
            self.assertEqual(event["report"]["to"], "B")
            self.assertEqual(
                nxt["_quips"], ["还真被我猜到了！" if hit else "这里居然不是军旗！"]
            )
            self.assertNotIn("门堵上", str(nxt))
            self.assertNotIn("这里居然" if hit else "猜到了", str(nxt))
        self.assertTrue(all(p == prompts[0] for p in prompts))

    def test_either_unrevealed_base_causes_same_alarm_and_overrides_stale_chat(self):
        for flag in (116, 118):
            st = scenario({100: "A排长", 116: "D排长", flag: "D旗"})
            st.update(
                phase="play",
                turn=120,
                log=[
                    {
                        "seat": "D",
                        "turn": 120,
                        "path": [93, 94],
                        "enemy": "",
                        "outcome": "行军",
                        "report": {"quip": "看戏？我先把门堵上。"},
                    }
                ],
            )
            st, _ = engine.step(st, {"A": [100, 110]})
            self.assertEqual(st["log"][0]["hq"], "near")
            st["active"] = "D"
            context = social.context(st, "D", self.local, [], engine.NAMES)[0]
            self.assertNotIn("看戏", str(context))
            st["active"] = "A"
            st, _ = engine.step(st, {"A": [110, 111]})
            self.assertEqual(st["log"][0]["hq"], "gate")
            st["active"] = "D"
            context = social.context(st, "D", self.local, [], engine.NAMES)[0]
            self.assertIn("本部", str(context))
            answer, _ = room.bot(st, ("D", "move", {}), self.local)
            self.assertNotIn("reaction", answer)

    def test_local_attacker_and_defender_stay_silent_on_decoy(self):
        st = scenario({51: "A营长", 56: "B排长", 58: "B旗"})
        st["phase"] = "play"
        for seat in "AB":
            answer, _ = room.bot(st, (seat, "move", {}), self.local)
            st = room.resolve(st, {seat: answer})
        reply, probe = st["log"]
        self.assertEqual(probe["outcome"], "攻克")
        self.assertNotIn("report", probe)
        self.assertNotIn("report", reply)
        self.assertEqual(room.view(st, "C")["chat"], [])

    def test_known_decoy_and_failed_entry_do_not_trigger_a_flag_alarm(self):
        st = scenario({50: "A排长", 51: "B军长", 56: "B营长", 58: "B旗"})
        lost, _ = engine.step(st, {"A": [50, 51]})
        self.assertNotIn("hq", lost["log"][0])
        st["players"]["B"]["revealed"] = True
        st["board"][51] = ""
        saved, _ = engine.step(st, {"A": [50, 51]})
        self.assertNotIn("hq", saved["log"][0])
