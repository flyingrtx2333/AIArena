"""Sealed night, public dawn and private observations in standard dark rooms."""
import unittest
from copy import deepcopy
from unittest.mock import patch

from checks.test_mafia_dark import seats, table
from checks.mafia_fixtures import request
from aiarena.rooms import service as rooms
from games.mafia import engine as e, identity, replays, room


def votes(st, target):
    return {s: {"target": target} for s in seats(st, "wolf")}


class NightInformation(unittest.TestCase):
    def setUp(self):
        self.api = rooms.Rooms(":memory:", pace=0)
        self.addCleanup(self.api.db.close)

    def desk(self, st, answers):
        game = self.api._create({"game": "mafia", "size": len(st["seats"]), "name": "房主"}, "owner", None)
        for s in st["seats"][1:]:
            game["members"][s] = dict(id="player:" + s, name=st["_cast"]["names"][s], ready=True)
        game.update(phase="playing", state=st, answers=answers)
        return game

    def test_private_knife_even_when_no_legal_potion(self):
        for size in (6, 8, 12):
            for empty in (False, True):
                st = table(size)
                st["day"] = 2
                st["_agency"]["agreed"] = True
                witch = seats(st, "witch")[0]
                seer = seats(st, "seer")[0]
                st["witch_potions"]["poison"] = False
                choices = votes(st, "pass" if empty else witch)
                desk = self.desk(st, choices)
                last = next(reversed(choices))
                partial = dict(desk, answers={k: v for k, v in choices.items() if k != last})
                self.assertNotIn("witch_sight", str(rooms._view(partial, witch)))
                self.assertEqual(list(rooms._tasks(desk)), [seer])
                notice = rooms._view(desk, witch)["state"]["log"][-1]
                self.assertEqual(notice["type"], "witch_sight")
                self.assertIn("没有刀口" if empty else "不能自救", notice["text"])
                self.assertNotIn("witch_sight", str(rooms._view(desk, seer)))
                choices[seer] = {"target": witch}
                self.assertEqual(room.pending(st, choices), {})
                nxt = room.resolve(st, choices)
                self.assertTrue(nxt["witch_potions"]["heal"])
                for seat in st["seats"]:
                    visible = room.view(nxt, seat)["log"]
                    self.assertEqual(visible, e.agent_view(nxt, seat)["log"])
                    sights = [r for r in visible if r["type"] == "witch_sight"]
                    self.assertEqual(len(sights), int(seat == witch))
                self.assertIn(notice, rooms._view(dict(desk, state=nxt, answers={}), witch)["state"]["log"])
                history = request(nxt, witch, "day_vote")
                self.assertIn("第2夜：今晚", history)
                self.assertIn("没有刀口" if empty else "不能自救", history)

    def test_witch_can_see_before_using_heal_but_never_after(self):
        st = table()
        st["_agency"]["agreed"] = True
        witch = seats(st, "witch")[0]
        target = seats(st, "villager")[0]
        choices = votes(st, target)
        first, _ = e.step_night(st, {**choices, witch: {"action": "save"}})
        e.start_night(first)
        task = room.pending(first, votes(first, witch))[witch]
        self.assertIsNone(task[2]["wolf_target"])
        self.assertNotIn("被刀", room.prompt(first, task)["title"])
        second, _ = e.step_night(first, {**votes(first, witch), witch: {"action": "pass"}})
        self.assertEqual([(r["day"], r["target"]) for r in second["log"] if r["type"] == "witch_sight"],
                         [(1, target)])

    def test_public_dawn_precedes_shot_and_matches_final_announcement(self):
        for size in (8, 12):
            st = table(size)
            st["_agency"]["agreed"] = True
            hunter = seats(st, "hunter")[0]
            witch = seats(st, "witch")[0]
            poison, bystander, victim = seats(st, "villager")[:3]
            choices = votes(st, hunter)
            choices[witch] = {"action": "poison", "target": poison, "note": "ONLY_WITCH"}
            choices[seats(st, "seer")[0]] = {"target": poison, "note": "ONLY_SEER"}
            if size == 12:
                self.assertNotIn("shot", room.pending(st, choices))
                st = room.resolve(st, choices)
                self.assertIn("首夜结果尚未公布", request(st, hunter, "signup"))
                st, _ = e.step_signup(st, {hunter: {"run": True}})
                choices = {}
                self.assertNotIn("pending_dawn", e._hunter_view(st, hunter, actions={}))
            original = deepcopy(st)
            desk = self.desk(st, choices)
            task = room.pending(st, choices)["shot"]
            view = task[2]["view"]
            self.assertNotIn("pending_dawn", view)
            self.assertCountEqual(view["last_night"]["killed"], [hunter, poison])
            self.assertEqual(view["result"], "")
            watcher = rooms._view(desk, bystander)
            human = rooms._view(desk, hunter)
            self.assertNotIn("prompt", watcher)
            self.assertEqual(watcher["state"]["phase"], "dawn")
            self.assertEqual(watcher["state"]["log"][-1], human["state"]["log"][-1])
            self.assertEqual(human["prompt"]["hint"], human["state"]["log"][-1]["text"])
            self.assertNotIn("ONLY_", str(watcher) + str(human))
            for dead in (hunter, poison):
                self.assertFalse(watcher["state"]["players"][dead]["alive"])
                self.assertNotIn("role", watcher["state"]["players"][dead])
                self.assertIn(st["_cast"]["names"][dead], human["prompt"]["hint"])
                self.assertNotIn(dead, human["prompt"]["choices"])
            with patch("aiarena.models.connections.token_for", return_value=""), patch("aiarena.models.connections.chat") as chat:
                chat.return_value = ('{"target":"pass","thought":"不想误伤"}', {})
                move, rec = room.bot(st, task, {hunter: "openai|test"})
                self.assertFalse(rec["failed"])
                self.assertEqual(move["target"], "")
                sent = chat.call_args.kwargs
                prompt = sent["messages"][1]["content"]
                self.assertNotIn("尚未公布", prompt)
                self.assertNotIn("ONLY_", str(sent))
                self.assertNotIn("毒杀", prompt)
                for dead in (hunter, poison):
                    self.assertIn(st["_cast"]["names"][dead], prompt.split("已出局：")[1].splitlines()[0])
                self.assertEqual(set(sent["tools"][0]["function"]["parameters"]["properties"]["target"]["enum"]),
                                 set(human["prompt"]["choices"]))
            self.assertEqual(st, original)
            with self.assertRaises(ValueError):
                self.api._act(desk, hunter, dict(ticket=human["prompt"]["ticket"], choice=poison))
            self.api._act(desk, hunter, dict(ticket=human["prompt"]["ticket"], choice=victim))
            nxt = desk["state"]
            self.assertEqual(nxt["log"][:len(view["log"])], view["log"])
            self.assertEqual(nxt["last_words"], view["last_night"]["killed"] + [victim])
            self.assertEqual(nxt["log"][-1]["type"], "hunter")
            if size == 12:
                self.assertEqual(set(room.pending(nxt, {})), {"badge"})
                self.assertNotIn(victim, e.eligible_seats(nxt))
                nxt = room.resolve(nxt, {"badge": {"target": bystander}})
                self.assertEqual(nxt["sheriff"], bystander)
                self.assertEqual(list(room.pending(nxt, {})), nxt["last_words"][:1])

    def test_saved_or_poisoned_hunter_has_no_shot(self):
        st = table()
        st["_agency"]["agreed"] = True
        hunter = seats(st, "hunter")[0]
        for action in ("save", "poison"):
            moves = votes(st, hunter)
            moves[seats(st, "witch")[0]] = {"action": action, "target": hunter}
            moves[seats(st, "seer")[0]] = {"target": hunter}
            self.assertFalse(room.pending(st, moves))
            self.assertEqual(room.resolve(deepcopy(st), moves)["players"][hunter]["alive"], action == "save")

    def test_campaign_explosion_reports_only_new_casualties(self):
        for case in ("knife", "poison", "both", "other", "empty", "saved"):
            st = table(12)
            wolf, ally = seats(st, "wolf")[:2]
            other = seats(st, "villager")[0]
            choices = votes(st, "pass" if case in ("empty", "poison") else wolf)
            if case in ("poison", "both", "other"):
                choices[seats(st, "witch")[0]] = {"action": "poison", "target": other if case == "other" else wolf}
            if case == "saved":
                choices[seats(st, "witch")[0]] = {"action": "save"}
            st, _ = e.step_night(st, choices)
            st, _ = e.step_signup(st, {wolf: {"run": True}, ally: {"run": True}})
            st["_agency"]["floor"] = {"base": [wolf, ally]}
            e.explode(st, wolf, [])
            e.step_words(st, "")
            st, _ = e.step_dawn(st, {})
            self.assertEqual(sum(r["type"] == "death" and r["target"] == wolf for r in st["log"]), 1)
            report = request(st, ally, "day_speech")
            if case == "other":
                self.assertEqual(st["last_words"], [other])
                self.assertIn(st["_cast"]["names"][other], report.split("已出局：")[1].splitlines()[0])
            elif case in ("empty", "saved"):
                self.assertTrue(any("平安夜" in r["text"] for r in st["log"]))
            else:
                self.assertIn("昨夜没有其他玩家出局", report)
                self.assertNotIn("平安夜", report)
                self.assertNotIn("平安夜", str(st["log"]))
                self.assertFalse(st["last_night"]["killed"])

    def test_human_empty_knife_note_remains_pack_only_including_replay(self):
        st = table()
        wolf, ally = seats(st, "wolf")
        observer = seats(st, "villager")[0]
        st["_agency"].update(agreed=True, humans=[wolf])
        text = "我要留他一晚：明天再看 A 号"
        game = self.desk(st, {})
        self.api._act(game, wolf, dict(ticket=rooms._view(game, wolf)["prompt"]["ticket"], choice="pass", text=text))
        self.assertNotIn(text, str(rooms._view(game, ally)))
        choice = game["answers"][wolf]
        nxt, events = e.step_night(st, {wolf: choice, ally: {"target": "pass"}})
        self.assertEqual(events[0]["note"], text)
        self.assertEqual(nxt["wolf_history"][0]["note"], text)
        self.assertFalse(nxt["last_night"]["killed"])
        self.assertIn(text, request(nxt, ally, "day_speech"))
        self.assertNotIn(text, request(nxt, observer, "day_speech"))
        for seat in st["seats"]:
            lines = identity.display_log(room.view(nxt, seat)["log"], st["_cast"]["names"], [wolf])
            self.assertEqual(text in str(lines), seat in (wolf, ally))
        game.update(state=nxt, answers={})
        replays.checkpoint(game, nxt)
        nxt.update(result="好人阵营胜", winner_team="good", phase="done")
        game.update(phase="finished")
        self.api._save(game)
        for review in (False, True):
            for s in (wolf, ally, observer):
                frame = replays.frame(self.api.db, lambda _: s, game["replay_id"], nxt["turn"], review=review)
                self.assertEqual(text in str(frame), s != observer)
