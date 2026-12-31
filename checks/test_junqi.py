"""Rules, hidden information, session isolation and agent fallbacks."""

import copy
import json
import os
import threading
import unittest
from typing import ClassVar
from unittest.mock import patch

from games.junqi import ai, banter, deployment, practice
from games.junqi import engine as g
from games.junqi.dialogue import dialogue


def scenario(pieces):
    st = g.create(0)
    st["board"] = [pieces.get(i, "") for i in range(len(g.POINTS))]
    for seat, p in st["players"].items():
        p["count"] = sum(x.startswith(seat) for x in st["board"])
        p["alive"] = p["count"] > 0
    return st


class Rules(unittest.TestCase):
    def test_layout_and_map(self):
        self.assertEqual(len(set(g.POINTS)), 129)
        self.assertEqual(len(g.CAMPS), 20)
        self.assertEqual(len(g.HQ), 8)
        for graph in (g.RAIL, g.ROAD):
            for i, ns in enumerate(graph):
                self.assertEqual(len(ns), len(set(ns)))
                for n in ns:
                    self.assertIn(i, graph[n])
        for seed in range(32):
            st = g.create(seed)
            self.assertEqual(st, g.create(seed))
            self.assertEqual(st["active"], g.SEATS[seed % 4])
            for k, s in enumerate(g.SEATS):
                g.validate([st["board"][i + 30 * k][1:] for i in g.SLOTS])
                self.assertTrue(g.moves(dict(st, active=s)))
            self.assertFalse(any(st["board"][i] for i in g.CAMPS))

    def test_invalid_setup(self):
        army = [g.create(1)["board"][i][1:] for i in g.SLOTS]
        for kind in ("地雷", "炸弹", "旗"):
            bad = army.copy()
            i = bad.index(kind)
            bad[0], bad[i] = bad[i], bad[0]
            with self.assertRaises(ValueError):
                g.validate(bad)
        for bad in (None, army[:-1], ["司令"] * 25, [{}] * 25):
            with self.assertRaises(ValueError):
                g.validate(bad)

    def test_straight_arc_and_switch(self):
        board = scenario({20: "A军长"})["board"]
        options = g.destinations(board, 20)
        self.assertEqual(options[54], [20, 15, 10, 5, 0, 34, 39, 44, 49, 54])
        self.assertIn(84, options)
        self.assertNotIn(124, options)
        board[20] = "A工兵"
        self.assertIn(124, g.destinations(board, 20))
        board[15], board[21] = "C工兵", "B连长"
        options = g.destinations(board, 20)
        self.assertNotIn(15, options)
        self.assertNotIn(124, options)
        self.assertIn(21, options)
        self.assertNotIn(22, options)

    def test_camp_and_headquarters(self):
        b = scenario({0: "A排长", 26: "A师长", 24: "A地雷"})["board"]
        self.assertIn(6, g.destinations(b, 0))
        b[6] = "D军长"
        self.assertNotIn(6, g.destinations(b, 0))
        self.assertIn(0, g.destinations(b, 6))
        self.assertIn(12, g.destinations(b, 6))
        self.assertFalse(g.destinations(b, 26))
        self.assertFalse(g.destinations(b, 24))

    def test_battle_and_reveal(self):
        for a, d, w in [
            ("工兵", "地雷", 1),
            ("工兵", "军长", -1),
            ("司令", "地雷", -1),
            ("师长", "师长", 0),
            ("排长", "工兵", 1),
            ("工兵", "炸弹", 0),
            ("炸弹", "地雷", 0),
            ("炸弹", "旗", 0),
        ]:
            self.assertEqual(g.duel(a, d), w)
        st = scenario(
            {
                0: "A司令",
                34: "B司令",
                26: "A旗",
                56: "B旗",
                30: "B工兵",
                60: "C排长",
                90: "D连长",
            }
        )
        before = copy.deepcopy(st)
        after, events = g.step(st, {"A": [0, 34]})
        self.assertEqual(before, st)
        self.assertEqual(events[0]["reveal"], ["A", "B"])
        self.assertEqual(g.view(after, "C")["board"][26], "A旗")
        self.assertEqual(g.view(after, "C")["board"][56], "B旗")
        self.assertEqual(g.view(after, "C")["board"][30], "B?")
        self.assertEqual(after["quiet"], 0)

    def test_flag_removal_and_allied_victory(self):
        st = scenario(
            {
                55: "A炸弹",
                56: "B旗",
                30: "B排长",
                60: "C工兵",
                115: "C军长",
                116: "D旗",
                90: "D营长",
            }
        )
        st, events = g.step(st, {"A": [55, 56]})
        self.assertEqual(events[0]["out"], {"B": "军旗被夺"})
        self.assertFalse(any(st["board"][i] for i in (30, 55, 56)))
        self.assertEqual(st["active"], "C")
        st, _ = g.step(st, {"C": [115, 116]})
        self.assertEqual(st["winner"], "A,C")
        self.assertFalse(g.moves(st))

    def test_four_hundred_moves_in_all_modes(self):
        from games.junqi import room
        from games.junqi.runner import JunqiManager

        self.assertEqual(room.begin(g.SEATS)["max_turns"], 400)
        self.assertEqual(practice.play({"action": "new"})["frames"][0]["max_turns"], 400)
        with patch.dict(os.environ, ORBIT_JUNQI_DB=":memory:"):
            manager = JunqiManager()
        self.addCleanup(manager.db.close)
        self.assertEqual(manager.match_info(manager.active_id())["config"]["max_turns"], 400)
        for params, expected in (({}, 400), ({"max_turns": 800}, 400), ({"max_turns": 160}, 160)):
            manager.control({"action": "new", **params})
            mid = manager.active_id()
            self.assertEqual(manager.match_info(mid)["config"]["max_turns"], expected)
            self.assertEqual(manager.frame(mid, 0)["state"]["max_turns"], expected)

        st = g.create(0)
        st["turn"] = 398
        for turn in (399, 400):
            src = next(iter(g.moves(st)))
            dst = next(iter(g.moves(st)[src]))
            st, _ = g.step(st, {st["active"]: [src, dst]})
            self.assertEqual(st["turn"], turn)
            self.assertEqual(st["result"], "" if turn == 399 else "和棋 · 达到步数上限")

    def test_no_moves_and_draw(self):
        st = scenario({0: "A团长", 56: "B旗", 60: "C排长", 90: "D营长"})
        st, events = g.step(st, {"A": [0, 6]})
        self.assertEqual(events[0]["out"], {"B": "无棋可走"})
        self.assertEqual(st["active"], "C")
        st["quiet"] = 69
        st, _ = g.step(st, {"C": [60, 66]})
        self.assertIn("70", st["result"])
        self.assertFalse(st["winner"])

    def test_illegal_actions(self):
        st = g.create(0)
        for move in (
            None,
            [0],
            [-1, 0],
            [True, 0],
            [0, 0],
            [30, 36],
            [0, 255],
            ["0", 6],
        ):
            with self.assertRaises(ValueError):
                g.step(st, {"A": move})


