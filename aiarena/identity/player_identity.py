"""Additional sign-in methods for ordinary players only. No administrator sessions."""

import json
import os
import secrets
import time
import urllib.parse
import urllib.request
from functools import lru_cache
from pathlib import Path

from aiarena.identity import owner
from aiarena.identity.member_mail import address, preferred_language
from aiarena.lobby import notices
from aiarena.paths import RETIRED_ARCHIVES
from aiarena.registry import SYNC_GAMES

APP = "com.flyingrtx.AIArena"
ISSUER = "https://appleid.apple.com"
RETURN = "https://arena.flyingrtx.com/api/member/apple-return"
SCHEMA = """
CREATE TABLE IF NOT EXISTS apple_accounts (
 subject TEXT PRIMARY KEY, player TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS apple_flows (
 ticket TEXT PRIMARY KEY, state TEXT UNIQUE NOT NULL, nonce TEXT NOT NULL,
 client TEXT NOT NULL, purpose TEXT NOT NULL, player TEXT NOT NULL,
 expires INTEGER NOT NULL, response TEXT
);
CREATE TABLE IF NOT EXISTS player_passes (
 digest TEXT PRIMARY KEY, player TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS player_library (
 player TEXT NOT NULL, item TEXT NOT NULL, meta TEXT NOT NULL,
 saved INTEGER NOT NULL DEFAULT 0, saved_at INTEGER NOT NULL DEFAULT 0,
 position INTEGER NOT NULL DEFAULT 0, watched_at INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(player,item)
);
CREATE TABLE IF NOT EXISTS junqi_formations (
 player TEXT NOT NULL, name TEXT NOT NULL, pieces TEXT NOT NULL, revision TEXT NOT NULL,
 PRIMARY KEY(player,name)
);
CREATE TRIGGER IF NOT EXISTS junqi_cleanup AFTER DELETE ON players BEGIN
 DELETE FROM junqi_formations WHERE player=OLD.id;
END;
CREATE TABLE IF NOT EXISTS player_clears (
 player TEXT PRIMARY KEY, cleared INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS player_cleanup AFTER DELETE ON players BEGIN
 DELETE FROM apple_accounts WHERE player=OLD.id;
 DELETE FROM sessions WHERE player=OLD.id;
 DELETE FROM codes WHERE player=OLD.id OR email=OLD.email;
 DELETE FROM player_passes WHERE player=OLD.id;
 DELETE FROM apple_flows WHERE player=OLD.id;
 DELETE FROM player_library WHERE player=OLD.id;
 DELETE FROM player_clears WHERE player=OLD.id;
END;
"""
ACTIONS = {"me", "sync", "apple-start", "apple", "pass-create", "pass-login", "delete"}


def config():
    path = Path(
        os.environ.get("ORBIT_APPLE_CONFIG", "~/.config/star-orbit/apple.json")
    ).expanduser()
    if not path.exists():
        return {}
    if path.stat().st_mode & 0o077:
        raise ValueError("请检查 Apple 配置文件的权限")
    settings = json.loads(path.read_text())
    if not all(settings.get(k) for k in ("team", "kid", "key")):
        raise ValueError("Apple 服务配置不完整")
    return settings


@lru_cache(maxsize=1)
def keys():
    import jwt

    return jwt.PyJWKClient(ISSUER + "/auth/keys", timeout=8)


def claims(token, client, nonce):
    import jwt

    if jwt.get_unverified_header(token).get("alg") != "RS256":
        raise ValueError("Apple 凭证无效")
    signing = keys().get_signing_key_from_jwt(token)
    data = jwt.decode(
        token,
        signing.key,
        algorithms=["RS256"],
        audience=client,
        issuer=ISSUER,
        options={
            "require": ["exp", "iat", "iss", "aud", "sub", "nonce"],
            "strict_aud": True,
        },
    )
    if not data["sub"] or not secrets.compare_digest(data["nonce"], nonce):
        raise ValueError("Apple 凭证不匹配")
    return data


def apple_service(settings, client, endpoint, **values):
    import jwt

    key = Path(settings["key"]).expanduser()
    if key.stat().st_mode & 0o077:
        raise ValueError("请检查登录密钥权限")
    now = int(time.time())
    secret = jwt.encode(
        {
            "iss": settings["team"],
            "iat": now,
            "exp": now + 300,
            "aud": ISSUER,
            "sub": client,
        },
        key.read_bytes(),
        algorithm="ES256",
        headers={"kid": settings["kid"]},
    )
    payload = urllib.parse.urlencode(
        dict(client_id=client, client_secret=secret, **values)
    ).encode()
    with urllib.request.urlopen(
        ISSUER + "/auth/" + endpoint, data=payload, timeout=10
    ) as response:
        return json.loads(response.read(32768) or b"{}")


