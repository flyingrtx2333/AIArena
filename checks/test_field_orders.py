"""Budgeted campaigns, deterministic preorders and the visible order menu."""

import os
import subprocess
import sys
import unittest
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch

from games.starorbit.ai import agent
from games.starorbit.ai import brain
from games.starorbit.ai import cabinet
from games.starorbit.ai import inference as provider
from games.starorbit.ai import strategy
from games.starorbit.simulation.world import fleet, observe, start


class FieldOrders(unittest.TestCase):
    def setUp(self):
        self.cfg = {
            "models": dict.fromkeys("ABCD", "openai|gpt-6-luna"),
            "style": "quality",
            "limit": 256,
            "targetTokens": 150000,
        }
        self.s = start(12256, self.cfg)

    def plan(self, line):
        s = self.s
        s["turn"] = 2
        observe(s)
        _, plan = strategy.split(
            {"text": "明日 " + line}, brain.lines, brain.normalize, s, "A"
        )
        s["turn"] = 3
        observe(s)
        s["nations"]["A"]["standing"] = dict(plan, delegated=True)

    def test_supply_only_the_authorized_deficit(self):
        self.plan("推 1 2 6 0 突击")
        s = self.s
        before = deepcopy(s)
        self.assertEqual(strategy.wake(s, "A"), "")
        self.assertEqual(
            strategy.scheduled(s, "A"), (["造 1 1 标准", "进 1 2 6 突击"], "")
        )
        saved = {"command": {c: {"text": "待"} for c in "BCD"}}
        day, trace = brain.turn(s, self.cfg, None, saved=saved)
        self.assertEqual(trace["A"]["executed"], 3)
        self.assertEqual(len(fleet(day, "A", 2)), 6)
        self.assertEqual(s, before)

    def test_stale_sightings_reinforcement_and_victory_interrupt(self):
        self.plan("推 1 2 4 0 集火")
        s = self.s
        k = s["nations"]["A"]["known"]["2"]
        k["turn"] -= 1
        self.assertIn("过期", strategy.wake(s, "A"))
        k["turn"] += 1
        k["ships"]["B"] = 2
        self.assertIn("上限", strategy.wake(s, "A"))
        k["ships"].clear()
        s["nations"]["D"]["progress"] = {"经济胜利": 1}
        self.assertEqual(strategy.wake(s, "A"), "胜利倒计时")

    def test_preflight_cancels_out_of_range_or_unauthorized_builds(self):
        self.plan("推 1 2 6 0 突击")
        self.s["nations"]["A"]["bank"] = [0, 40, 0]
        self.assertIn("库存不足", strategy.wake(self.s, "A"))
        self.plan("推 1 2 15 0 突击")
        self.assertTrue(strategy.wake(self.s, "A"))
        self.plan("推 1 2 3 外舰上限 突击")
        self.assertTrue(strategy.wake(self.s, "A"))

    def test_menu_cannot_read_enemy_plans_or_unseen_reserves(self):
        s = self.s
        s["ruleset"] = 10  # legacy independent order protocol
        s["turn"] = 2
        observe(s)
        before = deepcopy(s)
        menu = cabinet.dispatch(s, "A")
        self.assertEqual(s, before)
        for order in menu["dispatch"]:
            self.assertFalse(strategy.preflight(s, "A", [order]))
        s["nations"]["D"]["plan"] = "隐藏意图"
        s["stars"][s["nations"]["D"]["home"]]["guard"] = 99
        fleet(s, "D")[0]["hp"] = 0
        self.assertEqual(cabinet.dispatch(s, "A"), menu)
        self.assertLess(
            len(menu["messages"][0]["content"]), len(cabinet.packet(s, "A"))
        )

    def test_full_council_at_opening_and_when_a_race_starts(self):
        s = self.s
        self.assertFalse(cabinet.use_dispatch(s, "A", 150000, 450))
        s["turn"] = 4
        self.assertTrue(cabinet.use_dispatch(s, "A", 150000, 450))
        self.assertFalse(cabinet.use_dispatch(dict(s, ruleset=9), "A", 150000, 450))
        self.assertFalse(cabinet.use_dispatch(s, "A", None, 450))
        s["nations"]["B"]["progress"] = {"科技胜利": 2}
        self.assertFalse(cabinet.use_dispatch(s, "A", 150000, 1100))
        props = cabinet.request(s, "A", target=150000)["tools"][0]["function"][
            "parameters"
        ]["properties"]
        self.assertNotIn("tomorrow", props)

    def test_only_selected_menu_entries_execute(self):
        menu = ["造 1 2", "进 1 2 2 防御", "待"]
        self.assertEqual(
            agent.dispatch_orders(menu, "选 2，2 3\n说明 不攻\n战 B"),
            "进 1 2 2 防御\n说明 不攻",
        )
        self.assertEqual(
            agent.dispatch_orders(menu, "选择：1 2"), "造 1 2\n进 1 2 2 防御"
        )
        self.assertEqual(agent.dispatch_orders(menu, "3.待"), "待")
        for text in ["战 B", "说明 1", "选 99", "说明 先攻，再选2", "3.战 B"]:
            self.assertEqual(agent.dispatch_orders(menu, text), "")

    def test_short_orders_are_expanded_before_archiving(self):
        prompt = cabinet.dispatch(self.s, "A")
        ai = provider.Inference()
        key = self.cfg["models"]["A"]
        self.assertEqual(ai.request_budget(key, prompt), 1024)
        with (
            patch("aiarena.models.connections.token_for", return_value=""),
            patch(
                "aiarena.models.connections.chat",
                return_value=(
                    "选 1\n说明 先夺隘口",
                    {"prompt_tokens": 130, "completion_tokens": 9},
                ),
            ),
        ):
            answer = provider.remote(key, prompt, ai.request_budget(key, prompt))
        self.assertEqual(answer["input"], 130)
        self.assertEqual(answer["text"].splitlines()[0], prompt["dispatch"][0])
        self.assertEqual(answer["output"], 9)

    def test_budget_counts_all_concurrent_seats_and_resumed_usage(self):
        subprocess.run(
            [
                sys.executable,
                "-c",
                """
from games.starorbit.runner import create_manager
server = create_manager()
archive = server.archive
models=dict.fromkeys("AB","openai|gpt-6-luna")
cfg=dict(models=models,style="quality",limit=256,targetTokens=100000)
mid=archive.create(6,cfg)
archive.select(mid)
s=archive.frame(mid,0)["state"]
server.status.update(running=True)
server.configure_inference(mid,server.info(mid),s)
with archive.db:
    archive.record(mid,1,"A","command",models["A"],{"text":"待","input":97500,"output":100})
server.ai.preflight({"A":1500})
try:
    server.ai.preflight({"A":1500,"B":1500})
except ValueError as e:
    assert "预算保护" in str(e)
else:
    raise AssertionError("dispatched over budget")
server.status.update(running=False)
with server.lock:
    server.control(dict(action="budget",id=mid,targetTokens=150000))
assert archive.config(mid)["targetTokens"]==150000
assert list(archive.pending_phase(mid,s,cfg,"command"))==["A"]
with archive.db:
    archive.record(mid,1,"B","command",models["B"],{"text":"重议","input":200,"output":2})
    archive.record(mid,1,"B","replan",models["B"],{"text":"造 7 1","input":1500,"output":22})
assert archive.pending_phase(mid,s,cfg,"command")["B"]["text"]=="重议"
assert archive.pending_phase(mid,s,cfg,"replan")["B"]["text"]=="造 7 1"
assert server.info(mid)["usage"]["tokens"]==97600+202+1522
""",
            ],
            check=True,
            cwd=Path(__file__).resolve().parents[1],
            env=dict(
                os.environ,
                ORBIT_DB=":memory:",
                ORBIT_TANK_DB=":memory:",
                ORBIT_TETRIS_DB=":memory:",
                ORBIT_PROFILES=os.devnull + ".absent",
            ),
        )
