"""No live providers. Exercise market clearing, visibility, offline agents and practice."""
import json
import unittest
from unittest.mock import patch

from aiarena.models import model_names
from games.wallstreet import ai, engine, practice


def wave(state, **changes):
    base = {"stock": "NVA"} if state["phase"] == "news" else {"stock": "NVA", "qty": 0}
    return engine.step(state, {s: base | changes.get(s, {}) for s in engine.acting(state)})


class Trading(unittest.TestCase):
    def test_opening_and_shared_practice_cast(self):
        game = practice.play({"action": "new"})
        st = game["state"]
        self.assertEqual(len(st["stocks"]), 3)
        self.assertEqual(st["mine"]["cash"], 100000)
        self.assertEqual(len(st["players"]), 7)
        self.assertEqual(list(game["cast"].values()), model_names.CAST["portraits"][:6])
        for seat, name in model_names.roster(game["cast"]).items():
            self.assertEqual(st["players"][seat]["name"], name)
        self.assertFalse({"seed","insiders","report"} & st.keys())
        move = dict(action="move", turn=0, token=game["token"], order=dict(stock="TID", public="收到新订单"))
        with patch.object(ai.connections, "chat", side_effect=AssertionError("unexpected provider")):
            data = practice.play(move)
        self.assertEqual(data["state"]["phase"], "trade")
        self.assertEqual(sum(r["kind"]=="news" for r in data["state"]["log"]), 7)
        with self.assertRaises(ValueError):
            practice.play(move)
        self.assertEqual(data, practice.play(dict(action="resume", token=game["token"])))
        with self.assertRaises(ValueError):
            practice.play(dict(action="resume", token="other"))

    def test_private_tip_and_dm_survive_only_in_participant_views(self):
        st = engine.create(12)
        informed = [s for s in st["seats"] if engine.view(st, s)["mine"]["tip"]]
        self.assertEqual(len(informed), 2)
        self.assertTrue(all(engine.view(st,s)["mine"]["tip"] == st["report"] for s in informed))
        trade, events = wave(st, C=dict(side="bull", public="公开做多", to="G", dm="暗中做空"))
        self.assertNotIn("暗中做空", str(events))
        self.assertNotIn("暗中做空", str(engine.view(trade)))
        for seat in trade["seats"]:
            visible = engine.view(trade, seat)
            self.assertIn("公开做多", str(visible))
            self.assertNotIn("positions", visible["players"]["A"])
            self.assertEqual("暗中做空" in str(ai.messages(visible,seat)), seat in ("C","G"))
        after, _ = wave(trade, C=dict(qty=-20))
        self.assertEqual(next(r["text"] for r in after["log"] if r["kind"]=="official"), st["report"]["text"])
        self.assertNotIn("reversals",engine.view(after,"A"))
        self.assertEqual(after["reversals"][0]["seat"], "C")
        self.assertNotIn("fill",str(engine.view(after, "G")["log"]))

    def test_news_affects_decisions_but_cannot_directly_set_price(self):
        st = engine.create(30)
        up, _ = wave(st, A=dict(side="bull", public="星核即将大涨",to="F",dm="一起做多"))
        down, _ = wave(st, A=dict(side="bear", public="星核即将大跌",to="F",dm="一起做空"))
        self.assertEqual(wave(up)[0]["stocks"], wave(down)[0]["stocks"])
        def decisions(state):
            return [ai.local(engine.view(state,s),s) for s in engine.SEATS[1:]]
        self.assertNotEqual(decisions(up),decisions(down))

    def test_auction_limits_short_and_cover(self):
        st, _ = wave(engine.create(1))
        own = engine.view(st,"A")
        self.assertEqual(own["mine"]["limits"]["NVA"], {"buy":2000,"sell":2000})
        for val in (True,-2001,2001,10.5,None,"10"):
            with self.assertRaises(ValueError):
                engine.action(own, "A", dict(stock="NVA",qty=val))
        short, _ = wave(st, A=dict(qty=-100), B=dict(qty=100))
        self.assertEqual(short["players"]["A"]["cash"],110000)
        self.assertEqual(short["players"]["B"]["cash"],90000)
        self.assertEqual(short["players"]["A"]["change"], -short["players"]["B"]["change"])
        self.assertEqual(short["stocks"]["NVA"]["bars"][-1]["auction"],100)
        flat, _ = wave(wave(short)[0],A=dict(qty=100))
        p = flat["players"]["A"]
        self.assertEqual(p["positions"]["NVA"],0)
        self.assertEqual(p["cash"], p["equity"])
        bought, _ = wave(st, A=dict(qty=500), B=dict(qty=-100))
        fills = [r["price"] for r in bought["log"] if r["kind"]=="fill"]
        self.assertGreater(fills[0],100)
        self.assertEqual(fills[0],fills[1])
        self.assertEqual(st["turn"],1)

    def test_margin_chain_and_elimination(self):
        st = engine.create(2)
        # A is under maintenance. Its forced sale takes B below the threshold.
        st["players"]["A"].update(cash=-81000, positions=dict(NVA=1000,TID=0,LUX=0))
        st["players"]["B"].update(cash=-74000, positions=dict(NVA=1000,TID=0,LUX=0))
        st["players"]["C"].update(cash=-1)
        paths = {k:[s["price"]] for k,s in st["stocks"].items()}
        engine._liquidate(st, paths)
        self.assertEqual(len(paths["NVA"]),3)
        self.assertLess(paths["NVA"][-1], paths["NVA"][1])
        self.assertEqual(st["players"]["A"]["equity"],19000)
        self.assertNotIn("C",engine.acting(st))
        self.assertTrue(all(not any(p["positions"].values()) for p in st["players"].values()))

    def test_mocked_model_keeps_only_usage_and_action(self):
        st = engine.view(engine.create(3),"D")
        payload = dict(stock="NVA",side="bull",public="新片量产",to="B",dm="有人接盘吗")
        usage = dict(prompt_tokens=201,completion_tokens=46,prompt_tokens_details=dict(cached_tokens=55))
        with patch.object(ai.connections,"game_settings",return_value={"budget":100}), \
                patch.object(ai.connections,"token_for",return_value=""), \
                patch.object(ai.connections,"chat",return_value=(json.dumps(payload),usage)) as chat:
            row = ai.decide(st,"D","fixture|mock")
            self.assertEqual(chat.call_count,1)
            self.assertTrue(chat.call_args.kwargs["single_attempt"])
            self.assertEqual(row["action"],payload)
            self.assertEqual((row["input_tokens"],row["output_tokens"],row["cached_tokens"]),(201,46,55))
            self.assertEqual(row["response"]+row["thought"]+row["failed"],"")
            chat.return_value = ("invalid",usage)
            failed = ai.decide(st,"D","fixture|mock")
            self.assertTrue(failed["failed"])
            self.assertEqual(failed["output_tokens"],46)

    def test_complete_day_and_reveal(self):
        st = engine.create(5)
        for day in range(1,engine.DAYS+1):
            self.assertEqual(st["day"],day)
            st, _ = wave(st,A=dict(public="利空",side="bear",to="B",dm="留到最后"))
            st, _ = wave(st,A=dict(qty=1))
        self.assertEqual(st["phase"],"end")
        self.assertEqual(len(engine.view(st)["reversals"]),engine.DAYS)
        self.assertNotIn("留到最后",str(engine.view(st)))
        self.assertEqual(engine.acting(st),[])
        with self.assertRaises(ValueError):
            wave(st)
