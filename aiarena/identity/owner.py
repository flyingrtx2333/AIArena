"""One site owner, with separate local and public sessions."""

import hashlib
import json
import os
import re
import secrets
import tempfile
import threading
import time
import unicodedata
from collections import deque
from http.cookies import CookieError, SimpleCookie
from pathlib import Path

from aiarena import network


def private_key(filename):
    path = Path(filename).expanduser()
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if not path.exists():
        with os.fdopen(
            os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w"
        ) as stream:
            stream.write(secrets.token_urlsafe(32) + "\n")
    key = path.read_text().strip()
    if path.stat().st_mode & 0o077 or not re.fullmatch(r"[a-zA-Z0-9_-]{43,128}", key):
        raise ValueError("密钥应为仅所属用户可读的随机密钥")
    return key


def text(value):
    return unicodedata.normalize("NFC", value) if isinstance(value, str) else ""


def valid_name(name):
    return re.fullmatch(r"[\w.-]{1,32}", name) and any(c.isalnum() for c in name)


def validate_password(name, password):
    if not 15 <= len(password) <= 128 or not password.isprintable():
        raise ValueError("密码需要 15 至 128 个字符，可使用空格")
    simple = password.casefold().strip()
    if (
        len(set(simple)) < 4
        or simple == name.casefold()
        or re.fullmatch(r"(.{1,8})\1+", simple)
        or simple
        in ("12345678901234567890", "abcdefghijklmnopqrstuvwxyz", "qwertyuiopasdfghjkl")
        or re.fullmatch(
            r"(?:password|admin|qwerty|flyingrtx|arena|1234567890)[0-9!@#$]*", simple
        )
    ):
        raise ValueError("密码太容易猜到，请换一个更独特的密码或长短语")


def derive(password, salt):
    return hashlib.scrypt(
        password.encode(), salt=salt, n=2**17, r=8, p=1, dklen=32, maxmem=192 << 20
    )


SETUP_SESSION_TTL = 600
SESSION_TTL = 365 * 24 * 3600


def _token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


class Account:
    """One credential store and one revocation boundary for all listeners."""

    def __init__(self, root=None):
        # An existing legacy owner.key is never a valid credential or overwritten.
        base = str(root or os.getenv("ORBIT_OWNER_FILE", "~/.config/star-orbit/owner"))
        self.path = Path(base + ".json").expanduser()
        self.initial_file = Path(base + ".initial").expanduser()
        self.sessions_file = Path(base + ".sessions.json").expanduser()
        self.sessions = {}
        self.lock = threading.Lock()
        # Bound the CPU and memory used by scrypt without blocking spectator reads.
        self.verifying = threading.Lock()
        self.initial = None
        if not self.path.exists():
            self.username = "arena"
            self.initial = private_key(self.initial_file)
            return
        if self.path.stat().st_mode & 0o077:
            raise ValueError("站主账号文件权限应为 0600")
        data = json.loads(self.path.read_text(encoding="utf-8"))
        self.username = data["username"]
        self.salt = bytes.fromhex(data["salt"])
        self.digest = bytes.fromhex(data["hash"])
        if (
            data["scheme"] != "scrypt-17-8-1"
            or not valid_name(self.username)
            or len(self.salt) != 16
            or len(self.digest) != 32
        ):
            raise ValueError("无法读取站主账号")
        self._load_sessions()

    def _load_sessions(self):
        if not self.sessions_file.exists():
            return
        try:
            if self.sessions_file.stat().st_mode & 0o077:
                return
            raw = json.loads(self.sessions_file.read_text(encoding="utf-8"))
        except (OSError, ValueError, TypeError):
            return
        if not isinstance(raw, list):
            return
        now = time.time()
        loaded = {}
        for item in raw:
            if not isinstance(item, list) or len(item) != 3:
                continue
            scope, token_hash, exp = item
            if (
                isinstance(scope, str)
                and isinstance(token_hash, str)
                and isinstance(exp, (int, float))
                and not isinstance(exp, bool)
                and exp > now
            ):
                loaded[(scope, token_hash)] = float(exp)
        self.sessions = loaded

    def _save_sessions(self):
        if self.initial is not None:
            return
        now = time.time()
        self.sessions = {k: v for k, v in self.sessions.items() if v > now}
        if not self.sessions:
            self.sessions_file.unlink(missing_ok=True)
            return
        payload = [[s, h, exp] for (s, h), exp in self.sessions.items()]
        with tempfile.NamedTemporaryFile(
            "w", dir=self.sessions_file.parent, delete=False
        ) as f:
            tmp = Path(f.name)
            try:
                os.chmod(tmp, 0o600)
                json.dump(payload, f)
                f.flush()
                os.fsync(f.fileno())
                os.replace(tmp, self.sessions_file)
            finally:
                tmp.unlink(missing_ok=True)

    def verify(self, username, password):
        if not 0 < len(password) <= 128 or not password.isprintable():
            return False
        if self.initial is not None:
            matched = secrets.compare_digest(password.encode(), self.initial.encode())
        else:
            matched = secrets.compare_digest(derive(password, self.salt), self.digest)
        # Verify the password even for an unknown username.
        return matched and username == self.username

    def update(self, name, password):
        if not valid_name(name):
            raise ValueError(
                "账号名限 1 至 32 个字，可用中英文、数字、点、下划线和短横线"
            )
        validate_password(name, password)
        salt = secrets.token_bytes(16)
        digest = derive(password, salt)
        record = {
            "username": name,
            "scheme": "scrypt-17-8-1",
            "salt": salt.hex(),
            "hash": digest.hex(),
        }
        with tempfile.NamedTemporaryFile("w", dir=self.path.parent, delete=False) as f:
            tmp = Path(f.name)
            try:
                json.dump(record, f)
                f.flush()
                os.fsync(f.fileno())
                with self.lock:
                    os.replace(tmp, self.path)
                    self.username, self.salt, self.digest = name, salt, digest
                    self.initial = None
                    self.sessions.clear()
                    self.sessions_file.unlink(missing_ok=True)
            finally:
                tmp.unlink(missing_ok=True)
        self.initial_file.unlink(missing_ok=True)

    def issue(self, scope):
        with self.lock:
            now = time.time()
            self.sessions = {k: v for k, v in self.sessions.items() if v > now}
            if len(self.sessions) >= 32:
                del self.sessions[next(iter(self.sessions))]
            token = secrets.token_urlsafe(32)
            lifetime = SETUP_SESSION_TTL if self.initial else SESSION_TTL
            self.sessions[(scope, _token_hash(token))] = now + lifetime
            self._save_sessions()
            return token, lifetime


