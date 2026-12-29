"""Append-only wallet ledger with per-call billing and support for legacy holds."""
import json
import os
import time

from aiarena.models.model_names import route_key

from . import budget, pricing
from .budget import DAY, day

WELCOME = 100
WEEKLY = 150
TRIAL = pricing.PACK_POINTS


def initialize(db):
    db.executescript("""
    CREATE TABLE IF NOT EXISTS wallets(
        player TEXT PRIMARY KEY, gift INTEGER NOT NULL DEFAULT 0 CHECK(gift>=0),
        trial INTEGER NOT NULL DEFAULT 0 CHECK(trial>=0), until INTEGER NOT NULL DEFAULT 0,
        welcomed INTEGER NOT NULL DEFAULT 0, claimed INTEGER);
    CREATE TABLE IF NOT EXISTS credit_log(
        seq INTEGER PRIMARY KEY, player TEXT NOT NULL, stamp INTEGER NOT NULL,
        kind TEXT NOT NULL, gift INTEGER NOT NULL, trial INTEGER NOT NULL,
        match TEXT, game TEXT, UNIQUE(match,kind));
    CREATE INDEX IF NOT EXISTS credit_player ON credit_log(player,seq);
    CREATE TABLE IF NOT EXISTS credit_games(
        match TEXT PRIMARY KEY, player TEXT NOT NULL, room TEXT NOT NULL,
        game TEXT NOT NULL, stamp INTEGER NOT NULL, gift INTEGER NOT NULL,
        trial INTEGER NOT NULL, until INTEGER NOT NULL, status TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS credit_active ON credit_games(player,status);
    CREATE INDEX IF NOT EXISTS credit_day ON credit_games(stamp);
    CREATE TABLE IF NOT EXISTS credit_cost(
        match TEXT NOT NULL, day INTEGER NOT NULL, model TEXT NOT NULL,
        calls INTEGER NOT NULL, failed INTEGER NOT NULL, missing INTEGER NOT NULL,
        actual REAL NOT NULL, estimate REAL NOT NULL, PRIMARY KEY(match,day,model));
    CREATE TABLE IF NOT EXISTS credit_lineups(
        match TEXT PRIMARY KEY, code TEXT, seats INTEGER, models TEXT, pack_fen INTEGER, pack_points INTEGER);
    CREATE TABLE IF NOT EXISTS credit_counts(
        match TEXT, model TEXT, reported INTEGER, estimated INTEGER, inp INTEGER, outp INTEGER,
        cached INTEGER, no_tokens INTEGER, PRIMARY KEY(match, model));
    CREATE TABLE IF NOT EXISTS credit_welcome(
        identity TEXT PRIMARY KEY, network TEXT NOT NULL, stamp INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS credit_network ON credit_welcome(network,stamp);
    CREATE TABLE IF NOT EXISTS credit_rules(
        version INTEGER PRIMARY KEY, stamp INTEGER NOT NULL, welcome INTEGER NOT NULL,
        weekly INTEGER NOT NULL, gift_limit INTEGER NOT NULL, pack_fen INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS credit_rates(
        version INTEGER PRIMARY KEY, basic INTEGER NOT NULL, pro INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS credit_meters(
        match TEXT PRIMARY KEY, basic INTEGER NOT NULL, pro INTEGER NOT NULL,
        bill REAL NOT NULL DEFAULT 0, units INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS credit_receipts(
        id TEXT PRIMARY KEY, match TEXT NOT NULL, model TEXT NOT NULL, day INTEGER NOT NULL,
        cost REAL NOT NULL, rate INTEGER NOT NULL, gift INTEGER NOT NULL, trial INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS receipts_day ON credit_receipts(day);
    CREATE INDEX IF NOT EXISTS receipts_match ON credit_receipts(match);
    """)
    budget.initialize(db)


def daily_limit():
    try:
        return max(0, int(os.getenv("ARENA_DAILY_GIFT_LIMIT", "30000")))
    except ValueError:
        return 0


