"""Standard hidden cards, public settlements and per-seat information boundaries."""
import json
import unittest
from copy import deepcopy
from types import SimpleNamespace
from unittest.mock import patch

from aiarena.rooms import service as rooms
from games.mafia import ai, engine as e, forum, player, replays, room


def table(size=8, seed=17):
    state = e.standard(seed, e.default_seats(size))
    forum.enable(state, dict.fromkeys(state["seats"], "local"))
    return state


def seats(state, role):
    return e.alive_seats(state, role=role)


def night(state, target, poison=None):
    captain = ai.wolf_order(state)[-1]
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
                listeners = room.pending(st, {})
                self.assertEqual(set(listeners), {s for s in e.alive_seats(st) if e.can_explode(st, s)})
                legacy = dict(st, dialogue_version=10)
                self.assertEqual(set(room.pending(legacy, {})), set(e.alive_seats(st)))
                self.assertTrue(all(task[1] == "listen" for task in listeners.values()))
                st = room.resolve(st, dict.fromkeys(listeners, {}))
            self.assertEqual(st["phase"], "day_speech")
            self.assertEqual(len(player.public_record(st)["已发表遗言"]), 2)
            self.assertEqual(player.prompt(e.agent_view(st, me), me, "day_speech", {}).count("记住我的发言"), 2)
            self.assertEqual(len(ai.speech_order(st)), 6)
        self.assertEqual(orders, {True, False})

    def test_no_leak_between_cloud_local_and_human(self):
        st = table()
        one, two, me = seats(st, "villager")
        st = night(st, one, two)
        st["phase"] = "day_speech"
        wolfs = seats(st, "wolf")
        st["_agency"]["minds"][wolfs[0]] = {"plan": "PRIVATE_MIND"}
        st["_agency"]["history"][wolfs[1]] = [{"changes": {"intent": "PRIVATE_HISTORY"}}]
        st["_agency"]["minds"][me] = {"plan": "OWN_MEMORY"}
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
            self.assertEqual(set(bot["_agency"]["minds"]), {seat})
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
        hidden = ai._hunter_view(st, hunter, actions={s: {"target": hunter} for s in seats(st, "wolf")})
        with patch.object(ai.connections, "token_for", return_value=""), patch.object(
            player, "prompt", side_effect=RuntimeError("captured")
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
        captain = ai.wolf_order(st)[-1]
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
        st["_agency"].update(hear=True, floor=forum.floor(st))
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
        self.assertNotIn("LATER", str(player.visible(st, one)))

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
            order = ai.speech_order(current)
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
        state.update(phase="day_speech")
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
        def on_mic(st):
            seat, floor = forum.next_speaker(st)
            view = e.agent_view(st, seat)
            return player.prompt(view, seat, "day_speech", {"floor": floor})

        st = self.campaign()
        self.assertIn("withdraw=true", on_mic(st))
        st["phase"] = "day_vote"
        st, _ = e.step_day_vote(st, {"B": {"target": "A"}, "C": {"target": "D"}})
        prompt = on_mic(st)
        self.assertIn("平票辩护", prompt)
        self.assertNotIn("withdraw=true", prompt)

    def test_withdraw_and_runoff_are_different_windows(self):
        st = self.campaign()
        self.assertCountEqual(room.view(st, "B")["speech_order"], "ADF")
        self.assertEqual(forum.floor(st), forum.floor(deepcopy(st)))
        self.assertCountEqual(forum.floor(st)["base"], "ADF")
        st["_agency"]["floor"] = forum.floor(st)
        room.resolve(st, {"F": {"withdraw": True}})
        self.assertCountEqual(room.view(st, "B")["speech_order"], "AD")
        self.assertNotIn("F", forum.floor(st)["base"])
        self.assertNotIn("F", e.voters(st))
        self.assertFalse(e.can_withdraw(st, "F"))
        st["phase"] = "day_vote"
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
        order = ai.speech_order(st)
        for i, seat in enumerate(order):
            view = room.view(st, "A")
            self.assertEqual(view["speaker"], seat)
            self.assertEqual(view["speech_order"], order)
            st = room.resolve(st, {seat: {"speech": "" if i else "先听一轮。"}})
            if st["_agency"].get("hear"):
                self.assertEqual(forum.public_order(st), order)
                st = room.resolve(st, {s: {"request": False} for s in room.pending(st, {})})
        self.assertEqual(st["phase"], "day_vote")
        st, _ = e.step_day_vote(st, {"C": {"target": "A"}, "D": {"target": "B"}})
        self.assertCountEqual(forum.public_order(st), "AB")
        self.assertEqual(forum.public_order(st)[0], forum.next_speaker(st)[0])

    def test_retire_together_and_live_withdrawal(self):
        for retired, winner in (("AD", "F"), ("ADF", "")):
            st = self.campaign()
            who = forum.next_speaker(st)[0]
            room.resolve(st, {who: {"speech": "我上警"}})
            before = st["turn"]
            room.resolve(st, {s: {"withdraw": True} for s in retired})
            self.assertEqual(st["turn"], before)
            self.assertEqual(st["sheriff"], winner)
            self.assertNotIn("hear", st["_agency"])
            self.assertEqual(st["phase"], "dawn")

    def test_preempt_unpublished_speech_and_other_skill(self):
        st = self.campaign()
        wolves = seats(st, "wolf")
        who = forum.next_speaker(st)[0]
        wolf = next(s for s in wolves if s != who)
        st["_agency"]["caught"] = {wolf: {"explode": True}}
        st["_agency"]["due"] = {wolf: False}
        room.resolve(st, {who: {"speech": "这句不能出现"}, "F": {"withdraw": True}})
        self.assertFalse(any("这句不能出现" in r["text"] or r["type"] == "withdraw" for r in st["log"]))
        self.assertEqual(st["last_words"], [wolf])
        self.assertNotIn("caught", st["_agency"])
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


class PersonalDialogue(unittest.TestCase):
    def setUp(self):
        self.st = st = table()
        st.update(phase="day_speech")
        self.me = seats(st, "villager")[0]
        self.author = seats(st, "wolf")[0]
        forum.enable(st, {self.me: "gemini|models/gemini-3.5-flash-lite"})
        st["_agency"]["humans"] = [self.author]
        st["_agency"]["floor"] = dict(forum.floor(st), base=[self.author, self.me])
        room.resolve(st, {self.author: {"speech": "我觉得gemini很可疑"}})

    def listen(self, seat, data):
        return player.validate(self.st, seat, "listen", data, {"can_bid": False}, ai._validate)

    def test_microphone_only_changes_public_turns(self):
        me = self.me
        # Compatibility of v10's microphone-only change with v5 snapshots.
        view = dict(e.agent_view(self.st, me), dialogue_version=10)
        before = dict(view, dialogue_version=5)
        disabled = dict(view, dialogue_off=["microphone"])

        def request(v, phase):
            extra = {"round": 1, "captain": me, "floor": "base"}
            return player.system(v, me, phase), player.prompt(v, me, phase, extra)

        for phase in ("listen", "night", "whisper", "day_vote", "direction", "badge", "signup", "hunter_shot"):
            with self.subTest(phase=phase):
                self.assertEqual(request(view, phase), request(before, phase))
        for phase in ("day_speech", "farewell"):
            self.assertNotEqual(request(view, phase), request(before, phase))
            self.assertEqual(request(disabled, phase), request(before, phase))
            self.assertIn("pass=true", request(view, phase)[1])
        wolf = seats(self.st, "wolf")[1]
        live = e.agent_view(self.st, wolf)
        self.assertIn("explode=true", player.prompt(live, wolf, "day_speech", {}))
        self.assertNotIn("explode=true", player.prompt(live, wolf, "farewell", {}))
        self.assertNotIn("explode=true", player.prompt(view, me, "day_speech", {}))

    def test_microphone_projects_only_local_notes_and_preserves_raw_human_speech(self):
        st, me = self.st, self.me
        author = self.author
        teammate = next(s for s in st["seats"] if s not in (me, author))
        st["_agency"]["minds"][me] = {"focus": [1], "plan": "等他说完", "emotion": "纳闷",
                                     "pending": "想问那一票", "beliefs": {author: "说法变了"}}
        st["_agency"]["minds"][teammate] = {"pending": "PRIVATE_OTHER"}
        e._append_log(st, "wolf_chat", "PRIVATE_PACK", seat=author, secret=True)
        e._append_log(st, "speech", f"{me} 号，我投过你吗", seat=teammate)
        e._append_log(st, "speech", f"{me} 号，你别转移话题", seat=author)
        snapshot = deepcopy(st)
        prompt = player.prompt(e.agent_view(st, me), me, "day_speech", {})
        self.assertNotIn("PRIVATE_", prompt)
        self.assertIn(f"{me} 号，你别转移话题", prompt)
        self.assertIn("Gemini，我投过你吗", prompt)
        for text in ("纳闷", "想问那一票", "等他说完", "说法变了", "我觉得gemini很可疑"):
            self.assertEqual(prompt.count(text), 1)
        self.assertEqual(st, snapshot)

    def test_microphone_sends_one_decision_without_rewriting_or_exposing_notes(self):
        st, me = self.st, self.me
        key = "openai|gpt-6-luna"
        line = "我昨天明明投了你，你怎么又说我没投？"
        with patch("aiarena.models.connections.token_for", return_value=""), patch("aiarena.models.connections.chat") as chat:
            chat.return_value = (player.compact({"speech": line, "mind": {"pending": None},
                                                 "reply_to": self.author, "gesture": "shake"}), {})
            move, rec = ai._call_model(st, me, key, "day_speech", {me: key}, extra={"floor": "base"})
        chat.assert_called_once()
        self.assertFalse(rec["failed"])
        self.assertEqual(move["speech"], line)
        self.assertEqual(move["reply_to"], self.author)
        self.assertEqual(move["gesture"], "shake")
        self.assertEqual(move["_mind"], {"pending": None})
        self.assertNotIn("suspect", move)
        self.assertNotIn("intent", move)

    def test_spoken_context_preserves_focus_across_a_hidden_event(self):
        st, me = self.st, self.me
        e._append_log(st, "wolf_chat", "PRIVATE", seat=self.author, secret=True)
        e._append_log(st, "speech", "只有我注意到吗", seat=self.author)
        idx = len(player.visible(st, me))
        st["_agency"]["minds"][me] = {"seen": idx, "focus": [idx],
                                     "pending": f"想问{me}号刚才那句",
                                     "relations": {self.author: f"质疑{me}号"}}
        before = deepcopy(st)
        view = e.agent_view(st, me)
        prompt = player.prompt(view, me, "day_speech", {})
        event = json.loads(prompt)["完整可见记录"][idx-1]
        self.assertTrue(event["我曾留意"])
        self.assertEqual(event["事件类型"], "发言")
        self.assertEqual(prompt.count("只有我注意到吗"), 1)
        self.assertIn(f"想问{me}号刚才那句", prompt)
        self.assertIn(f"质疑{me}号", prompt)
        self.assertNotIn("PRIVATE", prompt)
        self.assertEqual(st, before)
        old = dict(view, dialogue_version=9)
        self.assertNotIn("★", player.prompt(old, me, "day_speech", {}))
        self.assertEqual(player.prompt(old, me, "listen", {}),
                         player.prompt(dict(view, dialogue_version=10), me, "listen", {}))
        self.assertNotIn("PRIVATE", player.prompt(view, me, "listen", {}))

    def test_speaker_hears_dawn_and_farewell_once_after_listening(self):
        st = table()
        witch = seats(st, "witch")[0]
        dead = seats(st, "villager")[0]
        st = night(st, dead)
        e._append_log(st, "farewell", "昨晚我没用药", seat=dead)
        st["phase"] = "day_speech"
        st["_agency"]["minds"][witch] = {"seen": len(player.visible(st, witch)), "pending": "是平安夜吗"}
        def opening(seat):
            return player.prompt(e.agent_view(st, seat), seat, "day_speech", {})
        prompt = opening(witch)
        self.assertEqual(prompt.count("昨晚我没用药"), 1)
        self.assertNotIn("尚无公开发言", prompt)
        self.assertIn("是平安夜吗", prompt)
        dawn = json.loads(prompt)["当前桌面（公开事实）"]["昨晚"]
        self.assertEqual(dawn["出局者"][0]["席位"], dead)
        self.assertFalse(dawn["平安夜"])
        self.assertIn('"解药":"没用过"', prompt)
        self.assertNotIn("你实际用药", opening(seats(st, "seer")[0]))

    def test_no_early_dawn_or_unpublished_potion_information(self):
        st = StandardWindows.campaign()
        me = forum.next_speaker(st)[0]
        def opening():
            return player.prompt(e.agent_view(st, me), me, "day_speech", {})
        before = opening()
        self.assertIn("尚未公布", before)
        self.assertNotIn("非平安夜", before)
        st["pending_dawn"]["wolf_target"] = me
        st["last_night"]["killed"] = [me]
        self.assertEqual(opening(), before)

    def test_repeat_request_communicates_limit_without_inserting_or_cutting_speech(self):
        key = "openai|gpt-6-luna"
        too_long = "太" * (player.SPEECH_LIMIT + 1)
        answer = "等下，你昨天投的谁啊？"
        for phase in ("day_speech", "farewell"):
            with self.subTest(phase=phase), patch("aiarena.models.connections.token_for", return_value=""), patch("aiarena.models.connections.chat") as chat:
                chat.side_effect = [(player.compact({"speech": line}), {}) for line in (too_long, answer)]
                move, rec = ai._call_model(self.st, self.me, key, phase, {self.me: key}, extra={"floor": "base"})
                self.assertFalse(rec["failed"])
                self.assertEqual(move["speech"], answer)
                self.assertEqual(chat.call_count, 2)
                repair = chat.call_args.kwargs["messages"][-1]["content"]
                self.assertIn(str(player.SPEECH_LIMIT), repair)
                self.assertNotIn(too_long, repair)

    def test_attention_and_unread_are_local_and_revocable(self):
        st, me = self.st, self.me
        self.assertEqual(st["log"][-1]["mentions"], [me])
        self.assertIn(me, room.pending(st, {}))
        preview = player.prompt(st, me, "listen", {})
        self.assertIn("我觉得gemini很可疑", preview)
        self.assertNotIn("首次建立", preview)
        self.assertNotIn("申请发言", preview)
        self.assertIsNone(self.listen(me, {"unrelated": True}))
        self.assertIsNotNone(self.listen(me, {}))
        self.assertFalse(self.listen(me, {"request": True, "expression": "doubt"})["request"])
        count = len(player.visible(st, me))
        move = self.listen(me, {"mind": {"focus": [count], "pending": "问他", "emotion": "困惑"}})
        late = self.listen(me, {"mind": {"pending": "迟到"}})
        room.resolve(st, {me: move})
        player.remember(st, me, late, "listen")
        mem = st["_agency"]["minds"][me]
        self.assertEqual(mem["pending"], "问他")
        for i in range(8):
            e._append_log(st, "speech", f"第{i}句", seat=self.author)
        for value in ([0], [True], [count + 100], ["2"]):
            self.assertNotIn("focus", self.listen(me, {"mind": {"focus": value}, "pass": True})["_mind"])
        player.remember(st, me, self.listen(me, {}), "listen")
        self.assertIn("我觉得gemini很可疑", player.prompt(st, me, "day_speech", {}))
        player.remember(st, me, self.listen(me, {"mind": {"focus": [], "pending": None, "emotion": None}}), "listen")
        self.assertTrue({"pending", "emotion", "focus"}.isdisjoint(mem))
        self.assertNotIn("问他", player.prompt(st, me, "listen", {}))

    def test_skill_needs_explicit_decision_and_optional_failure_is_unread(self):
        st, me = self.st, self.me
        wolf = seats(st, "wolf")[1]
        self.assertIsNone(self.listen(wolf, {}))
        self.assertIsNone(self.listen(wolf, {"expression": "agree"}))
        self.assertIsNotNone(self.listen(wolf, {"explode": False}))
        self.assertTrue(self.listen(wolf, {"explode": True})["explode"])
        answers = {}
        tasks = room.pending(st, {})
        for s in (me, wolf):
            room.accept(st, answers, s, tasks[s], "original", None, {"failed": "超时"})
        self.assertNotIn(wolf, answers)
        self.assertEqual(answers[me], {"_unread": True})
        self.assertEqual(set(st["_agency"]["retry"]), {f"listen/{wolf}/{wolf}/"})
        room.resolve(st, {**answers, wolf: self.listen(wolf, {"explode": False})})
        self.assertNotIn(me, st["_agency"]["minds"])
        self.assertEqual(forum.next_speaker(st)[0], me)
        self.assertIn("我觉得gemini很可疑", player.prompt(st, me, "day_speech", {}))

    def test_opponent_cards_and_other_notes_are_invisible(self):
        st = self.st
        def request():
            v = e.agent_view(st, self.me)
            return player.system(v, self.me, "listen") + player.prompt(v, self.me, "listen", {})
        before = request()
        a, b = seats(st, "wolf")[1], seats(st, "seer")[0]
        st["players"][a], st["players"][b] = st["players"][b], st["players"][a]
        st["_agency"]["minds"][a] = {"pending": "PRIVATE"}
        e._append_log(st, "wolf_chat", "SECRET", seat=b, secret=True)
        self.assertEqual(before, request())

    def test_full_floor_on_decision_and_listen(self):
        st, me = self.st, self.me
        speaker = next(s for s in st["seats"] if s not in (me, self.author))
        e._append_log(st, "speech", "昨晚查了第一位", seat=speaker)
        for i in range(6):
            e._append_log(st, "speech", f"第{i}条", seat=self.author)
        player.remember(st, me, self.listen(me, {}), "listen")
        e._append_log(st, "speech", "刚刚开口", seat=self.author)
        hearing = player.prompt(st, me, "listen", {})
        self.assertEqual(hearing.count("昨晚查了第一位"), 1)
        self.assertIn("刚刚开口", hearing)
        for phase in ("day_speech", "day_vote"):
            request = player.prompt(st, me, phase, {})
            self.assertEqual(request.count("昨晚查了第一位"), 1)
            self.assertEqual(request.count("刚刚开口"), 1)

    def test_published_ballots_and_available_speakers_have_names(self):
        st, me = self.st, self.me
        names = st["_cast"]["names"]
        dead = next(s for s in st["seats"] if s not in (me, self.author))
        st["players"][dead]["alive"] = False
        e._append_log(st, "vote", "", seat=dead, target=me)
        e._append_log(st, "vote", "", seat=self.author, target=dead, secret=True)
        st["_agency"]["floor"]["base"] = [me]
        st["_agency"]["minds"][me] = {"pending": "先前想问"}
        request = player.prompt(st, me, "day_speech", {})
        facts = json.loads(request)["当前桌面（公开事实）"]
        vote, = facts["已公布票型"][0]["选票"]
        self.assertEqual(vote["投票人"]["昵称"], names[dead])
        self.assertEqual(vote["投给"]["昵称"], "Gemini")
        self.assertEqual(facts["已出局不能再答"][0]["昵称"], names[dead])
        self.assertEqual(facts["你之后还能开麦"], [])
        self.assertLess(request.index("先前想问"), request.index("当前桌面"))
        self.assertIn("投向", player.public_record(st)["已公布票型"][0])

    def test_badge_rules_and_private_check_match_this_table(self):
        for size in (6, 8, 12):
            st = table(size)
            seer = seats(st, "seer")[0]
            target = seats(st, "wolf")[0]
            forum.enable(st, {target: "gemini|models/gemini-3.5-flash-lite"})
            st["seer_checks"] = [{"day": 1, "target": target, "team": "wolf"}]
            v = e.agent_view(st, seer)
            self.assertEqual("无警徽" in player.system(v, seer, "day_speech"), size != 12)
            check, = json.loads(player.prompt(v, seer, "day_speech", {}))["私人信息（本人已知）"]["你的查验"]
            self.assertEqual((check["查验对象"]["昵称"], check["查验结果"]), ("Gemini", "狼"))
            other = e.agent_view(st, target)
            self.assertNotIn('你的查验', player.prompt(other, target, "day_speech", {}))

    def test_low_effort_exhaustion_is_scoped_to_the_affected_route(self):
        key = "flyingrtx|workbuddy_4080:deepseek-v4.1-flash"
        for phase in ("day_speech", "day_vote", "whisper", "night"):
            self.assertTrue(ai._prefer_direct(self.st, self.me, key, phase, "low"))
            self.assertFalse(ai._prefer_direct(self.st, self.me, "openai|gpt-6-luna", phase, "low"))
        opts = {"mode": "auto", "effort": "low", "budget": 4096}
        wolf = self.author
        self.st.update(phase="night")
        with patch("aiarena.models.connections.token_for", return_value=""), patch("aiarena.models.connections.call") as call, \
                patch("aiarena.models.connections.settings", return_value=opts):
            call.return_value = {"choices": [{"message": {"content": '{"pass":true}'}}]}
            for mode, effort in (("auto", "none"), ("on", "low")):
                opts["mode"] = mode
                move, row = ai._call_model(self.st, wolf, key, "whisper", {wolf: key},
                                           extra={"round": 1, "captain": wolf})
                self.assertFalse(row["failed"])
                self.assertEqual(move["speech"], "")
                self.assertEqual(call.call_args.args[2]["reasoning_effort"], effort)

    def test_a_passed_farewell_is_not_a_closed_day_microphone(self):
        st = table()
        dead, me, _ = seats(st, "villager")
        st = night(st, dead)
        e.step_words(st, "")
        self.assertNotIn("自动闭麦", player.prompt(st, me, "day_speech", {}))
        self.assertEqual(st["log"][-1]["phase"], "farewell")

    def test_same_nickname_plus_seat_is_normalized_in_both_orders(self):
        from games.mafia import identity, names
        models = {"A": "gemini|models/gemini-3.5-flash-lite",
                  "B": "flyingrtx|workbuddy_4080:hy4.1-flash"}
        cast = identity.cast("AB", models)
        original = "混元四B刚才点了A号Gemini"
        self.assertEqual(identity.shorten(cast, original), "混元四刚才点了Gemini")
        self.assertEqual(names.speaker_text(models)(original), "混元四刚才点了Gemini")
        self.assertEqual(identity.shorten(cast, "GeminiB发言"), "GeminiB发言")
        self.assertEqual(identity.display_log([dict(seat="A", text=original, type="speech")],
                                              cast["names"], {"A"})[0]["text"], original)

    def test_display_end_does_not_wait_for_observers_or_mark_them_read(self):
        from threading import Event
        release = Event()
        st, me = self.st, self.me
        wolf = seats(st, "wolf")[1]
        tasks = {s: room.pending(st, {})[s] for s in (me, wolf)}
        models = dict.fromkeys(tasks, "fixture|example")
        def decide(snapshot, task, routes):
            if task[0] == me:
                release.wait(2)
                return self.listen(me, {"expression": "annoyed"}), None
            return self.listen(wolf, {"explode": False}), None
        lit = []
        try:
            with patch.object(room, "display_seconds", return_value=.04):
                results = list(room.batch(st, tasks, models, models.values(), decide, current=lambda: True,
                                          acting=lambda *args: lit.append(args)))
        finally:
            release.set()
        self.assertEqual(lit, [])
        answers = {}
        for slot, move, row in results:
            room.accept(st, answers, slot, tasks[slot], models[slot], move, row)
        self.assertEqual(answers[me], {"_unread": True})
        room.resolve(st, answers)
        self.assertNotIn(me, st["_agency"]["minds"])
        self.assertNotIn("reactions", st["log"][-1])
        self.assertNotIn("retry", st["_agency"])

    def test_two_explosions_are_sealed_before_resolving_in_stable_order(self):
        st = self.st
        contenders = seats(st, "wolf")
        outcomes = []
        for sequence in (contenders, contenders[::-1]):
            clone = deepcopy(st)
            prior = clone["turn"]
            room.resolve(clone, {s: {"explode": True} for s in sequence})
            self.assertEqual(clone["turn"], prior)
            self.assertEqual(len(clone["last_words"]), 1)
            outcomes.append(clone["last_words"][0])
        self.assertEqual(outcomes[0], outcomes[1])
