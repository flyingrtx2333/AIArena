"""iOS lobby announcements. All storage calls run under the member store lock."""

import json
import re
import secrets
import time

from aiarena.identity.member_mail import preferred_language

BETA = {
    "style": "card",
    "image": "beta",
    "frequency": "once",
    "priority": 10,
    "audience": "all",
    "version": "",
    "build": "",
    "action": "play",
    "game": "",
    "start": 0,
    "end": 0,
    "copy": {
        "zh-Hans": {
            "title": "公测期间，免费畅玩",
            "body": "欢迎来到 AI 游戏厅！\n公测期间，所有已开放游戏均可免费体验，无需充值。\n部分 AI 对局会消耗房主的积分。登录后可在「我的」免费领取，每周还可补领。",
        },
        "zh-Hant": {
            "title": "公測期間，免費暢玩",
            "body": "歡迎來到 AI 遊戲廳！\n公測期間，所有已開放的遊戲都能免費體驗，無須儲值。\n部分 AI 對局會使用房主的積分。登入後可在「我的」免費領取，每週還可補領。",
        },
        "en": {
            "title": "Play free during the open beta",
            "body": "Welcome to AI Game Night!\nAll available games are free during the beta. No purchase is required.\nSome AI matches use the host’s credits. Sign in to claim free credits in Library and top up each week.",
        },
    },
}


def install(db):
    db.execute("""CREATE TABLE IF NOT EXISTS ios_notices(
        id TEXT PRIMARY KEY, revision INTEGER NOT NULL, published INTEGER NOT NULL,
        updated INTEGER NOT NULL, content TEXT NOT NULL)""")
    db.execute("""CREATE TABLE IF NOT EXISTS ios_notice_views(
        notice TEXT, viewer TEXT, seen INTEGER NOT NULL, clicked INTEGER NOT NULL,
        PRIMARY KEY(notice, viewer)) WITHOUT ROWID""")
    db.execute("""CREATE TEMP TABLE IF NOT EXISTS notice_limits(
        source TEXT PRIMARY KEY, hour INTEGER, total INTEGER)""")
    db.execute(
        "INSERT OR IGNORE INTO ios_notices VALUES('open-beta',1,1,?,?)",
        (int(time.time()), json.dumps(BETA, ensure_ascii=False)),
    )


def validate(item):
    if not isinstance(item, dict):
        raise TypeError("公告内容无效")
    data = {}
    for key, options in {
        "style": ("sheet", "card", "banner"),
        "image": ("none", "beta", "gamepad", "star"),
        "frequency": ("once", "daily", "launch"),
        "audience": ("all", "new", "version"),
        "action": ("dismiss", "play", "credits", "game"),
    }.items():
        if item.get(key) not in options:
            raise ValueError("请选择有效的公告选项")
        data[key] = item[key]
    for key, limit in (("priority", 999), ("start", 4102444800), ("end", 4102444800)):
        n = item.get(key)
        if type(n) is not int or not 0 <= n <= limit:
            raise ValueError("请检查优先级和起止时间")
        data[key] = n
    if data["end"] and data["start"] >= data["end"]:
        raise ValueError("下线时间必须晚于上线时间")
    data.update(version="", build="", game="")
    if data["audience"] == "version":
        for key, pattern in (("version", r"\d{1,5}(?:\.\d{1,5}){0,2}"), ("build", r"\d{1,9}")):
            value = item.get(key, "")
            if not isinstance(value, str) or (value and not re.fullmatch(pattern, value, re.ASCII)):
                raise ValueError("版本或构建号格式无效")
            data[key] = value
        if not (data["version"] or data["build"]):
            raise ValueError("请指定版本或构建号")
    if data["action"] == "game":
        if item.get("game") not in ("mafia", "junqi", "tank", "tetris"):
            raise ValueError("请选择已开放的 iOS 游戏")
        data["game"] = item["game"]
    texts = data["copy"] = {}
    if not isinstance(item.get("copy"), dict):
        raise TypeError("请填写公告内容")
    for lang in BETA["copy"]:
        entry = item["copy"].get(lang, {})
        title, body = entry.get("title", "").strip(), entry.get("body", "").strip()
        if lang != "zh-Hans" and not title and not body:
            continue
        if not title or not body or len(title) > 64 or len(body) > 500 or "\n" in title:
            raise ValueError("请填写标题和正文，标题限 64 字，正文限 500 字")
        texts[lang] = {"title": title, "body": body}
    return data


