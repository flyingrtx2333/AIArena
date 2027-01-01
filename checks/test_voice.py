import io
import json
import os
import sqlite3
import threading
from contextlib import closing
from aiarena.models import usage_audit
import unittest
import tempfile
from pathlib import Path
from unittest.mock import Mock, patch

from aiarena.cast import voice


class LocalVoice(unittest.TestCase):
    body = dict(game="tank", text="这波谁也没赚到。", voice="serena", instructions="轻叹一声")

    def setUp(self):
        self.request = Mock(client_address=("127.0.0.1", 10000), wfile=io.BytesIO())
        access = self.request.server.access
        access.host = ""
        access.role.return_value = "spectator"
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.enterContext(patch.object(voice, "_SETTINGS", Path(directory.name)/"tts.json"))
        self.enterContext(patch.object(voice, "_retry_at", 0))
        voice._SETTINGS.write_text(json.dumps({"enabled":True,"games":["tank"]}))
        self.db = Path(directory.name)/"audit.sqlite3"
        with closing(sqlite3.connect(self.db)) as db:
            usage_audit.initialize_usage_extra(db)
        settings = patch.dict(os.environ, ORBIT_USAGE_DB=str(self.db))
        settings.start()
        self.addCleanup(settings.stop)
        cache = patch.dict(voice._cache, clear=True)
        cache.start()
        self.addCleanup(cache.stop)

    def test_disabled_without_loopback_or_config(self):
        self.assertTrue(voice.enabled(self.request, "tank"))
        self.request.client_address = ("192.168.0.2", 10000)
        self.assertFalse(voice.enabled(self.request, "tank"))
        self.request.client_address = ("127.0.0.1", 10000)
        self.request.server.access.host = "test.example"
        self.assertFalse(voice.enabled(self.request, "tank"))
        self.request.server.access.host = ""
        self.request.server.access.role.return_value = "deny"
        self.assertFalse(voice.enabled(self.request, "tank"))
        self.request.server.access.role.return_value = "spectator"
        voice._SETTINGS.unlink()
        voice.speech(self.request, self.body)
        self.request.send.assert_called_once_with({}, 403)

    def test_model_and_endpoint_cannot_be_changed_by_the_client(self):
        data = json.loads(voice.payload(dict(self.body, model="other", port=1, secret="private")))
        self.assertEqual(data, dict(input=self.body["text"], voice="xiaoyan", instructions="轻叹一声",
                                    response_format="pcm", model="voxcpm2"))
        for extra in [dict(text="  "), dict(text="啊"*121), dict(voice="x"),
                      dict(instructions=None), dict(instructions="笑"*101)]:
            with self.assertRaises(ValueError):
                voice.payload(dict(self.body, **extra))

    @patch.object(voice, "speech")
    def test_actor_preview_uses_game_preset_and_fixed_public_line(self, speech):
        voice.manage(self.request, dict(action="preview", actor="mimo", voice="serena",
                                         instructions="override", text="private"))
        body = speech.call_args.args[1]
        self.assertTrue(speech.call_args.kwargs["preview"])
        self.assertEqual(body["voice"], "mimo")
        self.assertIn("清亮爽朗", body["instructions"])
        self.assertNotIn("private", body["text"])
        voice.manage(self.request, dict(action="preview", actor="solar", voice="serena"))
        solar = speech.call_args.args[1]
        self.assertEqual(solar["voice"], "qwen")
        self.assertIn("清澈柔和", solar["instructions"])
        self.assertEqual(json.loads(voice.payload(solar))["voice"], "qwen")
        voice.manage(self.request, dict(action="preview", actor="inkling", voice="vivian"))
        inkling = speech.call_args.args[1]
        self.assertIn("知性明快", inkling["instructions"])
        self.assertEqual(json.loads(voice.payload(inkling))["voice"], "xiaoyan")
        with self.assertRaises(ValueError):
            voice.manage(self.request, dict(action="preview", actor="unknown"))
        voice.manage(self.request, dict(action="preview", voice="serena"))
        self.assertEqual(speech.call_args.args[1]["voice"], "serena")

    @patch.object(voice.gateway, "pcm", return_value=b"1234")
    def test_vivi_take_is_fixed_only_for_doubao_preview(self, send):
        voice.manage(self.request, dict(action="preview", actor="doubao", seed=1, voice="gpt"))
        data = json.loads(send.call_args.args[0])
        self.assertTrue(send.call_args.kwargs["preview"])
        self.assertEqual((data["voice"], data["seed"]), ("doubao", 88685))
        self.assertEqual(data["instructions"], "轻松自然，像跟朋友通话。带着笑意挑衅")
        self.assertEqual(data["input"], "等一下，这一步我可不让你。轮到你啦！")
        voice.manage(self.request, dict(action="preview", actor="grok"))
        other = json.loads(send.call_args.args[0])
        self.assertEqual(other["voice"], "doubao")
        self.assertNotIn("seed", other)
        self.assertNotIn("seed", json.loads(voice.payload(dict(self.body, voice="doubao", seed=1))))

    @patch.object(voice.gateway, "_request")
    def test_room_line_uses_registered_actor_shared_cache_and_audit(self, send):
        send.return_value = b"123456"
        self.request.server.access.host = "test.example"
        line = {"quip": "GLM别跑", "expression": "wink", "reason": "不外发"}
        for _ in range(2):
            voice.room_speech(self.request, "minimax@openai|gpt-6-luna", line)
        send.assert_called_once()
        fmt, raw = send.call_args.args
        body = json.loads(raw)
        self.assertEqual((fmt, body["model"], body["voice"]), ("pcm", "voxcpm2", "minimax"))
        self.assertEqual(body["input"], "智谱别跑")
        self.assertNotIn("不外发", str(body))
        with closing(sqlite3.connect(self.db)) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM usage_extra").fetchone()[0], 1)

    @patch.object(voice.gateway, "_request")
    def test_room_director_overrides_habitual_tone_without_changing_words(self, send):
        send.return_value = b"123456"
        line = dict(quip="这都摸到后排了", expression="startle", intensity=0.85,
                    delivery="猛地吸气，后半句越说越快")
        voice.room_speech(self.request, "openai|gpt-6-luna", line)
        body = json.loads(send.call_args.args[1])
        self.assertEqual((body["voice"], body["input"]), ("gpt", line["quip"]))
        self.assertIn(line["delivery"], body["instructions"])
        self.assertIn("情绪明显", body["instructions"])
        self.assertNotIn("冷静", body["instructions"])
        voice.room_speech(self.request, "openai|gpt-6-luna", dict(quip=line["quip"], expression="doubt"))
        self.assertEqual(send.call_count, 2)
        self.assertIn("质疑", json.loads(send.call_args.args[1])["instructions"])

    @patch.object(voice.gateway, "_request")
    def test_replay_exact_pcm_and_meter_uncached_attempts(self, send):
        send.side_effect = [b"123456", ConnectionResetError()]
        voice.speech(self.request, self.body)
        voice.speech(self.request, self.body)
        self.assertEqual(send.call_count, 1)
        self.request.send.assert_called_with(b"123456", mime="application/octet-stream", cache="no-store")
        voice.speech(self.request, dict(self.body, instructions="笑着说"))
        self.request.send.assert_called_with({}, 503)
        self.assertFalse(voice._gpu.locked())
        self.assertEqual(len(voice._cache), 1)
        with closing(sqlite3.connect(self.db)) as db:
            page = usage_audit.batch({"extra": (db, threading.Lock())})
            self.assertEqual(sorted(row[page["fields"].index("failed")] for row in page["rows"]), [0, 1])
            self.assertNotIn(self.body["text"], str(list(db.iterdump())))

    @patch.object(voice.gateway, "_request")
    def test_no_cache_on_disconnect(self, send):
        send.side_effect = ConnectionResetError()
        voice.speech(self.request, self.body)
        self.request.send.assert_called_once_with({}, 503)
        self.assertFalse(voice._cache)
        self.assertFalse(voice._gpu.locked())

    @patch.object(voice.gateway, "_request")
    def test_recording_one_attempt_no_private_body(self, send):
        send.return_value = b"bad audio"
        with self.assertRaises(Exception):
            voice.gateway.call(dict(speaker="F", text="private line", seed=42))
        self.assertEqual(send.call_count, 1)
        self.assertEqual(json.loads(send.call_args.args[1])["voice"], "deepseek-calm")
        with closing(sqlite3.connect(self.db)) as db:
            page = usage_audit.batch({"extra": (db, threading.Lock())})
            self.assertEqual(len(page["rows"]), 1)
            self.assertTrue(page["rows"][0][page["fields"].index("debug")])
            self.assertNotIn("private line", str(list(db.iterdump())))

    def test_owner_can_enable_games_independently_and_disable_global_speech(self):
        voice._SETTINGS.unlink()
        self.assertFalse(voice.enabled(self.request, "tank"))
        data = dict(action="save", enabled=True, games=["tank", "junqi"], host="other")
        voice.manage(self.request, data)
        self.assertTrue(voice.enabled(self.request, "tank"))
        self.assertFalse(voice.enabled(self.request, "mafia"))
        self.assertEqual(json.loads(voice._SETTINGS.read_text()), {"enabled":True,"games":["tank","junqi"]})
        for field in [dict(enabled="false"), dict(games=[]), dict(games=["unknown"])]:
            with self.assertRaises(ValueError):
                voice.manage(self.request, {**data, **field})
        voice.manage(self.request, dict(data, enabled=False))
        self.assertFalse(voice.enabled(self.request, "tank"))

    @patch.object(voice.gateway, "health")
    def test_lost_machine_is_skipped_until_retry_or_owner_test(self, connection):
        connection.side_effect = TimeoutError()
        self.assertEqual(voice.availability(self.request, "tank"), dict(enabled=True, online=False))
        voice.speech(self.request, self.body)
        self.request.send.assert_called_once_with({}, 503)
        self.assertEqual(connection.call_count, 1)
        connection.side_effect = None
        connection.return_value = dict(model=voice.MODEL, busy=False)
        voice.manage(self.request, dict(action="test"))
        info = self.request.send.call_args.args[0]
        self.assertTrue(info["online"])
        self.assertEqual(info["gpu"], "RTX 4080")
        self.assertEqual(voice._retry_at, 0)

    @patch.object(voice.gateway, "health")
    def test_busy_worker_never_queues(self, connection):
        with voice._gpu:
            voice.speech(self.request, self.body)
        self.request.send.assert_called_once_with({}, 429)
        connection.assert_not_called()
