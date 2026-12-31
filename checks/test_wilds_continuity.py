import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.parse import urlsplit

from games.wilds import continuity, genesis, origins, stream, workbuddy


class ContinuousLife(unittest.TestCase):
    def test_live_data_requires_owner_and_is_never_cached(self):
        from aiarena.http import games

        request = Mock()
        request.app.sources = {"wilds": None}
        url = urlsplit("/api/games/wilds/continuity?after=42")
        with patch.object(stream, "read", return_value={"turns": [], "total": 42}) as read:
            games.get(request, "spectator", "wilds", "continuity", url)
            request.send.assert_called_once_with({}, 403, cache="private, no-store")
            read.assert_not_called()
            games.get(request, "owner", "wilds", "continuity", url)
            read.assert_called_once_with(42)
            request.send.assert_called_with(read.return_value, compress=True, cache="private, no-store")
        games.get(request, "owner", "wilds", "continuity", urlsplit("?after=501"))
        request.send.assert_called_with({}, 400, cache="private, no-store")

    def test_last_attempt_signs_perceptual_recall_and_public_screen(self):
        with tempfile.TemporaryDirectory() as d:
            folder = Path(d)
            snapshots = []

            def publish(archive, rejected):
                payload = stream.screen(archive, "running", rejected)
                origins.atomic(folder / "screen.json", payload)
                snapshots.append(stream.read(len(archive["turns"]) - 1, folder))

            def send(t, route, p, messages):
                own = json.loads(messages[1]["content"])
                self.assertEqual(own["姓名"], p.name)
                self.assertNotIn("pose", str(own))
                self.assertEqual(own["页"], t)
                for text in ("模拟", "AI", "游戏", "观察者", "目标", "城堡", "研究", "合作"):
                    self.assertNotIn(text, str(messages))
                self.assertIn("火", own["现在"])
                if t == 2 and p.name == "南星":
                    return '{"行动":["造 unknown"]}'
                if t == 1:
                    if p.name == "小栎":
                        return '{"行动":["写 abc"], "记":"private", "挂念":"solo"}'
                    if p.name == "岚舟":
                        return '{"行动":["私语 初禾 secrets"]}'
                if p.name != "小栎":
                    self.assertNotIn("private", str(messages))
                    self.assertNotIn("solo", str(messages))
                if p.name == "小栎":
                    if t == 2:
                        self.assertEqual(own["现在"]["刻字"], [[0, 0, "abc"]])
                        return '{"行动":["走 1 0"],"回想":"1","挂念":""}'
                    if t == 3:
                        self.assertNotIn("自己留下的挂念", own)
                        self.assertEqual(own["现在"]["刻字"], [])
                        self.assertIn("未变字迹及相隔", own["现在"])
                        self.assertEqual(own["回想"]["当时的字"], "private")
                        return '{"行动":[], "细看":true}'
                    if t == 4:
                        self.assertTrue(own["现在"]["刻字"])
                return '{"行动":[]}'

            with patch.object(genesis.connections, "dispatch_delays", return_value={}):
                result = genesis.run(folder, 1, send, living=True, publish=publish)
            self.assertEqual(result, genesis.run(folder, 1, living=True))
            self.assertEqual(len(snapshots), 5)
            self.assertTrue(all(len(s["turns"]) == 1 for s in snapshots))
            self.assertEqual([s["rejected"] for s in snapshots], [[], [[2, 2]], [], [], []])
            with self.assertRaises(ValueError):
                stream.screen(result[0], "running", [[1, 0]])
            self.assertEqual(stream.read(0, folder)["turns"], result[0]["turns"])
            for secret in ("solo", "private", "secrets", "unknown", "耳语", "whisper"):
                self.assertNotIn(secret, str(snapshots))
            with self.assertRaises(ValueError):
                stream.read(-1, folder)
            result[0]["turns"][0][0]["whisper"] = "leak"
            with self.assertRaises(ValueError):
                stream.screen(result[0], "running")

    def test_association_on_return_and_missing_cue(self):
        p = continuity.Resident("甲", ("甲", "乙"))

        def view(i):
            return {
                "玩家": "甲",
                "pose": [0, 0, 0],
                "senses": {"人": [["乙", 1, 0]] if i else [], "刻字": []},
            }

        for t in range(1, 4):
            p.decide(t, p.parse('{"行动":[],"记":"字"}', view(t == 1)))
            p.move(view(t == 1))
            p.observe(t, view(False), p.motion)
        self.assertNotIn("想起", json.loads(p.messages(4, view(False))[1]["content"]))
        self.assertEqual(json.loads(p.messages(4, view(True))[1]["content"])["想起"]["页"], 1)

    def test_usage_phase_isolation(self):
        p = continuity.Resident("阿澈", tuple(stream.NAMES))
        with (
            patch.object(workbuddy.connections, "labels", return_value=workbuddy.MODELS),
            patch.object(workbuddy.connections, "token_for", return_value=""),
            patch.object(workbuddy.debug_usage, "chat", return_value=("{}", {})) as chat,
        ):
            workbuddy.send(Path("test"), 23, workbuddy.MODELS[0], p, [])
            self.assertEqual(chat.call_args.kwargs["phase"], continuity.PHASE + "-p2")
            self.assertEqual(chat.call_args.kwargs["turn"], 23)
