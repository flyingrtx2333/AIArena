"""Public interaction on released highlights. Private identity keys stay server-side."""
import re
import secrets
import sqlite3
import time
from contextlib import closing
from http.cookies import CookieError, SimpleCookie

from aiarena import moderation
from aiarena.media import film_admin, gallery

PAGE = 20
SCHEMA = """
CREATE TABLE IF NOT EXISTS film_likes (
    film TEXT, actor TEXT, PRIMARY KEY(film,actor)
);
CREATE TABLE IF NOT EXISTS film_comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, film TEXT, actor TEXT,
    name TEXT, avatar TEXT, owner INTEGER, message TEXT, created INTEGER
);
CREATE INDEX IF NOT EXISTS film_thread ON film_comments(film,id);
CREATE TABLE IF NOT EXISTS film_events (source TEXT, actor TEXT, kind TEXT, ts INTEGER);
CREATE INDEX IF NOT EXISTS film_event_time ON film_events(ts);
"""


class TooFrequent(Exception):
    pass


def _viewer(req, role):
    access, players = req.server.access, req.server.players
    if role == "owner":
        profile = players.owner_profile() or {"name": "站长", "avatar": None}
        return "owner", profile, None
    member = players.profile(access, req)
    if member:
        return players.tag("film-member", member["id"]), {
            "name": member["name"], "avatar": member["avatar"]
        }, None
    key = access.cookie + "_viewer"
    try:
        item = SimpleCookie(req.headers.get("Cookie", "")).get(key)
    except CookieError:
        item = None
    cookie = None
    if item and re.fullmatch("[0-9a-f]{48}", item.value):
        token = item.value
    else:
        token = secrets.token_hex(24)
        cookie = f"{key}={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000"
        if access.host:
            cookie += "; Secure"
    actor = players.tag("film-guest", token)
    return actor, {"name": "游客 " + actor[:6].upper(), "avatar": None}, cookie


def _budget(db, actor, source, action, now):
    # Shared by all films, including after a deletion or a guest cookie reset.
    db.execute("DELETE FROM film_events WHERE ts<=?", (now - 60,))
    own, network = db.execute(
        "SELECT count(*) FILTER (WHERE actor=?),count(*) FILTER (WHERE source=?) "
        "FROM film_events WHERE kind=?", (actor, source, action)
    ).fetchone()
    limits = (5, 20) if action == "comment" else (40, 120)
    if own >= limits[0] or network >= limits[1]:
        raise TooFrequent
    db.execute("INSERT INTO film_events VALUES (?,?,?,?)", (source, actor, action, now))


def _change(db, slug, actor, viewer, body, source):
    action, now = body.get("action"), int(time.time())
    if action not in ("like", "comment", "delete"):
        raise ValueError("无效操作")
    db.execute("BEGIN IMMEDIATE")
    _budget(db, actor, source, action, now)
    if action == "like":
        if type(body.get("liked")) is not bool:
            raise ValueError("无效操作")
        sql = "INSERT OR IGNORE INTO film_likes VALUES (?,?)" if body["liked"] else (
            "DELETE FROM film_likes WHERE film=? AND actor=?"
        )
        db.execute(sql, (slug, actor))
    elif action == "comment":
        text = body.get("message")
        if not isinstance(text, str) or not 1 <= len(text.strip()) <= 300:
            raise ValueError("评论限 1 至 300 个字")
        text = text.strip()
        if re.search(r"[\x00-\x09\x0b-\x1f\ud800-\udfff]", text):
            raise ValueError("评论包含无效字符")
        moderation.check(text)
        if db.execute(
            "SELECT 1 FROM film_comments WHERE film=? AND actor=? AND message=? AND created>?",
            (slug, actor, text, now - 60)
        ).fetchone():
            raise ValueError("请勿重复发送相同评论")
        db.execute(
            "INSERT INTO film_comments(film,actor,name,avatar,owner,message,created) VALUES (?,?,?,?,?,?,?)",
            (slug, actor, viewer["name"], viewer["avatar"], actor == "owner", text, now),
        )
    else:
        comment = body.get("comment")
        if type(comment) is not int or not 0 < comment < 2**63:
            raise ValueError("无效评论")
        if not db.execute(
            "DELETE FROM film_comments WHERE film=? AND id=? AND (actor=? OR ?)",
            (slug, comment, actor, actor == "owner"),
        ).rowcount:
            raise PermissionError


def _read(db, slug, actor, viewer, before):
    likes, liked = db.execute(
        "SELECT count(*),count(*) FILTER (WHERE actor=?) FROM film_likes WHERE film=?", (actor, slug)
    ).fetchone()
    rows = db.execute(
        "SELECT id,name,avatar,owner,message,created,actor=? OR ? AS removable FROM film_comments "
        "WHERE film=? AND id<? ORDER BY id DESC LIMIT ?",
        (actor, actor == "owner", slug, before, PAGE + 1),
    ).fetchall()
    return dict(
        viewer=viewer, likes=likes, liked=bool(liked),
        plays=db.execute("SELECT count(*) FROM plays WHERE film=?", (slug,)).fetchone()[0],
        total=db.execute("SELECT count(*) FROM film_comments WHERE film=?", (slug,)).fetchone()[0],
        comments=[dict(row) for row in rows[:PAGE]],
        next=rows[PAGE-1]["id"] if len(rows) > PAGE else None,
    )


def guest_preview(req, slug):
    """First page for an anonymous GET only. Never delay the player behind a write."""
    try:
        uri = (gallery.ASSETS / "plays.sqlite").resolve().as_uri() + "?mode=ro"
        with closing(sqlite3.connect(uri, uri=True, timeout=0)) as db:
            db.row_factory = sqlite3.Row
            actor, viewer, cookie = _viewer(req, "spectator")
            db.execute("BEGIN")
            return _read(db, slug, actor, viewer, 2**63 - 1), cookie
    except sqlite3.Error:
        # New database or a concurrent write. The usual API creates the tables
        # and provides a retry without holding up the video document.
        return None, None


def discussion(req, slug, *, before=None, body=None):
    if not gallery.is_published(slug):
        return req.send({"error": "视频已下架或不存在"}, 404)
    if before is not None and not re.fullmatch("[1-9][0-9]{0,17}", before):
        return req.send({"error": "无效分页参数"}, 400)
    access = req.server.access
    actor, viewer, cookie = _viewer(req, access.role(req))
    if body is not None and cookie:
        return req.send({"error": "请允许浏览器使用 Cookie 并刷新页面"}, 403)
    try:
        with closing(film_admin.metrics()) as db, db:
            db.row_factory = sqlite3.Row
            db.executescript(SCHEMA)
            if body is not None:
                ip = req.client_address[0]
                if access.edge_key:
                    ip = req.headers.get("X-Real-IP", ip)
                _change(db, slug, actor, viewer, body, req.server.players.tag("film-source", ip))
            else:
                db.execute("BEGIN")
            data = _read(db, slug, actor, viewer, int(before) if before else 2**63 - 1)
    except TooFrequent:
        return req.send({"error": "操作太频繁，请稍后再试"}, 429)
    except PermissionError:
        return req.send({"error": "无法删除这条评论"}, 403)
    except sqlite3.Error:
        return req.send({"error": "暂时无法加载互动数据，请稍后再试"}, 503)
    return req.send(data, cookie=cookie)