def rules(db):
    row = db.execute("""SELECT version,welcome,weekly,gift_limit,pack_fen
        FROM credit_rules ORDER BY version DESC LIMIT 1""").fetchone()
    version, welcome, weekly, cap, fen = row or (0, WELCOME, WEEKLY, daily_limit(), pricing.PACK_FEN)
    basic, pro = db.execute("SELECT basic,pro FROM credit_rates WHERE version=?", (version,)).fetchone() or (200, 200)
    return dict(version=version, welcome=welcome, weekly=weekly, giftLimit=cap, packFen=fen,
                basicRate=basic, proRate=pro)


def set_rules(db, body, now):
    version = body.get("version")
    welcome, weekly, cap, fen = (body.get(key) for key in ("welcome", "weekly", "giftLimit", "packFen"))
    for label, value, maximum in (("新人赠分", welcome, 999999), ("每周补至", weekly, 999999),
                                  ("每日赠分用量上限", cap, 99999999)):
        if type(value) is not int or not 0 <= value <= maximum:
            raise ValueError(f"{label}须为 0 至 {maximum} 的整数")
    if type(fen) is not int or not 1 <= fen <= budget.MAX_FEN:
        raise ValueError("积分参考价须在 0.01 至 999999.99 元之间")
    current = rules(db)
    basic, pro = (body.get(k, current[k]) for k in ("basicRate", "proRate"))
    if any(type(x) is not int or not 1 <= x <= 10000 for x in (basic, pro)):
        raise ValueError("成本倍率须在 0.01 至 100 之间")
    # Compare and append all four values together, independently of budget edits.
    if type(version) is not int or not 0 <= version < 2**63 or not db.execute("""
        INSERT INTO credit_rules(stamp,welcome,weekly,gift_limit,pack_fen)
        SELECT ?,?,?,?,? WHERE coalesce((SELECT max(version) FROM credit_rules),0)=?
    """, (now, welcome, weekly, cap, fen, version)).rowcount:
        raise ValueError("积分设置已在其他设备修改，请刷新后重试")
    db.execute("INSERT INTO credit_rates VALUES(last_insert_rowid(),?,?)", (basic, pro))
    return rules(db)


def change(db, player, now, kind, gift=0, trial=0, match=None, game=None):
    db.execute("INSERT OR IGNORE INTO wallets(player) VALUES(?)", (player,))
    db.execute("UPDATE wallets SET gift=round(gift+?,6),trial=round(trial+?,6) WHERE player=?", (gift, trial, player))
    db.execute("INSERT INTO credit_log(player,stamp,kind,gift,trial,match,game) VALUES(?,?,?,?,?,?,?)",
               (player, now, kind, gift, trial, match, game))


def balance(db, player, now=None):
    now = int(time.time()) if now is None else now
    gift, trial, until, welcomed, claimed = db.execute(
        "SELECT gift,trial,until,welcomed,claimed FROM wallets WHERE player=?", (player,)
    ).fetchone() or (0, 0, 0, 0, None)
    frozen, held_gift = db.execute(
        "SELECT coalesce(sum(gift+trial),0),coalesce(sum(gift),0) FROM credit_games g WHERE player=? AND status='hold' AND NOT EXISTS (SELECT 1 FROM credit_meters m WHERE m.match=g.match)",
        (player,)).fetchone()
    week = (day(now) + 3) // 7  # Monday 00:00, UTC+8
    trial = trial if until > now else 0
    policy = rules(db)
    reward = policy["welcome"] if not welcomed else 0 if claimed == week else max(0, round(policy["weekly"] - gift - held_gift, 6))
    return dict(balance=round(gift+trial, 6), gift=gift, trial=trial, pro=until > now, until=until,
                frozen=frozen, welcome=not welcomed, reward=reward, week=week, weekly=policy["weekly"],
                nextWeek=((week+1)*7-3)*DAY-8*3600)