def verify(store, flow, body):
    try:
        client, nonce = flow["client"], flow["nonce"]
        data = claims(body["token"], client, nonce)
        if flow["purpose"] == "delete":
            with store.lock:
                if not store.db.execute(
                    "SELECT 1 FROM apple_accounts WHERE subject=? AND player=?",
                    (store.tag("apple", data["sub"]), flow["player"]),
                ).fetchone():
                    raise ValueError
        settings = config()
        # Native authorization can be verified without creating server refresh tokens.
        # Web authorization always requires the Services ID and its own code exchange.
        if settings:
            extra = {} if client == APP else {"redirect_uri": RETURN}
            result = apple_service(
                settings,
                client,
                "token",
                code=body["code"],
                grant_type="authorization_code",
                **extra,
            )
            if claims(result["id_token"], client, nonce)["sub"] != data["sub"]:
                raise ValueError
            if flow["purpose"] == "delete":
                apple_service(
                    settings,
                    client,
                    "revoke",
                    token=result["refresh_token"],
                    token_type_hint="refresh_token",
                )
        elif client != APP:
            raise ValueError
        return data
    except Exception:
        raise ValueError("Apple 授权验证失败，请重新登录") from None


def browser_return(store, params):
    # This callback deliberately cannot issue a session. The initiating tab must
    # redeem the response with the separate ticket it kept in sessionStorage.
    state = params.get("state", "")
    if not state:
        return False
    result = json.dumps(
        {"token": params.get("id_token", ""), "code": params.get("code", "")}
    )
    with store.lock, store.db:
        return (
            store.db.execute(
                """UPDATE apple_flows SET response=?
            WHERE state=? AND client<>? AND response IS NULL AND expires>?""",
                (result, state, APP, time.time()),
            ).rowcount
            == 1
        )


def account(store, me):
    ref = store.tag("library", me["id"]) if me else ""
    with store.lock:
        linked = bool(
            me
            and store.db.execute(
                "SELECT 1 FROM apple_accounts WHERE player=?", (me["id"],)
            ).fetchone()
        )
    return dict(
        ref=ref,
        profile={k: v for k, v in me.items() if k != "id"} if me else None,
        apple=linked,
        web=config().get("service", ""),
    )


def start(store, body, me):
    purpose = body.get("purpose", "login")
    if purpose not in ("login", "link", "delete") or bool(me) != (purpose != "login"):
        raise ValueError("登录状态已变化，请重试")
    client = config().get("service") if body.get("web") else APP
    if not client:
        raise ValueError("Apple 登录暂不可用，请使用邮箱登录")
    ticket, state, nonce = (secrets.token_urlsafe(32) for _ in range(3))
    now = int(time.time())
    with store.lock, store.db:
        store.db.execute("DELETE FROM apple_flows WHERE expires<=?", (now,))
        store.db.execute(
            "INSERT INTO apple_flows VALUES(?,?,?,?,?,?,?,NULL)",
            (
                store.tag("flow", ticket),
                state,
                nonce,
                client,
                purpose,
                me["id"] if me else "",
                now + 300,
            ),
        )
    return {
        "ticket": ticket,
        "nonce": nonce,
        "state": state,
        "client": client,
        "redirect": RETURN,
    }


def verified_email(data):
    # An Apple subject authenticates the player independently of the optional
    # contact address. Only bind addresses verified in the signed token.
    verified = data.get("email_verified")
    if verified is True or verified == "true":
        try:
            return address(data.get("email"))
        except ValueError:
            pass
    return None


def complete(store, access, req, body, me):
    digest = store.tag("flow", str(body.get("ticket", "")))
    db = store.db
    player = me["id"] if me else ""
    with store.lock, db:
        flow = db.execute(
            "SELECT * FROM apple_flows WHERE ticket=?", (digest,)
        ).fetchone()
        if not flow or flow["expires"] <= time.time() or flow["player"] != player:
            raise ValueError("授权已失效，请重新登录")
        db.execute("DELETE FROM apple_flows WHERE ticket=?", (digest,))
    if flow["client"] != APP:
        if not flow["response"]:
            raise ValueError("未收到 Apple 授权")
        body = json.loads(flow["response"])
    data = verify(store, flow, body)
    subject = store.tag("apple", data["sub"])
    with store.lock, db:
        if me and (store.profile(access, req) or {}).get("id") != player:
            raise ValueError("登录已过期")
        row = db.execute(
            "SELECT player FROM apple_accounts WHERE subject=?", (subject,)
        ).fetchone()
        if flow["purpose"] == "delete":
            if not row or row[0] != player:
                raise ValueError("请使用已绑定的 Apple 账户")
            notices.forget(store, player)
            db.execute("DELETE FROM players WHERE id=?", (player,))
            return 200, {"ok": True}, access.header()
        if row:
            if player and row[0] != player:
                raise ValueError("该 Apple 账户已关联其他玩家")
            player = row[0]
        else:
            if not me:
                email = verified_email(data)
                if email and db.execute(
                    "SELECT 1 FROM players WHERE email=?", (email,)
                ).fetchone():
                    return (
                        409,
                        {"error": "该邮箱已有账号，请先用邮箱登录再绑定 Apple。若还没有密码，请先设置密码。"},
                        None,
                    )
                player = store._create_passwordless(db, email, preferred_language(req.headers.get("Accept-Language")))
            if db.execute(
                "SELECT 1 FROM apple_accounts WHERE player=?", (player,)
            ).fetchone():
                raise ValueError("当前账号已绑定其他 Apple 账户")
            db.execute("INSERT INTO apple_accounts VALUES(?,?)", (subject, player))
        return 200, {"ok": True}, store._issue(db, access, player)


