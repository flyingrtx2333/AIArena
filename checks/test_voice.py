import io
import json
import os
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
        settings = patch.dict(os.environ, ORBIT_VOICE_PORT="18199")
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
        del os.environ["ORBIT_VOICE_PORT"]
        voice.speech(self.request, self.body)
        self.request.send.assert_called_once_with({}, 403)

    def test_model_and_endpoint_cannot_be_changed_by_the_client(self):
        data = json.loads(voice.payload(dict(self.body, model="other", port=1, secret="private")))
        self.assertEqual(data, dict(input=self.body["text"], voice="serena", instructions="轻叹一声",
                                    response_format="pcm", chunk_size=4))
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
        self.assertEqual(body["voice"], "vivian")
        self.assertIn("清亮爽朗", body["instructions"])
        self.assertNotIn("private", body["text"])
        voice.manage(self.request, dict(action="preview", actor="solar", voice="serena"))
        solar = speech.call_args.args[1]
        self.assertEqual(solar["voice"], "sohee")
        self.assertIn("清澈柔和", solar["instructions"])
        self.assertEqual(json.loads(voice.payload(solar))["voice"], "sohee")
        voice.manage(self.request, dict(action="preview", actor="inkling", voice="vivian"))
        inkling = speech.call_args.args[1]
        self.assertIn("知性明快", inkling["instructions"])
        self.assertEqual(json.loads(voice.payload(inkling))["voice"], "serena")
        with self.assertRaises(ValueError):
            voice.manage(self.request, dict(action="preview", actor="unknown"))
        voice.manage(self.request, dict(action="preview", voice="serena"))
        self.assertEqual(speech.call_args.args[1]["voice"], "serena")

    @patch.object(voice, "HTTPConnection")
    def test_stream_then_replay_exact_pcm(self, connection):
        upstream = connection.return_value
        response = upstream.getresponse.return_value.__enter__.return_value
        response.status = 200
        response.getheader.side_effect = {"X-Sample-Rate":"24000","Content-Type":"application/octet-stream"}.get
        response.read1.side_effect = [b"123", b"456", b""]
        voice.speech(self.request, self.body)
        connection.assert_called_once_with("127.0.0.1", 18199, timeout=1.6)
        self.assertEqual(self.request.wfile.getvalue(), b"3\r\n123\r\n3\r\n456\r\n0\r\n\r\n")
        voice.speech(self.request, self.body)
        self.request.send.assert_called_once_with(b"123456", mime="application/octet-stream", cache="no-store")
        response.status = 502
        voice.speech(self.request, dict(self.body, instructions="笑着说"))
        self.request.send.assert_called_with({}, 503)
        self.assertEqual(upstream.close.call_count, 2)
        self.assertEqual(len(voice._cache), 1)

    @patch.object(voice, "HTTPConnection")
    def test_no_cache_on_disconnect(self, connection):
        connection.return_value.request.side_effect = ConnectionResetError()
        voice.speech(self.request, self.body)
        self.request.send.assert_called_once_with({}, 503)
        self.assertFalse(voice._cache)
        self.assertFalse(voice._gpu.locked())

    def test_owner_can_enable_games_independently_and_disable_global_speech(self):
        del os.environ["ORBIT_VOICE_PORT"]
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

    @patch.object(voice, "HTTPConnection")
    def test_lost_machine_is_skipped_until_retry_or_owner_test(self, connection):
        connection.return_value.request.side_effect = TimeoutError()
        self.assertEqual(voice.availability(self.request, "tank"), dict(enabled=True, online=False))
        voice.speech(self.request, self.body)
        self.request.send.assert_called_once_with({}, 503)
        self.assertEqual(connection.call_count, 1)
        connection.return_value.request.side_effect = None
        response = connection.return_value.getresponse.return_value.__enter__.return_value
        response.status = 200
        response.read.return_value = json.dumps(dict(model=voice.MODEL, gpu="3070 Ti", busy=False))
        voice.manage(self.request, dict(action="test"))
        info = self.request.send.call_args.args[0]
        self.assertTrue(info["online"])
        self.assertEqual(info["gpu"], "3070 Ti")
        self.assertEqual(voice._retry_at, 0)

    @patch.object(voice, "HTTPConnection")
    def test_busy_worker_never_queues(self, connection):
        with voice._gpu:
            voice.speech(self.request, self.body)
        self.request.send.assert_called_once_with({}, 429)
        connection.assert_not_called()
