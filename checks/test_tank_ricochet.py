import unittest

from games.tank import ricochet


class RicochetTests(unittest.TestCase):
    def setUp(self):
        self.state = ricochet.create(8842, ["A", "B"], 80)
        self.state["walls"] = self.state["walls"][:4]

    def test_returning_shot(self):
        state, events = ricochet.step(self.state, {
            "A": dict(aim=180, move=180), "B": dict(aim=225, move=225)
        })
        self.assertEqual(state["winner"], "B")
        self.assertEqual(events[0]["seat"], events[0]["owner"])
        self.assertEqual(events[0]["bounces"], 1)
        self.assertTrue(self.state["tanks"]["A"]["alive"])

    def test_no_bounce_limit(self):
        state = self.state
        state["shells"] = [dict(id=0, owner="A", x=6, y=4, vx=4, vy=0, bounces=0)]
        for _ in range(45):
            state, _ = ricochet.step(state, {
                "A": dict(aim=0, move=90), "B": dict(aim=180, move=270)
            })
            state["shells"] = [b for b in state["shells"] if b["id"] == 0]
        self.assertGreaterEqual(state["shells"][0]["bounces"], 15)

    def test_simultaneous_hits(self):
        state, events = ricochet.step(self.state, {
            "A": dict(aim=180, move=180), "B": dict(aim=0, move=0)
        })
        self.assertEqual(len(events), 2)
        self.assertIsNone(state["winner"])
        self.assertEqual(state["result"], "平局")

    def test_four_players(self):
        state = ricochet.create(41, list("ABCD"), 80)
        state, _ = ricochet.step(state, {})
        self.assertEqual(len(state["motion"][0][2]), 4)
