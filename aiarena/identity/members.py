"""Email or Apple players. Never grant a player a site administration session."""

import base64
import binascii
import hashlib
import hmac
import os
import re
import secrets
import sqlite3
import struct
import threading
import time
import zlib
from pathlib import Path

from aiarena.identity import owner, player_identity
from aiarena.identity.member_mail import Mail, address, preferred_language
from aiarena.lobby import notices
from aiarena.models import prompt_guard

AVATARS = (
    "baichuan",
    "yi",
    "cohere",
    "mistral",
    "meta",
    "stepfun",
    "qwen",
    "deepseek",
    "gemini",
    "openai",
    "claude",
    "doubao",
    "minimax",
    "grok",
    "hunyuan",
    "nvidia",
    "kimi",
    "zhipu",
    "mimo",
    "solar",
    "inkling",
)
AVATAR_SIDE = 160
AVATAR_BYTES = AVATAR_SIDE * AVATAR_SIDE * 4
AVATAR_ENCODED = 4 * ((AVATAR_BYTES + 2) // 3)
LIFETIME = 30 * 86400
SCHEMA = """
CREATE TABLE IF NOT EXISTS owner_profile (
    singleton INTEGER PRIMARY KEY CHECK (singleton=1), name TEXT NOT NULL, avatar TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS owner_picture (
    singleton INTEGER PRIMARY KEY CHECK (singleton=1), id TEXT NOT NULL, png BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS players (
    id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, avatar TEXT NOT NULL,
    salt BLOB NOT NULL, digest BLOB NOT NULL, created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY, scope TEXT NOT NULL, player TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS by_player ON sessions(player);
CREATE TABLE IF NOT EXISTS suspended_players (player TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS codes (
    email TEXT, purpose TEXT, player TEXT, digest TEXT, expires INTEGER, attempts INTEGER,
    PRIMARY KEY(email,purpose)
);
CREATE TABLE IF NOT EXISTS events (
    ts INTEGER, kind TEXT, ip TEXT, recipient TEXT, masked TEXT, status TEXT
);
CREATE INDEX IF NOT EXISTS recent ON events(ts);
"""


class Limit(Exception):
    def __init__(self, message, retry=None):
        super().__init__(message)
        self.retry = retry


def nickname(value):
    name = owner.text(value).strip()
    if not re.fullmatch(r"[\w.· -]{1,12}", name) or not any(c.isalnum() for c in name):
        raise ValueError("昵称限 1 至 12 个字，可用中文、字母或数字")
    if name.casefold() in (
        "站主",
        "站长",
        "管理员",
        "admin",
        "administrator",
        "系统",
        "待加入",
    ):
        raise ValueError("请换一个昵称")
    prompt_guard.require_name(name)
    return name


def avatar(value):
    if value not in AVATARS:
        raise ValueError("请选择头像")
    return value


def _avatar_png(encoded):
    """Only fixed-size RGBA pixels cross the wire. Never store or parse an uploaded file."""
    if not isinstance(encoded, str) or len(encoded) != AVATAR_ENCODED:
        raise ValueError("头像数据无效，请重新选择图片")
    try:
        rgba = base64.b64decode(encoded, validate=True)
    except (ValueError, binascii.Error):
        raise ValueError("头像数据无效，请重新选择图片") from None
    if len(rgba) != AVATAR_BYTES:
        raise ValueError("头像数据无效，请重新选择图片")

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    stride = AVATAR_SIDE * 4
    rows = b"".join(b"\0" + rgba[i:i + stride] for i in range(0, AVATAR_BYTES, stride))
    header = struct.pack(">IIBBBBB", AVATAR_SIDE, AVATAR_SIDE, 8, 6, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
            + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))


