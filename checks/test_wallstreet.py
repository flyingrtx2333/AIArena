"""No live providers. Exercise dynamic stocks, sequential news, market clearing, visibility and offline agents."""
import json
import unittest
from unittest.mock import patch

from aiarena.registry import PRACTICE_POST
from games.wallstreet import ai, catalog, engine


def wave(state, stock=None, **changes):
    code = stock or next(iter(state["stocks"]))
    base = {"stock": code} if state["phase"] == "news" else {"stock": code, "qty": 0}
    return engine.step(state, {s: base | changes.get(s, {}) for s in engine.acting(state)})


def news_round(state, stock=None, **changes):
    events = []
    while state["phase"] == "news" and not state["result"]:
        acting = engine.acting(state)
        assert len(acting) == 1
        state, ev = wave(state, stock=stock, **changes)
        events.extend(ev)
    return state, events


class Trading(unittest.TestCase):
    def test_model_room_only(self):
        self.assertNotIn("/api/games/wallstreet/practice", PRACTICE_POST)

    def test_opening(self):
        st = engine.view(engine.create(1), "A")
        self.assertEqual(len(st["stocks"]), engine.STOCK_COUNT)
        self.assertEqual(st["mine"]["cash"], 100000)
        self.assertEqual(len(st["players"]), 7)
        self.assertEqual(st["speaker"], "A")
        self.assertEqual(len(st["order"]), 7)
        self.assertFalse({"seed", "insiders", "report", "used_reports"} & st.keys())

    def test_sequential_speaking_rotates_and_exposes_prior_public_claims(self):
        st = engine.create(19)
        self.assertEqual(engine.acting(st), ["A"])
        st, _ = wave(st, A=dict(side="bull", public="第一席先看多", to="C", dm="仅丙席私信"))
        self.assertEqual(st["phase"], "news")
        self.assertEqual(engine.acting(st), ["B"])
        b_view = engine.view(st, "B")
        self.assertIn("第一席先看多", str(b_view))
        self.assertNotIn("仅丙席私信", str(b_view))
        self.assertIn("仅丙席私信", str(engine.view(st, "C")))
        with self.assertRaises(ValueError):
            engine.action(engine.view(st, "C"), "C", dict(stock=next(iter(st["stocks"])), side="bull", public="抢话"))
        st, _ = news_round(st)
        self.assertEqual(st["phase"], "trade")
        self.assertEqual(len(engine.acting(st)), 7)
        day2, _ = wave(st)
        self.assertEqual(day2["day"], 2)
        self.assertEqual(engine.acting(day2), ["B"])

    def test_dynamic_stocks_vary_by_seed_and_sectors_are_unique(self):
        seen_sets = set()
        for seed in range(1, 15):
            raw = engine.create(seed)
            stocks = raw["stocks"]
            self.assertEqual(len(stocks), engine.STOCK_COUNT)
            sectors = [s["sector_key"] for s in stocks.values()]
            self.assertEqual(len(sectors), len(set(sectors)))
            for s in stocks.values():
                self.assertIn(s["sector_key"], catalog.SECTORS)
                self.assertTrue(s["name"] and s["sector"] and s["profile"])
                self.assertGreater(s["vol"], 0)
                self.assertGreater(s["depth"], 0)
                self.assertEqual(len(s["impact"]), 2)
                self.assertLess(s["impact"][0], s["impact"][1])
            seen_sets.add(frozenset(stocks))
        self.assertGreater(len(seen_sets), 3)

        # Official announcements should not repeat across a 12-day game.
        raw = engine.create(7)
        texts = [raw["report"]["text"]]
        for _ in range(engine.DAYS - 1):
            raw, _ = news_round(raw)
            raw, _ = wave(raw)
            texts.append(raw["report"]["text"])
        self.assertEqual(len(texts), len(set(texts)))

    def test_depth_affects_auction_impact(self):
        low = {"price": 100, "depth": 2.4}
        high = {"price": 100, "depth": 5.4}
        self.assertGreater(abs(engine._shock(low, 600)), abs(engine._shock(high, 600)))
        self.assertGreater(abs(engine._shock(low, -600)), abs(engine._shock(high, -600)))

    def test_variable_seats_and_stock_count(self):
        for n in range(engine.MIN_SEATS, engine.MAX_SEATS + 1):
            st = engine.create(10 + n, seats=engine.SEATS[:n], stock_count=3 + (n % 3))
            self.assertEqual(st["seats"], list(engine.SEATS[:n]))
            self.assertEqual(len(st["stocks"]), 3 + (n % 3))
            speaker = engine.acting(st)[0]
            nxt, _ = engine.step(st, {speaker: ai.local(engine.view(st, speaker), speaker)})
            self.assertEqual(nxt["phase"], "news")
            self.assertEqual(engine.acting(nxt), [st["seats"][1]])
        with self.assertRaises(ValueError):
            engine.create(1, seats=engine.SEATS[:3])
        with self.assertRaises(ValueError):
            engine.create(1, seats=("A", "B", "D", "E"))

    def test_private_tip_and_dm_survive_only_in_participant_views(self):
        st = engine.create(12)
        informed = [s for s in st["seats"] if engine.view(st, s)["mine"]["tip"]]
        self.assertEqual(len(informed), 2)
        self.assertTrue(all(engine.view(st, s)["mine"]["tip"] == st["report"] for s in informed))
        trade, events = news_round(st, C=dict(side="bull", public="公开做多", to="G", dm="暗中做空"))
        self.assertNotIn("暗中做空", str(events))
        self.assertNotIn("暗中做空", str(engine.view(trade)))
        for seat in trade["seats"]:
            visible = engine.view(trade, seat)
            self.assertIn("公开做多", str(visible))
            self.assertNotIn("positions", visible["players"]["A"])
            self.assertEqual("暗中做空" in str(ai.messages(visible, seat)), seat in ("C", "G"))
        after, _ = wave(trade, C=dict(qty=-20))
        self.assertEqual(next(r["text"] for r in after["log"] if r["kind"] == "official"), st["report"]["text"])
        market_rows = [r for r in after["log"] if r["kind"] == "market"]
        self.assertTrue(market_rows)
        for row in market_rows:
            self.assertTrue({"open", "auction", "close", "net", "auction_pct", "total_pct"} <= row.keys())
        self.assertNotIn("reversals", engine.view(after, "A"))
        self.assertNotIn("report", engine.view(after))
        self.assertNotIn("insiders", engine.view(after))
        god_view = engine.view(after, god=True)
        self.assertEqual(len(god_view["insiders"]), 2)
        self.assertIn("report", god_view)
        self.assertIn("暗中做空", str(god_view["log"]))
        self.assertIn("fill", str(god_view["log"]))
        self.assertEqual(god_view["reversals"][0]["seat"], "C")
        self.assertEqual(after["reversals"][0]["seat"], "C")
        self.assertNotIn("fill", str(engine.view(after, "G")["log"]))

    def test_news_affects_decisions_but_cannot_directly_set_price(self):
        st = engine.create(30)
        up, _ = news_round(st, A=dict(side="bull", public="即将大涨", to="F", dm="一起做多"))
        down, _ = news_round(st, A=dict(side="bear", public="即将大跌", to="F", dm="一起做空"))
        self.assertEqual(wave(up)[0]["stocks"], wave(down)[0]["stocks"])

        def decisions(state):
            return [ai.local(engine.view(state, s), s) for s in state["seats"][1:]]

        self.assertNotEqual(decisions(up), decisions(down))

    def test_auction_limits_short_and_cover(self):
        st, _ = news_round(engine.create(1))
        own = engine.view(st, "A")
        code = next(iter(st["stocks"]))
        price = st["stocks"][code]["price"]
        max_qty = round(2 * engine.CAPITAL * 100) // round(price * 100)
        self.assertEqual(own["mine"]["limits"][code], {"buy": max_qty, "sell": max_qty})
        for val in (True, -(max_qty + 1), max_qty + 1, 10.5, None, "10"):
            with self.assertRaises(ValueError):
                engine.action(own, "A", dict(stock=code, qty=val))
        with self.assertRaises(ValueError):
            engine.action(own, "A", dict(stock="UNKNOWN", qty=1))
        short, _ = wave(st, stock=code, A=dict(qty=-100), B=dict(qty=100))
        self.assertEqual(short["players"]["A"]["cash"], engine.CAPITAL + 100 * price)
        self.assertEqual(short["players"]["B"]["cash"], engine.CAPITAL - 100 * price)
        self.assertEqual(short["players"]["A"]["change"], -short["players"]["B"]["change"])
        self.assertEqual(short["stocks"][code]["bars"][-1]["auction"], price)
        flat, _ = wave(news_round(short, stock=code)[0], stock=code, A=dict(qty=100))
        p = flat["players"]["A"]
        self.assertEqual(p["positions"][code], 0)
        self.assertEqual(p["cash"], p["equity"])
        bought, _ = wave(st, stock=code, A=dict(qty=500), B=dict(qty=-100))
        fills = [r["price"] for r in bought["log"] if r["kind"] == "fill"]
        self.assertGreater(fills[0], price)
        self.assertEqual(fills[0], fills[1])
        self.assertEqual(st["turn"], len(st["seats"]))

    def test_margin_chain_and_elimination(self):
        st = engine.create(2)
        code = next(iter(st["stocks"]))
        price = st["stocks"][code]["price"]
        pos_val = 1000 * price
        zeros = dict.fromkeys(st["stocks"], 0)
        # A is below 25% maintenance (19% equity). Its forced sale pushes B (26% equity) under maintenance.
        st["players"]["A"].update(cash=round(0.19 * pos_val - pos_val, 2), positions=zeros | {code: 1000})
        st["players"]["B"].update(cash=round(0.26 * pos_val - pos_val, 2), positions=zeros | {code: 1000})
        st["players"]["C"].update(cash=-1)
        paths = {k: [s["price"]] for k, s in st["stocks"].items()}
        engine._liquidate(st, paths)
        self.assertEqual(len(paths[code]), 3)
        self.assertLess(paths[code][-1], paths[code][1])
        self.assertAlmostEqual(st["players"]["A"]["equity"], round(0.19 * pos_val, 2), places=2)
        self.assertNotIn("C", engine.acting(st))
        self.assertTrue(all(not any(p["positions"].values()) for p in st["players"].values()))

    def test_mocked_model_keeps_only_usage_and_action(self):
        raw = engine.create(3)
        # Move turn queue to seat D
        while engine.acting(raw) != ["D"]:
            raw, _ = wave(raw)
        st = engine.view(raw, "D")
        code = next(iter(st["stocks"]))
        payload = dict(stock=code, side="bull", public="消息来了", to="B", dm="有人接盘吗")
        usage = dict(prompt_tokens=201, completion_tokens=46, prompt_tokens_details=dict(cached_tokens=55))
        with patch.object(ai.connections, "game_settings", return_value={"budget": 100}), \
                patch.object(ai.connections, "token_for", return_value=""), \
                patch.object(ai.connections, "chat", return_value=(json.dumps(payload), usage)) as chat:
            row = ai.decide(st, "D", "fixture|mock")
            self.assertEqual(chat.call_count, 1)
            self.assertTrue(chat.call_args.kwargs["single_attempt"])
            self.assertEqual(row["action"], payload)
            self.assertEqual((row["input_tokens"], row["output_tokens"], row["cached_tokens"]), (201, 46, 55))
            self.assertEqual(row["response"] + row["thought"] + row["failed"], "")
            chat.return_value = ("invalid", usage)
            failed = ai.decide(st, "D", "fixture|mock")
            self.assertTrue(failed["failed"])
            self.assertEqual(failed["output_tokens"], 46)

    def test_complete_day_and_reveal(self):
        st = engine.create(5)
        for day in range(1, engine.DAYS + 1):
            self.assertEqual(st["day"], day)
            st, _ = news_round(st, A=dict(public="利空", side="bear", to="B", dm="留到最后"))
            st, _ = wave(st, A=dict(qty=1))
        self.assertEqual(st["phase"], "end")
        self.assertEqual(len(engine.view(st)["reversals"]), engine.DAYS)
        self.assertNotIn("留到最后", str(engine.view(st)))
        self.assertEqual(engine.acting(st), [])
        with self.assertRaises(ValueError):
            wave(st)
