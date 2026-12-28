"""Nickname grounding and private actions on mixed human/model tables."""
import copy
import json
import unittest
from unittest.mock import patch

from games.mafia import multiplayer as council_table
from aiarena.rooms import service as rooms
from games.mafia import ai, engine, forum, identity, player, recovery, room
from games.mafia.memory import TableMemory


GPT, GEMINI, HY, FISH, DOUBAO, QWEN = recovery.POOL
MODELS = dict(B="openrouter|zhipu/glm-5.4", C=FISH, D=HY, E=GPT, F=GEMINI)


def table():
    state = engine.new_state(4041, free_interruption=True)
    state["phase"] = "day_speech"
    desk = dict(id="fixture", game="mafia", phase="playing", ticket="first", paused=False,
                members={"A": {"id": "owner", "name": "小舟", "ready": True}},
                models={"A": "local", **MODELS}, state=state, answers={})
    council_table._enable_council(desk, state)
    return desk


def speak(st, text):
    task = room.pending(st, {})["A"]
    room.resolve(st, {"A": room.human(st, task, "done", text)})


class IdentityTest(unittest.TestCase):
    def test_labels_are_the_actual_table_and_not_the_backup(self):
        desk = table()
        st = desk["state"]
        names = {s: p["name"] for s, p in rooms._view(desk, "A")["seats"].items()}
        self.assertEqual(names, dict(A="小舟", B="智谱", C="蓝色大肥鱼", D="混元四", E="GPT", F="Gemini"))
        st["players"]["B"].update(alive=False, death_day=1, death_turn=1, death_cause="放逐")
        st["_agency"]["minds"]["E"] = {"plan": "PRIVATE"}
        for phase in ("listen", "day_speech", "day_vote", "night", "whisper", "hunter_shot", "signup", "badge"):
            prompt = player.prompt(st, "F", phase, dict(can_bid=True, floor="base", round=1, captain="C"))
            self.assertEqual(json.loads(prompt.splitlines()[0])["座位昵称"], names)
            self.assertNotIn("PRIVATE", prompt)
            self.assertNotIn("openrouter|", prompt)

        speak(st, "我觉得gemini很可疑")
        jobs = {"F": room.pending(st, {})["F"]}
        for _ in range(2):
            room.accept(st, {}, "F", jobs["F"], GEMINI, None, {"failed": "upstream"})
        with patch("aiarena.models.connections.token_for", return_value=""), patch("aiarena.models.connections.chat") as chat:
            chat.side_effect = [("{}", {}), ('{"request":true}', {})]
            [(_, move, row)] = room.batch(st, jobs, MODELS, {GPT, GEMINI}, room.bot, current=lambda: True)
            self.assertTrue(move["request"])
            self.assertEqual(row["model"], GPT)
            self.assertEqual(chat.call_count, 2)
            for call in chat.call_args_list:
                user = call.kwargs["messages"][1]["content"]
                info = json.loads(user.splitlines()[0])
                self.assertEqual(info["你"], "F")
                self.assertEqual(info["座位昵称"], names)
                self.assertIn("最近提到你", user)
                self.assertIn('"refs":{"gemini":"F"}', user)
                self.assertNotIn("PRIVATE", user)

    def test_human_mentions_do_not_assign_suspects_or_force_a_reply(self):
        desk = table()
        st = desk["state"]
        st["_agency"]["minds"] = {s: {"listen":"turn"} for s in "BCDEF"}
        text = "我保 @ＧｅＭｉＮｉ，想听蓝色大肥鱼、glm 和 4号解释。"
        speak(st, text)
        event = st["log"][-1]
        self.assertEqual(event["text"], text)
        self.assertEqual(rooms._view(desk, "A")["state"]["log"][-1]["text"], text)
        self.assertEqual(event["mentions"], ["F", "C", "B", "D"])
        self.assertFalse(event["target"])
        self.assertEqual(set(room.pending(st, {})), set("BCDF"))
        room.resolve(st, {s: {"request":False} for s in "BCDF"})
        self.assertEqual(forum.next_speaker(st), ("B", "base"))

    def test_competing_requests_and_last_speech(self):
        st = table()["state"]
        speak(st, "我觉得gemini很可疑")
        room.resolve(st, {s: {"request":s in "BF"} for s in "BCDEF"})
        self.assertEqual(tuple(forum.next_speaker(st)), ("F", "interrupt"))
        self.assertEqual(forum.floor(st)["base"], list("BCDEF"))

        st = table()["state"]
        f = st["_agency"]["floor"] = forum.floor(st)
        f.update(base=["A"], remaining=0)
        speak(st, "双子座，你说呢？")
        jobs = room.pending(st, {})
        self.assertEqual([s for s, t in jobs.items() if t[2]["can_bid"]], ["F"])
        room.resolve(st, {s: {"request": s == "F"} for s in jobs})
        self.assertEqual(tuple(forum.next_speaker(st)), ("F", "interrupt"))
        room.resolve(st, {"F": {"speech":"小舟，我不同意。", "reply_to":"A"}})
        self.assertTrue(room.pending(st, {})["A"][2]["can_bid"])
        room.resolve(st, {s: {"request":s == "A"} for s in room.pending(st, {})})
        speak(st, "再问一次 Gemini")
        self.assertFalse(room.pending(st, {})["F"][2]["can_bid"])
        room.resolve(st, {s: {"request":False} for s in room.pending(st, {})})
        self.assertEqual(st["phase"], "day_vote")

    def test_structured_actions_and_authored_notes(self):
        st = table()["state"]
        data = {"speech":"我投DeepSeek", "reply_to":"小舟", "look_at":"GLM", "suspect":"大肥鱼",
                "beats":[{"at":.5, "look_at":"hy4"}],
                "mind":{"beliefs":{"ds":"有疑点"}, "relations":{"ChatGPT":"听他解释"}}}
        move = player.validate(st, "F", "day_speech", data, {}, ai._validate)
        self.assertEqual([move[k] for k in ("reply_to", "look_at", "suspect")], ["A","B","C"])
        self.assertEqual(move["beats"][0]["look_at"], "D")
        self.assertEqual(move["_mind"], {"beliefs":{"C":"有疑点"}, "relations":{"E":"听他解释"}})
        player.remember(st, "F", move, "day_speech")
        for target in ("蓝色大肥鱼", "DEEPseek", "肥鱼", "C号", "三号", "3号位"):
            vote = player.validate(st, "F", "day_vote", {"vote":{"target":target}}, {}, ai._validate)
            self.assertEqual(vote["target"], "C")
        self.assertIsNone(player.validate(st, "F", "day_vote", {"target":"双子"}, {}, ai._validate))
        self.assertIsNone(player.validate(st, "B", "night", {"target":"肥鱼"}, {}, ai._validate))
        speak(st, "我投DeepSeek")
        engine._append_log(st, "vote", "投给 D 号", seat="A", target="D")
        self.assertIn("却投了D", str(TableMemory(st).events))

    def test_longest_name_exact_name_and_ambiguous_family(self):
        models = dict(B=GEMINI, C=GEMINI, D=FISH, E=FISH, F=GPT)
        cast = identity.cast("ABCDEF", models, {"A":"Gemini"})
        self.assertEqual(identity.resolve(cast,"gemini"), "A")
        self.assertEqual(identity.resolve(cast,"小Gemini"), "B")
        self.assertFalse(identity.resolve(cast,"双子座"))
        self.assertFalse(identity.resolve(cast,"DS"))
        row = {"text":"小Gemini，蓝色小肥鱼，@CHATGPT；myGPTbot、GeminiX、十一号、AI、DS"}
        identity.annotate({"_cast":cast}, row)
        self.assertEqual(row["mentions"], ["B", "E", "F"])

    def test_speech_anchor_survives_shortened_nickname(self):
        st = table()["state"]
        beat = {"on": "D混元四", "expression": "wary", "look_at": "hy4"}
        data = {"speech": "我先听D混元四解释。", "beats": [beat]}
        move = player.validate(st, "F", "day_speech", data, {}, ai._validate)
        self.assertEqual(move["speech"], "我先听混元四解释。")
        self.assertEqual(move["beats"], [{"at": .65, "expression": "wary", "look_at": "D"}])
        self.assertEqual(beat["on"], "D混元四")
        speak(st, data["speech"])
        heard = player.validate(st, "F", "listen", {"beats": [beat]}, {"can_bid": True}, ai._validate)
        self.assertEqual(heard["beats"], [{"at": .68, "expression": "wary", "look_at": "D"}])

    def test_only_duplicate_ai_labels_are_shortened(self):
        st = table()["state"]
        text = "A小舟，F号（双子座）说D混元四可疑。小舟小舟，A和Gemini都听到了吗？"
        result = identity.normalize(st["_cast"], {"speech":text})
        self.assertEqual(result["speech"], "小舟，Gemini说混元四可疑。小舟小舟，A和Gemini都听到了吗？")
        speak(st, text)
        self.assertEqual(st["log"][-1]["text"], text)

    def test_whisper_reaches_only_the_named_wolf(self):
        st = engine.new_state(4041)
        forum.enable(st, dict(MODELS, A=DOUBAO), {"B":{"name":"小舟"}})
        room.resolve(st, {"B":{"speech":"肥鱼，我们留着Gemini吧"}, "C":{"speech":""}})
        self.assertEqual(list(room.pending(st, {})), ["C"])
        task = room.pending(st, {})["C"]
        self.assertIn("最近提到你", player.prompt(st, *task))
        self.assertIn('"肥鱼":"C"', player.prompt(st, *task))
        for s in "ADEF":
            self.assertNotIn("留着", player.prompt(st, s, "night", {}))
            self.assertNotIn("留着", str(room.view(st, s)))
        room.resolve(st, {"C":{"speech":""}})
        self.assertTrue(st["_agency"]["agreed"])

    def test_legacy_wire_also_has_public_labels(self):
        st = engine.new_state(4041)
        with patch("aiarena.models.connections.token_for", return_value=""), patch("aiarena.models.connections.chat") as chat:
            chat.return_value = ('{"target":"Gemini"}', {})
            move, _ = ai._call_model(copy.deepcopy(st), "E", GPT, "day_vote", MODELS)
            user = chat.call_args.kwargs["messages"][1]["content"]
        self.assertEqual(json.loads(user.splitlines()[0])["座位昵称"]["F"], "Gemini")
        self.assertEqual(move["target"], "F")