class Access:
    def __init__(self, account, port, public_host="", *, edge_key=None):
        self.account = account
        self.host = public_host.lower()
        if edge_key is not None and (
            not self.host or not edge_key or account.initial == edge_key
        ):
            raise ValueError("隧道入口需要独立的转发密钥和 HTTPS 域名")
        self.edge_key = edge_key
        if self.host and not re.fullmatch(
            r"[a-z0-9][a-z0-9.-]*[a-z0-9](:[0-9]+)?", self.host
        ):
            raise ValueError("ORBIT_PUBLIC_HOST 只填写 HTTPS 站点的主机名及可选端口")
        self.local_hosts = {
            f"{host}:{port}"
            for host in ("127.0.0.1", "localhost", "macmini", "macmini.local")
        }
        self.cookie = "__Host-arena" if self.host else f"arena_{port}"
        self.failures = deque()

    def audience(self, request):
        host = request.headers.get("Host", "").lower()
        if self.host:
            if self.edge_key is not None and not secrets.compare_digest(
                request.headers.get("X-Arena-Edge", "").encode(), self.edge_key.encode()
            ):
                return "deny"
            return "login" if host == self.host else "deny"
        # Shared listeners use one Access instance. Accept the numeric address
        # only on its own socket, then apply the usual LAN and tailnet checks.
        bind, port = request.server.server_address
        if host not in self.local_hosts and host != f"{bind}:{port}":
            return "deny"
        level = network.access(bind, request.client_address[0])
        return "login" if level == "owner" else level

    def same_origin(self, request):
        scheme = "https" if self.host else "http"
        return (
            request.headers.get("Origin")
            == scheme + "://" + request.headers.get("Host", "").lower()
        )

    def session_id(self, request):
        try:
            item = SimpleCookie(request.headers.get("Cookie", "")).get(self.cookie)
            return self.cookie, item.value if item else ""
        except CookieError:
            return self.cookie, ""

    def profile(self, request):
        if self.audience(request) != "login":
            return None
        with self.account.lock:
            scope, token = self.session_id(request)
            if (
                not token
                or self.account.sessions.get((scope, _token_hash(token)), 0)
                <= time.time()
            ):
                return None
            return {
                "username": self.account.username,
                "setup": bool(self.account.initial),
            }

    def role(self, request):
        level = self.audience(request)
        if level != "login":
            return level
        profile = self.profile(request)
        return "owner" if profile and not profile["setup"] else "spectator"

    def header(self, token="", age=0):
        return (
            f"{self.cookie}={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={age}"
            + ("; Secure" if self.host else "")
        )

    def authenticate(self, request, body, *, change=False):
        account = self.account
        if self.audience(request) != "login":
            return 403, {}, None
        if not account.verifying.acquire(blocking=False):
            return 429, {}, None
        try:
            if change and not self.profile(request):
                return 403, {}, None
            # Only the authenticated edge overwrites X-Real-IP.
            ip = request.client_address[0]
            if self.edge_key:
                ip = request.headers.get("X-Real-IP", ip)
            now = time.monotonic()
            while self.failures and self.failures[0][0] <= now - 60:
                self.failures.popleft()
            if len(self.failures) >= 30 or sum(k == ip for _, k in self.failures) >= 5:
                return 429, {}, None
            name = text(body.get("username")).strip()
            password = text(body.get("password"))
            if not account.verify(account.username if change else name, password):
                self.failures.append((now, ip))
                return 401, {}, None
            if change:
                new = body.get("new_password", "")
                if not isinstance(new, str) or (account.initial and not new):
                    raise ValueError("请设置新密码")
                if new and text(new) == password:
                    raise ValueError("新密码不能与当前密码相同")
                if not new and name == account.username:
                    raise ValueError("请修改账号名或输入新密码")
                account.update(name, text(new) or password)
            self.failures = deque(item for item in self.failures if item[1] != ip)
            cookie = self.header(*account.issue(self.cookie))
            return (
                200,
                {
                    "ok": True,
                    "username": account.username,
                    "setup": bool(account.initial),
                },
                cookie,
            )
        finally:
            account.verifying.release()

    def logout(self, request):
        with self.account.lock:
            scope, token = self.session_id(request)
            removed = (
                self.account.sessions.pop((scope, _token_hash(token)), None)
                if token
                else None
            )
            if removed is not None:
                self.account._save_sessions()
        return self.header()
