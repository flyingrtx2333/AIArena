"""End-to-end map invariants and model selection without live provider credentials."""

import io
import json
import math
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from aiarena.models import connections
from games.starorbit.ai import inference as provider
from games.starorbit.ai.brain import open_round, talk_prompt
from checks.test_first_contact import introduce
from games.starorbit.simulation.engine import finish, resolve
from games.starorbit.simulation.founding import INSIGNIA, PAINT, roster
from games.starorbit.ai.grammar import Grammar, spec
from games.starorbit.simulation.world import Invalid, fleet, owned, reach, site, start


def game(count, width):
    return start(3109, {"models": {c: "local" for c in roster(count)}, "width": width})


class Expansion(unittest.TestCase):
    def test_all_sizes(self):
        for n in range(2, 9):
            for w in range(4, 17):
                with self.subTest(n=n, w=w):
                    s = game(n, w)
                    sky = s["stars"]
                    size = 1 + n * w
                    self.assertEqual(len(sky), size)
                    self.assertEqual(s["target"], math.ceil(size * 2 / 3))
                    names = {x["name"]: x["kind"] for x in sky}
                    self.assertEqual(len(names), size)
                    self.assertFalse(any(name.startswith("星表 ") for name in names))
                    self.assertEqual(names["太阳系"], "黄矮星")
                    self.assertEqual(names["天津四"], "蓝白超巨星")
                    self.assertTrue({"白矮星", "红巨星", "黑洞"} <= set(names.values()))
                    self.assertEqual(len(reach(s, 0, size)), size)

                    def turn(i, w=w, size=size):
                        return 1 + (i - 1 + w) % (size - 1) if i else 0

                    for i, x in enumerate(sky):
                        self.assertEqual(i, x["id"])
                        y = sky[turn(i)]
                        self.assertEqual(x["kind"], y["kind"])
                        self.assertEqual(x["prod"], y["prod"])
                        self.assertEqual(set(map(turn, x["links"])), set(y["links"]))
                        self.assertNotIn(i, x["links"])
                        for j in x["links"]:
                            self.assertIn(i, sky[j]["links"])
                    for c in roster(n):
                        self.assertEqual(len(owned(s, c)), 1)
                        self.assertEqual(len(fleet(s, c)), 5)
                        self.assertEqual(s["nations"][c]["bank"], [70, 65, 18])

    def test_bounds(self):
        self.assertEqual(len(roster(32)),32)
        for n in [1, 33, 2.1, True]:
            with self.assertRaises(ValueError):
                roster(n)
        for w in [3, 17, "8", None, 5.0]:
            with self.assertRaises(ValueError):
                game(4, w)

    def test_identity(self):
        config = {
            "models": {
                "A": "flyingrtx|team/gpt-test",
                "B": "openai|beta",
                "C": "openrouter|team/gpt-test",
                "D": "local",
            }
        }
        s = start(91, config)
        self.assertEqual(
            [x["prefix"] for x in s["nations"].values()],
            ["team/gpt-test-1", "beta", "team/gpt-test-2", "Qwen3 1.7B"],
        )
        for n in range(2, 9):
            s = game(n, 6)
            answers = {}
            for c, v in s["nations"].items():
                m = v["choices"]
                self.assertEqual(v["brand"], "qwen")
                self.assertEqual(v["logo"], "通义千问")
                self.assertNotIn("marks", m)
                self.assertGreaterEqual(len(m["colors"]), 2)
                self.assertNotIn("徽章可选", talk_prompt(s, c))
                answers[c] = {
                    "text": f"国名 银河 {m['colors'][-1]}\n国名 乱改\n计划 占领星系"
                }
            state, _, _ = open_round(s, answers)
            nations = state["nations"].values()
            self.assertEqual(len({v["color"] for v in nations}), n)
            for i, v in enumerate(nations, 1):
                self.assertFalse(v["defaults"])
                self.assertEqual(v["brand"], "qwen")
                self.assertEqual(v["logo"], "通义千问")
                self.assertEqual(v["color"], PAINT[v["paint"]])
                self.assertEqual(v["name"], f"Qwen3 1.7B-{i}-银河")
            after, _, _ = open_round(resolve(state, {}), {"A": {"text": "国名 篡改"}})
            self.assertEqual(
                state["nations"]["A"]["name"], after["nations"]["A"]["name"]
            )
        state, _, _ = open_round(s, {"A": {"text": "国名 远行 fakeColor"}})
        self.assertEqual(state["nations"]["A"]["defaults"], ["颜色"])
        self.assertEqual(len(state["nations"]["B"]["defaults"]), 2)
        # Unmatched custom models keep the 4-item opening with selectable crests.
        custom_cfg = {"models": {c: f"custom|unknown-{c}" for c in "ABC"}, "limit": 72}
        cs = start(7, custom_cfg)
        self.assertIn("marks", cs["nations"]["A"]["choices"])
        self.assertIn("徽章可选", talk_prompt(cs, "A"))
        cstate, _, _ = open_round(
            cs, {"A": {"text": "国名 远行 fakeColor fakeBadge"}}
        )
        self.assertEqual(cstate["nations"]["A"]["defaults"], ["颜色", "徽章"])
        self.assertIn(cstate["nations"]["A"]["logo"], INSIGNIA)

    def test_wide_commands(self):
        s = introduce(game(8, 16), "AGH")
        self.assertEqual(site(s, "128"), 128)
        with self.assertRaises(Invalid):
            site(s, "129")
        d = spec(s, "H", "orders")
        gram = Grammar.__new__(Grammar)
        gram.d = d
        gram.roster = d["parties"]
        self.assertIn(128, gram.fields("探", [], [])[0])
        self.assertIn("星128", gram.fields("换", [], [])[2])
        self.assertIn("G", d["parties"])
        self.assertIn("消灭所有外敌", talk_prompt(s, "H"))
        state, events, offers = open_round(
            s, {"H": {"text": "信 AG 会合\n换 G 晶3 矿2"}}
        )
        self.assertEqual(events[0]["to"], "AG")
        nxt = resolve(
            state, {"G": ["收 H1"], "H": ["探 128", "进 113 114 2"]}, offers, events
        )
        self.assertTrue(any(e["kind"] == "trade" for e in nxt["events"]))
        self.assertIn(114, owned(nxt, "H"))
        self.assertIn("128", nxt["nations"]["H"]["known"])

    @patch("games.starorbit.simulation.world.RULESET", 16)
    def test_victory(self):
        for n in range(2, 9):
            s = game(n, 8)
            s["allies"] = ["AB"]
            for i, x in enumerate(s["stars"]):
                x["owner"] = "AB"[i % 2] if i < s["target"] else None
            for _ in range(3):
                s["turn"] += 1
                finish(s)
            self.assertFalse(s["result"])
            if n == 2:
                for x in s["stars"][: s["target"]]:
                    x["owner"] = "A"
                for _ in range(3):
                    s["turn"] += 1
                    finish(s)
                self.assertEqual(s["result"]["winners"], "A")
            else:
                target = math.ceil(len(s["stars"]) * 4 / 5)
                self.assertEqual(s["joint"]["target"], target)
                for i in range(s["target"], target):
                    s["stars"][i]["owner"] = "AB"[i % 2]
                for day in range(4, 9):
                    self.assertFalse(s["result"])
                    s["turn"] = day
                    finish(s)
                self.assertEqual(s["result"]["winners"], "AB")

    def test_flyingrtx(self):
        profile = {"token": "test-only-abcdef", "models": ["sample-chat"]}
        calls = []

        def response(req, timeout):
            calls.append(req.full_url)
            self.assertEqual(
                req.get_header("Authorization"), "Bearer " + profile["token"]
            )
            if req.data:
                payload = json.loads(req.data)
                self.assertEqual(
                    payload,
                    {
                        "model": "sample-chat",
                        "messages": [{"role": "user", "content": "hi"}],
                        "max_tokens": 72,
                        "reasoning_effort": "low",
                    },
                )
                reply = {
                    "choices": [{"message": {"content": "国名 海蓝 天青 月牙"}}],
                    "usage": {"completion_tokens": 7},
                }
            else:
                reply = {"data": [{"id": "sample-chat"}, {"id": "voxcpm2", "capabilities": ["audio.speech"]}]}
            return io.BytesIO(json.dumps(reply).encode())

        with (
            patch.dict(connections.profiles, {"flyingrtx": profile}, clear=True),
            patch("urllib.request.build_opener") as opener,
        ):
            opener.return_value.open.side_effect = response
            self.assertEqual(connections.catalog("flyingrtx", ""), ["sample-chat"])
            self.assertEqual(
                provider.remote("flyingrtx|sample-chat", "hi", 72)["output"], 7
            )
            self.assertEqual(
                calls,
                [
                    "https://api.flyingrtx.com/v1/models",
                    "https://api.flyingrtx.com/v1/chat/completions",
                ],
            )
            self.assertNotIn(profile["token"], json.dumps(connections.public()))