def manage(db, body, now):
    operation = body.get("operation", "list")
    if operation in ("draft", "publish", "withdraw"):
        key = body.get("id", "")
        if not isinstance(key, str) or (key and type(body.get("revision")) is not int):
            raise ValueError("公告编号无效")
        if operation == "withdraw":
            result = db.execute(
                """UPDATE ios_notices SET published=0,revision=revision+1,updated=?
                WHERE id=? AND revision=?""",
                (now, key, body.get("revision")),
            )
        else:
            content = json.dumps(validate(body.get("item")), ensure_ascii=False)
            if key:
                result = db.execute(
                    """UPDATE ios_notices SET content=?,updated=?,published=?,revision=revision+1
                    WHERE id=? AND revision=? AND (published=0 OR ?='publish')""",
                    (content, now, operation == "publish", key, body.get("revision"), operation),
                )
            else:
                result = db.execute(
                    "INSERT INTO ios_notices VALUES(?,1,?,?,?)",
                    (secrets.token_hex(12), operation == "publish", now, content),
                )
        if not result.rowcount:
            raise ValueError("公告状态已变化，请刷新后再试")
    elif operation != "list":
        raise ValueError("不支持的操作")
    rows = db.execute("""SELECT n.*,count(v.viewer) AS shown,count(nullif(v.seen,0)) AS read,
        coalesce(sum(v.clicked),0) AS clicks FROM ios_notices n
        LEFT JOIN ios_notice_views v ON v.notice=n.id GROUP BY n.id ORDER BY updated DESC,n.rowid DESC""")
    items = []
    for row in rows:
        metadata = dict(row)
        content = json.loads(metadata.pop("content"))
        items.append(content | metadata)
    return {"items": items}


def eligible(item, body, profile, now):
    return (
        item["start"] <= now
        and (not item["end"] or now < item["end"])
        and (item["audience"] != "new" or (profile and profile["created"] > now - 7 * 86400))
        and all(not item[k] or item[k] == body.get(k) for k in ("version", "build"))
    )


def feed(players, profile, body, language, now):
    items = []
    for row in players.db.execute(
        "SELECT * FROM ios_notices WHERE published=1 ORDER BY updated DESC,rowid DESC"
    ):
        item = json.loads(row["content"])
        if not eligible(item, body, profile, now):
            continue
        key = row["id"]
        copy = item["copy"]
        seen = 0
        if profile:
            viewer = players.tag("notice", key, profile["id"])
            record = players.db.execute(
                "SELECT seen FROM ios_notice_views WHERE notice=? AND viewer=?", (key, viewer)
            ).fetchone()
            if record:
                seen = record["seen"]
        items.append(
            dict(
                copy.get(language, copy["zh-Hans"]),
                id=key,
                revision=row["revision"],
                seen=seen,
                **{k: item[k] for k in ("style", "image", "priority", "frequency", "action", "game", "end")},
            )
        )
    return {"now": now, "items": sorted(items, key=lambda item: -item["priority"])}


def forget(players, player):
    keys = players.db.execute("SELECT id FROM ios_notices").fetchall()
    players.db.executemany(
        "DELETE FROM ios_notice_views WHERE notice=? AND viewer=?",
        ((key, players.tag("notice", key, player)) for (key,) in keys),
    )


def record(players, profile, body, ip, now):
    key, event = body.get("id"), body.get("event")
    if not isinstance(key, str) or event not in ("show", "read", "click"):
        raise ValueError("公告事件无效")
    db = players.db
    row = db.execute("SELECT * FROM ios_notices WHERE id=? AND published=1", (key,)).fetchone()
    if (
        not row
        or body.get("revision") != row["revision"]
        or not eligible(json.loads(row["content"]), body, profile, now)
    ):
        return
    if profile:
        viewer = players.tag("notice", key, profile["id"])
    else:
        guest = body.get("guest")
        if not isinstance(guest, str) or not re.fullmatch("[0-9a-fA-F-]{36}", guest):
            raise ValueError("访客标识无效")
        viewer = players.tag("guest-notice", key, guest)
        if not db.execute(
            "SELECT 1 FROM ios_notice_views WHERE notice=? AND viewer=?", (key, viewer)
        ).fetchone():
            hour = now // 3600
            source = players.tag("notice-source", str(hour), ip)
            db.execute("DELETE FROM notice_limits WHERE hour<>?", (hour,))
            if not db.execute(
                """INSERT INTO notice_limits VALUES(?,?,1)
                ON CONFLICT(source) DO UPDATE SET total=total+1 WHERE total<500""",
                (source, hour),
            ).rowcount:
                return
    # A tap may arrive before the impression. Merge monotonically without double counting.
    db.execute(
        """INSERT INTO ios_notice_views VALUES(?,?,?,?)
        ON CONFLICT(notice,viewer) DO UPDATE SET seen=max(seen,excluded.seen),
        clicked=max(clicked,excluded.clicked)""",
        (key, viewer, now if event != "show" else 0, event == "click"),
    )


def post(request, body):
    players, access = request.server.players, request.server.access
    admin = request.path == "/api/notices/manage"
    if admin and access.role(request) != "owner":
        return request.send({}, 403)
    now = int(time.time())
    with players.lock, players.db:
        if admin:
            data = manage(players.db, body, now)
        else:
            profile = players.profile(access, request)
            if "event" in body:
                ip = request.headers.get("X-Real-IP") if access.edge_key else None
                record(players, profile, body, ip or request.client_address[0], now)
                data = {"ok": True}
            else:
                data = feed(
                    players, profile, body, preferred_language(request.headers.get("Accept-Language")), now
                )
    request.send(data, cache="no-store")
