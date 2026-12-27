"""Unit tests for AI Arena catalog, global leaderboard, Tetris Arena, and Tank Arena."""

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import games
from games.tank import ai as tank_ai
from games.tank import engine as tank_engine
from games.tetris import ai as tetris_ai
from games.tetris import banter, tactics
from games.tetris import engine as tetris_engine


class TestGamesPlatform(unittest.TestCase):
    def test_catalog_and_global_leaderboard(self):
        ids = [g["id"] for g in games.CATALOG]
        self.assertEqual(ids[:3], ["starorbit", "tetris", "tank"])
        so = [
            {
                "result": "A 胜",
                "config": {"models": {"A": "p|m1", "B": "p|m2"}},
            }
        ]
        te = [
            {
                "winner": "B",
                "result": "B 胜出（生存胜利）",
                "config": {"models": {"A": "p|m1", "B": "p|m2"}},
            }
        ]
        tk = [
            {
                "winner": "A",
                "result": "A 胜出（生存胜利）",
                "config": {"models": {"A": "p|m1", "B": "p|m2"}},
            }
        ]
        lb = games.global_leaderboard(so, te, tk, {"p|m1": "Model One", "p|m2": "Model Two"})
        self.assertEqual(lb[0]["model_key"], "p|m1")
        self.assertEqual(lb[0]["wins"], 2)
        self.assertEqual(lb[0]["matches"], 3)
        self.assertEqual(lb[0]["games_breakdown"], {"starorbit": 1, "tetris": 0, "tank": 1})
        self.assertEqual(lb[1]["wins"], 1)
        self.assertEqual(lb[1]["games_breakdown"]["tetris"], 1)


