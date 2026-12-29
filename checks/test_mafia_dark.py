"""Standard hidden cards, public settlements and per-seat information boundaries."""
import unittest
from copy import deepcopy
from types import SimpleNamespace
from unittest.mock import patch

from aiarena.rooms import service as rooms
from games.mafia import ai, engine as e, forum, replays, room
from checks.mafia_fixtures import request, spec, pass_floor


def table(size=8, seed=17):
    state = e.standard(seed, e.default_seats(size))
    forum.enable(state, dict.fromkeys(state["seats"], "local"))
    return state


def seats(state, role):
    return e.alive_seats(state, role=role)


def night(state, target, poison=None):
    captain = e.wolf_order(state)[-1]
    witch = seats(state, "witch")[0]
    seer = seats(state, "seer")[0]
    return e.step_night(state, {
        captain: {"target": target, "final": True, "note": "PACK_ONLY"},
        witch: {"action": "poison" if poison else "pass", "target": poison, "note": "POTION_ONLY"},
        seer: {"target": captain, "note": "CHECK_ONLY"},
    })[0]


class DarkRules(unittest.TestCase):
    def test_unannounced_deaths_and_independent_last_words(self):
        orders = set()
        for seed in range(16):
            st = table(seed=seed)
            one, two, me = seats(st, "villager")
            st = night(st, one, two)
            self.assertEqual(st["phase"], "farewell")
            self.assertCountEqual(st["last_words"], [one, two])
            orders.add(st["last_words"][0] == one)
            for seat in st["seats"]:
                view = room.view(st, seat)
                for s in (one, two):
                    self.assertEqual(view["players"][s]["cause"], "夜间出局")
                    if seat != s:
                        self.assertNotIn("role", view["players"][s])
            for speaker in st["last_words"][:]:
                self.assertEqual(list(room.pending(st, {})), [speaker])
                st = room.resolve(st, {speaker: {"speech": "记住我的发言"}})
                self.assertEqual(len(room.pending(st, {})), 1)
            self.assertEqual(st["phase"], "day_speech")
            self.assertEqual(request(st, me, "day_speech").count("记住我的发言"), 2)
            self.assertEqual(len(e.speech_order(st)), 6)
        self.assertEqual(orders, {True, False})

    def test_no_leak_between_cloud_local_and_human(self):
        st = table()
        one, two, me = seats(st, "villager")
        st = night(st, one, two)
        st["phase"] = "day_speech"
        wolfs = seats(st, "wolf")
        st["_agency"]["memos"][wolfs[0]] = "PRIVATE_MIND"
        st["_agency"]["history"][wolfs[1]] = [{"changes": {"intent": "PRIVATE_HISTORY"}}]
        st["_agency"]["memos"][me] = "OWN_MEMORY"
        st["remaining_speakers"] = [me]
        models = dict.fromkeys(st["seats"], "openai|test")
        with patch("aiarena.models.connections.token_for", return_value=""), patch("aiarena.models.connections.chat") as chat:
            chat.return_value = ('{"speech":"今天想听听你。"}', {})
            move, row = room.bot(st, (me, "day_speech", {"floor":"base"}), models)
            self.assertTrue(move, row)
            messages = str(chat.call_args.kwargs["messages"])
        self.assertIn("OWN_MEMORY", messages)
        self.assertIn("标准暗牌", messages)
        self.assertIn("3村民", messages)
        for body in (messages, str(room.view(st, me)), str(e.agent_view(st, me))):
            for marker in ("PRIVATE_MIND", "PRIVATE_HISTORY", "PACK_ONLY", "POTION_ONLY", "CHECK_ONLY"):
                self.assertNotIn(marker, body)
        for seat in st["seats"]:
            visible = room.view(st, seat)
            bot = e.agent_view(st, seat)
            self.assertEqual(visible["log"], bot["log"])
            self.assertNotIn("_agency", bot)
            self.assertEqual(bot["memo"], st["_agency"]["memos"].get(seat, ""))
            for target in st["seats"]:
                self.assertEqual(visible["players"][target].get("role", "unknown"), bot["players"][target]["role"])
        # Swapping the hidden cards of two live seats cannot affect this player's input.
        other = deepcopy(st)
        a, b = wolfs[0], seats(st, "hunter")[0]
        for key in ("role", "team", "role_name"):
            x, y = other["players"][a], other["players"][b]
            x[key], y[key] = y[key], x[key]
        self.assertEqual(e.agent_view(st, me), e.agent_view(other, me))
        self.assertEqual(room.view(st, me), room.view(other, me))

    def test_spent_potion_and_hunter_snapshot_never_enter_strategy(self):
        st = table()
        who = seats(st, "witch")[0]
        st["witch_potions"]["heal"] = False
        hunter = seats(st, "hunter")[0]
        hidden = e._hunter_view(st, hunter, actions={s: {"target": hunter} for s in seats(st, "wolf")})
        with patch.object(ai.connections, "token_for", return_value=""), patch.object(
            ai, "build_messages", side_effect=RuntimeError("captured")
        ) as prompt:
            for seat, kind, extra in [(who, "night", {"wolf_target":"A"}), (hunter,"hunter_shot",{"view":hidden})]:
                with self.assertRaisesRegex(RuntimeError, "captured"):
                    room.bot(st, (seat,kind,extra), {seat:"openai|test"})
                self.assertNotIn("wolf_target", prompt.call_args.args[3])
                self.assertNotIn("view", prompt.call_args.args[3])
            self.assertEqual(prompt.call_args.args[0]["players"][who]["role"], "unknown")

    def test_only_a_public_gun_reveals_the_hunter(self):
        st = table()
        hunter = seats(st, "hunter")[0]
        victim, me, _ = seats(st, "villager")
        poisoned = night(st, hunter, hunter)
        self.assertNotIn("role", room.view(poisoned, me)["players"][hunter])
        self.assertEqual(poisoned["last_words"], [hunter])
        self.assertNotIn("death_cause", e.agent_view(poisoned, hunter)["players"][hunter])
        captain = e.wolf_order(st)[-1]
        fired, _ = e.step_night(st, {captain: {"target":hunter}, hunter: {"hunter_target":victim}})
        view = room.view(fired, me)
        self.assertEqual(view["players"][hunter]["role"], "hunter")
        self.assertNotIn("role", view["players"][victim])
        self.assertEqual(fired["last_words"], [hunter, victim])

    def test_exile_keeps_card_and_vote_reason_private(self):
        st = table()
        loser, me, _ = seats(st, "villager")
        st.update(phase="day_vote", day=99)
        votes = {s: {"target":loser, "reason":"PRIVATE_VOTE", "farewell":"PREWRITTEN"} for s in st["seats"]}
        st = room.resolve(st, votes)
        self.assertFalse(st["result"])
        self.assertNotIn("text", room.prompt(st, (me, "day_vote", {})))
        view = room.view(st, me)
        self.assertNotIn("role", view["players"][loser])
        self.assertNotIn("PRIVATE_VOTE", str(view))
        self.assertNotIn("PREWRITTEN", str(view))
        self.assertEqual(view["speaker"], loser)
        st = room.resolve(st, {loser: {"speech": "看到票我才明白。"}})
        self.assertEqual((st["phase"], st["day"]), ("night",100))
        self.assertEqual(st["log"][-2]["type"], "farewell")

    def test_pack_choices_and_explosion_interrupt(self):
        st = table()
        one, two = seats(st, "wolf")
        me = seats(st, "villager")[0]
        choices = room.prompt(st, (one, "night", {}))["choices"]
        for target in (one, two, "pass"):
            self.assertIn(target, choices)
            self.assertEqual(e.choose_wolf_target(st, {one:{"target":target,"final":True}}),
                             None if target == "pass" else target)
        st.update(phase="day_speech", pk=[one,two])
        st["_agency"]["floor"] = {"base": [one, two]}
        self.assertFalse(e.can_explode(st, me))
        st = room.resolve(st, {one: {"explode":True}})
        self.assertEqual(st["phase"], "farewell")
        self.assertEqual(st["last_words"], [one])
        st = room.resolve(st, {one: {"speech": ""}})
        self.assertEqual(st["phase"], "night")
        self.assertFalse(st["pk"])
        self.assertNotIn("floor", st["_agency"])
        self.assertEqual(room.view(st, me)["players"][one]["role"], "wolf")
        e._append_log(st, "whisper", "LATER", seat=two, secret=True)
        self.assertNotIn("LATER", str(room.view(st, one)))
        self.assertNotIn("LATER", str(e.agent_view(st, one)["log"]))

    def test_campaign_pending_dawn_and_sheriff_direction(self):
        st = table(12)
        victim, chief, me, _ = seats(st, "villager")
        st = night(st, victim)
        self.assertTrue(room.view(st, me)["players"][victim]["alive"])
        self.assertNotIn("pending_dawn", room.view(st, me))
        self.assertIs(e.agent_view(st, me)["pending_dawn"], True)
        st, _ = e.step_signup(st, {chief:{"run":True}})
        st, _ = e.step_dawn(st, {})
        st = room.resolve(st, {victim:{"speech":""}})
        self.assertEqual(st["phase"], "direction")
        self.assertEqual(list(room.pending(st, {})), [chief])
        self.assertEqual(room.view(st, me)["speech_order"], [])
        orders = []
        for direction in ("cw","ccw"):
            current = room.resolve(deepcopy(st), {chief:{"direction":direction}})
            order = e.speech_order(current)
            self.assertEqual(room.view(current, me)["speech_order"], order)
            self.assertEqual(order[-1], chief)
            self.assertNotIn(victim, order)
            orders.append(order[:-1])
        self.assertEqual(orders[0], orders[1][::-1])
        self.assertEqual(e.tally_votes(st, {chief:{"target":me}})[1][me], 1.5)


    def test_guest_wolf_explodes_and_cancels_only_this_floor(self):
        api = rooms.Rooms(":memory:", pace=0)
        self.addCleanup(api.db.close)
        game = api._create({"game":"mafia", "size":8, "name":"房主"}, "owner", None)
        state = table()
        guest = next(s for s in seats(state,"wolf") if s != "A")
        bystander = next(s for s in seats(state,"villager") if s != "A")
        for seat in (guest,bystander):
            game["members"][seat] = dict(id="player:"+seat, name="访客"+seat, ready=True)
        game.update(phase="playing", state=state, matchTag="today", answers={})
        state.update(phase="day_speech", remaining_speakers=[guest, bystander])
        api.workers.add(game["id"])
        api._save(game)
        req = SimpleNamespace(server=SimpleNamespace(access=SimpleNamespace(cookie="arena")), headers={})

        def send(seat, action="read", **kw):
            return api.request(req, "spectator", dict(id=game["id"], action=action, **kw),
                               {"id":seat,"name":"访客"+seat,"avatar":None})[0]

        wolf, other = send(guest), send(bystander)
        self.assertNotIn("explodeTicket", other)
        ticket = dict(ticket=wolf["explodeTicket"], match=wolf["match"])
        with self.assertRaises(ValueError):
            send(bystander, "explode", **ticket)
        with self.assertRaises(ValueError):
            send(guest, "explode", ticket="old", match=wolf["match"])
        after = send(guest, "explode", **ticket)
        self.assertEqual(after["state"]["phase"], "farewell")
        self.assertNotIn("explodeTicket", after)
        self.assertEqual(send(bystander)["state"]["players"][guest]["role"], "wolf")
        with self.assertRaises(ValueError):
            send(guest, "explode", **ticket)

    def test_replay_respects_the_seat_and_point_in_time(self):
        api = rooms.Rooms(":memory:", pace=0)
        self.addCleanup(api.db.close)
        game = api._create({"game":"mafia", "size":8, "name":"房主"}, "owner", None)
        st = table()
        one, two, me = seats(st,"villager")
        st = night(st, one, two)
        first = st["last_words"][0]
        replays.checkpoint(game, st)
        for who in st["last_words"][:]:
            st = room.resolve(st, {who: {"speech":"遗言"}})
            replays.checkpoint(game, st)
        st["phase"] = "day_vote"
        st = room.resolve(st, {seat: {"target":me} for seat in st["seats"]})
        game.update(phase="finished", state=st)
        replays.checkpoint(game, st)
        api._save(game)
        mid = game["replay_id"]
        with self.assertRaises(KeyError):
            replays.frame(api.db, lambda _: None, mid, 1, review=True)
        early = replays.frame(api.db, lambda _: me, mid, 1)["state"]
        self.assertTrue(early["dark"])
        self.assertEqual(early["speaker"], first)
        self.assertNotIn("role", early["players"][one])
        self.assertNotIn("role", early["players"][two])
        self.assertEqual(early["players"][one]["cause"], "夜间出局")
        self.assertNotIn("PACK_ONLY", str(early))
        self.assertTrue(early["players"][me]["alive"])
        end = replays.frame(api.db, lambda _: me, mid, st["turn"])["state"]
        self.assertTrue(end["result"])
        self.assertEqual(end["players"][one]["role"], "villager")
        self.assertEqual(end["players"][two]["cause"], "毒杀")


