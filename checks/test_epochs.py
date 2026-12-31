"""Long campaign progression, orders and archive boundaries. No model requests."""

from pathlib import Path
from unittest import TestCase
from unittest.mock import patch

from games.starorbit.ai import sovereign, admiralty
from games.starorbit.archive import Archive
from games.starorbit.simulation import (
    civilization,
    epochs,
    founding,
    sectors,
    technology,
    world,
)


def config(count=4, size=65, mode="eternal", shape="双旋臂"):
    return dict(
        models=dict.fromkeys(founding.roster(count), "local"),
        size=size,
        civilizations=True,
        mode=mode,
        shape=shape,
    )


class Epochs(TestCase):
    def test_sectors(self):
        for shape in sectors.SHAPES:
            s = world.start(31223, config(12, 257, shape=shape))
            stars = s["stars"]
            self.assertEqual(len(stars), 257)
            self.assertEqual(len({n["home"] for n in s["nations"].values()}), 12)
            self.assertEqual(sum(x.get("zone") == "虫洞" for x in stars), 12)
            seen, visit = {0}, [0]
            while visit:
                i = visit.pop()
                for j in stars[i]["links"]:
                    self.assertIn(i, stars[j]["links"])
                    if j not in seen:
                        seen.add(j)
                        visit.append(j)
            self.assertEqual(len(seen), 257)
        self.assertEqual(len(world.start(7, config(32, 1025))["stars"]), 1025)
        for bad in [
            config(32, 65),
            config(2, 1025),
            config(mode="bad"),
            config(shape="unknown"),
        ]:
            with self.assertRaises(ValueError):
                world.start(7, bad)

    def test_modes(self):
        for mode, end, gate in [
            ("civil", 120, 96),
            ("long", 360, 288),
            ("eternal", None, None),
            ("conquest", None, None),
        ]:
            s = world.start(2, config(mode=mode))
            self.assertEqual(s["deadline"], end)
            s["turn"] = (gate or 500) - 1
            self.assertFalse(world.array_unlocked(s))
            s["turn"] += 1
            self.assertEqual(world.array_unlocked(s), bool(gate))
            s["turn"] = end or 2000
            self.assertEqual(bool(civilization.finish(s)[1]), bool(end))
            for c in "BCD":
                s["nations"][c]["dead"] = True
            self.assertEqual(
                civilization.finish(s)[1], "" if mode == "eternal" else "军事统一"
            )

    def test_successor(self):
        s = world.start(17, config())
        s["turn"] = 60
        n = s["nations"]["B"]
        s["nations"]["A"]["agent"]["letters"] = {"B": {}, "C": {}}
        n["agent"]["letters"] = {"A": {}}
        n.update(dead=True, exile=12)
        s["ships"] = [f for f in s["ships"] if f["of"] != "B"]
        star = s["stars"][n["home"]]
        star.update(owner="", enclave="原始文明", culture="B")
        epochs.succession(s)
        self.assertFalse(n["dead"])
        self.assertNotIn("letters", n["agent"])
        self.assertEqual(n["governmentSince"], 60)
        self.assertEqual(s["nations"]["A"]["agent"]["letters"], {"C": {}})
        self.assertEqual(len(world.fleet(s, "B")), 5)
        self.assertEqual(sovereign.cause(s, "B"), "新政权")
        self.assertTrue(sovereign.brief(s, "B", "新政权"))

    def test_project(self):
        s = world.start(13, config())
        n = s["nations"]["A"]
        s["turn"] = 5
        sovereign.apply(
            s,
            "A",
            '{"策":"科研","研":"焚天神兵","军略":"末日威慑","编队":"黑潮 林海"}',
            "复盘",
            [],
        )
        sovereign.apply(s, "A", '{"策":"科研","研":"工业"}', "复盘", [])
        a = n["agent"]
        self.assertEqual(a["project"], "焚天神兵")
        self.assertEqual(a["strategy"]["admiral"], "林海")
        self.assertIn("焚天神兵", admiralty.options(s, "A"))
        n["bank"][2] = 5000
        for _ in range(22):
            s["turn"] += 1
            technology.advance(s, "A", 100)
        self.assertEqual(a["commission"]["hull"], "焚天神兵")
        self.assertNotIn("project", a)
        for _ in range(60):
            s["turn"] += 1
            technology.advance(s, "A", 100)
            epochs.develop(s, "A", [0] * 3)
        self.assertGreater(n["research"]["cycles"], 6)
        self.assertEqual(n["research"]["wonders"], list(epochs.WONDERS))
        self.assertEqual(n["research"]["era"], "无限研究")

    def test_commission_at_peacetime_strength(self):
        s = world.start(13, config())
        n = s["nations"]["A"]
        n["bank"] = [800, 800, 300]
        n["economy"].update(alloy=200, rare=100)
        s["turn"] = 5
        sovereign.apply(
            s, "A", '{"策":"科研","军略":"蜂群战争","舰":"护卫舰"}', "复盘", []
        )
        self.assertEqual(technology.doctrine_choice(n), "乙")
        n["agent"]["fork"] = "甲"
        self.assertEqual(technology.doctrine_choice(n), "甲")
        n["research"]["perks"].append("泰坦工程")
        from games.starorbit.simulation import campaign

        cap = campaign.navy(s, "A")
        for _ in range(cap["supported"] - cap["ships"]):
            world.new_ship(s, "A", n["home"], "标准", world.BASE)

        def ordered():
            commands = []
            sovereign.execute(s, "A", commands)
            return [x.split()[-1] for x in commands if x.startswith("船 ")]

        self.assertEqual(ordered(), ["泰坦"])
        s["ruleset"] = 30
        self.assertFalse(ordered())
        s["ruleset"] = 31
        n["bank"][1] = 8
        self.assertFalse(ordered())
        n["bank"][1] = 800
        world.new_ship(s, "A", n["home"], "泰坦", world.BASE)
        self.assertFalse(ordered())

    def test_escort(self):
        s = world.start(17, config())
        i = s["nations"]["A"]["home"]
        j = s["stars"][i]["links"][0]
        ships = world.fleet(s, "A", i)
        flag = ships[-1]
        flag["name"] = "天启"
        admiralty.organize(s, "A", ships)
        self.assertEqual(admiralty.dispatch(s, "A", ships, i, j, 2, "集火"), (None, 0))
        line, num = admiralty.dispatch(s, "A", ships, i, j, 4, "集火")
        self.assertEqual(num, 4)
        self.assertEqual(line.split()[4].split(",")[0], str(flag["id"]))
        flag["hp"] = 1
        self.assertEqual(admiralty.dispatch(s, "A", ships, i, j, 4, "集火"), (None, 0))

    def test_fork_and_seal(self):
        with patch(
            "games.starorbit.archive.database_path", return_value=Path(":memory:")
        ):
            db = Archive()
        self.addCleanup(db.db.close)
        parent = db.create(7, config())
        s, trace = sovereign.simulate(db.frame(parent, 0)["state"])
        db.save(parent, s, trace, 0)
        child = db.branch(parent, 1)
        self.assertEqual(db.frame(child, 1)["state"], db.frame(parent, 1)["state"])
        self.assertFalse(db.frame(child, 1)["trace"])
        self.assertFalse(db.calls(child))
        self.assertFalse(db.db.execute("SELECT 1 FROM pending_traces").fetchone())
        self.assertEqual(len(db.timeline(child)), 2)
        db.conclude(child, 1)
        self.assertIsNone(db.frame(parent, 1)["state"]["result"])
        self.assertEqual(db.frame(child, 1)["state"]["result"]["reason"], "手动封存")
