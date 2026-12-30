"""Programming SDK contracts using the same isolated JS process as a live game."""
import importlib.util
import json
import math
import sys
import unittest

from games.tank import physics as p, program, ricochet


@unittest.skipUnless(sys.platform == "darwin" and importlib.util.find_spec("quickjs")
                     and importlib.util.find_spec("numpy"), "Needs tank sandbox")
class StrategyTools(unittest.TestCase):
    def setUp(self):
        self.state = ricochet.create(12, list("AB"), 80)
        self.state["walls"] = self.state["walls"][:4]

    def execute(self, view, body):
        return program.execute("function decide(g){" + body +
                               ";return {move:-1,aim:0,fire:false}}", view)

    def test_duel_reuses_process_but_only_memory_survives(self):
        sandbox = program.DuelSeat()
        self.addCleanup(sandbox.close)
        view = program.check_sandbox()(self.state, "A")
        code = """function decide(g) {
            if (globalThis.stale || Array.prototype.stale) throw Error();
            globalThis.stale = Array.prototype.stale = true;
            g.memory.n = (g.memory.n || 0) + 1;
            return {move:-1, aim:g.memory.n, fire:false};
        }"""
        self.assertEqual(program.execute(code, view, sandbox=sandbox)["aim"], 1)
        first = sandbox.process
        self.assertEqual(program.execute(code, view, sandbox=sandbox)["aim"], 2)
        self.assertIs(sandbox.process, first)
        with self.assertRaisesRegex(program.ScriptError, "策略执行超时"):
            program.execute("function decide(){while(true){}}", view, sandbox=sandbox)
        self.assertIsNotNone(first.poll())
        self.assertEqual(program.execute(code, view, sandbox=sandbox)["aim"], 3)
        with self.assertRaises(program.ScriptError) as error:
            program.execute("function decide(g){g.mobility(360)}", view, sandbox=sandbox)
        self.assertIn("move=360", error.exception.diagnostic)

    def test_batched_driving_matches_all_ticks_at_walls_and_near_cars(self):
        from games.tank import program_view
        state = ricochet.create(12345, "AB", 80)
        blocked = p.arena_obstacles(state).tank_blocked
        for start, enemy in [((.23,.23), (6,3)), ((1.5,1.5), (2,1.5)), ((5.5,4.5), (9,6))]:
            others = [dict(x=enemy[0], y=enemy[1], alive=True)]
            paths = program_view._paths(start, blocked, others)
            for i, angle in enumerate((None, *range(360))):
                expected = p.path(start, angle, blocked, others)[1:]
                self.assertTrue((paths[i] == expected).all(), (start, angle))

    def test_sdk_reports_only_the_argument_and_user_callsite(self):
        view = program.check_sandbox()(self.state, "A")
        for call, expected in (
            ("g.mobility(360)", "g.mobility 的 move=360"),
            ("g.mobility(g.moves[0])", "g.mobility 的 move=object"),
            ("g.selfHit(0,g.targets[0].x+1)", "g.selfHit 的 aim=NaN"),
            ("g.selfHit(0,'private')", "g.selfHit 的 aim=string"),
            ("g.selfHit(-2,0)", "g.selfHit 的 move=-2"),
            ("g.selfHit(-1,2.5)", "g.selfHit 的 aim=noninteger"),
            ("g.shotMobility(-1,360)", "g.shotMobility 的 aim=360"),
            ("answer.move", "answer is not defined"),
        ):
            with self.subTest(call=call), self.assertRaises(program.ScriptError) as caught:
                self.execute(view, "\nfunction helper(){\n" + call + "\n}\nhelper()")
            error = caught.exception
            self.assertIn(expected, error.diagnostic)
            self.assertIn("第 3 行", error.diagnostic)
            self.assertNotIn("private", error.diagnostic)
            self.assertNotIn(expected, str(error))
        self.execute(view, "for (const m of g.moves) {g.mobility(m.move);g.selfHit(m.move,359)}")

    def test_shot_mobility_crosses_turn_boundary_at_launch_speed(self):
        state = self.state
        state.update(turn=9, shell_speed=2.6)
        # The first bounce is late enough for the shooter to survive this turn.
        state["tanks"]["A"].update(x=1.54)
        idle = dict(move=None, aim=0, fire=False)
        for speed, limit in [(2.6, 1), (2.0, 10), (2.6, 0), (4.6, 10)]:
            state.update(shell_speed=speed, max_bounces=limit)
            view = program.check_sandbox()(state, "A")
            result = program.execute("""function decide(g) {
                g.moves.reverse();
                return {move:-1,aim:g.shotMobility(-1,180),fire:g.selfHit(-1,180)};
            }""", view)
            after, _ = ricochet.step(state, {"A": dict(idle, aim=180, fire=True), "B":idle})
            safe = 0
            if not after["result"]:
                for move in [None,*range(0,360,45)]:
                    end, _ = ricochet.step(after, {"A":dict(idle,move=move),"B":idle})
                    safe += int(end["tanks"]["A"]["alive"])
            self.assertEqual(result["aim"], safe)
            if speed == 2.6 and limit == 1:
                self.assertFalse(result["fire"])
                self.assertEqual(safe, 0)

    def test_lazy_mobility_matches_function_even_after_reordering(self):
        self.state["shells"] = [dict(id=1, owner="B", x=5.5, y=1.5, vx=-2.6, vy=0, bounces=0)]
        view = program.check_sandbox()(self.state, "A")
        for checking in (True, False):
            order = program.execute("""function decide(g) {
                g.moves.reverse();
                for (const m of g.moves) {
                    if (m.mobility !== g.mobility(m.move)) throw Error();
                }
                const best = g.best(g.moves, m => m.mobility + m.travel);
                return {move:best.move, aim:0, fire:false};
            }""", view, checking=checking)
            self.assertIsNotNone(order["move"])
        with self.assertRaises(program.ScriptError):
            self.execute(view, "g.moves[0].mobility = 42")

    def test_submission_catches_silent_invalid_scores_and_bad_fields(self):
        view = program.check_sandbox()(self.state, "A")
        for line, expected in (
            ("g.moves[0].travle * 5", "move 没有字段 travle"),
            ("g.targets[0].x", "target 没有字段 x"),
            ("g.shots[1].leadHits", "shot 没有字段 leadHits"),
            ("g.me.distance", "tank 没有字段 distance"),
            ("g.best(g.moves, m => 0/0)", "NaN"),
        ):
            code = "function decide(g) {\n" + line + ";\nreturn {move:-1,aim:0,fire:false}}"
            with self.subTest(line=line), self.assertRaises(program.ScriptError) as caught:
                program.execute(code, view, checking=True)
            self.assertIn(expected, caught.exception.diagnostic)
            self.assertIn("第 2 行", caught.exception.diagnostic)
            self.assertNotIn(expected, str(caught.exception))
            # Old frozen programs still use the normal execution path.
            self.assertFalse(program.execute(code, view)["fire"])
        code = """function decide(g) {
            g.memory.foo = (g.memory.foo ?? 0) + 1;
            g.best(g.moves, m => m.oldHit ? -Infinity : 1);
            return {move:-1,aim:0,fire:false};
        }"""
        self.assertFalse(program.execute(code, view, checking=True)["fire"])
        self.assertEqual(view["memory"]["foo"], 1)

    def test_batched_rays_match_exact_engine_edges_corners_and_expiry(self):
        import numpy as np
        from games.tank import program_view

        blocked = p.obstacles([[0,0,4,0],[0,0,0,4],[4,0,4,4],[0,4,4,4],[2,1,2,3]], p.SHELL_R)
        for x, y, speed, limit in [(1.5,1.5,2.6,1),(2-p.SHELL_R,1.7,4.6,10)]:
            batch = program_view._rays(x,y,speed,blocked,limit)
            for a in range(360):
                vx, vy = p.vector(a,speed)
                shell = dict(x=x, y=y, vx=vx, vy=vy, bounces=0)
                points = p.track(shell,blocked,320,limit)[1:]
                points += [(1e6,1e6,-1)]*(320-len(points))
                self.assertTrue(np.array_equal(batch[a],points), a)

    def test_four_turn_hit_and_ray_agree_with_physics(self):
        st = self.state
        st["tanks"]["B"].update(x=10.5, y=1.5)
        v = program.check_sandbox()(st, "A")
        shot = v["targets"][0]["shots"][0]
        self.assertGreater(shot["hit"], 160)
        self.assertEqual(shot["leadHit"], shot["hit"])
        self.assertEqual(shot["bounces"], 0)
        self.assertEqual(shot["wall"], 0)
        angle = 131
        self.execute(v, """let ray = g.raycast(g.me,131);
          g.memory.points=[0,49,139,229,319,479].map(i=>ray[i])""")
        vx, vy = p.vector(angle, v["speed"])
        path = p.track(dict(x=1.5,y=1.5,vx=vx,vy=vy,bounces=0), p.arena_obstacles(st).shell_blocked, 480, 10)
        for point in v["memory"]["points"]:
            x, y, n = path[point["tick"]]
            self.assertAlmostEqual(x, point["x"])
            self.assertAlmostEqual(y, point["y"])
            self.assertEqual(point["bounces"], n)

    def test_navigation_wall_clearance_and_no_path(self):
        for h in [5, 8]:
            self.state["walls"].append([4, 0, 4, h])
            v = program.check_sandbox()(self.state, "A")
            self.execute(v, """const target={x:8.5,y:1.5};
                let path = g.findPath(g.me,target);
                g.memory={path, len:g.pathDistance(g.me,target), wall:g.wallDistance(g.me,0),
                    clear:g.lineOfSight(g.me,target)}""")
            m = v["memory"]
            self.assertFalse(m["clear"])
            self.assertEqual(m["wall"], 2.5)
            if h == 8:
                self.assertEqual(m["path"], [])
                self.assertIsNone(m["len"])  # JSON serialization of Infinity
                continue
            self.assertGreater(m["len"], 7)
            pos = (1.5, 1.5)
            length = 0
            blocked = p.arena_obstacles(self.state).tank_blocked
            for pt in m["path"]:
                end = pt["x"], pt["y"]
                for i in range(101):
                    self.assertFalse(blocked(*(a+(b-a)*i/100 for a,b in zip(pos,end))))
                length += math.dist(pos, end)
                pos = end
            self.assertAlmostEqual(length, m["len"])
            self.assertEqual(pos, (8.5, 1.5))

    def test_future_shell_samples_match_synchronous_paths(self):
        st = self.state
        bullet = dict(id=1, owner="B", x=5.5, y=1.5, vx=-2.6, vy=0, bounces=0)
        st["shells"] = [bullet]
        v = program.check_sandbox()(st,"A")
        self.execute(v, "g.moves.reverse();g.memory.n=g.mobility(-1)")
        arena = p.arena_obstacles(st)
        points = p.track(bullet, arena.shell_blocked, 160, 10)
        count = 0
        for angle in [None, *range(0,360,45)]:
            path = p.path((1.5,1.5),angle,arena.tank_blocked,[st["tanks"]["B"]])
            count += all(math.dist(path[t],points[t+80][:2]) >= p.HIT_R for t in range(1,81))
        self.assertTrue(0 < count < 9)
        self.assertEqual(v["memory"]["n"], count)

    def test_memory_private_bounded_and_stable_random(self):
        a, b = (program.check_sandbox()(self.state, s) for s in "AB")
        body = "g.memory.n=(g.memory.n||0)+1;g.memory.seed=Math.random()"
        order = self.execute(a, body)
        self.assertNotIn("memory", order)
        first = a["memory"]["seed"]
        self.execute(a, body)
        self.assertEqual(a["memory"], dict(n=2, seed=first))
        self.execute(b, body)
        self.assertEqual(b["memory"]["n"], 1)
        self.assertNotEqual(b["memory"]["seed"], first)
        for bad in ["g.memory=[]", "g.memory.huge='坦'.repeat(700)", "g.memory.loop=g.memory"]:
            with self.assertRaises(program.ScriptError):
                self.execute(a,bad)
        self.assertEqual(json.loads(json.dumps(a["memory"])), dict(n=2,seed=first))
