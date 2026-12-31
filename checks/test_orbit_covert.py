"""No inference. Paired formal operations, visibility and military evidence."""

from copy import deepcopy
from unittest import TestCase

from checks.test_civilizations import contact, fresh
from games.starorbit.simulation import covert, engine, orders


class CovertActions(TestCase):
    def setUp(self):
        s = self.s = fresh()
        s["ruleset"] = 37
        s["turn"] = 10
        s["events"] = []
        contact(s)
        self.n = s["nations"]
        self.at = self.n["C"]["home"]
        for seat in "AB":
            self.observe(seat, "C")
        self.n["B"]["known"].clear()

    def observe(self, seat, owner, *, strength=0, source=""):
        self.n[seat]["known"][str(self.n[owner]["home"])] = {
            "turn": self.s["turn"],
            "owner": owner,
            "ships": {owner: strength},
            "source": source,
            "capital": True,
        }

    def act(self, c, d, action, commands=None):
        self.assertTrue(covert.order(self.s, c, d, action))
        seq = {c: [] for c in self.n}
        seq.update(commands or {})
        self.s["events"] = []
        covert.prepare(self.s, seq)
        self.s["turn"] += 1
        return seq

    def tags(self, seat):
        return [
            e["tag"]
            for e in self.s["events"]
            if e["kind"] == "politics" and engine.visible(self.s, seat, e)
        ]

    def invite(self):
        self.assertFalse(any(self.act("A", "B", "密攻C").values()))
        self.assertEqual(covert.partner(self.s, "B"), "A")
        self.assertIn("密攻C", covert.inbox(self.s, "B"))
        self.assertFalse(covert.inbox(self.s, "C"))
        self.assertEqual(self.tags("A"), ["plot"])
        self.assertEqual(self.tags("B"), ["plot_invite"])
        self.assertFalse(self.tags("C"))
        self.observe("A", "C")
        self.observe("B", "C")

    def test_signed_plot_routes_and_requires_both_actual_shooters(self):
        self.invite()
        self.assertIsNone(covert.objective(self.s, "A", set()))
        seq = self.act("B", "A", "应攻C")
        self.assertEqual(seq, {"A": ["战 C"], "B": ["战 C"], "C": [], "D": []})
        orders.diplomacy(self.s, seq, {})
        self.assertEqual(set(self.s["wars"]), {"AC", "BC"})
        for seat in "AB":
            self.observe(seat, "C")
            self.assertEqual(covert.objective(self.s, seat, set()), self.at)
            self.assertIsNone(covert.objective(self.s, seat, {"C"}))
        action = {
            "tracks": [{"id": i, "of": army} for i, army in enumerate("DABC")],
            "shots": [[1, 1, 1, 3, 2], [2, 2, 2, 1, 1]],
        }
        fight = {
            "kind": "battle",
            "private": "ABC",
            "forces": {"A": 1, "B": 1, "C": 1},
            "action": action,
        }
        self.s["events"] = [fight]
        covert.resolve(self.s)
        self.assertNotIn("plot_strike", self.tags("A"))
        self.s["turn"] += 1
        action["shots"] = [[1, 1, 2, 3, 1]]
        covert.resolve(self.s)
        self.assertEqual(self.tags("B"), ["plot_strike"])
        self.assertEqual(self.tags("C"), [])
        self.assertFalse(self.s["age"]["offensives"])

    def test_cannot_accept_unsighted_or_unseen_invitation(self):
        self.assertTrue(covert.order(self.s, "A", "B", "密攻C"))
        self.observe("B", "C")
        self.assertFalse(covert.order(self.s, "B", "A", "应攻C"))
        self.n["B"]["first_contacts"].pop("C")
        covert.prepare(self.s, {seat: [] for seat in self.n})
        self.assertEqual(covert.inbox(self.s, "B"), "")
        self.assertNotIn("plot_invite", self.tags("B"))

    def test_signed_trade_or_peace_prevents_declaration(self):
        self.invite()
        self.s["age"]["ratified"] = [{"A": "矿8", "C": "晶3"}]
        commands = self.act("B", "A", "应攻C")
        self.assertFalse(any(commands.values()))
        self.assertEqual(self.tags("A"), ["plot_cancel"])
        self.assertFalse(self.tags("C"))

    def test_partner_truce_and_rejection(self):
        self.invite()
        self.s["truces"]["BC"] = {"until": 19}
        self.assertEqual(covert.options(self.s, "B", "A"), ["拒攻C"])
        self.assertFalse(covert.order(self.s, "B", "A", "应攻C"))
        self.assertFalse(any(self.act("B", "A", "拒攻C").values()))
        self.assertEqual(self.tags("A"), ["plot_reject"])
        self.assertIsNone(covert.partner(self.s, "B"))

    def test_rumor_only_affects_trust_until_independent_verification(self):
        self.s["wars"] = ["AC"]
        self.assertFalse(any(self.act("A", "B", "离间C").values()))
        self.observe("B", "C", source="A")
        covert.resolve(self.s)
        self.assertEqual(self.tags("A"), ["smear"])
        self.assertEqual(self.tags("B"), ["believed"])
        self.assertFalse(self.tags("C"))
        self.assertIn("未核", covert.inbox(self.s, "B"))
        self.assertFalse(covert.inbox(self.s, "C"))
        self.assertEqual(self.s["wars"], ["AC"])
        relation = self.n["B"]["agent"]["relations"]["C"]
        self.assertLess(relation["trust"], 0)
        self.s["turn"] += 1
        self.observe("B", "C")
        covert.resolve(self.s)
        self.assertEqual(relation["trust"], 0)
        self.assertIn("exposed", self.tags("B"))
        self.assertFalse(self.tags("C"))
        self.assertFalse(covert.inbox(self.s, "B"))

    def test_bluff_expires_or_is_exposed_by_recon(self):
        self.act("A", "B", "虚报")
        covert.resolve(self.s)
        self.assertIn("bluff", self.tags("A"))
        self.assertNotIn("bluff", self.tags("B"))
        self.assertGreater(covert.deterrent(self.s, "B", "A"), 0)
        self.assertEqual(covert.deterrent(self.s, "D", "A"), 0)
        self.s["turn"] += covert.WINDOW
        covert.resolve(self.s)
        self.assertEqual(covert.deterrent(self.s, "B", "A"), 0)
        self.act("A", "B", "虚报")
        self.observe("B", "A")
        covert.resolve(self.s)
        self.assertIn("exposed", self.tags("B"))
        self.assertEqual(covert.deterrent(self.s, "B", "A"), 0)

    def test_invitation_lapses_or_wartime_stops_collaboration(self):
        self.invite()
        before = deepcopy(self.s)
        self.s["turn"] += covert.WINDOW
        covert.resolve(self.s)
        self.assertIsNone(covert.partner(self.s, "B"))
        self.assertIn("plot_cancel", self.tags("A"))
        self.s = before
        self.s["wars"] = ["AB"]
        self.assertEqual(covert.options(self.s, "B", "A"), ["拒攻C"])
        covert.resolve(self.s)
        self.assertFalse(self.s["age"]["plots"])

    def test_stale_or_expired_reports_cannot_be_retroactively_disproved(self):
        self.observe("B", "A")
        self.act("A", "B", "虚报")
        covert.resolve(self.s)
        self.assertIn("believed", self.tags("B"))
        self.s["turn"] += covert.WINDOW
        self.observe("B", "A")
        covert.resolve(self.s)
        self.assertNotIn("exposed", self.tags("B"))

    def test_succession_voids_secrets_without_crediting_the_new_government(self):
        self.s["wars"] = ["AC"]
        self.act("A", "B", "离间C")
        covert.resolve(self.s)
        age = self.s["age"]
        age["plots"] = {"A": {"to": "B", "until": 20, "target": "C"}}
        age["offensives"] = {"AB": {"target": "C", "until": 20, "engaged": ["B"]}}
        for seat in "ABC":
            s = deepcopy(self.s)
            for n in s["nations"].values():
                n["agent"]["relations"].pop(seat, None)
            s["nations"][seat]["agent"]["relations"] = {}
            s["events"] = [{"kind": "council", "c": seat, "birth": "复国"}]
            covert.resolve(s)
            self.assertFalse(
                any(s["age"][k] for k in ("plots", "offensives", "rumors"))
            )
            rel = s["nations"]["B"]["agent"]["relations"].get("C")
            if seat == "A":
                self.assertEqual(rel["trust"], 0)
            else:
                self.assertIsNone(rel)
            self.assertEqual(len(s["events"]), 1)

    def test_new_truce_takes_priority_over_pending_plot(self):
        self.invite()
        commands = self.act("B", "A", "应攻C", {"A": ["和 C"], "C": ["和 A"]})
        self.assertEqual(commands["A"], ["和 C"])
        self.assertFalse(commands["B"])
        self.assertEqual(self.tags("A"), ["plot_cancel"])

    def test_private_options_and_legacy_silence(self):
        s = self.s
        base = covert.options(s, "A", "B")
        self.n["B"]["first_contacts"] = {}
        self.n["B"]["known"] = {}
        self.n["B"]["bank"] = [0, 0, 0]
        s["pacts"]["BC"] = "密"
        self.assertEqual(base, covert.options(s, "A", "B"))
        self.assertFalse(covert.order(s, "A", "B", "密攻C 战D"))
        s["ruleset"] = 36
        old = deepcopy(s)
        self.assertFalse(covert.options(s, "A", "B"))
        self.assertFalse(covert.order(s, "A", "B", "虚报"))
        covert.prepare(s, {seat: [] for seat in self.n})
        covert.resolve(s)
        self.assertEqual(s, old)