class StandardWindows(unittest.TestCase):
    @staticmethod
    def campaign():
        st = table(12)
        first = night(st, seats(st, "villager")[0])
        return e.step_signup(first, {s: {"run": True} for s in "ADF"})[0]

    def test_microphone_offers_withdraw_only_during_campaign(self):
        st = self.campaign()
        seat = forum.next_speaker(st)[0]
        self.assertIn("withdraw", spec(st, seat, "day_speech").fields)
        self.assertNotIn("withdraw", request(st, seat, "day_speech"))
        pass_floor(st)
        st, _ = e.step_day_vote(st, {"B": {"target": "A"}, "C": {"target": "D"}})
        seat = forum.next_speaker(st)[0]
        self.assertIn("平票辩护", request(st, seat, "day_speech"))
        self.assertNotIn("withdraw", spec(st, seat, "day_speech").fields)

    def test_withdraw_and_runoff_are_different_windows(self):
        st = self.campaign()
        self.assertCountEqual(room.view(st, "B")["speech_order"], "ADF")
        self.assertEqual(forum.floor(st), forum.floor(deepcopy(st)))
        self.assertCountEqual(forum.floor(st)["base"], "ADF")
        st["_agency"]["floor"] = {"base":list("FAD")}
        room.resolve(st, {"F": {"withdraw": True}})
        self.assertCountEqual(room.view(st, "B")["speech_order"], "AD")
        self.assertNotIn("F", forum.floor(st)["base"])
        self.assertNotIn("F", e.voters(st))
        self.assertFalse(e.can_withdraw(st, "F"))
        pass_floor(st)
        votes = {"B": {"target": "A"}, "C": {"target": "D"}}
        st, _ = e.step_day_vote(st, votes)
        self.assertCountEqual(st["pk"], "AD")
        self.assertIn("F", e.voters(st))
        self.assertFalse(e.can_withdraw(st, "A"))
        st["phase"] = "day_vote"
        st, _ = e.step_day_vote(st, votes)
        self.assertEqual((st["phase"], st["sheriff"]), ("dawn", ""))

    def test_public_queue_survives_pass_and_resets_at_runoff(self):
        st = table()
        self.assertEqual(forum.public_order(st), [])
        st["phase"] = "day_speech"
        order = e.speech_order(st)
        for i, seat in enumerate(order):
            view = room.view(st, "A")
            self.assertEqual(view["speaker"], seat)
            self.assertEqual(view["speech_order"], order)
            st = room.resolve(st, {seat: {"speech": "" if i else "先听一轮。"}})
        self.assertEqual(st["phase"], "day_vote")
        st, events = e.step_day_vote(st, {"C": {"target": "A"}, "D": {"target": "B"}})
        order = forum.public_order(st)
        self.assertCountEqual(order, "AB")
        self.assertNotEqual(order, st["pk"])  # This seed reverses the tally order.
        self.assertEqual(order[0], forum.next_speaker(st)[0])
        self.assertEqual(events[-1]["seats"], order)
        self.assertEqual(st["log"][-1]["runoff"], order)
        self.assertIn("、".join(order) + " 号依次辩护", st["log"][-1]["text"])

    def test_withdrawals_are_sequential_and_end_the_election(self):
        st = self.campaign()
        first, second, winner = e.speech_order(st)
        self.assertFalse(e.can_withdraw(st, second))
        before = st["turn"]
        room.resolve(st, {first: {"withdraw": True}})
        room.resolve(st, {second: {"withdraw": True}})
        self.assertEqual(st["turn"], before + 2)
        self.assertEqual((st["sheriff"], st["phase"]), (winner, "dawn"))

    def test_only_current_wolf_may_explode(self):
        st = self.campaign()
        who = forum.next_speaker(st)[0]
        wolf = next(s for s in seats(st, "wolf") if s != who)
        before = deepcopy(st)
        with self.assertRaises(ValueError):
            room.resolve(st, {wolf: {"explode": True}})
        self.assertEqual(st, before)
        st["election"] = [wolf, who]
        st["_agency"]["floor"] = {"base": [wolf, who]}
        room.resolve(st, {wolf: {"explode": True}})
        self.assertEqual(st["last_words"], [wolf])
        self.assertFalse(e.can_explode(st, wolf))
        room.resolve(st, {wolf: {"speech": ""}})
        self.assertEqual(st["phase"], "dawn")
        st, _ = e.step_dawn(st, {})
        self.assertEqual(len(st["last_words"]), 1)
        e.step_words(st, "")
        self.assertEqual(st["phase"], "night")

    def test_campaign_explosion_of_already_dead_wolf(self):
        for poison in (False, True):
            st = self.campaign()
            wolf = seats(st, "wolf")[0]
            st["pending_dawn"] = dict(wolf_target=None if poison else wolf, saved=None,
                                      poisoned=wolf if poison else None)
            if wolf not in st["election"]:
                st["election"].append(wolf)
            st["_agency"]["floor"] = {"base": [wolf]}
            e.explode(st, wolf, [])
            e.step_words(st, "")
            st, _ = e.step_dawn(st, {})
            self.assertEqual(st["phase"], "day_speech")
            self.assertEqual(st["day"], 1)
            self.assertNotIn("last_words", st)
            self.assertEqual(sum(r["type"] == "death" for r in st["log"]), 1)
            self.assertEqual(st["players"][wolf]["death_cause"], "自爆")

    def test_hunter_victim_after_shooter_except_later_nights(self):
        for day in (1, 2):
            st = table()
            hunter = seats(st, "hunter")[0]
            victim = seats(st, "villager")[0]
            st["day"] = day
            st, _ = e.step_night(st, {**{w: {"target": hunter} for w in seats(st, "wolf")},
                                      hunter: {"hunter_target": victim}})
            self.assertEqual(st.get("last_words", []), [hunter, victim] if day == 1 else [])
        st = table()
        st["phase"] = "day_vote"
        st, _ = e.step_day_vote(st, {s: {"target": hunter} for s in st["seats"]}, {"target": victim})
        self.assertEqual(st["last_words"], [hunter, victim])
        e.step_words(st, "")
        e.step_words(st, "")
        self.assertEqual(st["phase"], "night")

    def test_pack_seals_targets_before_potions(self):
        st = table(12)
        st["_agency"]["agreed"] = True
        one, two, three, four = wolves = seats(st, "wolf")
        witch = seats(st, "witch")[0]
        self.assertTrue(set(wolves).issubset(room.pending(st, {})))
        votes = {s: {"target": "pass" if i < 2 else one} for i, s in enumerate(wolves)}
        self.assertNotIn(witch, room.pending(st, {one: votes[one]}))
        chosen = room.pending(st, votes)[witch][2]["wolf_target"]
        self.assertIn(chosen, (None, one))
        self.assertEqual(chosen, e.choose_wolf_target(deepcopy(st), dict(reversed(list(votes.items())))))
        votes[one]["target"] = one
        self.assertEqual(e.choose_wolf_target(st, votes), one)
        votes[three]["target"] = votes[four]["target"] = "pass"
        self.assertIsNone(e.choose_wolf_target(st, votes))