def library(store, me, body):
    ref = store.tag("library", me["id"])
    if body.get("ref") != ref:
        return 409, {"error": "账号已切换，请刷新"}, None
    db, player = store.db, me["id"]
    now = int(time.time() * 1000)

    def number(x, upper):
        if type(x) is not int or not 0 <= x <= upper:
            raise ValueError("同步数据无效")
        return x

    with store.lock, db:
        changes = body.get("changes", [])
        if not isinstance(changes, list) or len(changes) > 32:
            raise ValueError("请分批同步")
        clear = number(body.get("clear", 0), now + 300000)
        if clear:
            db.execute(
                """INSERT INTO player_clears VALUES(?,?) ON CONFLICT(player)
                DO UPDATE SET cleared=max(cleared,excluded.cleared)""",
                (player, clear),
            )
        cleared = (
            db.execute(
                "SELECT cleared FROM player_clears WHERE player=?", (player,)
            ).fetchone()
            or [0]
        )[0]

        def apply_edit(entry):
            if not isinstance(entry, dict) or not isinstance(entry.get("replay"), dict):
                raise ValueError("同步数据无效")
            row = entry["replay"]
            if not isinstance(row.get("game"), str):
                raise ValueError("对局信息有误")
            # An offline queue from a previous release can mix active and retired games.
            if row["game"] in RETIRED_ARCHIVES:
                return
            game, mid, created = (
                row["game"],
                number(row["id"], 2147483647),
                number(row["created"], now // 1000 + 3600),
            )
            people = row["players"]
            if (
                game not in SYNC_GAMES
                or not mid
                or not created
                or not isinstance(people, list)
                or not 1 <= len(people) <= 16
                or not all(isinstance(n, str) and len(n) <= 160 for n in people)
            ):
                raise ValueError("对局信息有误")
            # Reject unpaired surrogates before SQLite sees the serialized names.
            for name in people:
                name.encode("utf-8")
            data = dict(game=game, id=mid, created=created, players=people,
                        turns=number(row["turns"], 1000000))
            item = f"{game}-{mid}-{created}"
            stamp = number(entry.get("at", now), now + 300000)
            if game == "mafia":
                # A bookmark or an older client may omit the canonical journal length.
                # Keep it only for the same match and revision, never roll a live match back.
                prior = db.execute(
                    "SELECT meta, watched_at FROM player_library WHERE player=? AND item=?",
                    (player, item),
                ).fetchone()
                old = json.loads(prior["meta"]) if prior else {}
                if "councilEnd" in entry:
                    end = number(entry["councilEnd"], 1000000)
                    if not end or end < data["turns"] or "position" not in entry:
                        raise ValueError("同步数据无效")
                    data["councilEnd"] = end
                if old.get("turns", -1) > data["turns"]:
                    data = old
                elif old.get("turns") == data["turns"] and "councilEnd" in old:
                    if "councilEnd" not in data or stamp <= prior["watched_at"]:
                        data["councilEnd"] = old["councilEnd"]
            meta = json.dumps(data, ensure_ascii=False)
            if "saved" in entry and type(entry["saved"]) is not bool:
                raise ValueError("收藏状态有误")
            db.execute(
                """INSERT INTO player_library VALUES(?,?,?,?,?,?,?)
                ON CONFLICT(player,item) DO UPDATE SET
                meta=excluded.meta,
                saved=CASE WHEN excluded.saved_at>saved_at THEN excluded.saved ELSE saved END,
                saved_at=max(saved_at,excluded.saved_at),
                position=CASE WHEN excluded.watched_at>watched_at THEN excluded.position ELSE position END,
                watched_at=max(watched_at,excluded.watched_at)""",
                (
                    player,
                    item,
                    meta,
                    int(entry.get("saved", False)),
                    stamp if "saved" in entry else 0,
                    number(entry.get("position", 0), 1000000),
                    stamp if "position" in entry else 0,
                ),
            )

        # Old clients acknowledge the whole batch. Only opt-in clients can
        # retain an individual rejected edit. Each edit validates before SQL.
        partial = body.get("partial") is True
        rejected = []
        for index, entry in enumerate(changes):
            try:
                apply_edit(entry)
            except (KeyError, ValueError) as error:
                if not partial:
                    if isinstance(error, KeyError):
                        raise ValueError("同步数据无效") from error
                    raise
                rejected.append(index)
        if cleared:
            db.execute(
                "UPDATE player_library SET position=0, watched_at=0 WHERE player=? AND watched_at<=?",
                (player, cleared),
            )
            db.execute(
                "DELETE FROM player_library WHERE player=? AND watched_at=0 AND saved_at=0",
                (player,),
            )
        db.execute(
            """DELETE FROM player_library WHERE player=? AND item IN (
            SELECT item FROM player_library WHERE player=? ORDER BY saved DESC,max(watched_at,saved_at) DESC
            LIMIT -1 OFFSET 500)""",
            (player, player),
        )
        rows = [
            dict(
                replay=replay,
                saved=bool(r["saved"]),
                position=r["position"] if r["watched_at"] > cleared else None,
            )
            for r in db.execute(
                """SELECT * FROM player_library WHERE player=?
                     AND (saved OR watched_at>?) ORDER BY watched_at DESC""",
                (player, cleared),
            )
            if (replay := json.loads(r["meta"]))["game"] in SYNC_GAMES
        ]
        result = dict(ref=ref, rows=rows)
        if partial:
            result["rejected"] = rejected
        return 200, result, None


def request(store, access, req, action, body, ip, me):
    db = store.db
    if action == "me":
        return 200, account(store, me), None
    if action == "apple-start":
        store._budget("apple-start", ip, ip)
        if me and body.get("purpose") == "link":
            store._budget("auth", ip, me["email"])
            with store.lock:
                row = db.execute(
                    "SELECT salt,digest FROM players WHERE id=?", (me["id"],)
                ).fetchone()
            if not row or not secrets.compare_digest(
                row["digest"],
                owner.derive(owner.text(body.get("password")), row["salt"]),
            ):
                return 401, {"error": "请验证当前账号密码"}, None
        return 200, start(store, body, me), None
    if action == "apple":
        return complete(store, access, req, body, me)
    if action == "pass-login" and not me:
        code = str(body.get("pass", "")).strip().upper().replace("-", "")
        store._budget("pass", ip, ip)
        with store.lock, db:
            found = db.execute(
                "DELETE FROM player_passes WHERE digest=? AND expires>? RETURNING player",
                (store.tag("pass", code), time.time()),
            ).fetchone()
            if not found:
                return 401, {"error": "登录码错误或已过期"}, None
            return 200, {"ok": True}, store._issue(db, access, found[0])
    if not me:
        return 401, {"error": "请先登录"}, None
    if action == "sync":
        try:
            with store.lock:
                if store.profile(access, req) is None:
                    return 401, {"error": "登录已失效"}, None
                return library(store, me, body)
        except (KeyError, TypeError):
            raise ValueError("同步数据无效") from None
    if action == "pass-create":
        store._budget("pass-create", ip, me["id"])
        code = secrets.token_hex(6).upper()
        with store.lock, db:
            if store.profile(access, req) is None:
                return 401, {"error": "登录已失效"}, None
            db.execute("DELETE FROM player_passes WHERE expires<=?", (time.time(),))
            db.execute(
                "INSERT OR REPLACE INTO player_passes VALUES(?,?,?)",
                (store.tag("pass", code), me["id"], int(time.time()) + 120),
            )
        return 200, {"pass": "-".join(code[i : i + 4] for i in range(0, 12, 4))}, None
    if action == "delete":
        if account(store, me)["apple"]:
            raise ValueError("请使用 Apple 确认注销")
        store._budget("auth", ip, me["email"])
        with store.lock, db:
            row = db.execute(
                "SELECT salt,digest FROM players WHERE id=?", (me["id"],)
            ).fetchone()
            if not row or not secrets.compare_digest(
                row["digest"],
                owner.derive(owner.text(body.get("password")), row["salt"]),
            ):
                return 401, {"error": "密码错误"}, None
            notices.forget(store, me["id"])
            db.execute("DELETE FROM players WHERE id=?", (me["id"],))
        return 200, {"ok": True}, access.header()
    return 403, {"error": "请先退出当前账号"}, None
