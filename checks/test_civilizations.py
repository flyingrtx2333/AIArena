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
    industries,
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
        t["ruleset"] = 23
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


class Cooperation(unittest.TestCase):
    def setUp(self):
        self.s, _ = meeting(fresh())
        contact(self.s)
        self.n = self.s["nations"]
        self.a = self.n["A"]["agent"]

    def ask(self, c, extra="", policy="科研"):
        sovereign.apply(
            self.s,
            c,
            "国策 " + policy + " 工业 自动\n" + extra,
            "复盘",
            self.s["events"],
        )

    def crisis(self):
        self.s["turn"] = 27
        galaxy_age.crisis(self.s)
        self.s["events"] = []
        return self.s["age"]["crisis"]

    def advance(self):
        self.s["turn"] += 1
        galaxy_age.crisis(self.s)

    def diplomacy(self):
        orders = {c: [] for c in self.n}
        galaxy_age.diplomacy(self.s, orders)
        return orders

    def test_pledge_is_not_a_change_of_policy_and_stops_at_amount(self):
        event = self.crisis()
        self.ask("A", "救灾 6合金")
        self.assertEqual(self.a["policy"], "科研")
        self.n["A"]["economy"]["alloy"] = 3
        self.advance()
        self.assertEqual(event["aid"], {"A": 2})
        self.assertEqual(galaxy_age.relief_due(self.s, "A"), 4)
        self.n["A"]["economy"]["alloy"] = 10
        self.advance()
        self.advance()
        self.assertEqual(self.n["A"]["economy"]["alloy"], 6)
        self.assertEqual(self.n["A"]["economy"]["relief"], 3)
        self.assertEqual(event["aid"], {"A": 6})
        self.ask("A", "救灾 0")
        self.assertEqual(event["pledges"]["A"], 6)

    def test_last_two_alloy_can_arrive_on_deadline_without_overcharging(self):
        event = self.crisis()
        event["aid"] = {"B": 10, "C": 12}
        self.s["turn"] = 35
        before = sum(n["economy"]["alloy"] for n in self.n.values())
        for c in "AD":
            self.ask(c, "救灾 6")
        self.advance()
        self.assertTrue(event["success"])
        self.assertEqual(event["resolved"], 36)
        self.assertEqual(sum(event["aid"].values()), 24)
        self.assertEqual(
            before - sum(n["economy"]["alloy"] for n in self.n.values()), 2
        )
        self.assertEqual(self.n["B"]["agent"]["relations"]["C"]["trust"], 8)
        self.assertNotIn("A", self.s["age"].get("pledges", {}))
        self.s["turn"] = 58
        galaxy_age.crisis(self.s)
        self.assertEqual(self.s["age"]["crisis"]["pledges"], {})

    def test_governor_renews_only_on_a_fresh_decision(self):
        event = self.crisis()
        self.n["A"]["economy"]["alloy"] = 30
        self.ask("A", policy="救灾")
        for _ in range(5):
            self.advance()
        self.assertEqual(event["aid"], {"A": 12})
        self.ask("A", policy="救灾")
        self.advance()
        self.assertTrue(event["success"])
        self.assertEqual(self.n["A"]["economy"]["alloy"], 6)

    def test_explicit_cap_overrides_rescue_default_and_shortage_can_still_fail(self):
        event = self.crisis()
        self.ask("A", "救灾 4", "救灾")
        for _ in range(9):
            self.advance()
        self.assertEqual(event["aid"], {"A": 4})
        self.assertFalse(event["success"])

    def test_crisis_does_not_wake_the_same_seat_every_day(self):
        self.crisis()
        self.a.update(last=24, since=25, interrupt="")
        self.assertEqual(sovereign.cause(self.s, "A"), "")
        self.advance()
        self.assertEqual(sovereign.cause(self.s, "A"), "银河危机")
        self.ask("A", "救灾 2")
        self.advance()
        self.assertFalse(sovereign.cause(self.s, "A"))

    def test_unread_notes_survive_offers_and_are_private_until_review(self):
        old = deepcopy(self.s)
        self.ask("A", "外交 通 B 云海请开放边境")
        self.ask("C", "信 B 接应我方运输舰")
        self.diplomacy()
        sovereign.review(old, self.s, "B")
        sovereign.review(old, self.s, "D")
        text = sovereign.brief(self.s, "B", "复盘")
        self.assertIn("云海请开放边境", text)
        self.assertIn("接应我方运输舰", text)
        self.assertIn("通来自A", text)
        self.assertNotIn("开放边境", sovereign.brief(self.s, "D", "复盘"))
        self.ask("B", "外交 拒 A 暂停通行")
        self.diplomacy()
        self.assertNotIn("A", self.s["age"]["treaties"])
        self.assertNotIn("inbox", self.n["B"]["agent"])
        self.assertFalse(world.pact(self.s, "A", "B"))

    def test_silent_or_uncontacted_seats_send_no_mail(self):
        self.n["A"]["first_contacts"] = {}
        self.s["events"] = []
        self.ask("A", "外交 通 B 不可见\n信 C 不可见")
        self.ask("C", "沉默")
        self.diplomacy()
        self.assertFalse(any(e["kind"] in ("offer", "mail") for e in self.s["events"]))

    def test_proposal_cannot_self_renew_or_survive_explicit_rejection(self):
        world.war(self.s, "A", "B")
        self.ask("A", "外交 B 和 暂时停火")
        self.diplomacy()
        expires = self.s["age"]["treaties"]["A"]["until"]
        self.s["turn"] += 3
        self.ask("A", "外交 和 B")
        self.diplomacy()
        self.assertEqual(self.s["age"]["treaties"]["A"]["until"], expires)
        self.ask("A", "外交 和 B")
        self.ask("B", "外交 拒 A")
        self.diplomacy()
        self.assertNotIn("A", self.s["age"]["treaties"])
        self.assertEqual(
            sum(e["kind"] == "offer" and e["c"] == "A" for e in self.s["events"]), 1
        )

    def test_negotiated_peace_lasts_a_review_cycle_other_truces_are_unchanged(self):
        from games.starorbit.simulation import orders, frontier

        world.war(self.s, "A", "B")
        self.ask("A", "外交 和 B")
        self.ask("B", "外交 和 A")
        seq = self.diplomacy()
        orders.diplomacy(self.s, seq, {})
        self.assertEqual(self.s["truces"]["AB"]["until"], self.s["turn"] + 8)
        frontier.cease(self.s, "CD")
        self.assertEqual(self.s["truces"]["CD"]["until"], self.s["turn"] + 3)

    def test_v23_replay_does_not_gain_new_relief_or_truce_rules(self):
        from games.starorbit.simulation import frontier

        self.s["ruleset"] = 23
        event = self.crisis()
        self.ask("A", "救灾 10", "救灾")
        self.advance()
        self.assertEqual(event["aid"], {"A": 2})
        self.assertNotIn("pledges", event)
        frontier.cease(self.s, "AB", negotiated=True)
        self.assertEqual(self.s["truces"]["AB"]["until"], self.s["turn"] + 3)

    def test_labeled_charter_and_repair_avoid_an_invented_policy(self):
        from games.starorbit.ai.inference import _correction

        self.assertEqual(
            sovereign.charter("国名=苍澜 文明=机械 思潮=自由"), ("苍澜", "机械", "自由")
        )
        self.assertEqual(
            sovereign.decision("【国策】方针=科研 路线=舰工3 自动 光束 力场 乙")[:2],
            ["科研", "舰工"],
        )
        self.assertIsNone(sovereign.decision("国策 科研 未知路线"))
        self.crisis()
        self.a["inbox"] = ["B·27日共守银心"]
        original = sovereign.brief(self.s, "A", "复盘")
        fixed = _correction(original, "格式无效")
        self.assertLess(len(fixed.encode()), len(original.encode()))
        self.assertIn("共守银心", fixed)
        self.assertIn("缺24合金", fixed)
        self.assertIn("格式无效", fixed)

    def test_malformed_response_retries_only_that_seat_and_meters_both_attempts(self):
        from games.starorbit.ai import inference

        ai = Inference()
        ai.phase = "command"
        ai.options = lambda key: dict(mode="off", effort="low", budget=0)
        ai.retry_wait = lambda *_: None
        receipts = []
        ai.log = lambda seat, key, reply, err: receipts.append((seat, reply, err))
        prompt = sovereign.brief(self.s, "A", "复盘")
        replies = [
            dict(text="国策 科研 错误路线", input=400, output=10, finish="stop"),
            dict(text="国策 科研 工业", input=300, output=10, finish="stop"),
        ]
        with patch.object(inference, "remote", side_effect=replies) as fake:
            signed = ai.batch(
                {"A": prompt},
                CONFIG["models"],
                192,
                {"A": dict(sovereign=True, parties=[])},
            )
        self.assertEqual(list(signed), ["A"])
        self.assertEqual([seat for seat, _, _ in receipts], ["A", "A"])
        self.assertEqual(sum(r["input"] + r["output"] for _, r, _ in receipts), 720)
        failure = receipts[0][1]
        self.assertEqual(failure["diagnostics"]["format"], "invalid_policy")
        self.assertNotIn("text", failure)
        self.assertFalse(receipts[1][2])
        self.assertLess(len(fake.call_args_list[1].args[1]), len(prompt))


