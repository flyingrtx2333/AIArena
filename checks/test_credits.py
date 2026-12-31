"""Credit invariants against real room transitions and isolated SQLite databases."""
import json
import os
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

from aiarena.billing import budget, metering, pricing, report, wallet
from aiarena.models import catalog, connections, model_names
from aiarena.rooms import service
from checks.test_rooms import request


BASIC = "tencent|hy4-flash"
PRO = "tencent|glm-5.4"
UNPRICED = "flyingrtx|workbuddy_4080:minimax-m3.1-flash"
PLAYER = {"id": "player-one", "name": "阿一", "avatar": "yi"}
FRIEND = {"id": "player-two", "name": "阿二", "avatar": "kimi"}


class Credits(unittest.TestCase):
    def setUp(self):
        # These fixtures exercise play after everyone has opted in. The real
        # decision flow and transport gate are covered in test_room_consent.
        self.enterContext(patch("aiarena.rooms.consent._allowed", return_value=True))
        folder = self.enterContext(tempfile.TemporaryDirectory())
        self.file = Path(folder) / "rooms.sqlite3"
        self.enterContext(patch.object(connections, "FILE", Path(folder) / "profiles"))
        self.bindings = {"xiaoyu": {"route": BASIC, "open": True}, "xiaobai": {"route": PRO, "open": True}}
        connections._write_json(catalog._public_path(), self.bindings)
        self.enterContext(patch.dict(service.MODELS, {BASIC: "private", PRO: "secret", "mock|unsafe": "blocked"}, clear=True))
        self.enterContext(patch.dict(os.environ, {"ARENA_DAILY_GIFT_LIMIT": "30000"}))
        self.enterContext(patch.object(service.Rooms, "_wake"))
        self.open()

    def open(self):
        self.rooms = service.Rooms(self.file)
        self.db = self.rooms.db

    def tearDown(self):
        self.rooms.close()

    def account(self, op="read", actor=PLAYER, **kw):
        with self.rooms.lock, self.db:
            return wallet.read(self.db, actor["id"], op, **kw)

    def send(self, action, room=None, actor=PLAYER, **kw):
        body = dict(action=action)
        if action == "start" and room and room.get("credit"):
            body["rateVersion"] = room["credit"]["version"]
        if room:
            body.update(id=room["id"], ticket=room.get("ticket"), closeVersion=room.get("closeVersion"))
        return self.rooms.request(request(), "spectator", dict(body, **kw), actor)[0]

    def lobby(self, game="mafia"):
        return self.send("create", game=game, size=4 if game=="junqi" else 6)

    def choose(self, room, **kwargs):
        return self.send("model", room, **dict({"seat":"B", "model":"xiaoyu", "all":True}, **kwargs))

    def test_metered_start_snapshot_low_balance_and_exactly_once(self):
        with self.db:
            wallet.set_rules(self.db, dict(wallet.rules(self.db), welcome=1, basicRate=175), int(time.time()))
        self.account("claim")
        lobby = self.choose(self.lobby())
        self.assertEqual(lobby["offers"]["xiaoyu"]["rate"], 175)
        with self.assertRaisesRegex(ValueError, "刷新"):
            self.send("start", lobby, points=1, rateVersion=0)
        start = self.send("start", lobby, points=1)
        self.assertEqual(start["usageCredit"], dict(spent=0, balance=1, reward=0, low=True))
        live = self.rooms._load(start["id"])
        with self.db:
            wallet.set_rules(self.db, dict(wallet.rules(self.db), packFen=6000, basicRate=500), int(time.time()))
        row = dict(input=1000, output=100, receiptId="attempt-1")
        for _ in range(2):
            self.rooms.meter_credit(live, BASIC, row)
        view = self.send("read", start, seen=start["stamp"])
        self.assertAlmostEqual(view["usageCredit"]["spent"], .1225)
        self.assertAlmostEqual(self.account()["balance"], .8775)
        self.assertEqual(wallet.summary(self.db)["calls"], 1)
        self.rooms.close()
        self.open()
        self.assertAlmostEqual(self.account()["balance"], .8775)
        self.send("close", view)
        self.assertAlmostEqual(wallet.summary(self.db)["charged"], .1225)
        with self.assertRaisesRegex(ValueError, "1 积分"):
            self.send("start", self.choose(self.lobby()), points=1)

    def test_exhaustion_pauses_recovers_and_never_collects_debt(self):
        with self.db:
            wallet.set_rules(self.db, dict(wallet.rules(self.db), welcome=1), int(time.time()))
        self.account("claim")
        game = self.send("start", self.choose(self.lobby("junqi")), points=1)
        live = self.rooms._load(game["id"])
        before = live["state"]
        self.rooms.meter_credit(live, BASIC, dict(input=0, output=4000))
        with self.rooms.lock:
            self.rooms._save(live)
        paused = self.send("read", game)
        self.assertTrue(paused["paused"])
        self.assertEqual(paused["usageCredit"]["spent"], 1)
        self.assertEqual(self.account()["balance"], 0)
        self.assertEqual(self.rooms._load(game["id"])["state"], before)
        with self.assertRaisesRegex(ValueError, "积分"):
            self.send("resume", paused)
        self.account("grant")
        continued = self.send("resume", paused)
        self.assertFalse(continued["paused"])
        self.rooms.meter_credit(live, BASIC, dict(input=0, output=1000))
        self.assertAlmostEqual(self.account()["balance"], 2999.6)
        self.send("close", continued)
        self.assertAlmostEqual(wallet.summary(self.db)["charged"], 1.4)
        self.assertAlmostEqual(wallet.summary(self.db)["cost"], .010)

    def test_concurrent_transport_reserves_last_credit_and_blocks_next_send(self):
        with self.db:
            wallet.set_rules(self.db, dict(wallet.rules(self.db), welcome=1), int(time.time()))
        self.account("claim")
        game = self.send("start", self.choose(self.lobby()), points=1)
        live = self.rooms._load(game["id"])
        def call():
            with metering.capture(self.rooms, live):
                try:
                    connections.chat("tencent", "fixture", "hy4-flash", "test", 8000)
                    return True
                except service._RoomPause:
                    return False
        def reply(p, token, payload):
            self.assertLess(payload["max_tokens"], 8000)
            time.sleep(.05)
            return dict(choices=[dict(message=dict(content="ok"), finish_reason="stop")],
                        usage=dict(prompt_tokens=100, completion_tokens=2500))
        with (patch.object(connections, "settings", return_value={"mode":"off", "budget":8000}),
              patch.object(connections, "call", side_effect=reply) as transport,
              ThreadPoolExecutor(6) as pool):
            self.assertEqual(sum(pool.map(lambda _:call(), range(6))), 1)
            self.assertEqual(transport.call_count, 1)
        self.assertEqual(self.account()["balance"], 0)
        self.assertFalse(self.rooms.credit_gate.pending)
        self.assertEqual(wallet.summary(self.db)["calls"], 1)

    def test_both_rates_same_match_and_fractional_daily_gift_cap(self):
        with self.db:
            wallet.set_rules(self.db, dict(wallet.rules(self.db), basicRate=125, proRate=350, giftLimit=1), int(time.time()))
        self.account("claim")
        self.account("grant")
        table = self.choose(self.lobby())
        game = self.send("start", self.choose(table, model="xiaobai", **{"all":False}), points=1)
        live = self.rooms._load(game["id"])
        self.rooms.meter_credit(live, BASIC, dict(input=0,output=2000))
        self.assertEqual(self.account()["gift"], 99.5)
        self.rooms.meter_credit(live, PRO, dict(input=0,output=1000))
        self.assertAlmostEqual(self.account()["trial"],2990.2)
        self.rooms.meter_credit(live, BASIC, dict(input=0,output=4000))
        self.assertAlmostEqual(self.account()["trial"],2989.7)
        self.assertEqual(wallet.summary(self.db)["budget"]["gift"], 1)
        self.assertEqual(self.account()["gift"],99)

    def test_microcredits_round_on_total_and_hold_survives_without_repricing(self):
        self.account("claim")
        game = self.send("start", self.choose(self.lobby()), points=1)
        live = self.rooms._load(game["id"])
        for _ in range(100):
            self.rooms.meter_credit(live, BASIC, dict(input=1, output=0, cached=1))
        self.assertAlmostEqual(self.account()["balance"], 99.9996)
        self.assertEqual(wallet.summary(self.db)["frozen"], .0004)
        self.assertEqual(wallet.summary(self.db)["calls"], 100)

    def test_junqi_member_must_pick_published_actors_or_invite_people(self):
        self.account("claim")
        lobby = self.send("enter", game="junqi")
        self.assertEqual(lobby["models"], dict.fromkeys("BCD", ""))
        self.assertNotIn("local", str(lobby))
        self.assertEqual(lobby["credit"]["points"], 0)
        for s in "BCD":
            self.assertEqual(lobby["seats"][s]["avatar"], "unassigned")
            self.assertEqual(lobby["seats"][s]["name"], "待选形象")
        with self.assertRaises(ValueError):
            self.choose(lobby, model="local")
        with self.assertRaisesRegex(ValueError, "请选择 AI"):
            self.send("start", lobby, points=1)
        reserved = self.send("reserve", lobby, seat="C", byCode=True)
        partial = self.choose(reserved)
        self.assertFalse(partial["canFill"])
        with self.assertRaisesRegex(ValueError, "请选择 AI"):
            self.send("start", partial, fill=True, points=1)
        self.assertEqual(wallet.summary(self.db)["games"], 0)
        restored = self.send("cancel_invite", partial, seat="C")
        filled = self.send("reserve", self.choose(restored), seat="C", byCode=True)
        self.assertTrue(filled["canFill"])
        game = self.send("start", filled, fill=True, points=1)
        self.assertEqual(game["usageCredit"]["spent"], 0)
        self.assertEqual([game["seats"][s]["model"] for s in "BCD"], ["xiaoyu"] * 3)

    def test_junqi_human_only_room_can_start_without_actors_or_credits(self):
        connections._write_json(catalog._public_path(), {})
        lobby = self.lobby("junqi")
        self.assertEqual(lobby["options"], {})
        for seat in "BCD":
            friend = dict(FRIEND, id="friend-" + seat, name="好友" + seat)
            lobby = self.send("reserve", lobby, seat=seat, byCode=True)
            guest = self.send("join", lobby, friend, invite=lobby["invites"][seat])
            self.assertNotIn("local", str(guest))
            self.send("ready", guest, friend, ready=True)
            lobby = self.send("read", lobby)
        self.assertEqual(lobby["credit"]["points"], 0)
        game = self.send("start", lobby)
        self.assertEqual(game["phase"], "playing")
        self.assertNotIn("usageCredit", game)
        self.assertEqual(wallet.summary(self.db)["games"], 0)

    def test_junqi_legacy_drafts_do_not_auto_start_or_replace_local_with_paid_models(self):
        lobby = self.lobby("junqi")
        old = self.rooms._load(lobby["id"])
        old["models"] = dict.fromkeys("ABCD", "local")
        self.rooms._save(old)
        with self.db:
            self.db.execute("INSERT INTO room_preferences VALUES (?,?,?)",
                            (PLAYER["id"], "junqi", json.dumps(dict(models=old["models"]))))
        for view in (self.send("read", lobby), self.send("quick", game="junqi", size=4)):
            self.assertEqual(view["phase"], "lobby")
            self.assertEqual(view["models"], dict.fromkeys("BCD", ""))
            self.assertNotIn("local", str(view))
            with self.assertRaisesRegex(ValueError, "请选择 AI"):
                self.send("start", view)
        self.assertEqual(wallet.summary(self.db)["games"], 0)

    def test_junqi_site_test_engine_stays_private_and_legacy_game_can_finish(self):
        lobby, _ = self.rooms.request(request(), "owner", dict(action="create", game="junqi", size=4, name="站长"))
        self.assertIn("local", lobby["options"])
        old = self.rooms._load(lobby["id"])
        self.rooms._edit(old, "A", "start", {})
        old["creator"] = PLAYER["id"]  # A prior release allowed this lineup for members.
        self.rooms._save(old)
        self.assertIn("local", service._models(old))
        live = self.send("read", lobby)
        self.assertNotIn("local", str(live))
        old["phase"] = "finished"
        self.rooms._save(old)
        again = self.send("rematch", self.send("read", live))
        self.assertEqual(again["phase"], "lobby")
        self.assertEqual(again["models"], dict.fromkeys("BCD", ""))
        self.assertNotIn("local", str(again))

    def test_public_binding_changes_require_reselection_but_do_not_switch_live_seats(self):
        self.claim_legacy_gift()
        cheap = "tencent|glm-5.3-flash"
        router = "openrouter|z-ai/glm-5.3-flash"
        service.MODELS.update(dict.fromkeys([cheap, router, "zhipu@" + BASIC], "provider / private model"))
        lobby = self.lobby("junqi")
        self.assertEqual(lobby["options"], {"xiaoyu":"小雨", "xiaobai":"小白"})
        self.assertEqual(lobby["offers"]["xiaobai"], dict(brand="xiaobai", pro=True, rate=200))
        with self.assertRaisesRegex(ValueError, "Pro"):
            self.choose(lobby, model="xiaobai")
        self.bindings["xiaobai"]["route"] = router
        connections._write_json(catalog._public_path(), self.bindings)
        lobby = self.choose(lobby, model="xiaobai")
        self.assertEqual(set(lobby["models"].values()), {"xiaobai"})
        self.assertEqual(self.rooms._load(lobby["id"])["models"]["B"], "xiaobai@" + router)
        self.assertEqual(lobby["seats"]["B"]["name"], "小白")
        for private in ("openrouter", "tencent", "glm-5", "GLM-5", "private model", "zhipu", "hunyuan"):
            self.assertNotIn(private, str(lobby))
        self.bindings["xiaobai"]["route"] = cheap
        connections._write_json(catalog._public_path(), self.bindings)
        changed = self.send("read", lobby, seen=lobby["stamp"])
        self.assertIn("重新选择", changed["credit"]["error"])
        self.assertNotIn(changed["models"]["B"], changed["options"])
        with self.assertRaisesRegex(ValueError, "重新选择"):
            self.send("start", lobby, points=1)
        self.assertEqual(self.account()["frozen"], 0)
        game = self.send("start", self.choose(changed, model="xiaobai"), points=1)
        self.bindings["xiaobai"]["open"] = False
        connections._write_json(catalog._public_path(), self.bindings)
        self.rooms.close()
        self.open()
        locked = self.rooms._load(game["id"])
        self.assertEqual(set(service._models(locked)), {"xiaobai@" + cheap})
        self.assertEqual(self.account()["frozen"], 0)
        self.assertEqual(json.loads(self.db.execute("SELECT models FROM credit_lineups").fetchone()[0]), [cheap]*3)
        with self.assertRaises(service._RoomPause):
            self.rooms._bot(locked, ("B", "deploy", {}), {"B": "xiaobai@" + router})
        del service.MODELS[cheap]
        with self.assertRaises(service._RoomPause):
            self.rooms._bot(locked, ("B", "deploy", {}), {"B": "xiaobai@" + cheap})

    def test_no_implicit_publication_or_fallback_for_closed_disabled_or_invalid_entries(self):
        service.MODELS[UNPRICED] = "private"
        lobby = self.choose(self.lobby())
        self.bindings["xiaoyu"]["open"] = False
        self.bindings["xiaobai"]["route"] = "flyingrtx|disabled"
        connections._write_json(catalog._public_path(), self.bindings)
        view = self.send("read", lobby, seen=lobby["stamp"])
        self.assertEqual(view["offers"], {})
        self.assertEqual(view["options"], {})
        self.assertNotIn("xiaoyu", str(view))
        self.assertNotIn("小雨", str(view))
        for actor in ("xiaoyu", "xiaobai", "zhipu", "hunyuan", BASIC, "xiaoyu@" + BASIC):
            with self.assertRaises(ValueError):
                self.choose(view, model=actor)
        with self.assertRaisesRegex(ValueError, "重新选择"):
            self.send("start", view, points=1)
        self.assertEqual(wallet.summary(self.db)["games"], 0)
        catalog._public_path().write_text('{"deepseek": {}}')
        self.assertEqual(pricing.cast_routes(), {})
        catalog._public_path().unlink()
        self.assertEqual(pricing.cast_routes(), {})

    def test_unpriced_actor_needs_explicit_publication_and_keeps_zero_rate_for_this_match(self):
        service.MODELS[UNPRICED] = "private"
        lobby = self.lobby("junqi")
        self.assertNotIn("tangli", lobby["options"])
        self.bindings["tangli"] = {"route": UNPRICED, "open": True}
        connections._write_json(catalog._public_path(), self.bindings)
        lobby = self.choose(self.send("read", lobby, seen=lobby["stamp"]), model="tangli")
        self.assertEqual(lobby["offers"]["tangli"], dict(brand="tangli", pro=False, rate=0))
        self.assertTrue(lobby["credit"]["noCharge"])
        self.assertNotIn("workbuddy", str(lobby))
        with self.assertRaisesRegex(ValueError, "1 积分"):
            self.send("start", lobby, points=1)
        self.account("claim")
        with patch.object(budget, "blocked", return_value=True), self.assertRaisesRegex(ValueError, "暂停新开"):
            self.send("start", lobby, points=1)
        start = self.send("start", lobby, points=1)
        self.assertNotIn("workbuddy", str(start))
        self.rooms.close()
        self.open()
        start = self.send("resume", self.send("read", start))
        live = self.rooms._load(start["id"])
        with metering.capture(self.rooms, live):
            with connections.usage_guard.get()(UNPRICED, {"max_tokens": 8192}):
                self.assertEqual(next(iter(self.rooms.credit_gate.pending.values()))[2:], (0, 0))
                connections.usage_observer.get()(*UNPRICED.split("|"), {"prompt_tokens": 300, "completion_tokens": 20}, False)
        self.assertFalse(self.rooms.credit_gate.pending)
        match = wallet.summary(self.db)["matches"][0]
        self.assertFalse(match["known"])
        self.assertEqual((match["costs"][0]["input"], match["costs"][0]["output"]), (300, 20))
        with patch.dict(pricing.OFFERS, {UNPRICED: pricing.OFFERS[PRO]}):
            with self.rooms.credit_gate.request(live, UNPRICED, {"max_tokens": 8192}) as key:
                self.rooms.meter_credit(live, UNPRICED, dict(input=1000, output=100, receiptId=key))
            self.assertEqual(self.account()["balance"], 100)
            self.assertEqual(self.db.execute("SELECT sum(rate),sum(gift+trial) FROM credit_receipts").fetchone(), (0, 0))
            self.assertAlmostEqual(wallet.summary(self.db)["budget"]["cost"], .0108)
            self.send("close", start)
            new = self.lobby()
            self.assertTrue(new["offers"]["tangli"]["pro"])
            with self.assertRaisesRegex(ValueError, "Pro"):
                self.choose(new, model="tangli")

    def test_mixed_lineup_only_bills_priced_calls(self):
        self.account("claim")
        service.MODELS[UNPRICED] = "private"
        self.bindings["tangli"] = {"route": UNPRICED, "open": True}
        connections._write_json(catalog._public_path(), self.bindings)
        lobby = self.choose(self.choose(self.lobby()), model="tangli", all=False)
        self.assertFalse(lobby["credit"]["noCharge"])
        start = self.send("start", lobby, points=1)
        live = self.rooms._load(start["id"])
        for model in (UNPRICED, BASIC, UNPRICED):
            self.rooms.meter_credit(live, model, dict(input=1000, output=100, receiptId=model))
        self.send("close", start)
        summary = wallet.summary(self.db)
        self.assertEqual((summary["calls"], summary["missing"], summary["charged"]), (2, 1, .14))
        self.assertEqual(self.account()["balance"], 99.86)

    def test_distinct_actors_share_one_route_without_double_metering(self):
        self.claim_legacy_gift()
        self.bindings["xiaobai"]["route"] = BASIC
        connections._write_json(catalog._public_path(), self.bindings)
        lobby = self.choose(self.lobby())
        lobby = self.choose(lobby, model="xiaobai", **{"all": False})
        start = self.send("start", lobby, points=1)
        live = self.rooms._load(start["id"])
        self.assertEqual(start["seats"]["B"]["name"], "小白")
        self.assertEqual(start["seats"]["C"]["name"], "小雨")
        self.assertEqual(start["seats"]["D"]["name"], "小雨2")
        self.assertEqual(live["state"]["_cast"]["actors"]["B"], "xiaobai")
        self.assertEqual(model_names.route_key(live["models"]["B"]), BASIC)
        with metering.capture(self.rooms, live) as record:
            connections.usage_observer.get()("tencent", "hy4-flash", {"prompt_tokens":1000, "completion_tokens":100}, False)
            record(live["models"]["B"], dict(input=1000, output=100, failed=True))
        costs = wallet.summary(self.db)["costs"]
        self.assertEqual([(c["model"], c["calls"], c["failed"]) for c in costs], [(BASIC, 1, 1)])

    def test_paid_junqi_never_substitutes_local_move(self):
        from games.junqi import ai, engine, multiplayer

        self.claim_legacy_gift()
        game = self.send("start", self.choose(self.lobby("junqi")), points=1)
        room = self.rooms._load(game["id"])
        room["state"] = dict(engine.create(1), phase="play", active="B")
        with (patch.object(ai, "_submit", side_effect=ValueError("timeout")) as send,
              patch.object(ai.Position, "best", side_effect=AssertionError("local substitute")),
              self.assertRaises(service._RoomPause)):
            multiplayer.decide_turn(self.rooms, room, ("B","move",{}), service._desk(room))
        self.assertTrue(send.called)
        self.assertEqual(room["state"]["turn"], 0)

    def claim_legacy_gift(self):
        # Previously issued balances can still fund a 150-point Junqi table.
        with patch.object(wallet, "WELCOME", 300):
            self.account("claim")

    def test_legacy_gift_survives_restart_without_reissue(self):
        self.claim_legacy_gift()
        self.rooms.close()
        self.open()
        info = self.account("claim")
        self.assertEqual((info["balance"], info["reward"], len(info["entries"])), (300, 0, 1))

    def test_parallel_claim_weekly_and_active(self):
        self.assertEqual(self.account()["reward"], 100)
        with ThreadPoolExecutor(6) as pool:
            self.assertEqual(list(pool.map(lambda _:self.account("claim")["balance"], range(12))), [100]*12)
        self.assertEqual([e["amount"] for e in self.account()["entries"]], [100])
        junqi = self.send("start", self.choose(self.lobby("junqi")), points=1)
        self.assertEqual(junqi["usageCredit"]["balance"], 100)
        self.send("close", junqi)
        monday = self.account()["nextWeek"]
        with patch("time.time", return_value=monday-60):
            game = self.send("start", self.choose(self.lobby()), points=1)
            self.assertEqual(self.account("claim")["reward"], 0)
        with patch("time.time", return_value=monday):
            refill = self.account("claim")
            self.assertEqual((refill["balance"], refill["frozen"]), (150, 0))
            self.assertEqual((refill["entries"][0]["kind"], refill["entries"][0]["amount"]), ("weekly", 50))
            self.send("close", game)
            self.assertEqual(self.account("claim")["balance"], 150)
        with patch("time.time", return_value=monday+7*wallet.DAY):
            self.assertEqual(self.account("claim")["balance"], 150)

    def test_welcome_identity_and_network(self):
        self.account("claim", identity="token", network="net")
        with self.assertRaises(ValueError):
            self.account("claim", FRIEND, identity="token", network="net")
        for i in range(9):
            self.account("claim", dict(id=str(i)), identity=str(i), network="net")
        with self.assertRaises(ValueError):
            self.account("claim", FRIEND, identity="other", network="net")

    def test_gates_and_rollback(self):
        r = self.lobby()
        self.assertNotIn("tencent|", str(r))
        self.assertNotIn("mock|", str(r))
        self.assertFalse(r["canManageModels"])
        for model in ("xiaobai", "GLM-5.4", "HY4 Flash", PRO, BASIC, "mock|unsafe", "local"):
            with self.assertRaises(ValueError):
                self.choose(r, model=model)
        chosen = self.choose(r)
        self.assertEqual(chosen["credit"]["points"], 1)
        with self.assertRaisesRegex(ValueError, "1 积分"):
            self.send("start", chosen, points=1)
        self.account("claim")
        for points in (None, 0, True, 120):
            with self.assertRaises(ValueError):
                self.send("start", chosen, points=points)
        with patch.dict(os.environ, {"ARENA_DAILY_GIFT_LIMIT": "0"}):
            with self.assertRaisesRegex(ValueError, "今日"):
                self.send("start", chosen, points=1)
        with patch.object(service, "_record", side_effect=RuntimeError("disk")):
            with self.assertRaises(RuntimeError):
                self.send("start", chosen, points=1)
        self.assertEqual(self.account()["balance"], 100)
        self.assertEqual(wallet.summary(self.db)["games"], 0)
        self.assertEqual(self.send("read", r)["phase"], "lobby")
        self.assertEqual(self.db.execute("SELECT count(*) FROM room_preferences").fetchone()[0], 0)

    def test_duplicate_start_concurrency_reset_quick(self):
        self.claim_legacy_gift()
        r = self.choose(self.lobby())
        def attempt(_):
            try:
                return self.send("start", r, points=1)
            except ValueError:
                return None
        with ThreadPoolExecutor(4) as pool:
            games = list(filter(bool, pool.map(attempt, range(4))))
        self.assertEqual(len(games), 1)
        game = games[0]
        self.assertEqual(self.account()["frozen"], 0)
        self.assertEqual(self.account()["balance"], 300)
        with self.assertRaises(ValueError):
            self.send("model", game, seat="B", model=PRO)
        with self.assertRaisesRegex(ValueError, "先完成"):
            self.send("start", self.choose(self.lobby("junqi")), points=1)
        self.send("reset", game)
        self.assertEqual(self.account()["frozen"], 0)
        self.assertEqual(self.account()["balance"], 300)
        quick = self.send("quick", game="mafia", size=6)
        self.assertEqual(quick["phase"], "lobby")
        self.assertEqual(quick["credit"]["points"], 1)
        self.assertEqual(wallet.summary(self.db)["charged"], 0)

    def test_invite_privacy_fill_and_transfer(self):
        self.account("claim")
        r = self.choose(self.lobby())
        r = self.send("reserve", r, seat="B", byCode=True)
        self.assertEqual(r["credit"]["points"], 1)
        other = self.send("join", r, FRIEND, invite=r["invites"]["B"])
        self.assertFalse(set(other) & {"credit", "offers", "models", "options", "heldPoints"})
        r = self.send("read", r)
        self.assertEqual(r["credit"]["points"], 1)
        with self.assertRaises(PermissionError):
            self.send("start", r, FRIEND, points=1)
        self.send("transfer", r, seat="B")
        transferred = self.send("read", r, FRIEND)
        self.assertEqual(transferred["credit"]["balance"], 0)
        self.assertFalse(self.send("read", r).get("credit"))
        self.assertEqual(self.account()["balance"], 100)
        fill = self.send("reserve", self.choose(self.lobby()), seat="B", byCode=True)
        with self.assertRaises(ValueError):
            self.send("start", fill, fill=True, points=80)
        self.assertEqual(self.send("start", fill, fill=True, points=1)["usageCredit"]["spent"], 0)

    def test_trial_revocation_blocks_resume(self):
        self.account("claim")
        r = self.choose(self.lobby())
        self.account("grant")
        with self.assertRaises(ValueError):
            self.account("grant")
        r = self.choose(r, model="xiaobai", **{"all":False})
        self.assertEqual(r["credit"]["points"], 1)
        self.account("revoke")
        with self.assertRaisesRegex(ValueError, "Pro"):
            self.send("start", r, points=1)
        self.account("grant")
        game = self.send("start", r, points=1)
        self.assertEqual(self.account()["trial"], 3000)
        self.assertEqual(self.account()["gift"], 100)
        self.account("revoke")
        with self.rooms.lock:
            live = self.rooms._load(game["id"])
            live["paused"] = True
            self.rooms._save(live)
        paused = self.send("read", game)
        self.assertNotIn("refundable", paused)
        self.assertEqual(self.send("index")["rooms"][0]["usageCredit"]["spent"], 0)
        with self.assertRaisesRegex(ValueError, "Pro"):
            self.send("resume", paused)
        self.send("close", paused)
        self.assertEqual(self.account()["balance"], 100)
        self.assertEqual(self.account()["trial"], 0)
        self.assertEqual(wallet.summary(self.db)["refunds"], 0)

    def legacy_hold(self, game, price):
        # A game opened before this deployment keeps its original hold.
        with self.rooms.lock, self.db:
            room = self.rooms._load(game["id"])
            mid = room["matchTag"]
            room["charge"] = price
            self.db.execute("DELETE FROM credit_meters WHERE match=?", (mid,))
            self.db.execute("UPDATE credit_games SET gift=? WHERE match=?", (price, mid))
            wallet.change(self.db, PLAYER["id"], int(time.time()), "hold", -price, 0, mid, room["game"])
            self.rooms._save(room)

    def test_legacy_confirmations_track_refund_policy_and_recovery_limit(self):
        self.claim_legacy_gift()
        game = self.send("start", self.choose(self.lobby("junqi")), points=1)
        self.legacy_hold(game, 150)
        for attempt in range(4):
            with self.rooms.lock:
                live = self.rooms._load(game["id"])
                live["paused"] = True
                self.rooms._save(live)
            paused = self.send("index")["rooms"][0]
            self.assertTrue(paused["refundable"])
            self.assertEqual(paused["heldPoints"], 150)
            if attempt < 3:
                self.send("resume", paused)
                with self.assertRaisesRegex(ValueError, "重新确认"):
                    self.send("close", paused)
            else:
                with self.assertRaisesRegex(ValueError, "退回"):
                    self.send("resume", paused)
                self.send("reset", paused)
        self.assertEqual(self.account()["balance"], 300)
        self.assertEqual([e["kind"] for e in self.account()["entries"]], ["refund", "hold", "welcome"])

    def test_trial_expiry(self):
        until = self.account("grant")["until"]
        with patch("time.time", return_value=until):
            self.assertFalse(self.account()["pro"])
            self.assertEqual(self.account()["balance"], 0)
            self.assertEqual(self.account()["entries"][0]["kind"], "expire")

    def test_restart_and_failure_expiry(self):
        self.claim_legacy_gift()
        r = self.send("start", self.choose(self.lobby("junqi")), points=1)
        self.legacy_hold(r, 150)
        self.rooms.close()
        self.open()
        restored = self.send("read", r)
        self.assertTrue(restored["paused"])
        self.assertTrue(restored["refundable"])
        self.assertEqual(self.account()["frozen"], 150)
        self.send("resume", restored)
        with self.rooms.lock:
            live = self.rooms._load(r["id"])
            live.update(paused=True, pause_reason="模型故障")
            self.rooms._save(live)
        with self.db:
            self.db.execute("UPDATE rooms SET updated=0")
        self.rooms.close()
        self.open()
        self.assertEqual(self.account()["balance"], 300)
        self.assertEqual(self.account()["frozen"], 0)
        self.assertEqual(wallet.summary(self.db)["refunds"], 150)

    def test_completion_is_idempotent_and_rematch_requires_new_quote(self):
        self.claim_legacy_gift()
        r = self.send("start", self.choose(self.lobby("junqi")), points=1)
        with self.rooms.lock:
            live = self.rooms._load(r["id"])
            live["phase"] = "finished"
            self.rooms._save(live)
            self.rooms._save(live)
        done = self.send("read", r)
        self.assertEqual(self.account()["balance"], 300)
        self.assertEqual(done["usageCredit"]["spent"], 0)
        self.assertEqual([e["kind"] for e in self.account()["entries"]], ["welcome"])
        self.assertEqual(self.send("rematch", done)["phase"], "lobby")
        self.assertEqual(wallet.summary(self.db)["charged"], 0)

    def test_trial_game_from_parallel_deployment_to_surrender(self):
        self.account("claim")
        self.account("grant")
        lobby = self.choose(self.lobby("junqi"))
        lobby = self.choose(lobby, model="xiaobai", **{"all": False})
        game = self.send("start", lobby, points=1)
        self.assertEqual(self.account()["gift"], 100)
        self.assertEqual(self.account()["trial"], 3000)
        usage = {"prompt_tokens": 42, "completion_tokens": 9}
        with (
            patch("aiarena.models.connections.settings", return_value={"mode":"off", "budget":256}),
            patch("aiarena.models.connections.token_for", return_value="fixture"),
            patch("aiarena.models.connections.chat", return_value=(json.dumps({"tool": "deploy", "formation": "左翼接力"}), usage)) as chat,
        ):
            self.rooms._run(game["id"])
        self.assertEqual(chat.call_count, 3)
        current = self.send("read", game)
        game = self.send("act", game, ticket=current["prompt"]["ticket"], choice="deploy", text="3")
        self.assertEqual(game["state"]["phase"], "play")
        done = self.send("junqi_surrender", game, match=game["match"])
        self.assertEqual(done["phase"], "finished")
        self.assertEqual(self.account()["frozen"], 0)
        self.assertAlmostEqual(self.account()["balance"], 3100 - 0.1332)
        report = wallet.summary(self.db)
        self.assertAlmostEqual(report["charged"], .1332)
        self.assertEqual({row["model"]: row["calls"] for row in report["costs"]}, {BASIC: 2, PRO: 1})
        self.assertTrue(all(row["estimate"] > 0 for row in report["costs"]))

    def test_costs_include_failures_and_do_not_change_price(self):
        self.claim_legacy_gift()
        r = self.send("start", self.choose(self.lobby("junqi")), points=1)
        room = self.rooms._load(r["id"])
        self.rooms.meter_credit(room, BASIC, dict(input_tokens=100, cached_tokens=10, output_tokens=40,
            attempts=[dict(failed="timeout"),dict(failed="format",usage=dict(input=200,output=60))]))
        data = wallet.summary(self.db)["costs"][0]
        self.assertEqual((data["calls"],data["failed"],data["missing"]), (3,2,1))
        self.assertAlmostEqual(data["estimate"],(290*.5+10*.02+100*2)/1e6)
        self.assertEqual(self.account()["frozen"],0)
        self.assertEqual(pricing.cost("openrouter|z-ai/glm-5.3-flash", {"billing":{"usd":1}}),
                         ("actual",pricing.USD_CNY))
        self.assertEqual(pricing.cost("openrouter|z-ai/glm-5.3-flash", {"usage":{"input":123, "output":5}})[0],
                         "estimate")

    def test_cost_report_keeps_launch_price_and_all_calls_over_midnight(self):
        midnight = (wallet.day(1800000000) + 1) * wallet.DAY - 8 * 3600
        with patch("time.time", return_value=midnight-60):
            self.account("claim")
            game = self.send("start", self.choose(self.lobby()), points=1)
            room = self.rooms._load(game["id"])
            self.rooms.meter_credit(room, BASIC, dict(input=100000, output=10000))
            self.assertIsNone(wallet.summary(self.db)["average"])
        with patch("time.time", return_value=midnight+60), patch.object(pricing, "PACK_FEN", 5000):
            self.rooms.meter_credit(room, BASIC, dict(input=0, output=500000))
            self.send("close", game)
            self.assertEqual(wallet.summary(self.db, days=1)["games"], 0)
            today = wallet.summary(self.db, days=1)["budget"]
            self.assertEqual((today["games"], today["cost"], today["remaining"]), (0, 1, 49))
            self.assertEqual([r["calls"] for r in today["trend"]], [0]*5 + [1, 1])
            self.assertEqual((today["calls"], today["failed"], today["players"]), (1, 0, 0))
            self.assertEqual([r["cost"] for r in today["trend"]], [0]*5 + [.07, 1])
            self.assertEqual(wallet.summary(self.db, game="junqi")["games"], 0)
            d = wallet.summary(self.db, game="mafia", code=room["code"])
            self.assertEqual((d["games"], d["cash"], d["over"], d["priced"]), (1, 0, 1, 1))
            self.assertAlmostEqual(d["average"], 1.07)
            self.assertAlmostEqual(d["costPerHundred"], 1.07)
            self.assertAlmostEqual(d["face"], 1.0)
            row, = d["matches"]
            self.assertEqual((row["ai"], row["breakEven"], row["calls"]), (5, 107, 2))
            part, = row["costs"]
            self.assertEqual((part["input"], part["output"], part["estimated"]), (100000, 510000, 2))
            for bad in (dict(code="12345"), dict(days=True), dict(page=-1), dict(game="other")):
                with self.assertRaises(ValueError):
                    wallet.summary(self.db, **bad)

    def test_daily_budget_persists_and_rejects_stale_or_invalid_edits(self):
        for value in (False, -1, 12.34, "500", None, budget.MAX_FEN+1):
            with self.assertRaises(ValueError):
                budget.update(self.db, value, 0, 1)
        self.assertEqual(wallet.summary(self.db)["budget"]["limitFen"], 5000)
        with self.db:
            budget.update(self.db, 0, 0, 2)
        self.rooms.close()
        self.open()
        d = wallet.summary(self.db)["budget"]
        self.assertEqual((d["blocked"], d["remaining"], d["limitFen"]), (True, 0, 0))
        with self.assertRaisesRegex(ValueError, "刷新"), self.db:
            budget.update(self.db, 9000, 0, 3)
        self.assertTrue(budget.blocked(self.db, 86401))
        with self.db:
            budget.update(self.db, 5001, d["version"], 4)
        self.assertFalse(budget.blocked(self.db, 86401))
        self.assertEqual(wallet.summary(self.db)["budget"]["remaining"], 50.01)

    def test_daily_budget_rechecks_stale_starts_and_does_not_interrupt_or_charge(self):
        self.account("claim")
        self.account("grant")
        active = self.send("start", self.choose(self.lobby()), points=1)
        room = self.rooms._load(active["id"])
        lobby = self.choose(self.lobby("junqi"), model="xiaobai")
        ready = self.send("read", lobby)
        self.assertFalse(ready["credit"]["error"])
        self.assertNotIn("budget", ready["credit"])
        self.rooms.meter_credit(room, BASIC, dict(input=0, output=24999999))
        self.assertFalse(wallet.summary(self.db)["budget"]["blocked"])
        self.rooms.meter_credit(room, BASIC, dict(input=0, output=1))
        stats = wallet.summary(self.db, game="junqi")["budget"]
        self.assertEqual((stats["cost"],stats["remaining"],stats["blocked"]), (50,0,True))
        self.assertEqual((stats["active"],stats["players"],stats["games"]), (1,1,1))
        self.assertEqual((stats["gift"],stats["issued"],stats["trials"],stats["claims"]), (100,100,1,1))
        stopped = self.send("read", lobby, seen=ready["stamp"])
        self.assertEqual(stopped["credit"]["error"], budget.PAUSED)
        def stale_start(_):
            with self.assertRaisesRegex(ValueError, "暂停新开"):
                self.send("start", ready, points=1)
        with ThreadPoolExecutor(4) as pool:
            list(pool.map(stale_start, range(4)))
        self.assertEqual(self.account()["frozen"],0)
        self.assertEqual(self.send("read", active)["phase"], "playing")
        self.assertEqual(wallet.summary(self.db)["games"], 1)
        self.assertFalse(wallet.quote(self.db, room, ["local"], self.account(), int(time.time()))["error"])
        with self.rooms.lock, self.db:
            budget.update(self.db, 5001, 0, 1)
        self.account("revoke")
        self.account("grant")
        self.assertFalse(self.send("read", lobby, seen=stopped["stamp"])["credit"]["error"])
        self.send("start", ready, points=1)
        self.assertEqual(self.account()["frozen"],0)

    def test_budget_refunds_and_late_bills_count_until_beijing_midnight(self):
        midnight = (wallet.day(1800000000) + 1) * wallet.DAY - 8*3600
        with patch("time.time", return_value=midnight-5):
            self.account("claim")
            game = self.send("start", self.choose(self.lobby()), points=1)
            room = self.rooms._load(game["id"])
            room["paused"] = True
            self.rooms._save(room)
            self.send("close", self.send("read", game))
            self.rooms.meter_credit(room, "openrouter|example", dict(billing=dict(usd=1), failed=True))
            self.rooms.meter_credit(room, BASIC, dict(input=0, output=21500000))
            self.rooms.meter_credit(room, BASIC, dict(failed="timeout"))
            data = wallet.summary(self.db)["budget"]
            self.assertEqual(data["missing"],1)
            self.assertAlmostEqual(data["actual"],pricing.USD_CNY)
            self.assertEqual(data["estimate"],43)
            self.assertFalse(data["blocked"])
            with self.db:
                budget.update(self.db, 4970, 0, midnight-1)
            self.assertTrue(wallet.summary(self.db)["budget"]["blocked"])
            self.assertEqual(self.account()["balance"],100)
            with self.assertRaisesRegex(ValueError, "暂停新开"):
                self.send("start", self.choose(self.lobby()), points=1)
        with patch("time.time", return_value=midnight):
            data = wallet.summary(self.db)["budget"]
            self.assertEqual((data["cost"],data["missing"],data["remaining"],data["blocked"]), (0,0,49.70,False))
            self.assertAlmostEqual(data["trend"][-2]["cost"],43+pricing.USD_CNY)
            self.send("start", self.choose(self.lobby()), points=1)

    def test_transport_receipts_use_their_own_day_even_when_the_action_finishes_later(self):
        midnight = (wallet.day(1800000000) + 1) * wallet.DAY - 8*3600
        with patch("time.time", return_value=midnight-30) as clock:
            self.account("claim")
            game = self.send("start", self.choose(self.lobby()), points=1)
            room = self.rooms._load(game["id"])
            with metering.capture(self.rooms, room):
                observe = connections.usage_observer.get()
                observe("openrouter", "demo", {"cost":.5}, False)
                clock.return_value = midnight
                observe("openrouter", "demo", {"cost":.1}, False)
            d = wallet.summary(self.db, days=1)
            self.assertEqual(d["games"],0)
            self.assertAlmostEqual(d["budget"]["cost"], .1*pricing.USD_CNY)
            self.assertAlmostEqual(d["budget"]["trend"][-2]["cost"], .5*pricing.USD_CNY)
            self.assertAlmostEqual(wallet.summary(self.db, days=7)["cost"], .6*pricing.USD_CNY)

    def test_receipts_include_failed_sends_without_double_counting_actions(self):
        self.account("claim")
        game = self.send("start", self.choose(self.lobby()), points=1)
        room = self.rooms._load(game["id"])
        model = "z-ai/glm-5.3-flash"
        usage = dict(prompt_tokens=128, completion_tokens=32, cost=.01)
        reply = dict(choices=[dict(message=dict(content="ok"), finish_reason="stop")], usage=usage)
        with (
            patch.object(connections, "settings", return_value={"mode":"off", "budget":256}),
            patch.object(connections, "call", side_effect=[TimeoutError(), reply]),
            metering.capture(self.rooms, room) as record,
        ):
            with self.assertRaises(TimeoutError):
                connections.chat("openrouter", "fixture", model, "test", 128)
            connections.chat("openrouter", "fixture", model, "test", 128)
            record("openrouter|"+model, dict(input=128, output=32, attempts=[dict(failed="timeout")]))
        self.send("close", game)
        d = wallet.summary(self.db)
        self.assertEqual((d["calls"], d["missing"], d["failed"], d["priced"]), (2, 1, 1, 0))
        self.assertAlmostEqual(d["actual"], .01*pricing.USD_CNY)
        self.assertIsNone(d["average"])
        self.assertIsNone(d["costPerHundred"])
        self.assertIsNone(d["matches"][0]["breakEven"])
        self.assertEqual(d["matches"][0]["costs"][0]["reported"], 1)

    def test_legacy_refund_never_erases_costs_or_inflates_settled_face(self):
        self.account("claim")
        game = self.send("start", self.choose(self.lobby()), points=1)
        self.legacy_hold(game, 100)
        room = self.rooms._load(game["id"])
        room["paused"] = True
        self.rooms._save(room)
        self.send("close", self.send("read", game))
        self.rooms.meter_credit(room, BASIC, dict(input=100000, output=25000, failed=True))
        d = wallet.summary(self.db)
        self.assertAlmostEqual(d["refundCost"], .1)
        self.assertAlmostEqual(d["cost"], .1)
        self.assertEqual((d["refunds"], d["charged"], d["face"], d["priced"]), (100, 0, 0, 0))
        self.assertEqual(d["matches"][0]["returned"], 100)

    def test_history_prices_same_tokens_without_reusing_receipts_or_private_text(self):
        seats = dict(A=dict(human=True, name="private"), B=dict(human=False, model="Cloud"))
        header = json.dumps(dict(roomSeats=seats, created=1000))
        self.db.execute("""INSERT INTO mafia_replays(capture,audience,header,journal,trace_key)
            VALUES('key','{}',?,X'00','secret')""", (header,))
        meta = json.dumps(dict(provider="openrouter", model="example", usage=dict(
            input=100000, output=20000, cached=10000, billing=dict(usd=1))))
        self.db.execute("""INSERT INTO mafia_traces(game_key,started,meta,detail)
            VALUES('secret',1000,?,X'00')""", (meta,))
        sample, = report.samples(self.db)["samples"]
        self.assertNotIn("private", str(sample))
        self.assertNotIn("secret", str(sample))
        self.assertAlmostEqual(sample["actual"], pricing.USD_CNY)
        offer = next(s for s in sample["scenarios"] if s["model"] == BASIC)
        self.assertAlmostEqual(offer["cost"], .0852)
        self.assertAlmostEqual(offer["points"], 17.04)
        self.assertEqual(wallet.summary(self.db)["games"], 0)