class Deployment(unittest.TestCase):
    @patch.object(ai.connections, "game_options", lambda: {}, create=True)
    def test_deployment_preserves_plans_and_uses_provider_default(self):
        model = "flyingrtx|workbuddy_4080:hy4.1-flash"
        opening = {
            "tool": "deploy", "formation": "左翼接力", "mirror": True, "swaps": [],
            "plan": "先抢营，遇阻换边", "mines": "护住后排", "force": "主力接应",
            "mind": ["性格 谨慎", "承诺 支援队友"],
        }
        answer = {"choices": [{"finish_reason": "stop", "message": {"content": json.dumps(opening)}}]}
        for mode, effort in (("auto", "low"), ("auto", "high"), ("on", "low"), ("off", "low")):
            opts = {"mode": mode, "effort": effort, "budget": 4096}
            with (
                self.subTest(mode=mode, effort=effort),
                patch("aiarena.models.connections.settings", return_value=opts),
                patch("aiarena.models.connections.token_for", return_value=""),
                patch("aiarena.models.connections.call", return_value=answer) as send,
            ):
                models = dict.fromkeys(g.SEATS, "local")
                models["C"] = model
                rows = deployment.decide(g.create(1, deploying=True), {"models": models})
                send.assert_called_once()
                body = send.call_args.args[2]
                self.assertNotIn("reasoning_effort", body)
                self.assertEqual(body["max_tokens"], 4096)
                self.assertEqual(opts["mode"], mode)
                self.assertEqual(rows["C"]["action"]["effort"], "auto")
                row = rows["C"]["action"]
                self.assertEqual(row["plan"], opening["plan"])
                self.assertEqual(len(row["intent"]), 2)
                self.assertEqual(len(row["mind"]), 2)
                g.validate(row["pieces"])

    @patch.object(ai.connections, "game_options", lambda: {})
    def test_budget_retry_keeps_ready_seats_without_repeating_board_or_thought(self):
        model = "flyingrtx|tencent_tokenhub:deepseek-v4.1-flash-1214"
        models = dict.fromkeys(g.SEATS, "local")
        models["C"] = model
        state = g.create(1, deploying=True)
        state["pending"] = {
            s: {"model": "local", "pieces": deployment.parse("1"), "effort": "local"} for s in "ABD"
        }
        exhausted = {
            "choices": [{"finish_reason": "length", "message": {
                "content": "未完分析", "reasoning_content": "未完分析，继续",
            }}],
            "usage": {"completion_tokens": 4096, "completion_tokens_details": {"reasoning_tokens": 4096}},
        }
        fixed = {"choices": [{"finish_reason": "stop", "message": {"content": '{"tool":"deploy","formation":"左翼接力"}'}}]}
        failures = []
        with (
            patch("aiarena.models.connections.settings", return_value=ai.connections.options()),
            patch("aiarena.models.connections.token_for", return_value=""),
            patch("aiarena.models.connections.call", side_effect=[exhausted, fixed]) as send,
        ):
            rows = deployment.decide(
                state, {"models": models}, on_retry=lambda s, r: failures.append(r) or True
            )
        self.assertEqual(list(rows), ["C"])
        first, retry = [c.args[2] for c in send.call_args_list]
        self.assertNotIn("reasoning_effort", first)
        self.assertNotIn("reasoning_effort", retry)
        self.assertEqual(first["model"], retry["model"])
        self.assertIn("思考耗尽", failures[0]["failed"])
        self.assertEqual(failures[0]["failure_kind"], "budget")
        self.assertEqual(failures[0]["response"], "")
        self.assertEqual(failures[0]["reasoning_tokens"], 4096)
        menu = retry["messages"][1]["content"]
        for name, (code, _) in deployment.OPENINGS.items():
            self.assertIn(name, menu)
            self.assertNotIn(code, menu)
        after, _ = deployment.settle(state, {"C": rows["C"]["action"]})
        self.assertEqual(after["phase"], "play")
        self.assertEqual(sum(bool(p) for p in after["board"]), 100)
        self.assertNotIn("未完分析", str(after))

    def test_labelled_numbers_do_not_bypass_swap_validation(self):
        for command in ("阵号 3 可选换位", "阵号 3 ", "阵号：３", "3 不换位"):
            self.assertEqual(deployment.parse(command + "｜守左路｜侧翼支援"), deployment.parse("3"))
        self.assertEqual(deployment.parse("阵号 2 换位：1-5 27-29"), deployment.parse("2 1-5 27-29"))
        for invalid in ("阵号 3 4", "阵号 3 换位：7-8", "阵号 3 可选换位 1-27", "选3或4", "阵号 5"):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                deployment.parse(invalid)

    @patch.object(ai.connections, "game_options", lambda: {}, create=True)
    def test_only_exhausted_seat_retries_with_openrouter_controls(self):
        models = dict.fromkeys(g.SEATS, "local")
        models.update(C="flyingrtx|dashscope:qwen4-35b-a3b", D="openrouter|deepseek/deepseek-v4.1-flash-1214")
        settings = {"mode": "auto", "budget": 4096}
        attempts, rejected, done = [], [], []

        def send(provider, token, body):
            if provider == "flyingrtx":
                text = json.dumps(dict(tool="deploy", formation=deployment.FORMATIONS[2][1], mines="守住侧翼", force="司令接应"))
            else:
                self.assertEqual(provider, "openrouter")
                self.assertNotIn("reasoning", body)
                self.assertNotIn("thinking", body)
                attempts.append(body["max_tokens"])
                if len(attempts) == 1:
                    return {
                        "choices": [{"message": {"content": ""}, "finish_reason": "length"}],
                        "usage": {"completion_tokens": 512, "completion_tokens_details": {"reasoning_tokens": 512}},
                    }
                self.assertIn("重选一个阵型名", body["messages"][0]["content"])
                text = '{"tool":"deploy","formation":"中央突击"}'
            return {"choices": [{"message": {"content": text}, "finish_reason": "stop"}]}

        st = g.create(0, deploying=True)
        with (
            patch("aiarena.models.connections.settings", return_value=settings),
            patch("aiarena.models.connections.token_for", return_value=""),
            patch("aiarena.models.connections.call", side_effect=send) as call,
        ):
            rows = deployment.decide(
                st, {"models": models},
                on_retry=lambda s, row: rejected.append((s, row["failure_kind"], row["reasoning_tokens"])) or True,
                on_done=lambda s, row: done.append(s),
            )
        self.assertEqual(attempts, [4096, 4096])
        self.assertEqual(settings, {"mode": "auto", "budget": 4096})
        self.assertEqual(call.call_count, 3)
        self.assertEqual(rejected, [("D", "budget", 512)])
        self.assertCountEqual(done, g.SEATS)
        self.assertEqual(rows["C"]["action"]["pieces"], deployment.parse("3"))
        self.assertEqual(rows["D"]["action"]["pieces"], deployment.parse(deployment.OPENINGS["中央突击"][0]))
        self.assertFalse(any(row["failed"] for row in rows.values()))

    @patch.object(ai.connections, "game_options", lambda: {})
    def test_pending_legacy_match_revalidates_only_the_same_model_and_seat(self):
        with patch.dict(os.environ, ORBIT_JUNQI_DB=":memory:"):
            from games.junqi.runner import JunqiManager
            manager = JunqiManager()
        self.addCleanup(manager.db.close)
        models = dict.fromkeys(g.SEATS, "test|shared")
        mid = manager.create(1, models)
        state = manager.frame(mid, 0)["state"]
        state["pending"] = {
            s: {"model": models[s], "effort": "auto", "pieces": deployment.parse("2") if s in "AB" else None}
            for s in g.SEATS
        }
        with manager.db:
            manager.db.execute("UPDATE frames SET state=? WHERE match_id=?", (json.dumps(state), mid))
            for s, text in (("C", "阵号 3 |护旗|支援中路"), ("D", "")):
                manager._record_call(mid, 0, s, {
                    "model": models[s], "thought": "", "seconds": 1, "response": text,
                    "failed": ("ValueError" if text else "EmptyReply") + " · 布阵未完成",
                })
        with patch("aiarena.models.connections.settings", return_value=ai.connections.options()):
            info = manager.status_payload()["deployment"]
        self.assertEqual(info, {"ready": list("ABC"), "failed": ["D"]})
        self.assertNotIn("pending", manager.frame(mid, 0)["state"])
        self.assertEqual(manager.acting_seats(state), ["D"])
        self.assertEqual(state["pending"]["C"]["pieces"], deployment.parse("3"))
        self.assertNotIn("C", deployment.saved(state, dict(models, C="test|changed")))
        self.assertEqual(len(manager.calls(mid)), 2)

    def test_formations_and_swaps(self):
        for number, (_, code) in enumerate(deployment.FORMATIONS, 1):
            self.assertEqual(deployment.parse(str(number)), deployment.parse(code))
            g.validate(deployment.parse(f"{number} 1-5 27-29｜我先试探。"))
        for invalid in ("1 27-1", "2 30-1", "1 7-8", "工旗", "", "5", "1 1-6"):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                deployment.parse(invalid)

    def test_parallel_same_model_and_retry(self):
        st = g.create(5, deploying=True)
        self.assertFalse(g.moves(st))
        self.assertFalse(st["active"])
        cfg = {"models": dict.fromkeys(g.SEATS, "test|mock")}
        barrier = threading.Barrier(4, timeout=3)
        published = {}

        def submit(*args, messages, single_attempt):
            barrier.wait()
            self.assertTrue(single_attempt)
            self.assertIsNone(args[-1])
            text = messages[1]["content"]
            return ("错误" if "我西" in text else '{"tool":"deploy","formation":"左翼接力"}'), {
                "_thought": "私有分析",
                "prompt_tokens": 54,
            }

        def run(state):
            decisions = deployment.decide(state, cfg, publish=published.__setitem__)
            return deployment.settle(
                state, {s: d["action"] for s, d in decisions.items()}
            )[0], decisions

        with (
            patch.object(ai.connections, "chat", side_effect=submit) as chat,
            patch.object(ai.connections, "token_for", return_value=""),
            patch.object(
                ai.connections, "settings", return_value={"mode": "off", "budget": 512}
            ),
        ):
            waiting, rows = run(st)
            self.assertEqual(len(published), 4)
            self.assertEqual(waiting["phase"], "deploy")
            self.assertEqual(waiting["board"], st["board"])
            self.assertEqual(rows["B"]["input_tokens"], 54)
            self.assertTrue(rows["B"]["failed"])
            self.assertEqual(
                list(deployment.saved(waiting, cfg["models"])), list("ACD")
            )
            chat.side_effect = None
            chat.return_value = ('{"tool":"deploy","formation":"左翼接力"}', {})
            opened, retried = run(waiting)
            self.assertEqual(list(retried), ["B"])
            self.assertEqual(chat.call_count, 5)
        self.assertEqual(
            (opened["phase"], opened["active"], opened["turn"]), ("play", "B", 0)
        )
        self.assertEqual(opened["board"][30], "B军长")
        self.assertTrue(g.moves(opened))
        self.assertNotIn("pending", opened)
        self.assertNotIn("私有分析", json.dumps(opened, ensure_ascii=False))
        self.assertEqual(sum(p.endswith("?") for p in g.view(opened, "A")["board"]), 75)

    def test_spectator_intent_is_separate_from_moves_and_hidden_views(self):
        st = g.create(0, deploying=True)
        plans = deployment._intent("4｜我想守住铁路口。｜由军长打开左路。")
        self.assertEqual(plans["force"], "由军长打开左路。")
        for reply in ("1|只有一句", "1|<b>注入|1-5", "2|信息|说明|更多", "3"):
            self.assertEqual(deployment._intent(reply), {})
        actions = {
            s: {
                "model": "test|mock",
                "pieces": deployment.parse("4 27-29"),
                "effort": "low",
                "intent": plans,
            }
            for s in g.SEATS
        }
        opened, _ = deployment.settle(st, actions)
        self.assertEqual(opened["plans"]["A"], plans)
        self.assertNotIn("plans", g.view(opened, "A"))
        moved, _ = g.step(opened, {"A": ai.best_move(opened)})
        self.assertNotIn("plans", moved)
        self.assertEqual(opened["plans"]["A"], plans)

    def test_local_opening_preserves_seed(self):
        cfg = {"models": dict.fromkeys(g.SEATS, "local")}
        st = g.create(176, deploying=True)
        with patch.object(ai.connections, "chat", side_effect=AssertionError):
            rows = deployment.decide(st, cfg)
        opened, _ = deployment.settle(st, {s: d["action"] for s, d in rows.items()})
        self.assertEqual(opened["board"], g.create(176)["board"])