def read(db, player, operation="read", *, identity=None, network=None, before=0):
    now = int(time.time())
    info = balance(db, player, now)
    if type(before) is not int or not 0 <= before < 2**63:
        raise ValueError("无效的流水位置")
    if operation == "claim" and info["reward"]:
        if info["welcome"] and identity:
            db.execute("DELETE FROM credit_welcome WHERE stamp<?", (now-90*DAY,))
            if db.execute("SELECT 1 FROM credit_welcome WHERE identity=?", (identity,)).fetchone():
                raise ValueError("该身份已领取新人积分")
            if db.execute("SELECT count(*) FROM credit_welcome WHERE network=? AND stamp>?",
                          (network, now-DAY)).fetchone()[0] >= 10:
                raise ValueError("当前网络领取过于频繁，请稍后重试")
            db.execute("INSERT INTO credit_welcome VALUES(?,?,?)", (identity, network, now))
        change(db, player, now, "welcome" if info["welcome"] else "weekly", gift=info["reward"])
        db.execute("UPDATE wallets SET welcomed=1,claimed=? WHERE player=?", (info["week"], player))
    elif operation in ("grant", "revoke"):
        if operation == "grant" and info["pro"]:
            raise ValueError("Pro 试用尚未到期")
        if operation == "revoke" and not info["pro"]:
            raise ValueError("当前没有 Pro 试用")
        previous = db.execute("SELECT trial FROM wallets WHERE player=?", (player,)).fetchone()
        if operation == "revoke":
            # Re-granting within the same second can otherwise reuse an expiry.
            db.execute("UPDATE credit_games SET until=0 WHERE player=? AND status='hold'", (player,))
        if previous and (previous[0] or operation == "revoke"):
            change(db, player, now, "revoke" if info["pro"] else "expire", trial=-previous[0])
        until = 0
        if operation == "grant":
            change(db, player, now, "grant", trial=TRIAL)
            until = now + 30*DAY
        db.execute("UPDATE wallets SET until=? WHERE player=?", (until, player))
    elif operation not in ("read", "claim"):
        raise ValueError("无效的积分操作")
    if not info["pro"] and operation != "grant":
        old = db.execute("SELECT trial FROM wallets WHERE player=?", (player,)).fetchone()
        if old and old[0]:
            change(db, player, now, "expire", trial=-old[0])
    info = balance(db, player, now)
    entries = db.execute("""SELECT seq,stamp,kind,gift+trial,game FROM credit_log
        WHERE player=? AND seq<? ORDER BY seq DESC LIMIT 31""", (player, before or 2**63-1)).fetchall()
    return dict(info, more=len(entries)>30, entries=[
        dict(seq=seq, stamp=stamp, kind=kind, amount=amount, game=game)
        for seq, stamp, kind, amount, game in entries[:30]])


def spent_today(db, now):
    return budget.spent(db, day(now))


def quote(db, room, keys, info, now):
    price = pricing.quote(room, keys, info)
    policy = rules(db)
    price["version"] = policy["version"]
    if price["points"] and budget.blocked(db, now):
        price["error"] = budget.PAUSED
    elif price["points"] and not info["trial"] and spent_today(db, now) >= policy["giftLimit"]:
        price["error"] = "今日免费模型额度已用完，请明日再试"
    return price


def reserve(db, room, keys, confirmed, now):
    player = pricing.payer(room)
    info = balance(db, player, now)
    keys = list(keys)
    price = quote(db, room, keys, info, now)
    if price["error"]:
        raise ValueError(price["error"])
    if type(confirmed) is not int or confirmed != price["version"]:
        raise ValueError("计费规则已变化，请刷新后确认按量计费")
    if not info["pro"] and db.execute(
        "SELECT 1 FROM credit_games WHERE player=? AND status='hold'", (player,)
    ).fetchone():
        raise ValueError("请先完成正在进行的云模型对局")
    mid = room["matchTag"]
    policy = rules(db)
    db.execute("INSERT INTO credit_games VALUES(?,?,?,?,?,0,0,?, 'hold')",
               (mid, player, room["id"], room["game"], now, info["until"]))
    cloud = [route_key(k) for k in keys if k and k != "local"]
    # Preserve the zero rate for this match if pricing is added during play.
    room["unpriced"] = sorted({model for model in cloud if not pricing.billable(model)})
    db.execute("INSERT INTO credit_lineups VALUES(?,?,?,?,?,?)",
               (mid, room.get("code"), len(room["models"]), json.dumps(cloud),
                policy["packFen"], pricing.PACK_POINTS))
    db.execute("INSERT INTO credit_meters(match,basic,pro) VALUES(?,?,?)",
               (mid, policy["basicRate"], policy["proRate"]))


