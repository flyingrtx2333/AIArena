"""Deterministic StarOrbit campaigns. No provider connections or production storage."""

import json
import os
import unittest
from copy import deepcopy
from unittest.mock import patch

from games.starorbit.ai import brain, sovereign
from games.starorbit.ai.inference import Inference
from games.starorbit.archive import Archive
from games.starorbit.simulation import (
    civilization,
    engine,
    galaxy_age,
    technology,
    world,
)
from games.starorbit.tools import counterplay

KEY = "demo|kimi-k3.2-flash"
CONFIG = dict(models=dict.fromkeys("ABCD", KEY), civilizations=True, width=7, limit=192)
DECISIONS = dict(
    zip(
        "ABCD",
        (
            "国名 赤霄 机械 自治\n使命 保护商路\n国策 科研 工业 自动 光束 力场 甲\n计划 优先冶炼",
            "国名 云海 商业 自由\n国策 通商 商贸 自动 动能 装甲 乙",
            "国名 翡翠 蜂群 集体\n国策 开拓 生态 自动 动能 装甲 甲",
            "国名 寂光 意识 秩序\n国策 固守 电子 自动 鱼雷 力场 乙",
        ),
    )
)


def fresh(seed=31223):
    return world.start(seed, CONFIG)


def meeting(s):
    return sovereign.settle(
        s,
        {c: dict(text=v) for c, v in DECISIONS.items()},
        dict.fromkeys("ABCD", "建国"),
        CONFIG["models"],
    )


def contact(s):
    for c, n in s["nations"].items():
        n["first_contacts"] = {
            d: {"turn": 1, "via": "通信"} for d in s["nations"] if c != d
        }