class Dialogue(unittest.TestCase):
    @patch.object(ai.connections, "game_options", lambda: {}, create=True)
    def test_moves_and_retries_use_provider_default(self):
        model = "flyingrtx|workbuddy_4080:hy4.1-flash"
        st = g.create(2)
        seat = st["active"]
        models = dict.fromkeys(g.SEATS, "local")
        models[seat] = model
        for mode, effort in (("auto", "low"), ("auto", "high"), ("on", "low"), ("off", "low")):
            opts = {"mode": mode, "effort": effort, "budget": 4096}
            with (
                self.subTest(mode=mode, effort=effort),
                patch("aiarena.models.connections.settings", return_value=opts),
                patch("aiarena.models.connections.token_for", return_value=""),
                patch("aiarena.models.connections.call", return_value={
                    "choices": [{"finish_reason": "stop", "message": {"content": '{"tool":"play","move":1,"reason":"我先稳一手"}'}}]
                }) as send,
            ):
                success = send.return_value
                send.side_effect = [{"choices": [{"message": {"content": "invalid"}}]}, success]
                row = ai.decide_turn(st, {"models": models})[seat]
                self.assertFalse(row["failed"])
                self.assertFalse(row["forced"])
                self.assertEqual(row["broadcast"]["effort"], "auto")
                self.assertEqual(send.call_count, 2)
                for call in send.call_args_list:
                    self.assertNotIn("reasoning_effort", call.args[2])
                    self.assertEqual(call.args[2]["max_tokens"], 4096)
                self.assertEqual(opts["mode"], mode)

    models: ClassVar = {
        "A": "openai|gpt-6-luna",
        "B": "gemini|models/gemini-3.5-flash-lite",
        "C": "fly|tencent_tokenhub:hy4-flash",
        "D": "fly|dashscope:deepseek-v4.1-flash-1214",
    }

    def test_player_names_and_choices_are_distinct(self):
        speak = dialogue(self.models)
        self.assertEqual(speak("AC对BD。"), "GPT、混元四对Gemini、蓝色大肥鱼。")
        self.assertEqual(speak("B|和C一起攻D。"), "和混元四一起攻蓝色大肥鱼。")
        self.assertEqual(speak("选项B，防B反攻。"), "选项2，防Gemini反攻。")
        self.assertEqual(speak("1号走法能拦住B。"), "第1种走法能拦住Gemini。")
        self.assertEqual(speak("候选A-J，第A项和B项。"), "候选1至10，第1项和2项。")
        self.assertEqual(speak("1", streaming=True), "")
        self.assertEqual(speak("10｜对付D，留意B。"), "对付蓝色大肥鱼，留意Gemini。")
        self.assertEqual(
            speak("AI、API、GPT、GLM-5.4、HY4、Qwen"),
            "AI、API、GPT、智谱、混元四、千问",
        )

    def test_duplicates_use_werewolf_names(self):
        speak = dialogue(dict.fromkeys(g.SEATS, self.models["D"]))
        self.assertEqual(speak("ABCD"), "蓝色大肥鱼、蓝色小肥鱼、蓝色胖头鱼、蓝色河豚")
        self.assertEqual(
            speak("A守旗，我和D推进。"), "蓝色大肥鱼守旗，我和蓝色河豚推进。"
        )

    def test_numbered_prompt_and_actual_move_agree(self):
        st = g.create(0)
        view = g.view(st, "A")
        menu = ai.menu_for(view)
        reply = '{"tool":"play","move":2,"reason":"我去拦住D，掩护C。"}'
        with (
            patch.object(ai.connections, "token_for", return_value=""),
            patch.object(ai.connections, "chat", return_value=(reply, {})) as chat,
        ):
            decision = ai.decide_turn(st, {"models": self.models})["A"]
        data = json.loads(chat.call_args.kwargs["messages"][1]["content"])
        self.assertEqual(data["玩家"]["身份"], "我南")
        self.assertIn("队友北", data["玩家"]["桌上"])
        self.assertEqual(tuple(decision["action"]), menu["B"][:2])
        self.assertNotIn("掩护", str(decision["broadcast"]))
        self.assertEqual(json.loads(decision["response"])["move"], 2)

    def test_speech_in_the_move_is_rejected(self):
        with (
            patch.object(ai.connections, "token_for", return_value=""),
            patch.object(ai.connections, "chat", return_value=('{"tool":"play","move":1,"reason":"我来","speech":"我来"}', {})) as chat,
        ):
            row = ai.decide_turn(g.create(0), {"models": self.models})["A"]
        self.assertEqual(chat.call_count, 4)
        self.assertEqual(row["failure_kind"], "invalid")
        self.assertNotIn("broadcast", row)

    def test_public_quip_filters(self):
        speak = dialogue(self.models)
        log = [{"report": {"quip": "还敢来吗？"}}]
        for line in (
            "还敢来吗？",
            "来|来",
            "1｜跟我来",
            "左边埋了雷",
            "军旗在左路",
            "旗在(1,8)",
            "<b>偷袭</b>",
            "哈" * 25,
        ):
            self.assertFalse(banter.public_quip(line, speak, log))


