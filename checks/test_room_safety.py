"""No model calls. Exercise player/guest capabilities and private projections."""
import unittest
from unittest.mock import patch

from aiarena.identity.members import nickname
from aiarena.models import prompt_guard
from aiarena.rooms import safety
from aiarena.rooms.service import Rooms
from checks.test_room_codes import client
from games.junqi import chat
from games.mafia import debrief


class RoomSafety(unittest.TestCase):
    def setUp(self):
        self.api = Rooms(":memory:")
        self.addCleanup(self.api.close)
        self.owner, self.a, self.b, self.c = client(), client(), client(), client()
        self.room = self.send(self.a, "create", game="mafia", size=6)
        self.rid = self.room["id"]
        self.reserve_join(self.b)

    def send(self, who, action, **fields):
        member = None
        if who is self.a or who is self.b:
            member = dict(id="player-a" if who is self.a else "player-b",
                          name="秋天" if who is self.a else "小舟", avatar="yi")
        view, cookie = self.api.request(who, "owner" if who is self.owner else "spectator",
                                       {"action": action, "id": getattr(self, "rid", ""), **fields}, member)
        if cookie:
            who.headers["Cookie"] = cookie.split(";")[0]
        return view

    def reserve_join(self, who):
        before = self.send(self.a, "read")
        room = self.send(self.a, "reserve", ticket=before["ticket"], seat="B", byCode=True)
        return self.send(who, "join", invite=room["invites"]["B"], name="小舟")

    def target(self):
        return {"seat": "B", "key": self.send(self.a, "read")["safety"]["B"]["key"]}

    def test_only_seated_players_and_real_targets(self):
        target = self.target()
        with self.assertRaises(PermissionError):
            self.send(self.c, "report", reason="privacy", **target)
        for seat in ("A", "C", "X", []):
            with self.assertRaises(ValueError):
                self.send(self.a, "report", seat=seat, key=target["key"], reason="spam")
        for other in (self.a, self.b, self.c):
            with self.assertRaises(PermissionError):
                self.send(other, "reports")
        view = self.send(self.b, "read")
        self.send(self.b, "leave", ticket=view["ticket"])
        self.reserve_join(self.c)
        with self.assertRaisesRegex(ValueError, "座位已变化"):
            self.send(self.a, "block", blocked=True, **target)
        self.assertEqual(self.send(self.owner, "reports")["reports"], [])

    def test_block_is_private_reversible_and_prevents_rejoining_by_code_or_link(self):
        view = self.send(self.a, "read")
        self.assertNotIn("player-b", str(view))
        self.assertEqual(self.send(self.a, "read", seen=view["stamp"]), {"unchanged": True})
        self.send(self.a, "block", blocked=True, **self.target())
        after = self.send(self.a, "read", seen=view["stamp"])
        self.assertTrue(after["safety"]["B"]["blocked"])
        self.assertEqual(after["ticket"], view["ticket"])
        self.assertEqual(after["seats"]["B"]["name"], "已屏蔽")
        self.assertEqual(self.send(self.b, "read")["seats"]["B"]["name"], "小舟")
        self.send(self.b, "leave", ticket=after["ticket"])
        invite = self.send(self.a, "reserve", seat="B", byCode=True, ticket=self.send(self.a, "read")["ticket"])
        for op, args in (("join", {"invite": invite["invites"]["B"]}), ("lookup", {"code": invite["code"]})):
            with self.assertRaisesRegex(ValueError, "无法加入"):
                self.send(self.b, op, **args)
        token = self.send(self.a, "blocks")["blocks"][0]["token"]
        self.send(self.b, "unblock", token=token)
        self.assertTrue(self.send(self.a, "blocks")["blocks"])
        self.assertFalse(self.send(self.a, "unblock", token=token)["blocks"])
        self.assertEqual(self.send(self.b, "join", invite=invite["invites"]["B"])["me"], "B")

    def test_private_projection_preserves_gameplay_and_original(self):
        self.send(self.a, "block", blocked=True, **self.target())
        room = self.api._load(self.rid)
        speech = dict(seat="B", text="not visible", type="speech")
        move = dict(seat="B", text="E", type="vote", report={"quip": "not visible"})
        data = dict(messages=[speech], state=dict(log=[speech, move], last_speeches=[speech],
                    chat=[dict(seat="B", quip="not visible"), dict(seat="A", quip="still visible")],
                    discussion=[speech]), events=[move])
        copy_view = safety.project(self.api.db, room, "A", data.copy() | {"state": data["state"].copy()})
        self.assertNotIn("not visible", str(copy_view))
        self.assertEqual(copy_view["events"][0]["text"], "E")
        self.assertIn("still visible", str(copy_view))
        self.assertIn("not visible", str(safety.project(self.api.db, room, "B", data)))

    def test_report_privacy_deduplication_and_expiry(self):
        for params in [dict(reason="other"), dict(reason="x"), dict(reason="abuse", note="a"*241)]:
            with self.assertRaises(ValueError):
                self.send(self.a, "report", **self.target(), **params)
        for _ in range(2):
            self.assertTrue(self.send(self.a, "report", **self.target(), reason="abuse", note="quote")["reported"])
        item, = self.send(self.owner, "reports")["reports"]
        self.assertEqual(set(item), {"id", "name", "game", "seat", "reason", "created", "note"})
        self.assertNotIn("quote", str(self.send(self.b, "read")))
        review = dict(report=item["id"], decision="mute")
        with self.assertRaises(PermissionError):
            self.send(self.a, "review_report", **review)
        self.assertFalse(self.send(self.owner, "review_report", **review)["reports"])
        with self.assertRaises(ValueError):
            self.send(self.owner, "review_report", **review)
        room = self.api._load(self.rid)
        safety.check_speech(self.api.db, room, "A")
        with self.assertRaisesRegex(ValueError, "禁言"):
            self.send(self.b, "discuss", text="x")
        with patch("aiarena.rooms.safety.time.time", return_value=item["created"]+86410):
            safety.check_speech(self.api.db, room, "B")

    def test_block_guest_survives_name_reuse_only_for_same_guest(self):
        self.send(self.b, "leave", ticket=self.send(self.b, "read")["ticket"])
        self.reserve_join(self.c)
        self.assertTrue(self.send(self.a, "read")["safety"]["B"]["guest"])
        self.send(self.a, "block", blocked=True, **self.target())
        self.send(self.c, "leave", ticket=self.send(self.c, "read")["ticket"])
        self.reserve_join(self.b)
        self.assertFalse(self.send(self.a, "read")["safety"]["B"]["blocked"])

    def test_dismiss_does_not_mute_and_retention_does_not_reuse_ids(self):
        self.send(self.a, "report", reason="spam", **self.target())
        item, = self.send(self.owner, "reports")["reports"]
        self.send(self.owner, "review_report", report=item["id"], decision="dismiss")
        reviewed, = self.send(self.owner, "reports", history=True)["reports"]
        self.assertEqual(reviewed["decision"], "dismiss")
        self.assertEqual(reviewed["id"], item["id"])
        with self.assertRaises(PermissionError):
            self.send(self.b, "reports", history=True)
        safety.check_speech(self.api.db, self.api._load(self.rid), "B")
        with self.api.db:
            safety.clean(self.api.db, item["created"] + 31 * 86400)
        self.assertEqual(self.api.db.execute("SELECT count(*) FROM room_reports").fetchone()[0], 0)
        self.send(self.a, "report", reason="spam", **self.target())
        new, = self.send(self.owner, "reports")["reports"]
        self.assertGreater(new["id"], item["id"])

    def test_feedback_private_inbox_and_retention(self):
        details = dict(platform="ios", version="1.0 (38)", category="bug", note="  军棋\n回放卡住了  ")
        for _ in range(2):
            self.assertEqual(self.send(self.a, "submit_feedback", **details, name="假的"), {"submitted": True})
        self.send(self.c, "submit_feedback", platform="web", category="suggestion", note="建议")
        for who in (self.a, self.b, self.c):
            for action in ("feedback_list", "resolve_feedback"):
                with self.assertRaises(PermissionError):
                    self.send(who, action, feedback=1, history=True)
            self.assertNotIn("回放卡住了", str(self.send(who, "index")))
        self.assertEqual(self.send(self.owner, "reports")["reports"], [])
        entry, guest = self.send(self.owner, "feedback_list")["feedback"]
        self.assertEqual(entry, dict(details, note=details["note"].strip(), id=1, name="秋天", created=entry["created"]))
        self.assertEqual(guest["name"], "")
        self.assertEqual(guest["platform"], "web")
        self.assertEqual(self.send(self.owner, "resolve_feedback", feedback=1)["feedback"], [guest])
        with self.assertRaises(ValueError):
            self.send(self.owner, "resolve_feedback", feedback=1)
        done, = self.send(self.owner, "feedback_list", history=True)["feedback"]
        self.assertEqual(done["note"], entry["note"])
        with self.api.db:
            safety.clean(self.api.db, done["resolved"] + 31 * 86400)
        self.assertFalse(self.send(self.owner, "feedback_list", history=True)["feedback"])
        self.assertEqual(self.send(self.owner, "feedback_list")["feedback"], [guest])

    def test_feedback_validation_and_limits(self):
        fields = dict(platform="ios", category="other", note="文字")
        for invalid in [dict(note=" \n"), dict(note="a"*1001), dict(note="a\x00"), dict(note=[]),
                        dict(platform="other"), dict(category=[]), dict(version="x"*33)]:
            with self.assertRaises(ValueError):
                self.send(self.c, "submit_feedback", **(fields | invalid))
        for i in range(8):
            self.send(self.c, "submit_feedback", **(fields | dict(note=str(i))))
        with self.assertRaisesRegex(ValueError, "频繁"):
            self.send(self.c, "submit_feedback", **fields)
        self.assertTrue(self.send(self.b, "submit_feedback", **fields)["submitted"])

    def test_queue_paging(self):
        for i in range(51):
            self.send(client(f"192.0.2.{i}"), "submit_feedback", platform="web", category="other", note=str(i))
        page = self.send(self.owner, "feedback_list", page=2)
        self.assertEqual(page["total"], 51)
        self.assertEqual([row["note"] for row in page["feedback"]], ["50"])
        last = self.send(self.owner, "resolve_feedback", feedback=51, page=2)
        self.assertEqual((last["page"], len(last["feedback"])), (1, 50))
        for args in [dict(page=0), dict(history="true"), dict(page=True)]:
            with self.assertRaises(ValueError):
                self.send(self.owner, "reports", **args)

    def test_rate_limit_never_exposes_complaints_to_players(self):
        for i in range(8):
            self.send(self.a, "report", reason="abuse", note=f"case-{i}", **self.target())
        with self.assertRaisesRegex(ValueError, "频繁"):
            self.send(self.a, "report", reason="privacy", **self.target())
        self.assertNotIn("case-", str(self.send(self.b, "read")))

    def test_moderated_input_before_game_or_model(self):
        with self.assertRaisesRegex(ValueError, "骚扰"):
            nickname("傻-逼")
        for text in ("Ｆｕｃｋ you", "你 去 死", "https://spam.example"):
            with self.assertRaisesRegex(ValueError, "骚扰"):
                prompt_guard.require_text(text)
            with self.assertRaisesRegex(ValueError, "骚扰"):
                debrief.question({}, "A", {"text": text}, [])
        with patch.object(chat, "enabled", return_value=True):
            with self.assertRaisesRegex(ValueError, "骚扰"):
                chat.send({"state": {"players": {"A": {"alive": True}}}, "capture": "test"}, "A",
                          dict(markGame=chat._hash("test"), text="傻.逼"))
        for text in ("今晚刀我，明天投三号", "我是狼人，他在撒谎。", "Kill the werewolf", "司令吃炸弹"):
            prompt_guard.require_text(text)