class TestTetrisEngine(unittest.TestCase):
    def test_7bag_determinism(self):
        q1 = tetris_engine.generate_queue(42, 28)
        q2 = tetris_engine.generate_queue(42, 28)
        self.assertEqual(q1, q2)
        for bag_start in range(0, 28, 7):
            self.assertEqual(set(q1[bag_start : bag_start + 7]), set(tetris_engine.PIECE_NAMES))

    def test_legal_placements_and_clear_garbage(self):
        st = tetris_engine.new_state(100, seats=["A", "B"], max_turns=20)
        # Set up bottom 2 rows almost full for player A so an I-piece clears 2 lines
        b = st["players"]["A"]["board"]
        for x in range(10):
            b[19][x] = 1
        b[19][0] = b[19][1] = b[19][2] = b[19][3] = 0
        opts = tetris_engine.legal_placements(b, "I")
        self.assertTrue(any(o["lines_cleared"] == 1 for o in opts))
        st["queue"][0] = "I"
        act_a = max(opts, key=lambda o: o["lines_cleared"])
        # Fill row 18 except cols 0..3 as well for 2-line clear? Just verify single step advances cleanly
        b[18][4:] = [2] * 6
        nxt, events = tetris_engine.step_turn(
            st,
            {
                "A": {"rot": act_a["rot"], "x": act_a["x"], "plan": "消行测试"},
                "B": {"rot": 0, "x": 0},
            },
        )
        self.assertEqual(nxt["turn"], 1)
        self.assertGreaterEqual(nxt["players"]["A"]["lines"], 1)
        self.assertTrue(any(ev["type"] == "clear" and ev["seat"] == "A" for ev in events))

    def test_heuristic_ai_runs_match_cleanly(self):
        st = tetris_engine.new_state(777, seats=["A", "B", "C", "D"], max_turns=15)
        cfg = {"models": {s: "local" for s in st["seats"]}}
        for _ in range(5):
            decisions = tetris_ai.decide_turn(st, cfg)
            actions = {s: d["action"] for s, d in decisions.items()}
            st, _ = tetris_engine.step_turn(st, actions)
        self.assertEqual(st["turn"], 5)
        self.assertTrue(all(st["players"][s]["score"] >= 50 for s in st["seats"]))

    def test_banter_uses_completed_turn_and_seat_specific_events(self):
        state = tetris_engine.new_state(777, seats=["A", "B"], max_turns=15)
        models = {"A": "p|qwen", "B": "p|hy4"}
        previous = {"A": {"score": 100, "seconds": 191.41}, "B": {"score": 0, "seconds": 1.22}}
        def prompt():
            return tetris_ai._build_user_prompt(state, "B", "T", [], [], models, previous, direction="回应")

        self.assertNotIn("秒", prompt())
        state["turn"] = 2
        state["players"]["A"].update(score=110, taunt="hy4(B)，接招", plan="private")
        state["players"]["B"].update(score=350, taunt="别发呆")
        state["events"] = [
            {"type": "clear", "seat": "B", "lines": 2, "combo": 2, "target": "A", "garbage": 2},
            {"type": "garbage_in", "seat": "A", "count": 2},
        ]
        self.assertIn('上轮用时1.22秒 消2 2连 向对手发2行', prompt())
        self.assertIn('被我反超上轮用时191.41秒 吃2行', prompt())
        self.assertEqual(banter.opportunity(state, models, previous, [])[0], "B")
        self.assertIsNone(banter.opportunity(state, models, previous, banter.history(state, previous))[0])
        self.assertNotIn("(A)", prompt())
        self.assertNotIn("(B)", prompt())
        self.assertNotIn("B 号选手", tetris_ai._build_system_prompt(state, "B", models))
        self.assertNotIn("private", prompt())
        previous["A"] = {"changed": True}
        self.assertNotIn("接招", prompt())
        self.assertIn("刚换人", prompt())

    def test_speech_preserves_model_letters(self):
        clean = tetris_ai._clean_taunt
        self.assertEqual(clean("hy4-flash(B)，别太自信了！"), "hy4-flash，别太自信了！")
        self.assertEqual(clean("DeepSeek（A），接招"), "DeepSeek，接招")
        self.assertEqual(clean("B号选手，别跑"), "B号选手，别跑")
        self.assertEqual(clean("Qwen-35B-A3B，别掉线"), "Qwen-35B-A3B，别掉线")

    def test_one_speaker_then_one_reply_and_a_break(self):
        state = tetris_engine.new_state(42, seats=["A", "B", "C", "D"])
        models = {"A": "p|gpt-6.1-terra", "B": "p|tencent_tokenhub:hy4-flash", "C": "local", "D": "p|qwen"}
        state["players"]["D"]["alive"] = False
        api = tetris_ai.connections
        prompts = {}

        def chat(platform, token, model, *args, messages):
            prompts[model] = "\n".join(m["content"] for m in messages)
            # Even a provider ignoring the quiet format cannot start a second conversation.
            return ("0|低放|hy4(B)，输了请客？" if model.startswith("gpt") else "1|靠左|喝什么？"), {}

        with patch.object(api, "chat", side_effect=chat) as send, patch.object(api, "token_for", return_value=""):
            for turn, speaker in enumerate(("A", "B", None, None)):
                moves = tetris_ai.decide_turn(state, {"models": models})
                self.assertEqual([s for s, d in moves.items() if d["action"]["taunt"]], [speaker] if speaker else [])
                self.assertEqual(send.call_count, 2 * (turn + 1))
                self.assertFalse(any(d["failed"] for d in moves.values()))
                if turn == 0:
                    self.assertIn("冷幽默", prompts["gpt-6.1-terra"])
                    self.assertNotIn("对白", prompts["tencent_tokenhub:hy4-flash"])
                if turn == 1:
                    reply = prompts["tencent_tokenhub:hy4-flash"]
                    self.assertIn("爱张罗", reply)
                    self.assertIn('混元四，输了请客？', reply)
                    self.assertNotIn("(B)", reply)
                    self.assertNotIn("低放", reply)
                if turn >= 2:
                    for prompt in prompts.values():
                        self.assertNotIn("对白", prompt)
                        self.assertNotIn("喝什么", prompt)
                recent = banter.history(state, {})
                state, _ = tetris_engine.step_turn(state, {s: d["action"] for s, d in moves.items()})
                state["earlier_speech"] = recent

    def test_memory_only_quotes_relevant_public_speech(self):
        state = tetris_engine.new_state(3, seats=["A", "B"])
        state["turn"] = 56
        state["earlier_speech"] = [
            [7, "A", "过期的保证"], [40, "B", "我肯定能翻盘"], [41, "A", "知道了"], [50, "B", "旧笑话"],
        ]
        state["players"]["A"]["score"] = 100
        recent = banter.history(state, {})
        self.assertEqual(len(recent), 3)
        for seat in ("A", "B"):
            prompt = banter.direction("p|qwen", "战况", state, seat, {"A": "gpt", "B": "qwen"}, recent)
            self.assertIn("我肯定能翻盘", prompt)
            self.assertNotIn("旧笑话", prompt)
            self.assertNotIn("过期", prompt)
        self.assertEqual(banter.history(state, {"B": {"changed": True}}), [])
        for line in ("-", "…", "沉默", "B：加油", "我肯定能翻盘！", "我肯定能翻盘啦", "好" * 29,
                     "刚挨了1.8秒", "这 1.13 秒", "分差四百多", "0:03 7洞2", "哼，旧笑话", "这分差简直像我的摸鱼时长"):
            self.assertEqual(banter.accept(line, recent), "")
        self.assertEqual(banter.accept("哎呀刚才那波太气人了！", recent), "刚才那波太气人了！")
        self.assertEqual(banter.accept("哼，你怎么想了这么久？", recent), "你怎么想了这么久？")
        self.assertEqual(banter.accept("刚才谁说要请客来着？", recent), "刚才谁说要请客来着？")

    def test_voices_and_events(self):
        self.assertEqual(banter.voice("p|nvidia:qwen/qwen4"), banter.voice("lan|qwen9b-r036"))
        self.assertNotEqual(banter.voice("p|gpt-6.1-terra"), banter.voice("p|hy4-flash"))
        self.assertEqual(len({v for _, v in banter.VOICES}), 20)
        self.assertEqual(banter.voice("openrouter|thinkingmachines/inkling-2-mini"), banter.voice("p|inkling"))
        self.assertNotEqual(banter.voice("p|inkling"), banter.voice("p|unknown"))
        self.assertEqual(banter.voice("openrouter|upstage/solar-mini-4-5:free"), banter.voice("p|solar-pro"))
        self.assertNotEqual(banter.voice("p|solar-pro"), banter.voice("p|unknown"))
        state = tetris_engine.new_state(42, seats=["A", "B"])
        state["turn"] = 9
        models = {"A": "p|qwen", "B": "p|hy4"}
        self.assertIsNone(banter.opportunity(state, models, {}, [])[0])
        state["events"] = [{"type": "clear", "seat": "B", "lines": 1, "combo": 2}]
        self.assertEqual(banter.opportunity(state, models, {}, [])[0], "B")
        state["events"] = []
        state["players"]["A"]["board"][-16][0] = 3
        self.assertEqual(banter.opportunity(state, models, {"A": {"height": 14}}, [])[0], "A")
        self.assertIsNone(banter.opportunity(state, models, {"A": {"height": 16}}, [])[0])

    def test_optional_dialogue_and_quiet_grammar(self):
        state = tetris_engine.new_state(42, seats=["A", "B"])
        models = {"A": "lan|qwen9b", "B": "lan|deepseek"}
        api = tetris_ai.connections
        with (
            patch.dict(api.profiles, {"lan": {"gbnf": True}}),
            patch.object(api, "token_for", return_value=""),
            patch.object(api, "settings", return_value={"mode": "off", "budget": 1024}),
            patch.object(api, "chat", side_effect=[("0|低放|-", {}), ("1|靠左", {})]) as send,
        ):
            for seat, model in models.items():
                d = tetris_ai._decide_seat(state, seat, model, models=models)
                self.assertFalse(d["failed"])
                self.assertEqual(d["action"]["taunt"], "")
                rule = send.call_args.args[5]["grammar"]
                self.assertEqual('"-"' in rule, seat == "A")
            self.assertEqual(send.call_count, 2)

    def test_saved_game_remembers_public_exchange_after_restart(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {"ORBIT_TETRIS_DB": str(Path(tmp) / "test.db")}):
            from games.tetris.runner import TetrisManager

            manager = TetrisManager()
            self.addCleanup(manager.db.close)
            mid = manager.create(42, {"A": "p|gpt-6", "B": "p|hy4"})
            api = tetris_ai.connections

            def chat(platform, token, model, *args, messages):
                if "对白" not in messages[0]["content"]:
                    return "0|低放", {}
                if model == "gpt-6":
                    return "0|靠左|输了请客？", {}
                self.assertIn("输了请客？", messages[1]["content"])
                return "0|靠右|我请。", {}

            with patch.object(api, "chat", side_effect=chat), patch.object(api, "token_for", return_value=""):
                for _ in range(3):
                    # A fresh supervisor reconstructs dialogue from the saved frame.
                    manager = TetrisManager()
                    self.addCleanup(manager.db.close)
                    manager.control({"action": "step"})
                    with patch.object(manager.lock, "wait", side_effect=StopIteration), self.assertRaises(StopIteration):
                        manager._loop()
                    self.assertFalse(manager.status["error"])
            final = manager.frame(mid, 3)["state"]
            self.assertEqual(banter.history(final, {}), [[1, "A", "输了请客？"], [2, "B", "我请。"]])
            self.assertFalse(any(p["taunt"] for p in final["players"].values()))

    def test_compact_skyline_keeps_leading_zeros_and_tall_columns(self):
        state = tetris_engine.new_state(42, seats=["A", "B"])
        board = state["players"]["A"]["board"]
        for x in range(10):
            for y in range(x):
                board[-y - 1][x] = 1

        def prompt():
            return tetris_ai._build_user_prompt(state, "A", "T", "OST", [])

        self.assertTrue(prompt().endswith("列高0123456789"))
        board[-10][9] = 1
        self.assertTrue(prompt().endswith("高10列高(每列2位)00010203040506070810"))

    def test_compact_moves_only_mark_actual_clears(self):
        state = tetris_engine.new_state(42, seats=["A", "B"])
        board = state["players"]["A"]["board"]
        for row in board[-2:]:
            row[2:] = [1] * 8
        moves = tactics.candidates(state["players"]["A"], "O", None)
        self.assertEqual(len(moves), 1)  # No useful alternative to an empty board.
        few = tetris_ai._build_user_prompt(state, "A", "O", "IST", moves)
        self.assertIn("只回编号(0)", few.splitlines()[-1])
        # Exercise the display of a mixed menu independently of ranking.
        moves.append(next(m for m in tetris_engine.legal_placements(board, "O") if not m["lines_cleared"]))
        msg = tetris_ai._build_user_prompt(state, "A", "O", "IST", moves)
        rows = msg.splitlines()[2:-1]
        self.assertEqual(rows[0], "0:列1转0起伏0高0消2攻1")
        self.assertTrue(all("消" not in row for row in rows[1:]))
        self.assertTrue(msg.splitlines()[-1].startswith("可消编号0。"))
        self.assertIn("只回编号(0/1)", msg.splitlines()[-1])
        short = tetris_ai._build_user_prompt(state, "A", "O", "IST", moves, constrained=True)
        self.assertEqual(short, msg.split("只回")[0])

    def test_candidate_attack_matches_engine_with_combo_and_pending(self):
        state = tetris_engine.new_state(42, seats=["A", "B"])
        state["queue"][0] = "I"
        player = state["players"]["A"]
        for row in player["board"][-4:]:
            row[1:] = [1] * 9
        moves = tactics.candidates(player, "I", None)
        for combo, pending, suffix, sent, left in (
            (0, 0, "消4攻4", 4, 0),
            (1, 2, "消4抵2攻3", 3, 0),
            (3, 6, "消4抵5", 0, 1),
        ):
            player.update(combo=combo, garbage_pending=pending)
            msg = tetris_ai._build_user_prompt(state, "A", "I", "OST", moves)
            self.assertIn(f"0:列1转1起伏0高0{suffix}补井4", msg.splitlines())
            nxt, _ = tetris_engine.step_turn(state, {"A": moves[0], "B": {"rot": 0, "x": 0}})
            self.assertEqual(nxt["players"]["A"]["garbage_sent"], sent)
            self.assertEqual(nxt["players"]["A"]["garbage_pending"], left)

    def test_candidate_metrics_use_current_board_and_include_zero(self):
        state = tetris_engine.new_state(42, seats=["A", "B"])
        board = state["players"]["A"]["board"]
        board[-2][0] = 1
        base = {"rot": 0, "x": 1, "max_height": 2, "holes": 1, "bumpiness": 4, "lines_cleared": 0}
        moves = [dict(base, x=0, max_height=4, holes=2), base, dict(base, x=2, holes=0, lines_cleared=1)]
        msg = tetris_ai._build_user_prompt(state, "A", "O", "IST", moves)
        self.assertEqual(msg.splitlines()[2:5], ["0:列1转0起伏4高4增洞1", "1:列2转0起伏4", "2:列3转0起伏4洞0消1"])
        self.assertTrue(msg.splitlines()[-1].startswith("可消编号2。"))

    def test_compact_prompt_preserves_three_moves_and_static_prefix(self):
        state = tetris_engine.new_state(42, seats=["A", "B"])
        models = {"A": "p|nvidia:nvidia/nemotron-3.5-super-vl-120b-a12b", "B": "p|hy4-flash"}
        prefix = tetris_ai._build_system_prompt(state, "A", models)
        self.assertNotIn("nemotron", prefix.lower())
        self.assertNotIn("消行", prefix)
        speaking = tetris_ai._build_system_prompt(state, "A", models, speaking=True)
        self.assertTrue(speaking.startswith(prefix))
        self.assertIn("你是Nemotron，对手混元四", speaking)
        self.assertNotIn("120b", speaking)
        state["turn"] = 50
        state["players"]["B"]["taunt"] = "催我？你先补洞吧"
        self.assertEqual(prefix, tetris_ai._build_system_prompt(state, "A", models))
        for piece in tetris_engine.PIECE_NAMES:
            moves = tactics.candidates(state["players"]["A"], piece, None)
            msg = tetris_ai._build_user_prompt(state, "A", piece, "OST", moves, models)
            self.assertNotIn("催我？你先补洞吧", msg)
            self.assertNotIn("..........", msg)
            self.assertEqual(len(moves), 3)
            for idx, move in enumerate(moves):
                rot = move["rot"]
                left = min(x for x, y in tetris_engine.SHAPES[piece][rot]) + move["x"]
                row = f'{idx}:列{left + 1}转{rot}起伏{move["bumpiness"]}高{move["max_height"]}'
                if move["holes"]:
                    row += f'增洞{move["holes"]}'
                self.assertEqual(msg.splitlines()[2 + idx], row)
        models["B"] = "p|nemotron-4.0-other"
        self.assertEqual(prefix, tetris_ai._build_system_prompt(state, "A", models))
        repeated = tetris_ai._build_system_prompt(state, "A", models, speaking=True)
        self.assertIn("你是Nemotron，对手小Nemotron", repeated)
        self.assertNotIn("120b", repeated)

    def test_quiet_turn_keeps_tactical_context_and_hides_unplayable_future(self):
        state = tetris_engine.new_state(123, seats=["A", "B", "C"], max_turns=60)
        me, other, dead = state["players"].values()
        me["score"] = 900
        other["score"] = 1100
        dead.update(alive=False, score=9999)
        models = {"A": "p|qwen", "B": "p|gpt", "C": "p|hy4"}

        def prompt():
            return tetris_ai._build_user_prompt(state, "A", "T", "IOS", [], models)

        self.assertEqual(prompt(), "T→IOS\n高0列高0000000000")
        other["board"][-14][0] = 1
        self.assertIn("分差-200 敌高14", prompt())
        other["board"][-14][0] = 0
        me["garbage_pending"] = 2
        self.assertIn("待罚2", prompt())
        self.assertIn("分差-200", prompt())
        me["garbage_pending"] = 0
        state["turn"] = 58
        self.assertTrue(prompt().startswith("剩2轮 T→I\n"))
        state["turn"] = 59
        self.assertTrue(prompt().startswith("剩1轮 T\n"))
        self.assertIn("分差-200 敌高0", prompt())

    def test_depth_only_uses_public_preview_and_respects_pending(self):
        p = tetris_engine.new_state(123, seats=["A", "B"])["players"]["A"]
        def depth():
            with patch.object(tactics, "_preview", wraps=tactics._preview) as preview:
                tactics.candidates(p, "T", "IJOL")
                return max(len(call.args[1]) for call in preview.call_args_list)

        self.assertEqual(depth(), 1)
        for row in p["board"][-3:]:
            row[1] = 1
        self.assertEqual(depth(), 2)  # A three-cell well at the left edge.
        p["board"] = tetris_engine.empty_board()
        p["board"][-1][:9] = [1] * 9
        self.assertEqual(depth(), 3)  # A rotated T can clear the row.
        p["board"] = tetris_engine.empty_board()
        p["combo"] = 1
        self.assertEqual(depth(), 3)
        p["combo"] = 0
        for row in p["board"][-12:]:
            row[0] = 1
        self.assertEqual(depth(), 3)
        self.assertEqual(tactics.candidates(p, "T", "IJOL"), tactics.candidates(p, "T", "IJOZ"))
        p["garbage_pending"] = 1
        self.assertTrue(all("setup" not in m for m in tactics.candidates(p, "T", "IJO")))

    def test_deeper_search_does_not_reward_roofing_a_deep_gap(self):
        # In a tall position a smooth-looking roof can bury eight cells.
        state = tetris_engine.new_state(42, seats=["A", "B"])
        p = state["players"]["A"]
        for col, height in enumerate([15, 14, 15, 15, 12, 11, 2, 11, 10, 2]):
            for row in p["board"][-height:]:
                row[col] = 1
        for move in tactics.candidates(p, "O", "IJS"):
            self.assertLess(move["holes"], 8)

    def test_alternatives_preserve_clears_and_replace_a_strictly_worse_drop(self):
        best = {"holes": 2, "max_height": 9, "bumpiness": 8, "lines_cleared": 0, "setup": 1}
        worse = dict(best, max_height=10, bumpiness=9)
        attack = dict(worse, lines_cleared=2)
        pool = [(10, best), (9, worse), (8, attack)]
        self.assertEqual(tactics._alternatives(pool, [best, worse], 9), [best, attack])
        self.assertEqual(tactics._alternatives(pool, [best, worse, attack], 9), [best, attack])
        self.assertEqual(tactics._alternatives(pool[:2], [best, worse], 9), [best, worse])
        self.assertEqual(tactics._alternatives(pool[:2], [best, worse], 15), [best])
        roof = dict(best, holes=16, bumpiness=2)
        self.assertEqual(tactics._alternatives([(10, best), (0, roof)], [best, roof], 9), [best])
        for trade in [dict(roof, lines_cleared=1), dict(roof, setup=2), dict(roof, max_height=8)]:
            self.assertEqual(tactics._alternatives([(10, best), (0, trade)], [best, trade], 9), [best, trade])

    def test_only_an_exact_single_menu_row_can_be_an_echo(self):
        prompt = "高5列高4445212200\n0:列6转1起伏10下可消1\n1:列9转1起伏7洞1下可消1"
        parse = tetris_ai._parse_reply
        self.assertEqual(parse("0:列 6 转 1 起伏 10 下可消 1", 2, prompt), (0, "", ""))
        self.assertEqual(parse("1: 列9转1起伏7洞1下可消1 | 接招", 2, prompt), (1, "", "接招"))
        self.assertEqual(parse("1:列9转1起伏7洞1下可消1|先降高|接招", 2, prompt), (1, "先降高", "接招"))
        self.assertIsNone(parse("0:列9转1起伏7洞1下可消1|先降高|接招", 2, prompt))
        self.assertEqual(parse("0:平整少洞降高", 2, prompt), (0, "平整少洞降高", ""))
        self.assertEqual(parse("1 降高少洞平整", 2, prompt), (1, "降高少洞平整", ""))
        self.assertEqual(parse("1:堵漏保安全|来啊", 2, prompt), (1, "堵漏保安全", "来啊"))
        self.assertIsNone(parse("0:你说呢|先降高", 2, prompt))
        self.assertIsNone(parse("2 降高少洞平整", 2, prompt))
        self.assertIsNone(parse("1 列 1 转 2 消 1 谁怕谁", 2, prompt))
        self.assertIsNone(parse("0:你来说说", 2, prompt))
        self.assertIsNone(parse("0:列6转1起伏10", 2, prompt))
        self.assertIsNone(parse("0:列6转1起伏10下可消2", 2, prompt))
        self.assertIsNone(parse("1:列9转1起伏7洞1下可消1", 1, prompt))
        self.assertIsNone(parse(prompt, 2, prompt))

    def test_reply_cue_respects_who_made_the_offer(self):
        self.assertIn("你欠对方", banter._reply_cue("欠我的夜宵什么时候还？"))
        self.assertIn("具体还账时间", banter._reply_cue("欠我的夜宵什么时候还？"))
        self.assertIn("对方欠你", banter._reply_cue("我欠你的两杯奶茶，下次还"))
        self.assertIn("你请客", banter._reply_cue("输了请喝什么？"))
        self.assertNotIn("你请客", banter._reply_cue("我请，你想喝什么？"))
        self.assertNotIn("砍价", banter._reply_cue("你给我等着！"))
        self.assertIn("干活", banter._reply_cue("输了你洗碗"))
        self.assertEqual(banter.accept("拿条小鱼干换你跪下喵~", []), "")
        self.assertIn("对方买单", banter._reply_cue("这局输了我请奶茶"))
        self.assertIn("对方要你", banter._reply_cue("输了你请奶茶"))
        self.assertIn("条件", banter._reply_cue("我能不能悔一步？"))
        self.assertIn("借口", banter._reply_cue("键盘又卡了"))
        self.assertIn("砍价", banter._reply_cue("鱼干拿来！"))
        self.assertIn("心软", banter._reply_cue("我都快碰到天花板了，你还来？"))
        self.assertNotIn("心软", banter._reply_cue("你还来一局吗？"))
        self.assertIn("认真", banter._reply_cue("这才热身呢"))
        self.assertEqual(banter.accept("因为我是贪吃小机灵！", []), "")
        self.assertEqual(banter.accept("悔个屁！", []), "")
        self.assertEqual(banter.accept("这盘算我赢！", [], banter.OVERTAKE), "")
        self.assertEqual(banter.accept("这盘算我赢！", [], banter.FINISH), "这盘算我赢！")
        for text in ["高 5 可消 1 嘛~", "下一块可消2", "列 3 转 1", "这回攻 4", "把高降到15，我让你悔一步"]:
            self.assertEqual(banter.accept(text, []), "")
        self.assertEqual(banter.accept("我八点到，还是老地方", []), "我八点到，还是老地方")
        self.assertEqual(banter.accept("奶茶加两份珍珠！", []), "奶茶加两份珍珠！")

    def test_short_reply_keeps_context_for_timing_and_prior_debt(self):
        state = tetris_engine.new_state(42, seats=["A", "B"])
        state["turn"] = 12
        models = {"A": "p|gpt-6-luna", "B": "p|models/gemini-3.5-flash-lite"}
        state["earlier_speech"] = [[5, "A", "输了你请火锅！"], [6, "B", "成交"]]
        previous = {"A": {"seconds": 0.9}, "B": {"seconds": 4.2}}
        api = tetris_ai.connections
        with patch.object(api, "token_for", return_value=""), patch.object(
            api, "chat", return_value=("0|稳铺|行", {})
        ) as send:
            def reply(text):
                state["players"]["B"]["taunt"] = text
                tetris_ai._decide_seat(state, "A", models["A"], models=models, previous=previous)
                return send.call_args.kwargs["messages"]
            first = reply("能分期吗？")
            self.assertIn("输了你请火锅", first[1]["content"])
            self.assertIn("能分期吗", first[1]["content"])
            self.assertNotIn("用时", first[1]["content"])
            ordinary = reply("这把只是热身")
            self.assertNotIn("火锅", ordinary[1]["content"])
            self.assertIn("列高", ordinary[1]["content"])
            timing = reply("刚才谁发呆了？")
            self.assertEqual(first[0], timing[0])
            self.assertIn("用时4.2秒", timing[1]["content"])
            self.assertEqual(send.call_count, 3)

    def test_silence_marker_with_one_real_reply(self):
        parse = tetris_ai._parse_reply
        self.assertEqual(parse("1|少洞平整降高|-|冰红茶，加冰。", 2), (1, "少洞平整降高", "冰红茶，加冰。"))
        self.assertEqual(parse("0｜降高｜ - ｜你洗锅", 1), (0, "降高", "你洗锅"))
        self.assertIsNone(parse("1|降高|-|选0", 1))
        for raw in ["0|降高|-", "0|降高|一条|另一条", "0|降高|-|甲|乙", "0|降高|-|高 5 可消 1"]:
            self.assertEqual(banter.accept(parse(raw, 1)[2], []), "")

    def test_double_well_rescue_with_two_incoming_rows(self):
        # Match 10, before turn 20. Replay the public I-L-O-I preview.
        state = tetris_engine.new_state(772146, seats=["A", "B"])
        player = state["players"]["A"]
        rows = [
            "0110000000", "0110000000", "0111100000", "1111110100",
            "1111110110", "1111010110", "1111110110", "1111110110",
            "1111010110", "1111110100", "1111110110", "1111110110",
        ]
        player["board"][-len(rows):] = [list(map(int, row)) for row in rows]
        state["turn"] = 19
        self.assertEqual("".join(state["queue"][19:23]), "ILOI")
        for turn in range(19, 23):
            player = state["players"]["A"]
            piece, upcoming = state["queue"][turn:turn + 2]
            moves = tactics.candidates(player, piece, upcoming)
            if turn == 19:
                self.assertEqual([(m["x"] + 3, m["well"]) for m in moves], [(7, 9), (10, 8)])
            if turn < 21:
                # Inject the two incoming attacks at settlement.
                player["garbage_pending"] = 1
            if turn == 22:
                self.assertEqual(moves[0]["lines_cleared"], 2)
            state, _ = tetris_engine.step_turn(state, {"A": moves[0], "B": {"rot": 0, "x": 0}})
        self.assertEqual(state["players"]["A"]["lines"], 2)
        self.assertEqual(state["players"]["A"]["garbage_sent"], 1)

    def test_setup_is_playable_and_pending_garbage_cancels_forecast(self):
        state = tetris_engine.new_state(123, seats=["A", "B"])
        p = state["players"]["A"]
        p["board"][-1][:4] = [1] * 4
        moves = tactics.candidates(p, "O", "I")
        self.assertEqual(moves[0]["setup"], 1)
        msg = tetris_ai._build_user_prompt(state, "A", "O", "IST", moves)
        self.assertIn("下可消1", msg)
        self.assertNotIn("可消编号", msg)
        for move in moves:
            board, _, _ = tetris_engine._apply_placement(p["board"], "O", move["rot"], move["x"])
            replies = tetris_engine.legal_placements(board, "I")
            self.assertTrue(any(r["lines_cleared"] == move["setup"] for r in replies))
        p["garbage_pending"] = 1
        self.assertTrue(all("setup" not in m for m in tactics.candidates(p, "O", "I")))

    def test_danger_preserves_escape_and_avoids_garbage_overflow(self):
        state = tetris_engine.new_state(42, seats=["A", "B"])
        p = state["players"]["A"]
        for row in p["board"][-17:]:
            row[:8] = [1] * 8
        p["garbage_pending"] = 4
        moves = tactics.candidates(p, "O", "T")
        self.assertTrue(moves)
        self.assertTrue(all(m["lines_cleared"] == 2 for m in moves))
        self.assertTrue(all(not m.get("blocked") for m in moves))
        # Changing the unannounced future cannot influence any suggestion.
        self.assertFalse(any("setup" in m for m in tactics.candidates(p, "O", None)))

    def test_duel_keeps_the_only_drop_that_survives_a_possible_combo(self):
        state = tetris_engine.new_state(971588, seats=["A", "B"], max_turns=60)
        state["turn"] = 45
        self.assertEqual("".join(state["queue"][45:49]), "TISZ")
        me, rival = state["players"].values()
        rows = [
            "0000000000", "0000011100", "1101111100", "0111111111", "0101111111",
            "1101111110", "1110111100", "1111111100", "0111111111", "1011111111",
            "1011101101", "1111101101", "1111101101", "1110111111", "1111111101",
            "1111111011", "1111111110", "1111110111", "1111110111", "1111111110",
        ]
        me["board"] = [list(map(int, row)) for row in rows]
        bottom = ["0001001000", "1111111011", "1111011111", "1111011111", "1111111011"]
        rival["board"][-5:] = [list(map(int, row)) for row in bottom]
        rival["combo"] = 1
        moves = tactics.candidates(me, "T", "ISZ", opponent=rival)
        self.assertEqual([(m["x"], m["rot"]) for m in moves], [(1, 2)])
        attack = {"rot": 1, "x": 6}
        survived, events = tetris_engine.step_turn(state, {"A": moves[0], "B": attack})
        self.assertTrue(survived["players"]["A"]["alive"])
        self.assertIn({"type": "garbage_in", "seat": "A", "count": 1}, events)
        exposed, _ = tetris_engine.step_turn(state, {"A": {"x": 0, "rot": 0}, "B": attack})
        self.assertFalse(exposed["players"]["A"]["alive"])
        # A single clear without a combo, or cancelled by pending garbage, cannot hurt us.
        regular = tactics.candidates(me, "T", "ISZ")
        for changes in ({"combo": 0}, {"garbage_pending": 1}):
            other = dict(rival, **changes)
            self.assertEqual(tactics.candidates(me, "T", "ISZ", opponent=other), regular)

    def test_dialogue_rejects_reversed_result_and_machine_labels(self):
        self.assertEqual(banter.accept("这局算你赢，下把再来", [], banter.FINISH), "")
        self.assertEqual(banter.accept("你输了", [], banter.LAST_DROP), "")
        self.assertEqual(banter.accept("先消行再降高！", []), "")
        self.assertEqual(banter.accept("鱼干能分期吗？", [], banter.LAST_DROP), "鱼干能分期吗？")
        state = tetris_engine.new_state(42, seats=["A", "B"])
        state["turn"] = 12
        state["earlier_speech"] = [[i, "A", f"赌{i}"] for i in range(1, 12)]
        recent = banter.history(state, {})
        self.assertEqual(len(recent), 10)
        prompt = banter.direction("p|qwen", "回复", state, "A", {"A": "qwen", "B": "gpt"}, recent)
        self.assertNotIn("爱打小赌", prompt)
        self.assertNotIn("赌11", prompt)

    def test_fish_debt_returns_at_top_out_without_extra_call(self):
        state = tetris_engine.new_state(772146, seats=["A", "B"])
        models = {"A": "p|gpt-6", "B": "p|gemini"}
        state["turn"] = 31
        state["earlier_speech"] = [
            [21, "B", "刚才那下帅吧？鱼干拿来！"], [22, "A", "挺利落，鱼干先记账上。"],
            [24, "B", "路过"], [25, "A", "不相干的话"],
        ]
        # Actual top four rows from the match. S has one placement, then Z is blocked.
        top = ["0000000110", "1111100110", "1111110110", "1111110110"]
        state["players"]["A"]["board"][:4] = [list(map(int, row)) for row in top]
        state["players"]["B"]["score"] = 1400
        recent = banter.history(state, {})
        self.assertEqual(banter.opportunity(state, models, {}, recent)[0], "A")
        moves = tactics.candidates(state["players"]["A"], "S", "Z")
        self.assertEqual(len(moves), 1)
        self.assertTrue(moves[0]["blocked"])
        state, _ = tetris_engine.step_turn(state, {"A": dict(moves[0], taunt="能分期吗？"), "B": {"rot": 0, "x": 0}})
        state["earlier_speech"] = recent
        api = tetris_ai.connections
        with patch.object(api, "token_for", return_value=""), patch.object(
            api, "chat", return_value=("0|靠边|行，今天先交鱼头。", {})
        ) as send:
            decisions = tetris_ai.decide_turn(state, {"models": models})
            send.assert_called_once()
            prompt = send.call_args.kwargs["messages"][1]["content"]
            self.assertIn("鱼干先记账上", prompt)
            self.assertIn("能分期吗", prompt)
            self.assertNotIn("不相干", prompt)
            self.assertNotIn("刚才那下", prompt)
        final, _ = tetris_engine.step_turn(state, {s: d["action"] for s, d in decisions.items()})
        self.assertEqual(final["winner"], "B")
        self.assertEqual(final["players"]["A"]["taunt"], "")
        self.assertEqual(final["players"]["B"]["taunt"], "行，今天先交鱼头。")

    def test_compact_reply_and_legacy_json(self):
        parse = tetris_ai._parse_reply
        self.assertEqual(parse("0", 2), (0, "", ""))
        self.assertIsNone(parse("2", 2))
        self.assertIsNone(parse("0 来吧", 2))
        self.assertEqual(parse("001|稳铺低起|先看我起手", 6), (1, "稳铺低起", "先看我起手"))
        self.assertEqual(parse("0|先补洞", 6), (0, "先补洞", ""))
        self.assertEqual(parse("5\n补右洞\n让我悔一步？", 6), (5, "补右洞", "让我悔一步？"))
        self.assertEqual(parse("0 填左下 | 让我悔一步？", 6), (0, "填左下", "让我悔一步？"))
        self.assertEqual(parse("0 先消行再少洞降高\n你先别急", 6), (0, "先消行再少洞降高", "你先别急"))
        self.assertEqual(parse("2 避坑保连 | 哼，别得意！", 3), (2, "避坑保连", "哼，别得意！"))
        self.assertEqual(parse("2 少洞，降高 | 接招", 3), (2, "少洞，降高", "接招"))
        self.assertIsNone(parse("2 少洞，降高 | 接招", 2))
        self.assertIsNone(parse("2 你来，别跑 | 先消行", 3))
        self.assertIsNone(parse("2 避坑保连 | 哼，别得意！", 2))
        self.assertIsNone(parse("3 你说呢\n先别急", 6))
        self.assertIsNone(parse("9\n补洞\n选 0", 6))
        self.assertIsNone(parse("0|", 6))
        self.assertEqual(parse("0:20|降高|接招", 6), (0, "降高", "接招"))
        self.assertEqual(parse("选3｜消行｜hy4(B)，接招", 6), (3, "消行", "hy4，接招"))
        self.assertEqual(parse('{"choice":"2","plan":"补洞","taunt":"接招"}', 3), (2, "补洞", "接招"))
        self.assertIsNone(parse("3|选1|数字2", 3))
        self.assertIsNone(parse("你只有2秒", 6))

    def test_choice_reminder_follows_actual_grammar(self):
        state = tetris_engine.new_state(123, seats=["A", "B"])
        models = {"A": "lan|test", "B": "local"}
        api = tetris_ai.connections
        with (
            patch.dict(api.profiles, {"lan": {"gbnf": True}}),
            patch.object(api, "token_for", return_value=""),
            patch.object(api, "chat", return_value=("0|稳铺|接招", {})) as send,
        ):
            for mode, constrained in (("off", True), ("on", False)):
                with patch.object(api, "settings", return_value={"mode": mode, "budget": 1024}):
                    tetris_ai._decide_seat(state, "A", models["A"], models=models)
                self.assertEqual("grammar" in send.call_args.args[5], constrained)
                system, user = send.call_args.kwargs["messages"]
                self.assertEqual("只回编号(0/1)" in user["content"], not constrained)
                self.assertNotIn("0/1/2", user["content"])
                if constrained:
                    self.assertIn("[0-1]", send.call_args.args[5]["grammar"])
                self.assertEqual("数字|" in system["content"], not constrained)

    def test_compact_stream_usage_and_invalid_choice(self):
        state = tetris_engine.new_state(123, seats=["A", "B"])
        models = {"A": "p|test", "B": "local"}
        published = []
        def chat(*args, **kwargs):
            for i in range(1, len(reply) + 1):
                args[6](reply[:i])
            return reply, {"prompt_tokens": 300, "completion_tokens": 15,
                           "prompt_tokens_details": {"cached_tokens": 128}}

        with patch.object(tetris_ai.connections, "token_for", return_value=""), \
             patch.object(tetris_ai.connections, "chat", side_effect=chat) as send:
            for reply, invalid in [("0:20|降高|接招", False), ("001|降高|接招", False), ("9|降高|接招", True)]:
                result = tetris_ai._decide_seat(state, "A", models["A"], lambda _, s: published.append(s), models)
                self.assertEqual(bool(result["failed"]), invalid)
                self.assertEqual(result["cached_tokens"], 128)
                self.assertEqual(result["input_tokens"], 300)
                self.assertEqual(result["output_tokens"], 15)
                if invalid:
                    self.assertIsNone(result["action"])
                else:
                    self.assertEqual(result["thought"], "降高")
                    self.assertEqual(result["action"]["taunt"], "接招")
            self.assertEqual(published, [])
            self.assertEqual(send.call_count, 3)

    def test_ready_seat_does_not_wait_for_first_seat(self):
        from threading import Event

        state = tetris_engine.new_state(777, seats=["A", "B"], max_turns=15)
        ready = []
        second_done = Event()

        def decide(state, seat, *args):
            if seat == "A":
                self.assertTrue(second_done.wait(3))
            return {"seat": seat}

        def notify(seat, decision):
            ready.append(decision["seat"])
            if seat == "B":
                second_done.set()

        with patch.object(tetris_ai, "_decide_seat", decide):
            results = tetris_ai.decide_turn(state, {}, on_ready=notify)
        self.assertEqual(ready, ["B", "A"])
        self.assertEqual(list(results), ["A", "B"])

    def test_auto_budget_respects_seat_and_explicit_modes(self):
        state = tetris_engine.new_state(123, seats=["A", "B"])
        models = {"A": "p|a", "B": "p|b"}
        previous = {"A": {"needs_reasoning_room": True}}
        api = tetris_ai.connections
        with (
            patch.object(api, "token_for", return_value=""),
            patch.object(api, "settings") as settings,
            patch.object(api, "chat", return_value=("0|稳铺|接招", {})) as send,
        ):
            for seat, mode, limit in (("A", "auto", 256), ("B", "auto", 128),
                                      ("A", "off", 128), ("A", "on", 1024)):
                settings.return_value = {"mode": mode, "budget": 1024}
                tetris_ai._decide_seat(state, seat, models[seat], models=models, previous=previous)
                self.assertEqual(send.call_args.args[4], limit)
            self.assertEqual(send.call_count, 4)

    def _run_until_idle(self, manager):
        def wait(timeout):
            if not manager.status["running"]:
                raise StopIteration
        with patch.object(manager.lock, "wait", side_effect=wait), self.assertRaises(StopIteration):
            manager._loop()

    def test_no_implicit_local_move(self):
        st = tetris_engine.new_state(42, seats=["A", "B"])
        for move in (None, {"rot": 0}, {"rot": 0, "x": 99}):
            with self.assertRaisesRegex(ValueError, "合法落点"):
                tetris_engine.step_turn(st, {"A": move})
        for key in (None, "", "unknown"):
            with self.assertRaisesRegex(ValueError, "有效模型"):
                tetris_ai._decide_seat(st, "A", key)

    def test_retry_same_board_preserves_other_seat_and_charges_each_attempt(self):
        from games.tetris import runner
        api = tetris_ai.connections
        seen = []
        def chat(platform, token, model, prompt, limit, *args, messages):
            if model == "b":
                return "0|平铺", {"prompt_tokens": 90, "completion_tokens": 8}
            seen.append((model, limit, messages))
            if len(seen) == 1:
                usage = {"prompt_tokens": 78, "completion_tokens": 128,
                         "completion_tokens_details": {"reasoning_tokens": 128}}
                raise api.EmptyReply({"finish_reason": "length"}, usage, limit)
            if len(seen) == 2:
                return "9|无效", {"prompt_tokens": 78, "completion_tokens": 5}
            return "1|补井", {"prompt_tokens": 78, "completion_tokens": 6}
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.dict(os.environ, {"ORBIT_TETRIS_DB": str(Path(tmp) / "test.db")}),
            patch.object(runner, "RETRY_DELAYS", (0, 0)),
            patch.object(api, "token_for", return_value=""),
            patch.object(api, "chat", side_effect=chat) as send,
            patch.object(tetris_ai, "choose_heuristic", side_effect=AssertionError("no substitution")),
        ):
            manager = runner.TetrisManager()
            self.addCleanup(manager.db.close)
            mid = manager.create(123, {"A": "p|a", "B": "p|b"}, max_turns=20)
            manager.control({"action": "step"})
            self._run_until_idle(manager)
            self.assertEqual(manager.status["error"], "")
            self.assertEqual(send.call_count, 4)
            self.assertEqual([(m, n) for m, n, _ in seen], [("a", 128), ("a", 256), ("a", 256)])
            self.assertTrue(all(msg == seen[0][2] for _, _, msg in seen))
            self.assertEqual(manager.match_info(mid)["latest"], 1)
            self.assertEqual(manager.frame(mid, 1)["state"]["players"]["A"]["plan"], "补井")
            self.assertEqual([r["turn"] for r in manager.calls(mid)], [1]*4)
            usage = manager.listing()[0]["usage"]
            self.assertEqual((usage["failed"], usage["tokens"], usage["reasoning"]), (2, 471, 128))

    def test_three_failures_pause_before_settlement_and_resume_after_restart(self):
        from games.tetris import runner
        api = tetris_ai.connections
        attempts = []
        def chat(platform, token, model, *args, **kwargs):
            attempts.append(model)
            if model == "a" and attempts.count(model) <= 3:
                raise api.PlatformError("stream_error", "unavailable")
            return "0|稳铺", {}
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.dict(os.environ, {"ORBIT_TETRIS_DB": str(Path(tmp) / "test.db")}),
            patch.object(runner, "RETRY_DELAYS", (0, 0)),
            patch.object(api, "token_for", return_value=""),
            patch.object(api, "chat", side_effect=chat),
        ):
            manager = runner.TetrisManager()
            mid = manager.create(123, {"A": "p|a", "B": "p|b"}, max_turns=20)
            initial = manager.frame(mid, 0)
            manager.control({"action": "play"})
            self._run_until_idle(manager)
            self.assertEqual(manager.match_info(mid)["latest"], 0)
            self.assertEqual(manager.frame(mid, 0), initial)
            with self.assertRaises(ValueError):
                manager.frame(mid, 1)
            self.assertIn("A 席决策失败", manager.status["error"])
            self.assertFalse(manager.status["busy"] or manager.status["running"])
            self.assertEqual(manager.listing()[0]["usage"]["failed"], 3)
            manager.db.close()
            manager = runner.TetrisManager()
            self.addCleanup(manager.db.close)
            manager.control({"action": "step"})
            self._run_until_idle(manager)
            self.assertEqual(attempts.count("a"), 4)
            self.assertEqual(attempts.count("b"), 1)
            self.assertEqual(manager.match_info(mid)["latest"], 1)
            self.assertEqual(manager.listing()[0]["usage"]["count"], 5)
            self.assertFalse(manager.status["error"])

    def test_tetris_runner_sqlite(self):
        with tempfile.TemporaryDirectory() as tmp:
            old = os.environ.get("ORBIT_TETRIS_DB")
            os.environ["ORBIT_TETRIS_DB"] = str(Path(tmp) / "tetris.db")
            try:
                from games.tetris.runner import TetrisManager

                mgr = TetrisManager()
                mid = mgr.create(1234, {"A": "local", "B": "local"}, max_turns=10)
                f0 = mgr.frame(mid, 0)
                self.assertEqual(f0["turn"], 0)
                self.assertIn("A", f0["state"]["players"])
                models = {"A": "p|a", "B": "p|b"}
                mgr.db.executemany(
                    "INSERT INTO calls(match_id,turn,seat,model,seconds,failed,created) VALUES(?,?,?,?,?,?,0)",
                    [(mid, 1, "A", "p|a", 191.41, ""), (mid, 1, "B", "p|b", 90, "timeout"),
                     (mid, 2, "A", "p|a", 999, ""), (mid + 1, 1, "A", "p|a", 888, "")],
                )
                recap = mgr.previous_turn(mid, 1, models)
                self.assertEqual(recap["A"], {"score": 0, "height": 0, "seconds": 191.41})
                self.assertNotIn("seconds", recap["B"])
                models["A"] = "p|other"
                self.assertEqual(mgr.previous_turn(mid, 1, models)["A"], {"score": 0, "height": 0, "changed": True})
            finally:
                if old is None:
                    os.environ.pop("ORBIT_TETRIS_DB", None)
                else:
                    os.environ["ORBIT_TETRIS_DB"] = old


