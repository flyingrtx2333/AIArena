"""Site-wide admission control for player credit games, by Beijing billing day."""
from datetime import date, timedelta

DAY = 86400
DEFAULT_FEN = 5000
MAX_FEN = 99_999_999
PAUSED = "今日云模型额度已用完，暂停新开积分局，请稍后再试"


def day(now):
    return (now + 8 * 3600) // DAY


def initialize(db):
    db.executescript("""
    CREATE TABLE IF NOT EXISTS credit_budgets(
        version INTEGER PRIMARY KEY, stamp INTEGER NOT NULL, fen INTEGER NOT NULL CHECK(fen>=0));
    CREATE INDEX IF NOT EXISTS credit_cost_day ON credit_cost(day);
    CREATE INDEX IF NOT EXISTS credit_log_day ON credit_log(stamp);
    """)


def _setting(db):
    return db.execute("SELECT version,fen FROM credit_budgets ORDER BY version DESC LIMIT 1").fetchone() or (0, DEFAULT_FEN)


def update(db, fen, version, now):
    if type(fen) is not int or not 0 <= fen <= MAX_FEN:
        raise ValueError("每日预算须在 0 至 999999.99 元之间，最多两位小数")
    # Compare and append in one statement. A stale browser must not overwrite
    # an edit made on another device.
    if type(version) is not int or not 0 <= version < 2**63 or not db.execute("""
        INSERT INTO credit_budgets(stamp,fen)
        SELECT ?,? WHERE coalesce((SELECT max(version) FROM credit_budgets),0)=?
    """, (now, fen, version)).rowcount:
        raise ValueError("预算已在其他设备修改，请刷新后重试")


def _daily(db, first, last):
    # Sum all game states, including holds, refunds and calls received after
    # a room closed. Do not round each receipt to whole fen.
    rows = db.execute("""SELECT day, total(actual), total(estimate), sum(missing), sum(calls), sum(failed)
        FROM credit_cost WHERE day BETWEEN ? AND ? GROUP BY day""", (first, last))
    return {d: dict(actual=a, estimate=e, missing=m, cost=round(a+e, 10), calls=n, failed=f)
            for d, a, e, m, n, f in rows}


def blocked(db, now):
    _, fen = _setting(db)
    today = day(now)
    return not fen or _daily(db, today, today).get(today, {}).get("cost", 0) >= fen / 100


def spent(db, today):
    start = today*DAY - 8*3600
    legacy, = db.execute("""SELECT coalesce(sum(gift),0) FROM credit_games g WHERE stamp>=? AND stamp<?
        AND NOT EXISTS (SELECT 1 FROM credit_meters m WHERE m.match=g.match)""", (start, start+DAY)).fetchone()
    used, = db.execute("SELECT coalesce(sum(gift),0) FROM credit_receipts WHERE day=?", (today,)).fetchone()
    return round(legacy + used / 1_000_000, 6)


def activity(db, now):
    """Seven billing days for the owner landing page, without loading matches or prompts."""
    version, fen = _setting(db)
    today = day(now)
    first = today - 6
    rows = _daily(db, first, today)
    trend = []
    for d in range(first, today+1):
        stamp = date(1970, 1, 1) + timedelta(days=d)
        entry = rows.get(d, dict(actual=0, estimate=0, missing=0, cost=0, calls=0, failed=0))
        trend.append(dict(entry, label=stamp.strftime("%m/%d")))
    current = trend[-1]
    start = today * DAY - 8*3600
    players, games = db.execute("""SELECT count(DISTINCT player), count(*)
        FROM credit_games WHERE stamp>=? AND stamp<?""", (start, start+DAY)).fetchone()
    return dict(current, version=version, limitFen=fen, blocked=current["cost"] >= fen / 100,
                remaining=max(0, round(fen / 100 - current["cost"], 10)), trend=trend,
                players=players, games=games)


def overview(db, now):
    current = activity(db, now)
    today = day(now)
    start = today * DAY - 8*3600
    active, = db.execute("SELECT count(*) FROM credit_games WHERE status='hold'").fetchone()
    claims, issued, trials = db.execute("""SELECT count(DISTINCT CASE WHEN gift>0 THEN player END),
        coalesce(sum(gift),0), count(CASE WHEN kind='grant' THEN 1 END)
        FROM credit_log WHERE stamp>=? AND stamp<? AND kind IN ('welcome','weekly','grant')""",
        (start, start+DAY)).fetchone()
    return dict(current, active=active, claims=claims, issued=issued,
                trials=trials, gift=spent(db, today))