class Privacy(unittest.TestCase):
    @patch.object(ai.connections, "game_options", lambda: {}, create=True)
    def test_deploy_and_play_preserve_configured_budget_and_provider_default(self):
        opts = {"mode": "auto", "budget": 8192, "effort": "low"}
        answer = {"choices": [{"message": {"content": '{"tool":"play","move":1,"reason":"我先稳一手"}'}}]}
        with (
            patch.object(ai.connections, "token_for", return_value=""),
            patch.object(ai.connections, "settings", return_value=opts),
            patch.object(ai.connections, "call", return_value=answer) as call,
        ):
            for name in ("tencent_tokenhub:hy4-flash", "dashscope:qwen4-35b-a3b", "tencent_tokenhub:glm-5.4"):
                config = {"models": {"A": "flyingrtx|" + name}}
                row = ai.decide_turn(g.create(0), config)["A"]
                self.assertFalse(row["failed"])
                payload = call.call_args.args[2]
                self.assertNotIn("reasoning_effort", payload)
                self.assertEqual(payload["max_tokens"], 8192)
            model = "flyingrtx|dashscope:qwen4-35b-a3b"
            call.return_value = {"choices": [{"message": {"content": '{"tool":"deploy","formation":"左翼接力"}'}}]}
            self.assertFalse(deployment.submit("A", {"A": model}, "A")["failed"])
            self.assertEqual(call.call_args.args[2]["max_tokens"], 8192)
            self.assertNotIn("reasoning_effort", call.call_args.args[2])
            call.side_effect = ai.connections.PlatformError("http", "mock", 400)
            row = ai.decide_turn(g.create(0), {"models": {"A": model}}, native=True)["A"]
            self.assertTrue(row["failed"])
            self.assertEqual(len(row["requests"]), 1)
            payload = call.call_args.args[2]
            self.assertNotIn("reasoning_effort", payload)
            self.assertEqual(payload["max_tokens"], 8192)
            self.assertEqual(opts["mode"], "auto")
            self.assertEqual(opts["budget"], 8192)

    @patch.object(ai.connections, "game_options", lambda: {}, create=True)
    def test_stream_and_public_comment_are_separate(self):
        st = g.create(0)
        config = {"models": {"A": "test|mock"}}
        chunks = []
        for mode in ("auto", "on", "off"):
            opts = {"mode": mode, "budget": 1024, "effort": "high"}

            def chat(
                provider,
                token,
                name,
                prompt,
                budget,
                settings,
                publish,
                expected=opts,
                **kwargs,
            ):
                self.assertEqual(settings, {"budget": expected["budget"], "provider_default_reasoning": True})
                self.assertEqual(budget, 1024)
                self.assertIsNone(publish)
                return '{"tool":"play","move":2,"reason":"先封住铁路。"}', {"_thought": "仅站主可读"}

            with (
                patch.object(ai.connections, "settings", return_value=opts),
                patch.object(ai.connections, "token_for", return_value=""),
                patch.object(ai.connections, "chat", side_effect=chat),
            ):
                row = ai.decide_turn(st, config, lambda s, t: chunks.append((s, t)))[
                    "A"
                ]
            self.assertEqual(chunks[-1], ("A", "正在研判局面…"))
            self.assertEqual(row["thought"], "先封住铁路。")
            report = row["broadcast"]
            self.assertEqual(report["effort"], "auto")
            self.assertNotIn("封住", report["text"])
            self.assertEqual(report["source"], "board")
            self.assertNotIn("仅站主可读", json.dumps(report, ensure_ascii=False))
            self.assertEqual(
                tuple(row["action"]), ai.menu_for(g.view(st, "A"))["B"][:2]
            )

    @patch.object(ai.connections, "game_options", lambda: {})
    def test_only_legal_agent_commands_get_a_board_caption(self):
        st = g.create(0)
        for reply in ('{"tool":"play","move":1,"reason":"我先稳一手"}', '{"move":1,"tactic":"<b>markup</b>"}', json.dumps({"move":1,"tactic":"第一行\n第二行"}), "Z|无效"):
            with (
                patch.object(ai.connections, "chat", return_value=(reply, {})),
                patch.object(ai.connections, "token_for", return_value=""),
                patch.object(
                    ai.connections,
                    "settings",
                    return_value={"mode": "auto", "budget": 512},
                ),
            ):
                row = ai.decide_turn(st, {"models": {"A": "test|mock"}})["A"]
            if reply == '{"tool":"play","move":1,"reason":"我先稳一手"}':
                self.assertEqual(row["broadcast"]["source"], "board")
                self.assertEqual(tuple(row["action"]), ai.menu_for(g.view(st, "A"))["A"][:2])
            else:
                self.assertTrue(row["failed"])
                self.assertNotIn("action", row)
                self.assertNotIn("broadcast", row)

    def test_other_ranks_do_not_change_decision(self):
        st = g.create(0)
        other = copy.deepcopy(st)
        board = other["board"]
        for i in range(30, 120):
            if board[i] and board[i][1:] != "旗":
                board[i] = board[i][0] + "司令"
        self.assertEqual(g.view(st, "A"), g.view(other, "A"))
        self.assertEqual(ai.best_move(st), ai.best_move(other))
        with (
            patch.object(
                ai.connections, "chat", return_value=("Z", {"prompt_tokens": 34})
            ) as chat,
            patch.object(ai.connections, "token_for", return_value=""),
            patch.object(
                ai.connections, "settings", return_value={"budget": 128, "mode": "off"}
            ),
        ):
            d = ai.decide_turn(st, {"models": {"A": "test|mock"}})["A"]
        self.assertTrue(d["failed"])
        self.assertEqual(d["input_tokens"], 34)
        self.assertNotIn("action", d)
        prompt = json.dumps(chat.call_args.kwargs["messages"], ensure_ascii=False)
        for seat in "BCD":
            for kind in g.ARMY:
                self.assertNotIn(seat + kind, prompt)

    def test_practice_seat_is_bound_to_the_deal(self):
        for bad in ("", "AB", "E", [], None):
            with self.assertRaises(ValueError):
                practice.play({"action": "new", "seat": bad})
        for offset, me in enumerate(g.SEATS):
            new = practice.play({"action": "new", "seat": me})
            token = new["token"]
            self.addCleanup(practice._sessions.pop, token, None)
            st = new["frames"][0]
            self.assertEqual(st["active"], me)
            self.assertEqual(sum(p.endswith("?") for p in st["board"]), 75)
            pieces = [st["board"][i + 30 * offset][1:] for i in g.SLOTS]
            g.validate(pieces)
            other = g.SEATS[(offset + 1) % 4]
            resumed = practice.play(dict(action="resume", token=token, seat=other))
            self.assertEqual(resumed["me"], me)
            self.assertEqual(resumed["frames"][0]["board"], st["board"])
            game = practice.play(dict(action="start", pieces=pieces, seat=other, token=token))
            self.assertTrue(game["legal"])
            self.assertTrue(all(st["board"][i].startswith(me) for i in game["legal"]))
            mark = practice.play(dict(action="mark", token=token, piece=other + str(((offset+1)%4)*30),
                                      ranks=["司令"]))
            self.assertTrue(mark["frames"][0]["marks"])
            ended = practice.play(dict(action="surrender", token=token, turn=0))
            self.assertTrue(ended["frames"][0]["players"][me]["surrendered"])

    def test_practice_rejects_leaks_and_repeats(self):
        new = practice.play({"action": "new"})
        token = new["token"]
        st = new["frames"][0]
        self.assertNotIn("seed", st)
        self.assertEqual(sum(s.endswith("?") for s in st["board"]), 75)
        self.assertFalse(new["legal"])
        with self.assertRaises(ValueError):
            practice.play({"action": "resume", "token": "absent"})
        pieces = [st["board"][i][1:] for i in g.SLOTS]
        started = practice.play({"action": "start", "pieces": pieces, "token": token})
        a = next(iter(started["legal"]))
        b = next(iter(started["legal"][a]))
        request = {"action": "move", "token": token, "move": [a, b], "turn": 0}
        with patch.object(ai.connections, "chat", side_effect=AssertionError):
            data = practice.play(request)
        self.assertEqual([f["turn"] for f in data["frames"]], [1, 2, 3, 4])
        for frame in data["frames"]:
            self.assertTrue(
                all(
                    not p or p[0] == "A" or p[1:] in ("?", "旗") for p in frame["board"]
                )
            )
        with self.assertRaises(ValueError):
            practice.play(request)
        self.assertEqual(
            practice.play({"action": "resume", "token": token})["frames"][0],
            data["frames"][-1],
        )

    def test_complete_local_games(self):
        for seed in range(8):
            st = g.create(seed, max_turns=200)
            while not st["result"]:
                st, _ = g.step(st, {st["active"]: ai.best_move(st)})
                for s in g.SEATS:
                    p = st["players"][s]
                    self.assertEqual(
                        p["count"], sum(x.startswith(s) for x in st["board"])
                    )
                    self.assertEqual(p["alive"], s + "旗" in st["board"])
            self.assertLessEqual(st["turn"], 200)
            self.assertIn(st["winner"], ("A,C", "B,D", ""))
