"""Cross-game dialogue uses one vocabulary without changing actions or model IDs."""
import json
import unittest
from pathlib import Path
from unittest.mock import patch

from aiarena.models.model_names import family, portrait_models, roster, speaker_text
from games.tank import ai, ricochet


class ModelNames(unittest.TestCase):
    models = {
        "A": "openai|gpt-6-luna",
        "B": "google|models/gemini-3.5-flash-lite",
        "C": "fly|tencent_tokenhub:hy4-flash",
        "D": "fly|dashscope:deepseek-v4.1-flash-1214",
    }

    def test_routed_and_spoken_forms(self):
        speak = speaker_text(self.models, numbered=False)
        self.assertEqual(speak("玩家A，B和HY4掩护DeepSeek！"), "GPT，Gemini和混元四掩护蓝色大肥鱼！")
        self.assertEqual(speak("GPT-6 Luna、Gemini 3.5 Flash Lite、hy4 Flash、GLM-5.4、通义千问"),
                         "GPT、Gemini、混元四、智谱、千问")
        self.assertEqual(speak("混元和" + self.models["D"]), "混元四和蓝色大肥鱼")
        self.assertEqual(speak("AI、API、A1、B2、1号方案"), "AI、API、A1、B2、1号方案")
        self.assertEqual(speaker_text({"A": "HY", "B": "HY4"})("混元和B"), "混元和混元四")
        self.assertEqual(family("hunyuan-4-flash"), "混元四")
        self.assertEqual(family("hy40"), "混元")

    def test_mimo_aliases_and_provider_routes(self):
        for key in ["小米", "Xiaomi MiMo", "mimo-v2.6-flash", "xiaomi/mimo-v2.6-pro",
                    "fly|workbuddy_4080:mimo-v2.6-pro", "openrouter|xiaomi/mimo-v2.6-flash:free"]:
            self.assertEqual(family(key), "小米")
            self.assertEqual(speaker_text({"A": key})(key + "投了A"), "小米投了小米")
        self.assertNotEqual(family("multimodal-v1"), "小米")

    def test_muse_and_solar_keep_their_names_across_routes(self):
        for model, name in [("meta/muse-ember-1.1", "Muse"), ("upstage/solar-mini-4-5", "Solar")]:
            for key in (model, "openrouter|" + model + ":free", "fly|proxy:" + model.upper()):
                self.assertEqual(family(key), name)
                self.assertEqual(speaker_text({"B": key})(key + "说B"), name + "说" + name)
        self.assertEqual(family("meta-llama/llama-4"), "Llama")
        self.assertNotEqual(family("museum"), "Muse")
        self.assertNotEqual(family("solaris"), "Solar")

    def test_inkling_routes_share_a_spoken_name(self):
        for model in ("inkling", "Thinking Machines Inkling", "fly|proxy:inkling-2-mini",
                      "openrouter|thinkingmachines/inkling-2-small:tee", "thinkingmachines/inkling-small:batch"):
            self.assertEqual(family(model), "Inkling")
            self.assertEqual(speaker_text({"B": model})(model + "说B"), "Inkling说Inkling")
        for model in ("twinkling", "inklings", "thinkingmachines/tinker"):
            self.assertNotEqual(family(model), "Inkling")

    def test_duplicate_seats_and_local_actors(self):
        models = {"C": "p|deepseek-v3", "B": "p|deepseek-v4", "A": "p|deepseek-v3"}
        say = speaker_text(models)
        self.assertEqual(say("ABC"), "蓝色大肥鱼、蓝色小肥鱼、蓝色胖头鱼")
        self.assertEqual(say("DeepSeek-V4和DeepSeek-V3"), "蓝色小肥鱼和蓝色大肥鱼")
        self.assertEqual(say(say("AC对B")), say("AC对B"))
        self.assertEqual(roster(portrait_models("AB", {"B": "local"})), {"A": "蓝色大肥鱼", "B": "Claude"})

    def test_tank_radio_preserves_move_and_raw_reply(self):
        st = ricochet.create(0, list("ABCD"), 80)
        st["tanks"]["A"]["near_miss"] = {"owner": "B", "bounces": 0}
        raw = json.dumps({"move": -1, "aim": 0, "fire": False, "radio": "C号选手，拦住D！"}, ensure_ascii=False)
        with (patch.object(ai.connections, "token_for", return_value=""),
              patch.object(ai.connections, "chat", return_value=(raw, {})) as chat):
            result = ai._decide_seat(st, "A", self.models["A"], models=self.models)
        self.assertEqual(result["model"], self.models["A"])
        self.assertEqual(result["action"]["radio"], "混元四，拦住蓝色大肥鱼！")
        self.assertIsNone(result["action"]["move"])
        self.assertFalse(result["action"]["fire"])
        response = json.loads(result["response"])
        self.assertEqual(response.get("raw", result["response"]), raw)
        chat.assert_called_once()

    def test_reel_vocabulary_when_installed(self):
        path = Path(__file__).resolve().parents[1] / "tools/tetris-reel/model-pronunciations.json"
        if not path.exists():
            self.skipTest("The optional video production tools are absent")
        for key, entry in json.loads(path.read_text(encoding="utf-8")).items():
            self.assertEqual(family(key), entry["spoken"])
