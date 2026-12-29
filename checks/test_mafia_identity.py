"""Nickname grounding and private actions on mixed human/model tables."""
import copy
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from games.mafia import multiplayer as council_table
from aiarena.rooms import service as rooms
from games.mafia import ai, engine, forum, identity, room
from checks.mafia_fixtures import POOL, request, validate


GPT, GEMINI, HY, FISH, DOUBAO, QWEN = POOL
MODELS = dict(B="openrouter|zhipu/glm-5.4", C=FISH, D=HY, E=GPT, F=GEMINI)


def table():
    state = engine.standard(4041)
    state.update(phase="day_speech", remaining_speakers=list("ABCDEF"))
    desk = dict(id="fixture", game="mafia", phase="playing", ticket="first", paused=False,
                members={"A": {"id": "owner", "name": "小舟", "ready": True}},
                models={"A": "local", **MODELS}, state=state, answers={})
    council_table.begin(desk)
    return desk


def speak(st, text):
    task = room.pending(st, {})["A"]
    room.resolve(st, {"A": room.human(st, task, "done", text)})


class IdentityTest(unittest.TestCase):
    def test_repeated_room_replacements_keep_public_names_and_faces(self):
        api = rooms.Rooms(":memory:", pace=0)
        self.addCleanup(api.close)
        with patch.dict(rooms.MODELS, {key: key for key in POOL}, clear=True):
            desk = api._create(dict(game="mafia", size=6, name="小舟"), "owner", None)
            desk.update(models=dict(zip("ABCDEF", POOL)), state=engine.standard(5), phase="playing", paused=True)
            council_table.begin(desk)

            def people():
                return [(p["name"], p.get("avatar")) for p in rooms._view(desk, "A")["seats"].values()]

            original = people()
            self.assertEqual(original[1], ("Gemini", "gemini"))
            for key in (FISH, GPT):
                council_table.model(desk, "A", dict(ticket=desk["ticket"], seat="B", model=key))
                self.assertEqual(desk["models"]["B"], key)
                self.assertEqual(people(), original)
                self.assertIn("Gemini", request(desk["state"], "B", "whisper", round=1))

    def test_profile_refresh_cannot_rename_the_host_after_dealing(self):
        api = rooms.Rooms(":memory:", pace=0)
        self.addCleanup(api.close)
        desk = api._create(dict(game="mafia", size=6, name="房主"), "owner", None)
        desk.update(models=dict(zip("ABCDEF", POOL)), state=engine.standard(5), phase="playing", paused=True)
        council_table.begin(desk)
        api._save(desk)
        request = SimpleNamespace(server=SimpleNamespace(access=SimpleNamespace(cookie="arena", host=None)), headers={})
        profile = {"name": "新昵称", "avatar": "gemini"}
        view, _ = api.request(request, "owner", {"action": "read", "id": desk["id"]}, profile)
        self.assertEqual(view["seats"]["A"]["name"], "房主")
        self.assertEqual(api._load(desk["id"])["members"]["A"]["name"], "房主")

    def test_human_at_is_only_a_mention_through_the_room_action(self):
        api = rooms.Rooms(":memory:")
        self.addCleanup(api.close)
        for prefix in ("@", "＠", ""):
            desk = table()
            text = prefix + "GPT 我想问 @Gemini，这句话谁说的？"
            api._act(desk, "A", dict(ticket="firstA", choice="done", text=text))
            st = desk["state"]
            row = st["log"][-1]
            self.assertEqual(row["mentions"], ["E", "F"])
            self.assertFalse(row.get("target"))
            self.assertNotIn("reply_to", row)
            self.assertNotIn("look_at", row)
            prompt = request(st, "B", "day_speech")
            self.assertIn("小舟：" + text, prompt)
            self.assertEqual(list(room.pending(st, {})), ["B"])

    def test_old_human_tags_are_ignored_in_replays_without_changing_the_journal(self):
        st = table()["state"]
        speak(st, "@GPT 你听到的是谁？")
        row = st["log"][-1]
        row.update(reply_to="E", look_at="E")
        ai_row = dict(row, seat="B")
        human, bot = identity.display_log([row, ai_row], st["_cast"]["names"], ["A"])
        self.assertEqual(human["mentions"], ["E"])
        self.assertNotIn("reply_to", human)
        self.assertNotIn("look_at", human)
        self.assertEqual(bot["reply_to"], "E")
        self.assertEqual(bot["look_at"], "E")
        self.assertEqual(row["reply_to"], "E")

    def test_labels_are_the_actual_table_and_not_the_backup(self):
        desk = table()
        st = desk["state"]
        names = {s: p["name"] for s, p in rooms._view(desk, "A")["seats"].items()}
        self.assertEqual(names, dict(A="小舟", B="智谱", C="蓝色大肥鱼", D="混元四", E="GPT", F="Gemini"))
        st["players"]["B"].update(alive=False, death_day=1, death_turn=1, death_cause="放逐")
        st["_agency"]["memos"]["E"] = "PRIVATE"
        for phase in ("day_speech", "day_vote", "signup", "badge"):
            msg = request(st, "F", phase)
            for name in names.values():
                self.assertIn(name, msg)
            self.assertNotIn("PRIVATE", msg)
            self.assertNotIn("openrouter|", msg)

    def test_human_mentions_do_not_assign_suspects_or_force_a_reply(self):
        desk = table()
        st = desk["state"]
        text = "我保 @ＧｅＭｉＮｉ，想听蓝色大肥鱼、glm 和 4号解释。"
        speak(st, text)
        event = st["log"][-1]
        self.assertEqual(event["text"], text)
        self.assertEqual(rooms._view(desk, "A")["state"]["log"][-1]["text"], text)
        self.assertEqual(event["mentions"], ["F", "C", "B", "D"])
        self.assertFalse(event["target"])
        self.assertEqual(list(room.pending(st, {})), ["B"])

    def test_target_resolves_unambiguous_labels_before_checking_legality(self):
        st = table()["state"]
        st["phase"] = "day_vote"
        for target in ("蓝色大肥鱼", "DEEPseek", "肥鱼", "C号", "三号", "3号位"):
            self.assertEqual(validate(st, "F", "day_vote", {"target":target}), {"target":"C"})
        for target in ("C(小舟)", "不存在", "C或D", "Gemini"):
            self.assertIsNone(validate(st, "F", "day_vote", {"target":target}))
        st["pk"] = ["A", "B"]
        self.assertIsNone(validate(st, "F", "day_vote", {"target":"蓝色大肥鱼"}))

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

    def test_only_duplicate_ai_labels_are_shortened(self):
        st = table()["state"]
        text = "A小舟，F号（双子座）说D混元四可疑。小舟小舟，A和Gemini都听到了吗？"
        result = identity.shorten(st["_cast"], text)
        self.assertEqual(result, "小舟，Gemini说混元四可疑。小舟小舟，A和Gemini都听到了吗？")
        speak(st, text)
        self.assertEqual(st["log"][-1]["text"], text)

    def test_whisper_reaches_only_the_named_wolf(self):
        st = engine.standard(4041)
        forum.enable(st, dict(MODELS, A=DOUBAO), {"B":{"name":"小舟"}})
        room.resolve(st, {"B":{"speech":"肥鱼，我们留着Gemini吧"}, "C":{"speech":""}})
        self.assertEqual(list(room.pending(st, {})), ["C"])
        task = room.pending(st, {})["C"]
        self.assertIn("小舟：肥鱼，我们留着Gemini吧", request(st, "C", "whisper", **task[2]))
        for s in "ADEF":
            self.assertNotIn("留着", request(st, s, "day_vote"))
            self.assertNotIn("留着", str(room.view(st, s)))
        room.resolve(st, {"C":{"speech":""}})
        self.assertTrue(st["_agency"]["agreed"])

    def test_dark_wire_has_public_labels(self):
        st = engine.standard(4041)
        st["phase"] = "day_vote"
        with patch("aiarena.models.connections.token_for", return_value=""), patch("aiarena.models.connections.chat") as chat:
            chat.return_value = ('{"target":"F","thought":"他改了口"}', {})
            move, _ = ai._call_model(copy.deepcopy(st), "E", GPT, "day_vote", MODELS)
            user = chat.call_args.kwargs["messages"][1]["content"]
        self.assertIn("F(Gemini)", user)
        self.assertEqual(move["target"], "F")