def usage_view(db, player, mid):
    info = balance(db, player)
    row = db.execute("SELECT gift+trial FROM credit_games WHERE match=? AND player=?", (mid, player)).fetchone()
    if not row:
        return {}
    return dict(usageCredit=dict(balance=info["balance"], spent=round(row[0], 6),
                                 low=info["balance"] < 5, reward=info["reward"]))


def hold_view(db, player, room, points, refundable):
    if points == "metered":
        row = db.execute("SELECT match FROM credit_games WHERE room=? AND player=? AND status='hold'",
                         (room, player)).fetchone()
        return usage_view(db, player, row[0]) if row else {}
    data = dict(heldPoints=points, refundable=bool(refundable))
    if refundable:
        # Do not promise a refund into a revoked or expired trial.
        row = db.execute("""SELECT gift + CASE WHEN until > ? THEN trial ELSE 0 END
            FROM credit_games WHERE player=? AND room=? AND status='hold'""",
            (int(time.time()), player, room)).fetchone()
        data["refundPoints"] = row[0] if row else 0
    return data


def settle(db, room, now):
    if not room.get("charge"):
        return
    mid = room["matchTag"]
    held = db.execute("SELECT player,gift,trial,until FROM credit_games WHERE match=? AND status='hold'",
                      (mid,)).fetchone()
    if not held:
        return
    player, gift, trial, until = held
    if room["charge"] == "metered":
        db.execute("UPDATE credit_games SET status='settle' WHERE match=?", (mid,))
        return
    refund = room["phase"] != "finished" and room.get("creditFailure")
    kind = "refund" if refund else "settle"
    if refund and trial:
        latest = balance(db, player, now)
        if latest["until"] != until or until <= now:
            trial = 0  # An expired or revoked trial cannot fund a new cycle.
    db.execute("UPDATE credit_games SET status=? WHERE match=?", (kind, mid))
    change(db, player, now, kind, gift if refund else 0, trial if refund else 0, mid, room["game"])


def meter(db, room, model, row):
    model = route_key(model)
    kind, amount = pricing.cost(model, row)
    if room.get("charge") == "metered":
        from .usage import debit
        if not debit(db, room, model, row, amount):
            return
    db.execute("""INSERT INTO credit_cost VALUES(?,?,?,1,?,?,?,?)
        ON CONFLICT(match,day,model) DO UPDATE SET calls=calls+1,failed=failed+excluded.failed,
        missing=missing+excluded.missing,actual=actual+excluded.actual,estimate=estimate+excluded.estimate""",
        (room["matchTag"], day(row.get("received", int(time.time()))), model, int(bool(row.get("failed"))),
         int(kind=="missing"), amount if kind=="actual" else 0, amount if kind=="estimate" else 0))
    inp, out, cached = pricing.tokens(row)
    counts = [v if type(v) is int and 0 <= v < 2**53 else 0 for v in (inp, out, cached)]
    db.execute("""INSERT INTO credit_counts VALUES(?,?,?,?,?,?,?,?)
        ON CONFLICT(match,model) DO UPDATE SET reported=reported+excluded.reported,
        estimated=estimated+excluded.estimated, inp=inp+excluded.inp, outp=outp+excluded.outp,
        cached=cached+excluded.cached, no_tokens=no_tokens+excluded.no_tokens""",
        (room["matchTag"], model, int(kind == "actual"), int(kind == "estimate"),
         *counts, int(inp is None or out is None)))


def summary(db, **filters):
    from .report import summary as report
    return report(db, **filters)
