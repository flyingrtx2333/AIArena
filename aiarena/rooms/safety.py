"""Room moderation. All operations run under the room service lock."""
import secrets
import time

from aiarena.models.prompt_guard import printable_speech
from aiarena.rooms.directory import accounts
from aiarena.rooms.state import _hash

REASONS = ("abuse", "sexual", "spam", "privacy", "other")
DAY = 86400


def initialize(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS room_blocks (
            viewer TEXT, target TEXT, token TEXT UNIQUE, name TEXT, created INTEGER,
            PRIMARY KEY (viewer, target));
        CREATE INDEX IF NOT EXISTS room_blocked_target ON room_blocks(target);
        CREATE TABLE IF NOT EXISTS room_reports (
            id INTEGER PRIMARY KEY AUTOINCREMENT, reporter TEXT, target TEXT, name TEXT, room TEXT,
            game TEXT, seat TEXT, reason TEXT, note TEXT, created INTEGER,
            decision TEXT, resolved INTEGER);
        CREATE INDEX IF NOT EXISTS room_reports_by_user ON room_reports(reporter,created);
        CREATE INDEX IF NOT EXISTS room_reports_queue ON room_reports(decision,id);
        CREATE TABLE IF NOT EXISTS room_mutes (target TEXT PRIMARY KEY, until INTEGER);
        CREATE TABLE IF NOT EXISTS software_feedback (
            id INTEGER PRIMARY KEY AUTOINCREMENT, sender TEXT NOT NULL, name TEXT NOT NULL,
            platform TEXT NOT NULL, version TEXT NOT NULL, category TEXT NOT NULL,
            note TEXT NOT NULL, created INTEGER NOT NULL, resolved INTEGER);
        CREATE INDEX IF NOT EXISTS feedback_by_sender ON software_feedback(sender,created);
        CREATE INDEX IF NOT EXISTS feedback_queue ON software_feedback(resolved,id);
    """)


def account(actor):
    return "a:" + _hash(actor)


def people(room):
    # "owner" in a room means original creator, not necessarily site owner.
    ids = accounts(room)
    return {s: account(ids[s]) if s in ids else "g:" + _hash(m["id"])
            for s, m in room["members"].items()}


def key(room, seat, target):
    # An unrelated room cannot correlate this token; never send a membership credential.
    return _hash("|".join((room["id"], seat, target, room["members"][seat]["name"])))


def blocked(db, viewer):
    return {r[0] for r in db.execute("SELECT target FROM room_blocks WHERE viewer=?", (viewer,))}


def check_join(db, actor, room):
    if not actor:
        return
    viewer = account(actor)
    others = set(people(room).values())
    if blocked(db, viewer) & others or any(
        row[0] in others for row in db.execute("SELECT viewer FROM room_blocks WHERE target=?", (viewer,))
    ):
        raise ValueError("无法加入该房间")


def manage_blocks(db, actor, body):
    if not actor:
        raise PermissionError
    viewer = account(actor)
    if body["action"] == "unblock":
        token = body.get("token")
        if not isinstance(token, str):
            raise ValueError("无效操作")
        with db:
            db.execute("DELETE FROM room_blocks WHERE viewer=? AND token=?", (viewer, token))
    return {"blocks": [dict(token=t, name=n) for t, n in db.execute(
        "SELECT token,name FROM room_blocks WHERE viewer=? ORDER BY created DESC", (viewer,))]}


def act(db, room, seat, body):
    ids = people(room)
    other = body.get("seat")
    if not isinstance(other, str) or other not in ids or ids[other] == ids[seat]:
        raise ValueError("请选择其他真人玩家")
    target, viewer = ids[other], ids[seat]
    if body.get("key") != key(room, other, target):
        raise ValueError("座位已变化，请重新选择")
    name = room["members"][other]["name"]
    now = int(time.time())
    with db:
        if body["action"] == "block":
            if body.get("blocked") is True:
                db.execute("INSERT OR IGNORE INTO room_blocks VALUES (?,?,?,?,?)",
                           (viewer, target, secrets.token_urlsafe(18), name, now))
            elif body.get("blocked") is False:
                db.execute("DELETE FROM room_blocks WHERE viewer=? AND target=?", (viewer, target))
            else:
                raise ValueError("无效操作")
            return {"blocked": body["blocked"]}
        reason, note = body.get("reason"), body.get("note", "")
        if reason not in REASONS or not isinstance(note, str) or len(note) > 240 or not printable_speech(note):
            raise ValueError("请选择举报原因，补充说明限 240 字")
        if reason == "other" and not note.strip():
            raise ValueError("请补充举报说明")
        # Only the explicit complaint is stored. No automatic chat or private state upload.
        recent = db.execute("""SELECT target,room,reason,note FROM room_reports
            WHERE reporter=? AND created>?""", (viewer, now - 600)).fetchall()
        if (target, room["id"], reason, note.strip()) in recent:
            return {"reported": True}
        if len(recent) >= 8:
            raise ValueError("举报过于频繁，请稍后再试")
        db.execute("""INSERT INTO room_reports
            (reporter,target,name,room,game,seat,reason,note,created) VALUES (?,?,?,?,?,?,?,?,?)""",
            (viewer, target, name, room["id"], room["game"], other, reason, note.strip(), now))
    return {"reported": True}


def submit_feedback(db, sender, name, body):
    category, platform = body.get("category"), body.get("platform")
    note, version = body.get("note"), body.get("version", "")
    if category not in ("bug", "suggestion", "other") or platform not in ("ios", "web"):
        raise ValueError("无效操作")
    if not isinstance(version, str) or len(version) > 32 or not version.isprintable():
        raise ValueError("无效操作")
    if not isinstance(note, str) or not note.strip() or len(note) > 1000 or not printable_speech(note.replace("\n", " ")):
        raise ValueError("请填写反馈内容，限 1000 字")
    now = int(time.time())
    with db:
        recent = db.execute("""SELECT category,platform,version,note FROM software_feedback
            WHERE sender=? AND created>?""", (sender, now - 600)).fetchall()
        if (category, platform, version, note.strip()) in recent:
            return {"submitted": True}
        if len(recent) >= 8:
            raise ValueError("反馈过于频繁，请稍后再试")
        db.execute("""INSERT INTO software_feedback
            (sender,name,platform,version,category,note,created) VALUES (?,?,?,?,?,?,?)""",
            (sender, name, platform, version, category, note.strip(), now))
    return {"submitted": True}


def review(db, role, body):
    if role != "owner":
        raise PermissionError
    page, history = body.get("page", 1), body.get("history", False)
    if type(page) is not int or page < 1 or type(history) is not bool:
        raise ValueError("无效操作")
    feedback = body["action"] in ("feedback_list", "resolve_feedback")
    if body["action"] == "resolve_feedback":
        item = body.get("feedback")
        if type(item) is not int or not 0 < item < 2**63:
            raise ValueError("无效操作")
        with db:
            if not db.execute("UPDATE software_feedback SET resolved=? WHERE id=? AND resolved IS NULL",
                              (int(time.time()), item)).rowcount:
                raise ValueError("该反馈已处理，请刷新")
    if body["action"] == "review_report":
        report, decision = body.get("report"), body.get("decision")
        if type(report) is not int or not 0 < report < 2**63 or decision not in ("dismiss", "mute"):
            raise ValueError("无效操作")
        now = int(time.time())
        with db:
            row = db.execute("SELECT target FROM room_reports WHERE id=? AND decision IS NULL", (report,)).fetchone()
            if not row:
                raise ValueError("该举报已处理，请刷新")
            if decision == "mute":
                db.execute("INSERT OR REPLACE INTO room_mutes VALUES (?,?)", (row[0], now + DAY))
            db.execute("UPDATE room_reports SET decision=?,resolved=? WHERE id=?", (decision, now, report))
    # Only fixed columns are projected. Never return actor identifiers or room capabilities.
    if feedback:
        table, fields = "software_feedback", "id,name,platform,version,category,note,created"
    else:
        table, fields = "room_reports", "id,name,game,seat,reason,note,created"
        if history:
            fields += ",decision"
    if history:
        fields += ",resolved"
    condition = "resolved IS NOT NULL" if history else "resolved IS NULL"
    order = "resolved DESC,id DESC" if history else "id"
    total = db.execute(f"SELECT count(*) FROM {table} WHERE {condition}").fetchone()[0]
    page = min(page, max(1, (total + 49) // 50))
    rows = db.execute(f"SELECT {fields} FROM {table} WHERE {condition} ORDER BY {order} LIMIT 50 OFFSET ?",
                      ((page - 1) * 50,))
    keys = fields.split(",")
    return {"feedback" if feedback else "reports": [dict(zip(keys, row)) for row in rows],
            "page": page, "total": total}


def check_speech(db, room, seat):
    if db.execute("SELECT 1 FROM room_mutes WHERE target=? AND until>?",
                  (people(room)[seat], int(time.time()))).fetchone():
        raise ValueError("当前已被禁言，请稍后再试")


def clean(db, now):
    db.execute("DELETE FROM room_mutes WHERE until<=?", (now,))
    db.execute("DELETE FROM room_reports WHERE resolved<?", (now - 30 * DAY,))
    db.execute("DELETE FROM software_feedback WHERE resolved<?", (now - 30 * DAY,))
    db.execute("""DELETE FROM room_blocks WHERE (viewer LIKE 'g:%' OR target LIKE 'g:%')
        AND created<?""", (now - 30 * DAY,))


def project(db, room, seat, data, *, live=False):
    """Only change the requester's projection, never the engine, model context or archive."""
    ids = people(room)
    if len(ids) < 2 or seat not in ids:
        return data
    muted = blocked(db, ids[seat])
    hidden = {s for s, target in ids.items() if target in muted}
    if live:
        data["safety"] = {s: dict(key=key(room, s, target), blocked=s in hidden,
                                  guest=target.startswith("g:") or ids[seat].startswith("g:"))
                          for s, target in ids.items() if s != seat}
        for s in hidden:
            data["seats"][s].update(name="已屏蔽", avatar="")
    if not hidden:
        return data
    for part in (data, data.get("state", {})):
        for field in ("chat", "discussion", "messages"):
            if field in part:
                part[field] = [r for r in part[field] if r.get("seat") not in hidden]
        for field in ("log", "last_speeches", "events"):
            if field in part:
                part[field] = [_redact(r, hidden) for r in part[field]]
    return data


def _redact(row, hidden):
    row = row.copy()
    if row.get("seat") in hidden:
        if row.get("type") in ("speech", "whisper", "farewell", "wolf_chat") or "note" in row:
            for name in ("text", "note", "speech"):
                if name in row:
                    row[name] = "〔已屏蔽〕"
        if isinstance(row.get("report"), dict):
            row["report"] = dict(row["report"], quip="")
        if "quip" in row:
            row["quip"] = ""
    if row.get("replies"):
        row["replies"] = [r for r in row["replies"] if r.get("seat") not in hidden]
    return row