class TestTankEngine(unittest.TestCase):
    def test_map_generation_and_spawns_clear(self):
        st = tank_engine.new_state(8842)
        self.assertEqual(len(st["grid"]), tank_engine.SIZE)
        for s in tank_engine.SEAT_IDS:
            t = st["tanks"][s]
            self.assertEqual(st["grid"][t["y"]][t["x"]], tank_engine.EMPTY)

    def test_firing_destroys_brick_and_damages_tank(self):
        st = tank_engine.new_state(8842)
        # Clear lane between A (1,1) and (4,1) with a brick at (2,1) and B at (3,1)
        st["grid"][1][2] = tank_engine.BRICK
        st["grid"][1][3] = tank_engine.EMPTY
        st["tanks"]["B"]["x"], st["tanks"]["B"]["y"] = 3, 1
        # First shot breaks brick at (2,1)
        nxt, ev1 = tank_engine.step_turn(st, {"A": "fire_e"})
        self.assertEqual(nxt["grid"][1][2], tank_engine.EMPTY)
        self.assertTrue(any(e["type"] == "brick" for e in ev1))
        # Wait cooldown then fire at B
        nxt, _ = tank_engine.step_turn(nxt, {"A": "hold"})
        nxt, _ = tank_engine.step_turn(nxt, {"A": "fire_e"})
        nxt, ev3 = tank_engine.step_turn(nxt, {"A": "hold"})
        self.assertLess(nxt["tanks"]["B"]["hp"], 3)
        self.assertTrue(any(e["type"] == "hit" and e["seat"] == "B" for e in ev3))

    def test_storm_zone_shrink_and_damage(self):
        self.assertEqual(tank_engine.storm_inset_for_turn(10), 0)
        self.assertGreater(tank_engine.storm_inset_for_turn(40), 0)
        st = tank_engine.new_state(8842)
        st["turn"] = 36
        # Place A at corner (0,0), outside safe zone once inset=1
        st["tanks"]["A"]["x"], st["tanks"]["A"]["y"] = 0, 0
        nxt, evs = tank_engine.step_turn(st, {"A": "hold"})
        self.assertEqual(nxt["tanks"]["A"]["hp"], 2)
        self.assertTrue(any(e["type"] == "hit" and e.get("cause") == "storm" for e in evs))

    def test_heuristic_ai_runs_match_cleanly(self):
        st = tank_engine.new_state(8842)
        cfg = {"models": {s: "local" for s in st["seats"]}}
        for _ in range(5):
            decisions = tank_ai.decide_turn(st, cfg)
            actions = {s: d["action"] for s, d in decisions.items()}
            st, _ = tank_engine.step_turn(st, actions)
        self.assertEqual(st["turn"], 5)

    def test_tank_runner_sqlite(self):
        with tempfile.TemporaryDirectory() as tmp:
            old = os.environ.get("ORBIT_TANK_DB")
            os.environ["ORBIT_TANK_DB"] = str(Path(tmp) / "tank.db")
            try:
                from games.tank.runner import TankManager

                mgr = TankManager()
                mid = mgr.create(555, {s: "local" for s in tank_engine.SEAT_IDS}, max_turns=40)
                f0 = mgr.frame(mid, 0)
                self.assertEqual(f0["turn"], 0)
                self.assertEqual(len(f0["state"]["tanks"]), 4)
            finally:
                if old is None:
                    os.environ.pop("ORBIT_TANK_DB", None)
                else:
                    os.environ["ORBIT_TANK_DB"] = old

    def test_tank_runner_upgrades_unplayed_legacy_match(self):
        import json
        import sqlite3

        with tempfile.TemporaryDirectory() as tmp:
            old = os.environ.get("ORBIT_TANK_DB")
            db_path = Path(tmp) / "tank.db"
            os.environ["ORBIT_TANK_DB"] = str(db_path)
            try:
                from games.tank.runner import TankManager

                mgr = TankManager()
                mid = mgr.active_id()
                legacy_state = tank_engine.new_state(8842)
                self.assertNotEqual(legacy_state.get("mode"), "ricochet")
                mgr.db.execute(
                    "UPDATE frames SET state=?, events='[]' WHERE match_id=? AND turn=0",
                    (json.dumps(legacy_state), mid),
                )
                mgr.db.execute("UPDATE matches SET latest=0 WHERE id=?", (mid,))
                mgr.db.commit()
                mgr.db.close()

                upgraded = TankManager()
                self.assertEqual(upgraded.frame(mid, 0)["state"].get("mode"), "ricochet")
                upgraded.db.close()

                conn = sqlite3.connect(str(db_path))
                conn.execute(
                    "UPDATE frames SET state=?, events='[]' WHERE match_id=? AND turn=0",
                    (json.dumps(legacy_state), mid),
                )
                conn.execute("UPDATE matches SET latest=1 WHERE id=?", (mid,))
                conn.commit()
                conn.close()

                played = TankManager()
                self.assertNotEqual(played.frame(mid, 0)["state"].get("mode"), "ricochet")
                played.db.close()
            finally:
                if old is None:
                    os.environ.pop("ORBIT_TANK_DB", None)
                else:
                    os.environ["ORBIT_TANK_DB"] = old


if __name__ == "__main__":
    unittest.main()