class Cabinets(unittest.TestCase):
    def test_explicit_field_labels_and_level_suffix_are_not_retries(self):
        for text in (
            "国策：方针 科研，科技方向：舰工3级 自动 光束 力场 乙",
            "科研 舰工 自动 光束 力场 乙",
        ):
            self.assertEqual(
                sovereign.decision(text), "科研 舰工 自动 光束 力场 乙".split()
            )
        for text in (
            "计划 科研 工业 自动 光束 力场 甲",
            "信 A 科研 工业",
            "国策 科研 不存在",
            "国策",
        ):
            self.assertIsNone(sovereign.decision(text))

    def test_charters_accept_titles_and_recover_only_the_name_in_old_frames(self):
        replies = dict(
            zip(
                "ABCD",
                (
                    "星海自治领 逐日 虚空 自治",
                    "国号 归云 意识 秩序",
                    "微光 机械 共生",
                    "国名 天舟 机械 自由",
                ),
            )
        )
        s = fresh()
        t, trace = sovereign.settle(
            s,
            {c: dict(text=v + "\n国策 开拓 工业 自动") for c, v in replies.items()},
            dict.fromkeys("ABCD", "建国"),
            CONFIG["models"],
        )
        names = ["逐日", "归云", "微光", "天舟"]
        self.assertEqual([n["nick"] for n in t["nations"].values()], names)
        self.assertEqual(t["nations"]["D"]["civil"]["kind"], "机械")
        self.assertFalse(sovereign.charter("计划 攻打 机械 共生")[0])
        self.assertNotEqual(sovereign.unique_name("B", "归云", set(names)), "归云")
        t["age"].pop("charters")
        for c, n in t["nations"].items():
            n["nick"] = "国度" + c
        civilization.found(t["nations"]["D"], "蜂群", "集体")
        with patch.dict(os.environ, ORBIT_DB=":memory:"):
            a = Archive()
        self.addCleanup(a.db.close)
        mid = a.create(s["seed"], CONFIG, s)
        a.save(mid, t, trace, 1)
        recovered = a.frame(mid, 1)["state"]
        self.assertEqual([n["nick"] for n in recovered["nations"].values()], names)
        self.assertEqual(recovered["nations"]["D"]["civil"]["kind"], "蜂群")
        self.assertEqual(a.timeline(mid)[1]["state"]["nations"]["B"]["nick"], "归云")
        raw = a.db.execute(
            "SELECT state FROM frames WHERE id=? AND turn=1", (mid,)
        ).fetchone()[0]
        self.assertEqual(json.loads(raw)["nations"]["B"]["nick"], "国度B")

    def test_cloud_transport_and_audit_path_with_fake_chat(self):
        from aiarena.models import connections
        from games.starorbit.runner import StarOrbitManager
        from games.starorbit.ai import inference

        with patch.dict(os.environ, ORBIT_DB=":memory:"):
            m = StarOrbitManager()
        self.addCleanup(m.close)
        cfg = dict(CONFIG, style="quality", targetTokens=100000, parallel=2)
        mid = m.archive.create(7, cfg)
        m.archive.select(mid)
        m.status.update(running=True)
        s = m.archive.frame(mid, 0)["state"]
        m.configure_inference(mid, m.info(mid), s)

        def respond(key, prompt, limit, *a):
            c = prompt.split("独立执政")[1][0]
            return dict(
                text=DECISIONS[c], input=90, output=20, seconds=0.1, finish="stop"
            )

        with (
            patch.object(inference, "remote", side_effect=respond) as fake,
            patch.object(
                connections,
                "game_settings",
                return_value=dict(mode="off", effort="low", budget=0),
            ),
        ):
            t, tr = brain.turn(s, cfg, m.ai, m.report)
            m.archive.save(mid, t, tr, 1)
            self.assertTrue(all(x.args[2] == 1024 for x in fake.call_args_list))
        calls = m.archive.calls(mid)
        self.assertEqual(len(calls), 4)
        self.assertTrue(all(x["phase"] == "command" and not x["failed"] for x in calls))
        self.assertEqual(m.info(mid)["usage"]["tokens"], 440)

    def test_independent_views_and_orders(self):
        s = fresh()
        u = deepcopy(s)
        b = u["nations"]["B"]
        b["agent"]["goal"] = "保密指令"
        b["bank"][0] += 999
        b["nick"] = "隐藏国"
        u["stars"][b["home"]]["guard"] += 99
        self.assertNotIn(str(b["home"]), u["nations"]["A"]["known"])
        self.assertEqual(
            sovereign.brief(s, "A", "建国"), sovereign.brief(u, "A", "建国")
        )
        t, tr = meeting(s)
        a = t["nations"]["A"]["agent"]
        self.assertEqual("保护商路", a["vision"])
        self.assertEqual(a["review"], a["diary"][-1]["outcome"])
        self.assertEqual(tr["A"]["orders"], meeting(u)[1]["A"]["orders"])
        self.assertEqual(t["nations"]["A"]["economy"]["food"], 0)
        self.assertEqual(len({n["nick"] for n in t["nations"].values()}), 4)
        self.assertTrue(all(n["agent"]["reviews"] == 1 for n in t["nations"].values()))
        self.assertTrue(all(n["agent"]["reviews"] == 0 for n in s["nations"].values()))

    def test_paid_partial_day_resumes_without_a_duplicate_or_new_routine_calls(self):
        with patch.dict(os.environ, ORBIT_DB=":memory:"):
            archive = Archive()
        self.addCleanup(archive.db.close)
        s = fresh()
        mid = archive.create(s["seed"], CONFIG, s)
        archive.record(
            mid,
            1,
            "D",
            "command",
            KEY,
            dict(text=DECISIONS["D"], input=90, output=20, seconds=1),
        )
        saved = archive.pending_phase(mid, s, CONFIG, "command")
        self.assertEqual(set(saved), {"D"})
        ai = Inference()
        ai.phase = "command"
        sent = []

        def batch(req, models, limit, spec):
            self.assertEqual(set(req), set("ABC"))
            self.assertEqual(limit, CONFIG["limit"])
            self.assertTrue(all(r["sovereign"] for r in spec.values()))
            replies = {
                c: dict(text=DECISIONS[c], input=90, output=20, seconds=1) for c in req
            }
            for c in replies:
                sent.append(c)
                archive.record(mid, 1, c, "command", KEY, replies[c])
            return replies

        ai.batch = batch
        t, tr = brain.turn(s, CONFIG, ai, saved={"command": saved})
        self.assertEqual(t, meeting(s)[0])
        archive.save(mid, t, tr, 1)
        u, log = brain.turn(archive.frame(mid, 1)["state"], CONFIG, ai)
        archive.save(mid, u, log, 1)
        self.assertEqual(len(sent), 3)
        self.assertTrue(
            all(
                "executed" in entry and "command" not in entry for entry in log.values()
            )
        )
        self.assertEqual(len(archive.calls(mid)), 4)
        self.assertNotIn("agent", archive.timeline(mid)[1]["state"]["nations"]["A"])
        self.assertEqual(archive.listing()[0]["usage"]["tokens"], 440)

    def test_budget_preserves_a_signed_goal_and_never_fabricates_reply(self):
        s, _ = meeting(fresh())
        for n in s["nations"].values():
            n["agent"]["last"] = -9
        ai = Inference()
        ai.remaining = 20
        ai.request_budget = lambda *_: 1024
        ai.batch = lambda *_: self.fail("insufficient budget")
        t, log = brain.turn(s, CONFIG, ai)
        self.assertEqual(t["nations"]["A"]["agent"]["goal"], "优先冶炼")
        self.assertEqual(log["A"]["executed"], 1)
        self.assertNotIn("command", log["A"])

    def test_contact_memory_cooldown_and_names(self):
        s, _ = meeting(fresh())
        contact(s)
        events = []
        sovereign.apply(
            s,
            "A",
            "国策 通商 商贸 自动 光束 力场 乙\n信 B 老Kimi，欢迎来访",
            "接触",
            events,
        )
        self.assertEqual(
            next(e["body"] for e in events if e["kind"] == "mail"), "云海欢迎来访"
        )
        a = s["nations"]["A"]["agent"]
        a.update(interrupt="收到外交提案", last=1)
        s["turn"] = 4
        self.assertFalse(sovereign.cause(s, "A"))
        s["turn"] = 5
        self.assertEqual(sovereign.cause(s, "A"), "收到外交提案")

    def test_counterfactual_can_rebuild_the_signed_preparation(self):
        s = fresh()
        t, tr = meeting(s)
        i, line = next(
            (i, line)
            for i, line in enumerate(tr["A"]["orders"])
            if line.startswith("进 ")
        )
        alt = counterplay.variants(
            s, dict(state=t, trace=tr), "A", i, int(line.split()[2])
        )
        self.assertTrue(alt)

    def test_campaign_snapshot_replay_and_frequency(self):
        s = fresh(3)
        count = 0
        while not s["result"] and s["turn"] < 120:
            t, trace = sovereign.simulate(s)
            if s["turn"] in (1, 25, 33, 59):
                self.assertEqual(t, sovereign.simulate(json.loads(json.dumps(s)))[0])
            self.assertFalse([e for e in t["events"] if e["kind"] == "invalid"])
            count += sum("simulated" in item for item in trace.values())
            s = t
        self.assertTrue(s["result"])
        self.assertLess(count, s["turn"])
        self.assertTrue(
            all(
                len(n["agent"]["diary"]) <= 8 and len(n["agent"]["memories"]) <= 8
                for n in s["nations"].values()
            )
        )