class JointAction(unittest.TestCase):
    def setUp(self):
        self.s, _ = meeting(fresh())
        contact(self.s)
        self.s["events"] = []
        self.nations = self.s["nations"]

    def sign(self, c, **fields):
        sovereign.apply(
            self.s,
            c,
            json.dumps({"策": "科研", **fields}, ensure_ascii=False),
            "复盘",
            self.s["events"],
        )

    def settle(self):
        orders = {c: [] for c in self.nations}
        galaxy_age.diplomacy(self.s, orders)
        self.s["turn"] += 1
        galaxy_age.ratify(self.s)
        return orders

    def alarm(self):
        self.s["turn"] = 27
        galaxy_age.crisis(self.s)
        return self.s["age"]["crisis"]

    def test_structured_charter_equipment_and_safe_defaults(self):
        s = fresh()
        sovereign.apply(
            s,
            "A",
            '```json\n{"名":"曙光 机械 集体","策":"科研","研":"动力","装":"鱼雷 力场 乙","志":"发展"}\n```',
            "开国",
            [],
        )
        n = s["nations"]["A"]
        self.assertEqual((n["nick"], n["civil"]["kind"]), ("曙光", "机械"))
        a = n["agent"]
        self.assertEqual(
            (a["school"], a["weapon"], a["plating"], a["fork"]),
            ("动力", "鱼雷", "力场", "乙"),
        )
        sovereign.apply(s, "A", '{"策":"民生","研":"未知"}', "复盘", [])
        self.assertEqual((a["policy"], a["school"]), ("民生", "动力"))
        self.assertIsNone(sovereign.decision('{"计":"国策 科研 工业"}'))
        self.assertIsNone(sovereign.decision('{"策":true}'))
        self.assertIsNone(sovereign.decision('{"策":"科研"'))
        self.assertEqual(sovereign.decision('{"策":1,"研":10}')[:2], ["开拓", "遗产"])

    def test_data_cannot_smuggle_commands_or_discover_unseen_nations(self):
        self.alarm()
        self.nations["A"]["first_contacts"].pop("C")
        self.sign("A", 计="计划\n救灾 24\n外交 战 B", 交="停战 翡翠", 募="C")
        self.settle()
        event = self.s["age"]["crisis"]
        self.assertFalse(
            event["pledges"] or event["appeals"] or self.s["age"]["treaties"]
        )

    def test_alias_and_named_recipient_are_actionable(self):
        world.war(self.s, "A", "B")
        self.sign("A", 交="和平 B云海 愿与B停战")
        self.settle()
        self.assertEqual(self.s["age"]["treaties"]["A"]["op"], "和")
        msg = next(e for e in self.s["events"] if e["kind"] == "mail")
        self.assertEqual(msg["body"], "愿与云海停战")
        self.sign("B", 交="同意 赤霄")
        orders = self.settle()
        self.assertIn("和 A", orders["B"])
        self.assertIn("和 B", orders["A"])

    def test_appeals_are_scoped_and_optional(self):
        event = self.alarm()
        self.sign("A", 募="B", 救=6)
        self.settle()
        galaxy_age.crisis(self.s)
        self.assertIn("向我募捐", sovereign.brief(self.s, "B", "复盘"))
        self.assertNotIn("向我募捐", sovereign.brief(self.s, "C", "复盘"))
        self.assertEqual(event["aid"], {"A": 6})
        self.assertEqual(galaxy_age.share(self.s, "B"), 6)
        self.nations["D"]["dead"] = True
        self.assertEqual(sum(galaxy_age.share(self.s, c) for c in "ABC"), 24)
        self.assertNotIn("B", event["pledges"])

    def test_standby_after_regular_payment_bounded_across_both_days(self):
        e = self.alarm()
        self.sign("B", 补=4)
        self.sign("A", 救=6)
        self.s["turn"] = 34
        galaxy_age.crisis(self.s)
        self.assertEqual(e["aid"], {"A": 6})
        self.s["turn"] = 35
        galaxy_age.crisis(self.s)
        self.assertEqual(e["topped"], {"B": 4})
        self.s["turn"] = 36
        galaxy_age.crisis(self.s)
        self.assertEqual(e["aid"], {"A": 6, "B": 4})
        self.assertFalse(e["success"])

    def test_collection_prefers_regular_donations_and_zero_revokes(self):
        e = self.alarm()
        e["aid"] = {"C": 22}
        self.sign("A", 补=6)
        self.sign("B", 救=2)
        self.sign("D", 补=8)
        self.sign("D", 救=0)
        self.assertNotIn("D", e["standby"])
        self.s["turn"] = 36
        galaxy_age.crisis(self.s)
        self.assertTrue(e["success"])
        self.assertEqual(e["aid"], {"C": 22, "B": 2})
        self.assertEqual(e["topped"], {})

    def test_match_eleven_final_lot_consumes_real_minerals(self):
        e = self.alarm()
        e["need"] = 18
        self.s["turn"] = 36
        a = self.nations["A"]
        a["economy"]["alloy"] = 17
        a["bank"][0] = 3
        self.sign("A", 救=18)
        galaxy_age.crisis(self.s)
        self.assertTrue(e["success"])
        self.assertEqual(e["forged"], {"A": 1})
        self.assertEqual((a["bank"][0], a["economy"]["alloy"]), (0, 0))

    def test_no_free_forging_with_insufficient_minerals(self):
        e = self.alarm()
        self.s["turn"] = 36
        a = self.nations["A"]
        a["economy"]["alloy"] = 1
        a["bank"][0] = 2
        a["research"]["perks"].append(
            "深空避难所"
        )  # Isolate forging from the loss penalty.
        self.sign("A", 补=2)
        galaxy_age.crisis(self.s)
        self.assertFalse(e["aid"])
        self.assertEqual((a["bank"][0], a["economy"]["alloy"]), (2, 1))

    def test_assent_does_not_authorize_unseen_or_repriced_terms(self):
        self.sign("A", 交="贸 B 矿8 晶3")
        self.sign("B", 交="允 A")
        self.settle()
        self.assertFalse(self.s.get("contracts"))
        self.assertIn("付晶3收矿8", sovereign.brief(self.s, "B", "复盘"))
        self.assertNotIn("付晶3收矿8", sovereign.brief(self.s, "C", "复盘"))
        self.sign("A", 交="贸 B 矿8 晶8")
        self.sign("B", 交="允 A")
        self.settle()
        self.assertFalse(self.s.get("contracts"))
        self.sign("B", 交="拒 A")
        self.settle()
        self.assertFalse(self.s["age"]["treaties"])

    def test_two_way_trade_is_atomic_and_default_has_consequences(self):
        from games.starorbit.simulation import frontier, campaign

        self.sign("A", 交="贸易 B 矿8 晶3")
        self.sign("B", 交="贸 A 晶3 矿8")
        self.settle()
        self.assertIn("AB", self.s["contracts"])
        self.nations["B"]["bank"][2] = 2
        banks = [n["bank"][:] for n in self.nations.values()]
        frontier.deliveries(self.s, campaign.record_exchange)
        galaxy_age.performance(self.s)
        self.assertFalse(self.s["contracts"])
        self.assertEqual([n["bank"] for n in self.nations.values()], banks)
        self.assertEqual(self.nations["A"]["agent"]["relations"]["B"]["trust"], -25)
        self.assertNotIn("A", self.nations["B"]["agent"]["relations"])
        self.sign("B", 交="贸 A 晶3 矿8")
        self.settle()
        self.assertFalse(self.s["age"]["treaties"])

    def test_wartime_deal_ratified_before_combat_and_settled_three_times(self):
        world.war(self.s, "A", "B")
        s = self.s
        for day, terms in enumerate([{"A": "贸 B 矿8 晶3"}, {"B": "允 A"}, {}, {}]):
            s, _ = sovereign.settle(
                s,
                {
                    c: dict(text=json.dumps(dict(策="民生", 交=v)))
                    for c, v in terms.items()
                },
                dict.fromkeys(terms, "复盘"),
                CONFIG["models"],
            )
            delivered = [
                e.get("installment") for e in s["events"] if e.get("installment")
            ]
            self.assertEqual(delivered, [] if day == 0 else [day])
            if day:
                self.assertIn("AB", s["truces"])
                self.assertNotIn("AB", s["wars"])
        self.assertFalse(s["contracts"])
        self.assertIn(
            "商约履行", s["nations"]["A"]["agent"]["relations"]["B"]["history"][-1]
        )

    def test_explicit_limits_from_match_twelve_override_defaults_in_new_games(self):
        self.alarm()
        self.sign("A", 策="救灾", 交="我交6 认6")
        self.sign("B", 策="救灾", 交=6, 认=0, 补=0)
        self.sign("C", 策="救灾", 认=6, 交="和 D 至98日")
        self.sign("D", 策="救灾", 救=4, 认缴=8)
        self.assertEqual(self.s["age"]["crisis"]["pledges"], dict(A=6, B=0, C=6, D=4))
        self.assertEqual(self.nations["C"]["agent"]["mandate"], ["和", "D"])
        self.s["ruleset"] = 25
        self.sign("B", 策="救灾", 交=6, 认=0, 补=0)
        self.assertEqual(self.s["age"]["crisis"]["pledges"]["B"], 12)

    def test_compact_diplomacy_and_separate_fields_do_not_add_extra_orders(self):
        self.alarm()
        self.sign("A", 交=6, 装=["鱼雷", "力场"])
        self.assertFalse(self.s["age"]["crisis"]["pledges"])
        self.assertEqual(self.nations["A"]["agent"]["weapon"], "鱼雷")
        self.sign("A", 外交=["和停战 B 稳定局势"])
        self.assertEqual(self.nations["A"]["agent"]["mandate"], ["和", "B"])
        self.sign("B", 贸="A 我付 矿8 对付 晶3")
        self.assertEqual(
            self.nations["B"]["agent"]["mandate"], ["贸", "A", "矿8", "晶3"]
        )
        self.sign("C", 交="和 B", 贸="A 矿8 晶3")
        self.assertEqual(self.nations["C"]["agent"]["mandate"], ["和", "B"])
        self.sign("D", 允="A", 拒="B")
        self.assertIsNone(self.nations["D"]["agent"]["mandate"])

    def test_peace_acceptance_cannot_sign_a_trade(self):
        self.sign("A", 交="贸 B 矿8 晶3")
        self.settle()
        self.sign("B", 和=[{"允": "A"}])
        self.assertEqual(self.nations["B"]["agent"]["mandate"], ["和", "A"])
        self.settle()
        self.assertFalse(self.s.get("contracts"))
        self.assertEqual(self.s["age"]["treaties"]["A"]["op"], "贸")

    def test_seeded_industries_always_have_a_supplier_and_respect_contact(self):
        for count in range(2, 9):
            cfg = dict(CONFIG, models=dict.fromkeys("ABCDEFGH"[:count], KEY))
            nations = world.start(31223, cfg)["nations"]
            exports = {n["industry"]["supply"] for n in nations.values()}
            for n in nations.values():
                role = n["industry"]
                self.assertIn(role["need"], exports - {role["supply"]})
        self.assertEqual(industries.quote(fresh(), "A", "B"), ["能8", "晶3"])
        self.assertFalse(sovereign.observe(fresh(), "A")["contacts"])
        self.assertIn("产晶缺能", " ".join(sovereign.observe(self.s, "A")["contacts"]))
        self.sign("A", 交="贸 B 矿 晶")
        self.assertIsNone(self.nations["A"]["agent"]["mandate"])
        self.sign("A", 交="贸 B 能7 晶3")
        self.assertIsNone(self.nations["A"]["agent"]["mandate"])
        self.s["ruleset"] = 26
        self.sign("A", 交="贸 B")
        self.assertIsNone(self.nations["A"]["agent"]["mandate"])

    def test_short_trade_three_deliveries_then_mutual_federation(self):
        s = self.s
        world.war(s, "A", "B")
        for terms in ({"A": "贸 B"}, {"B": "允 A"}, {}, {}, {"A": "盟 B"}, {"B": "允 A"}):
            self.assertFalse(s["allies"])
            s, _ = sovereign.settle(
                s,
                {
                    c: dict(text=json.dumps(dict(策="民生", 交=v)))
                    for c, v in terms.items()
                },
                dict.fromkeys(terms, "复盘"),
                CONFIG["models"],
            )
        self.assertEqual(s["allies"], ["AB"])
        self.assertIn("AB", s["truces"])
        self.assertNotIn("AB", s["wars"])
        for c in "AB":
            self.assertEqual(s["nations"][c]["economy"]["processed"], 3)
        from games.starorbit.simulation import frontier

        s["turn"] = s["truces"]["AB"]["until"]
        frontier.tribute(s)
        self.assertNotIn("AB", s["truces"])
        self.assertEqual(world.alliance(s, "A"), "B")

    def test_only_one_complete_import_is_processed_per_day(self):
        n = self.nations["A"]
        e = deepcopy(n["economy"])
        n["bank"][2] = 10
        for supplier, goods in (("B", "晶2"), ("C", "晶3"), ("B", "晶6"), ("D", "晶3")):
            industries.process(self.s, "A", supplier, goods)
        self.assertEqual(n["economy"]["processed"], 1)
        self.assertEqual(n["bank"][2], 7)
        for key in ("alloy", "prosperity"):
            self.assertEqual(n["economy"][key], e[key] + 3)

    def test_matching_ally_shares_technology_low_reserves_restore_production(self):
        s = self.s
        s["turn"] = 9
        self.nations["A"]["bank"][2] = 10

        def income():
            amounts = [8, 8, 8]
            industries.produce(s, "A", amounts)
            return amounts

        self.assertEqual(income(), [8, 16, 2])
        self.assertFalse(self.nations["A"]["economy"]["jointLabs"])
        s["allies"] = ["AB"]
        self.assertEqual(income(), [8, 16, 4])
        self.assertTrue(self.nations["A"]["economy"]["jointLabs"])
        self.nations["A"]["bank"][2] = 5
        self.assertEqual(income(), [8, 8, 8])
        self.assertTrue(self.nations["A"]["economy"]["selfSupply"])

    def test_reconstruction_pays_only_qualifying_partners_for_six_days(self):
        event = self.alarm()
        for c, amount in zip("ABC", (12, 8, 4)):
            self.nations[c]["economy"]["alloy"] = amount
            galaxy_age.pledge(self.s, c, amount)
        self.s["turn"] += 1
        galaxy_age.crisis(self.s)
        self.assertEqual(event["recovery"], ["A", "B"])
        self.assertEqual(self.nations["A"]["economy"]["alloy"], 0)
        for _ in range(7):
            self.s["turn"] += 1
            for c in "ABC":
                industries.produce(self.s, c, [0, 0, 0])
        self.assertEqual([self.nations[c]["economy"]["alloy"] for c in "ABC"], [6, 6, 0])

    def test_failed_crisis_only_suspends_exposed_exports_for_eight_days(self):
        event = self.alarm()
        s = self.s
        s["turn"] = event["end"]
        galaxy_age.crisis(s)
        self.assertFalse(event["success"])
        for c, n in self.nations.items():
            n["bank"] = [60, 60, 60]
            supply = n["industry"]["supply"]
            for day in (1, 8, 9):
                s["turn"] = event["end"] + day
                income = [0, 0, 0]
                industries.produce(s, c, income)
                suspended = supply == event["sector"] and day <= 8
                self.assertEqual(sum(income), 0 if suspended else industries.LOT[supply])

    def test_compact_actions_require_exact_known_targets(self):
        for text, mandate in (
            ("贸B", ["贸", "B", "能8", "晶3"]),
            ("盟B", ["盟", "B"]),
            ("停战B", ["和", "B"]),
            ("和B", ["和", "B"]),
            ("停 B", ["和", "B"]),
            ("允B", ["允", "B"]),
            ("拒B", ["拒", "B"]),
            ("不允B", None),
            ("贸B或C", None),
            ("贸B 矿2 晶3", None),
            ("贸A", None),
            ("贸E", None),
        ):
            self.sign("A", 交=text)
            self.assertEqual(self.nations["A"]["agent"]["mandate"], mandate, text)
        self.s["ruleset"] = 27
        self.sign("A", 交="贸B")
        self.assertIsNone(self.nations["A"]["agent"]["mandate"])

    def test_trade_reply_only_binds_to_visible_unchanged_trade(self):
        self.sign("C", 交="贸 B")
        self.settle()
        self.sign("A", 交="贸 允 C")
        self.assertIsNone(self.nations["A"]["agent"]["mandate"])
        self.sign("B", 交="贸 允 C")
        self.assertEqual(self.nations["B"]["agent"]["mandate"], ["允", "C"])
        self.sign("C", 交="盟 B")
        self.settle()
        self.assertFalse(self.s.get("contracts"))
        self.sign("B", 交="贸 允 C")
        self.assertIsNone(self.nations["B"]["agent"]["mandate"])
        self.settle()
        self.assertFalse(self.s["allies"])

    def test_qualified_acceptance_preserves_the_actual_bid(self):
        self.sign("C", 交="贸 B 矿9 晶4")
        self.settle()
        self.sign("B", 交="贸 允 C")
        self.settle()
        self.assertEqual(self.s["contracts"]["BC"]["goods"], {"B": "晶4", "C": "矿9"})