class Members:
    def __init__(self, base=None):
        base = str(
            Path(
                base or os.getenv("ORBIT_OWNER_FILE", "~/.config/star-orbit/owner")
            ).expanduser()
        )
        self.key = owner.private_key(base + ".members.key").encode()
        self.mail = Mail(base + ".smtp.json")
        path = base + ".members.sqlite3"
        fd = os.open(path, os.O_RDWR | os.O_CREAT, 0o600)
        os.close(fd)
        if os.stat(path).st_mode & 0o077:
            raise ValueError("账号数据库权限应为 0600")
        self.lock = threading.RLock()
        self.verifying = threading.Lock()
        self.sending = threading.BoundedSemaphore(2)
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        with self.db:
            self.db.executescript("BEGIN;\n" + SCHEMA + player_identity.SCHEMA)
            notices.install(self.db)
            self._prune(time.time())

    def tag(self, *values):
        return hmac.new(
            self.key, "\0".join(values).encode(), hashlib.sha256
        ).hexdigest()

    def _prune(self, now):
        self.db.execute("DELETE FROM events WHERE ts<?", (now - 7 * 86400,))
        self.db.execute("DELETE FROM sessions WHERE expires<=?", (now,))
        self.db.execute("DELETE FROM codes WHERE expires<=?", (now,))
        self.db.execute("DELETE FROM apple_flows WHERE expires<=?", (now,))
        self.db.execute("DELETE FROM player_passes WHERE expires<=?", (now,))

    def owner_profile(self, *, include_backup=False):
        """Only the owner's chosen in-game identity, never the login name."""
        with self.lock:
            row = self.db.execute(
                "SELECT name,avatar FROM owner_profile WHERE singleton=1"
            ).fetchone()
            if not row:
                return None
            profile = dict(row)
            if include_backup and row["avatar"] in AVATARS:
                profile["canRestoreAvatar"] = bool(
                    self.db.execute("SELECT 1 FROM owner_picture").fetchone()
                )
            return profile

    def owner_picture(self, picture_id):
        with self.lock:
            row = self.db.execute(
                "SELECT png FROM owner_picture JOIN owner_profile USING(singleton) WHERE id=? AND avatar=id",
                (picture_id,),
            ).fetchone()
        return row["png"] if row else None

    def room_avatars(self, accounts):
        """Resolve a table in one batch without loading emails, credentials or images."""
        players = set(accounts) - {"owner"}
        result = {}
        with self.lock:
            if "owner" in accounts:
                profile = self.owner_profile()
                if profile:
                    result["owner"] = profile["avatar"]
            if players:
                marks = ",".join("?" for _ in players)
                result.update(self.db.execute(
                    f"SELECT id, avatar FROM players WHERE id IN ({marks})", tuple(players)
                ))
        return result

    def _save_owner_profile(self, body):
        name = nickname(body.get("name"))
        face = body.get("avatar")
        if "pixels" in body and face != "custom":
            raise ValueError("请选择头像")
        png = _avatar_png(body.get("pixels")) if face == "custom" else None
        with self.lock, self.db:
            if png:
                face = "custom-" + secrets.token_hex(16)
                self.db.execute("INSERT OR REPLACE INTO owner_picture VALUES(1,?,?)", (face, png))
            else:
                current = self.owner_profile()
                active = current and current["avatar"]
                if face in ("preset", "restore"):
                    # Older servers reject these commands instead of deleting the photo.
                    if not active or active != body.get("previousAvatar"):
                        raise ValueError("头像已更新，请刷新后重试")
                    if face == "preset":
                        face = avatar(body.get("preset"))
                    else:
                        face = "custom-" + secrets.token_hex(16)
                        if active not in AVATARS or not self.db.execute(
                            "UPDATE owner_picture SET id=?", (face,)
                        ).rowcount:
                            raise ValueError("没有可恢复的头像")
                elif face in AVATARS:
                    # Old clients explicitly replace an active upload. A later
                    # nickname edit on a preset must not discard a private backup.
                    if active and active not in AVATARS:
                        self.db.execute("DELETE FROM owner_picture")
                elif not isinstance(face, str) or face != active or not self.owner_picture(face):
                    raise ValueError("请选择头像")
            self.db.execute("INSERT OR REPLACE INTO owner_profile VALUES(1,?,?)", (name, face))
        return {"name": name, "avatar": face}

    def profile(self, access, req):
        if access.audience(req) != "login":
            return None
        scope, token = access.session_id(req)
        if not token:
            return None
        with self.lock:
            row = self.db.execute(
                """SELECT p.id,CASE WHEN instr(p.email,'@') THEN p.email ELSE '' END AS email,
                p.name,p.avatar,p.created,length(p.digest)>0 AS hasPassword,
                (SELECT count(*) FROM sessions WHERE player=p.id AND expires>?) AS devices
                FROM sessions s JOIN players p ON s.player=p.id
                WHERE token=? AND scope=? AND expires>?
                AND NOT EXISTS (SELECT 1 FROM suspended_players WHERE player=p.id)""",
                (time.time(), self.tag("session", token), scope, time.time()),
            ).fetchone()
        return dict(row, hasPassword=bool(row["hasPassword"])) if row else None

    def welcome_identity(self, me):
        if me["email"]:
            return self.tag("welcome", me["email"])
        # Keep grants distinct and stable even after deleting and re-registering.
        with self.lock:
            row = self.db.execute(
                "SELECT subject FROM apple_accounts WHERE player=?", (me["id"],)
            ).fetchone()
        if not row:
            raise ValueError("登录已过期，请重新登录")
        return self.tag("welcome-apple", row["subject"])

    def logout(self, access, req):
        scope, token = access.session_id(req)
        with self.lock, self.db:
            me = self.profile(access, req)
            if me:
                self.db.execute("DELETE FROM player_passes WHERE player=?", (me["id"],))
            self.db.execute(
                "DELETE FROM sessions WHERE token=? AND scope=?",
                (self.tag("session", token), scope),
            )

    @staticmethod
    def _create_passwordless(db, email, language="zh-Hans"):
        player = secrets.token_urlsafe(18)
        db.execute(
            "INSERT INTO players VALUES(?,?,?,?,?,?,?)",
            (
                player,
                # Existing databases require a unique, non-null key. This is
                # outside the mail address grammar and never leaves the store.
                email if email is not None else "apple:" + player,
                ("Player" if language == "en" else "玩家") + secrets.token_hex(3),
                "deepseek",
                secrets.token_bytes(16),
                b"",
                int(time.time()),
            ),
        )
        return player

    def _issue(self, db, access, player):
        if db.execute(
            "SELECT 1 FROM suspended_players WHERE player=?", (player,)
        ).fetchone():
            raise ValueError("该账号已停用，请联系站主")
        token = secrets.token_urlsafe(32)
        now = int(time.time())
        db.execute(
            "DELETE FROM sessions WHERE token IN (SELECT token FROM sessions WHERE player=? ORDER BY expires DESC,rowid DESC LIMIT -1 OFFSET 9)",
            (player,),
        )
        db.execute(
            "INSERT INTO sessions VALUES(?,?,?,?)",
            (self.tag("session", token), access.cookie, player, now + LIFETIME),
        )
        return access.header(token, LIFETIME)

    def _budget(self, kind, ip, email):
        now = int(time.time())
        with self.lock, self.db:
            self._prune(now)
            label = self.tag("recipient", email)
            client = self.tag("ip", ip)
            since = now - (3600 if kind == "mail" else 300)
            total, source, target, last = self.db.execute(
                """SELECT count(*),sum(ip=?),sum(recipient=?),
                max(CASE WHEN recipient=? THEN ts END) FROM events WHERE kind=? AND ts>?""",
                (client, label, label, kind, since),
            ).fetchone()
            if kind == "mail":
                if last and now - last < 60:
                    raise Limit("请稍后再发送验证码", 60 - (now - last))
                if (source or 0) >= 12 or (target or 0) >= 5:
                    raise Limit("发送次数过多，请稍后再试")
                if self._daily(now) >= self.mail.config["daily"]:
                    raise Limit("今日发信额度已用完")
                masked = email[0] + "***@" + email.split("@")[1]
            else:
                if (source or 0) >= 20 or (target or 0) >= 10 or total >= 200:
                    raise Limit("尝试次数过多，稍后再试")
                masked = ""
            return self.db.execute(
                "INSERT INTO events VALUES (?,?,?,?,?,?)",
                (now, kind, client, label, masked, "pending"),
            ).lastrowid

    def _daily(self, now):
        start = ((int(now) + 28800) // 86400) * 86400 - 28800
        return self.db.execute(
            "SELECT count(*) FROM events WHERE kind='mail' AND ts>=?", (start,)
        ).fetchone()[0]

    def dashboard(self):
        with self.lock:
            events = self.db.execute(
                "SELECT ts,masked,status FROM events WHERE kind='mail' ORDER BY rowid DESC LIMIT 10"
            ).fetchall()
            return {
                "settings": self.mail.settings(),
                "today": self._daily(time.time()),
                "recent": [dict(row) for row in events],
            }

    def deliver(self, ip, email, purpose, player="", *, language="zh-Hans"):
        if not self.mail.config:
            return 503, {"error": "邮件服务尚未配置，请联系站主"}, None
        if not self.sending.acquire(blocking=False):
            raise Limit("邮件服务繁忙，请稍后重试")
        try:
            event = self._budget("mail", ip, email)
            code = f"{secrets.randbelow(1000000):06d}"
            try:
                self.mail.send(email, purpose, code, language)
            except (OSError, ValueError, RuntimeError, UnicodeError):
                with self.lock, self.db:
                    self.db.execute(
                        "UPDATE events SET status='failed' WHERE rowid=?", (event,)
                    )
                return (
                    503,
                    {"error": "邮件发送失败，请 60 秒后重试或联系站主", "retry": 60},
                    None,
                )
            with self.lock, self.db:
                if purpose != "test":
                    digest = self.tag("otp", email, purpose, player, code)
                    self.db.execute(
                        "INSERT OR REPLACE INTO codes VALUES (?,?,?,?,?,0)",
                        (email, purpose, player, digest, int(time.time()) + 300),
                    )
                self.db.execute(
                    "UPDATE events SET status='accepted' WHERE rowid=?", (event,)
                )
            return 200, {"ok": True, "retry": 60}, None
        finally:
            self.sending.release()

    def _consume(self, email, purpose, player, code):
        invalid = "验证码错误或已过期"
        with self.lock, self.db:
            row = self.db.execute(
                "SELECT * FROM codes WHERE email=? AND purpose=? AND player=? AND expires>? AND attempts<5",
                (email, purpose, player, time.time()),
            ).fetchone()
            if not row:
                raise ValueError(invalid)
            digest = self.tag("otp", email, purpose, player, owner.text(code))
            if secrets.compare_digest(row["digest"], digest):
                self.db.execute(
                    "DELETE FROM codes WHERE email=? AND purpose=?", (email, purpose)
                )
                return
            self.db.execute(
                "UPDATE codes SET attempts=attempts+1 WHERE email=? AND purpose=?",
                (email, purpose),
            )
        raise ValueError(invalid)

    def _manage_users(self, body):
        operation = body.get("operation", "list")
        with self.lock, self.db as db:
            if operation in ("suspend", "enable", "revoke"):
                player = owner.text(body.get("id"))
                if not db.execute(
                    "SELECT 1 FROM players WHERE id=?", (player,)
                ).fetchone():
                    raise ValueError("用户不存在")
                if operation == "enable":
                    db.execute(
                        "DELETE FROM suspended_players WHERE player=?", (player,)
                    )
                else:
                    if operation == "suspend":
                        db.execute(
                            "INSERT OR IGNORE INTO suspended_players VALUES (?)",
                            (player,),
                        )
                    db.execute("DELETE FROM sessions WHERE player=?", (player,))
                return {"ok": True}
            if operation not in ("list", "summary"):
                raise ValueError("无效操作")
            now = int(time.time())
            stats = dict(
                db.execute(
                    """SELECT (SELECT count(*) FROM players) AS total,
                (SELECT count(*) FROM suspended_players) AS suspended,
                count(*) AS sessions, count(DISTINCT player) AS signedIn
                FROM sessions WHERE expires>?""",
                    (now,),
                ).fetchone()
            )
            if operation == "summary":
                return stats
            query = owner.text(body.get("query")).strip().lower()
            state = body.get("state", "all")
            page = body.get("page", 1)
            if (
                type(page) is not int
                or not 1 <= page <= 1000000
                or len(query) > 254
                or state not in ("all", "enabled", "suspended", "signedIn")
            ):
                raise ValueError("无效筛选条件")
            selection = """
                FROM players p LEFT JOIN suspended_players b ON b.player=p.id
                LEFT JOIN (SELECT player, count(*) AS devices FROM sessions
                    WHERE expires>?1 GROUP BY player) s ON s.player=p.id
                WHERE (instr(lower(p.name), ?2) OR (instr(p.email,'@') AND instr(lower(p.email), ?2)))
                AND (?3='all' OR (?3='enabled' AND b.player IS NULL)
                     OR (?3='suspended' AND b.player IS NOT NULL)
                     OR (?3='signedIn' AND s.devices>0))"""
            order = {"new": "p.created DESC", "old": "p.created ASC",
                     "sessions": "coalesce(s.devices, 0) DESC, p.created DESC"}.get(owner.text(body.get("sort")) or "new")
            if not order:
                raise ValueError("无效的用户排序")
            args = (now, query, state)
            found = db.execute("SELECT count(*) " + selection, args).fetchone()[0]
            size = 20
            page = min(page, max(1, (found + size - 1) // size))
            rows = db.execute(
                """SELECT p.id,p.name,p.avatar,p.created,b.player IS NOT NULL AS suspended,
                coalesce(s.devices,0) AS devices,
                CASE WHEN instr(p.email,'@') THEN substr(p.email,1,1) || '***' ||
                substr(p.email,instr(p.email,'@')) ELSE 'Apple' END AS email """
                + selection
                + f" ORDER BY {order},p.id LIMIT ?4 OFFSET ?5",
                (*args, size, (page - 1) * size),
            )
            return dict(
                stats,
                found=found,
                page=page,
                size=size,
                users=[dict(row) for row in rows],
            )

    def request(self, access, req, action, body):
        if access.audience(req) != "login":
            return 403, {}, None
        ip = req.client_address[0]
        if access.edge_key:
            ip = req.headers.get("X-Real-IP", ip)
        language = preferred_language(req.headers.get("Accept-Language"))
        admin = access.profile(req)
        if action == "owner-profile":
            if not admin or admin["setup"]:
                return 403, {}, None
            return 200, self._save_owner_profile(body), None
        if action == "users":
            if not admin or admin["setup"]:
                return 403, {}, None
            return 200, self._manage_users(body), None
        if action.startswith("smtp"):
            if not admin or admin["setup"]:
                return 403, {}, None
            if action == "smtp-test":
                return self.deliver(ip, address(body.get("email")), "test", language=language)
            if action == "smtp-save":
                with self.lock:
                    self.mail.save(body)
            elif action != "smtp":
                return 404, {}, None
            return 200, {"ok": True, **self.dashboard()}, None
        if admin:
            return 403, {"error": "请先退出站主登录"}, None
        me = self.profile(access, req)
        if action in player_identity.ACTIONS:
            return player_identity.request(self, access, req, action, body, ip, me)
        if action == "code":
            purpose = body.get("purpose")
            if purpose not in ("login", "register", "reset", "email", "password"):
                raise ValueError("验证码用途无效")
            if (purpose in ("email", "password")) != bool(me):
                return 403, {}, None
            if me and not me["email"]:
                return 403, {}, None
            email = address(body.get("email"))
            if purpose == "password" and (me["hasPassword"] or me["email"] != email):
                return 403, {}, None
            if purpose == "email" and me["email"] == email:
                raise ValueError("请输入新邮箱")
            return self.deliver(ip, email, purpose, me["id"] if me else "", language=language)
        if action not in (
            "register",
            "login",
            "reset",
            "profile",
            "password",
            "email",
            "logout-all",
        ):
            return 404, {}, None
        if not self.verifying.acquire(blocking=False):
            raise Limit("操作繁忙，请重试")
        try:
            me = self.profile(access, req)
            if action in ("register", "login", "reset"):
                if me:
                    return 403, {"error": "请先退出当前账号"}, None
                email = address(body.get("email"))
            elif not me:
                return 401, {"error": "登录已过期，请重新登录"}, None
            elif action in ("password", "email") and not me["email"]:
                return 403, {}, None
            else:
                email = me["email"]
            return self._account(access, action, body, ip, email, me, language)
        finally:
            self.verifying.release()

    def _account(self, access, action, body, ip, email, me, language):
        db = self.db
        player = me["id"] if me else ""
        if action == "logout-all":
            with self.lock, db:
                db.execute("DELETE FROM player_passes WHERE player=?", (player,))
                db.execute("DELETE FROM sessions WHERE player=?", (player,))
            return 200, {"ok": True}, access.header()
        if action == "profile":
            with self.lock, db:
                db.execute(
                    "UPDATE players SET name=?,avatar=? WHERE id=?",
                    (nickname(body.get("name")), avatar(body.get("avatar")), player),
                )
            return 200, {"ok": True}, None
        if action == "login" and "code" in body:
            with self.lock:
                self._consume(email, "login", "", body["code"])
                with db:
                    row = db.execute("SELECT id FROM players WHERE email=?", (email,)).fetchone()
                    player = row["id"] if row else self._create_passwordless(db, email, language)
                    return 200, {"ok": True}, self._issue(db, access, player)
        password = owner.text(body.get("password"))
        first_password = action == "password" and not me["hasPassword"]
        if action in ("login", "password", "email") and not first_password:
            attempt = self._budget("auth", ip, email)
            with self.lock:
                row = db.execute(
                    "SELECT * FROM players WHERE email=?", (email,)
                ).fetchone()
            digest = owner.derive(password, row["salt"] if row else self.key[:16])
            if not row or not secrets.compare_digest(row["digest"], digest):
                return (
                    401,
                    {
                        "error": "邮箱或密码不正确"
                        if action == "login"
                        else "当前密码不正确"
                    },
                    None,
                )
            player = row["id"]
            with self.lock, db:
                db.execute("DELETE FROM events WHERE rowid=?", (attempt,))
        if action == "login":
            with self.lock, db:
                cookie = self._issue(db, access, player)
            return 200, {"ok": True}, cookie
        if action == "email":
            new = address(body.get("email"))
            if email == new:
                raise ValueError("请输入新邮箱")
            self._consume(new, "email", player, body.get("code"))
        else:
            next_password = owner.text(body.get("new_password"))
            if action == "password" and next_password == password:
                raise ValueError("请使用不同的新密码")
            owner.validate_password(email.split("@")[0], next_password)
            if first_password:
                self._consume(email, "password", player, body.get("code"))
            if action in ("register", "reset"):
                if action == "register":
                    name = nickname(body.get("name"))
                    face = avatar(body.get("avatar", AVATARS[0]))
                self._consume(email, action, "", body.get("code"))
            salt = secrets.token_bytes(16)
            digest = owner.derive(next_password, salt)
        try:
            with self.lock, db:
                if action == "register":
                    player = secrets.token_urlsafe(18)
                    db.execute(
                        "INSERT INTO players VALUES (?,?,?,?,?,?,?)",
                        (player, email, name, face, salt, digest, int(time.time())),
                    )
                else:
                    if action == "reset":
                        row = db.execute(
                            "SELECT id FROM players WHERE email=?", (email,)
                        ).fetchone()
                        if not row:
                            raise ValueError("该邮箱尚未注册")
                        player = row["id"]
                    if action == "email":
                        db.execute(
                            "UPDATE players SET email=? WHERE id=?", (new, player)
                        )
                        db.execute("DELETE FROM codes WHERE email=?", (new,))
                    else:
                        db.execute(
                            "UPDATE players SET salt=?,digest=? WHERE id=?",
                            (salt, digest, player),
                        )
                    db.execute("DELETE FROM sessions WHERE player=?", (player,))
                db.execute(
                    "DELETE FROM codes WHERE email=? OR (player<>'' AND player=?)",
                    (email, player),
                )
                cookie = (
                    access.header()
                    if action == "reset"
                    else self._issue(db, access, player)
                )
        except sqlite3.IntegrityError:
            raise ValueError("邮箱已注册，请直接登录或找回密码") from None
        return 200, {"ok": True}, cookie