class Campaign(unittest.TestCase):
    def test_legacy_and_era(self):
        self.assertEqual(world.start(7)["deadline"], 36)
        self.assertEqual(fresh()["deadline"], 120)
        self.assertEqual(len(civilization.SPECIES), 5)
        self.assertEqual(len(fresh()["age"]["actors"]), 6)
        self.assertEqual(
            len({name for line in technology.TREE.values() for name in line}), 70
        )

    def test_doctrine_exclusivity_and_ship_cap(self):
        s = fresh()
        for c, fork in zip("AB", ("甲", "乙")):
            n = s["nations"][c]
            n["agent"]["fork"] = fork
            n["bank"][2] = 1000
            for _ in range(70):
                technology.advance(s, c, 100)
            self.assertEqual(n["research"]["count"], 60)
            self.assertEqual(len(n["branches"]), 6)
            self.assertEqual(len(n["research"]["perks"]), 10)
            self.assertEqual("泰坦" in technology.available(n), fork == "甲")
        self.assertTrue(
            set(s["nations"]["A"]["research"]["perks"]).isdisjoint(
                s["nations"]["B"]["research"]["perks"]
            )
        )

    def test_equipment_matchups(self):
        n = fresh()["nations"]["A"]
        target = {"plating": "装甲", "stats": [3, 6, 2, 3, 2]}
        ship = {"weapon": "光束"}
        self.assertEqual(technology.strike(ship, target, n, 1), 1)
        target["plating"] = "力场"
        self.assertEqual(technology.strike(ship, target, n, 1), 0)
        ship["weapon"] = "鱼雷"
        self.assertEqual(technology.strike(ship, target, n, 1), 2)

    def test_offers_need_consent_can_expire_and_grant_protection(self):
        s, _ = meeting(fresh())
        contact(s)

        def commit(c, command):
            s["nations"][c]["agent"]["mandate"] = command.split()
            orders = {k: [] for k in s["nations"]}
            galaxy_age.diplomacy(s, orders)
            return orders

        self.assertFalse(commit("A", "保护 B")["A"])
        s["turn"] += 12
        self.assertFalse(commit("B", "附庸 A")["B"])
        self.assertNotIn("B", s["age"]["mandates"])
        orders = commit("A", "保护 B")
        self.assertEqual(orders["B"], ["通 A"])
        self.assertEqual(s["age"]["mandates"]["B"], "A")
        self.assertEqual(commit("B", "独立 A")["B"], ["战 A"])
        self.assertNotIn("B", s["age"]["mandates"])

    def test_proxy_support_is_paid_and_limited_to_current_war(self):
        s, _ = meeting(fresh())
        contact(s)
        a, b = [s["nations"][k] for k in "AB"]
        cost = a["economy"]["alloy"]

        def send():
            a["agent"]["mandate"] = ["代理", "B", "C"]
            galaxy_age.diplomacy(s, {c: [] for c in "ABCD"})

        send()
        self.assertNotIn("proxy", b["agent"])
        world.war(s, "B", "C")
        send()
        self.assertEqual(b["agent"]["proxy"]["enemy"], "C")
        self.assertEqual(a["economy"]["alloy"], cost - 3)
        self.assertGreater(b["agent"]["relations"]["A"]["trust"], 0)
        s["turn"] += 9
        galaxy_age.relations(s)
        self.assertNotIn("proxy", b["agent"])

    def test_crises_can_be_resolved_cooperatively_or_fail(self):
        seen = set()
        for seed in range(1, 7):
            s = fresh(seed)
            s["turn"] = 27
            galaxy_age.crisis(s)
            seen.add(s["age"]["crisis"]["name"])
            if seed % 2:
                for n in s["nations"].values():
                    n["agent"]["policy"] = "救灾"
            while s["age"]["crisis"]:
                s["turn"] += 1
                galaxy_age.crisis(s)
            self.assertEqual(s["age"]["history"][0]["success"], bool(seed % 2))
        self.assertEqual(seen, set(galaxy_age.CRISES))

    def test_unrest_can_secede_but_not_remove_last_capital(self):
        s = fresh()
        for i in [1, 2]:
            s["stars"][i].update(owner="A", unrest=4, population=3)
        civilization.occupations(s)
        self.assertIsNone(s["stars"][2]["owner"])
        self.assertEqual(s["stars"][1]["owner"], "A")
        self.assertGreater(s["stars"][1]["shutdown"], 0)

    def test_three_consecutive_days_only_from_day_96(self):
        s = fresh()
        s["nations"]["A"]["branches"] = list(technology.FOUNDATIONS.values())
        for x in s["stars"]:
            if not x["id"] or x.get("vein"):
                x.update(owner="A", linked=True)
        for d in range(93, 99):
            s["turn"] = d
            engine.finish(s)
            self.assertEqual(bool(s["result"]), d == 98)
        self.assertEqual(s["result"], dict(winners="A", reason="科技胜利"))

    def test_deadline_averages_allied_scores(self):
        s = fresh()
        s["allies"] = ["AB"]
        s["nations"]["A"]["economy"]["project"] = 20
        s["nations"]["C"]["economy"]["project"] = 11
        s["turn"] = 120
        engine.finish(s)
        self.assertEqual(s["result"], dict(winners="C", reason="文明胜利"))
