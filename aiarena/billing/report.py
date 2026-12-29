"""Owner-only economics. A displayed credit value is never a cash receipt."""
import json
import time
from collections import Counter

from . import budget, pricing, wallet

PAGE = 10
# Select games by opening date, then include ALL sends from those games.
# This keeps the numerator and denominator aligned even across midnight.
_GAMES = """
WITH selected AS (
  SELECT g.*, m.basic AS basicRate, m.pro AS proRate, g.rowid AS number, l.code, l.seats, l.models,
         coalesce(l.pack_fen, ?) AS fen, coalesce(l.pack_points, ?) AS pack
  FROM credit_games g LEFT JOIN credit_lineups l USING(match) LEFT JOIN credit_meters m USING(match)
  WHERE g.stamp >= ? AND (?='' OR g.game=?) AND (?='' OR l.code=?)
  {window}
), totals AS (
  SELECT s.*, coalesce(sum(c.calls),0) AS calls, coalesce(sum(c.failed),0) AS failed,
         coalesce(sum(c.missing),0) AS missing, coalesce(sum(c.actual),0) AS actual,
         coalesce(sum(c.estimate),0) AS estimate, (s.gift+s.trial)*s.fen/100.0/s.pack AS face,
         coalesce((SELECT gift+trial FROM credit_log WHERE match=s.match AND kind='refund'),0) AS returned
  FROM selected s LEFT JOIN credit_cost c USING(match) GROUP BY s.match
), ledger AS (
  SELECT *, actual+estimate AS cost, calls>0 AND missing=0 AS known,
         actual+estimate>face+1e-9 AS over FROM totals
)
"""


def summary(db, *, days=7, game="", page=1, code=""):
    if (type(days) is not int or days not in (0, 1, 7, 30) or
            game not in ("", "mafia", "junqi") or type(page) is not int or not 1 <= page <= 10**8 or
            not isinstance(code, str) or (code and not (code.isascii() and code.isdigit() and len(code) == 6))):
        raise ValueError("请检查日期、游戏、页码或六位房间号")
    now = int(time.time())
    cutoff = (wallet.day(now)-days+1)*wallet.DAY-8*3600 if days else 0
    params = pricing.LEGACY_PACK_FEN, pricing.PACK_POINTS, cutoff, game, game, code, code

    def rows(sql, *, page=None):
        # Totals and route costs span the filter. For the detail page, select
        # the game IDs before aggregating receipts, including ties by rowid.
        window = "ORDER BY g.stamp DESC, g.rowid DESC LIMIT ? OFFSET ?" if page else ""
        args = (*params, PAGE, (page-1)*PAGE) if page else params
        cur = db.execute(_GAMES.format(window=window) + sql, args)
        fields = [c[0] for c in cur.description]
        return [dict(zip(fields, r)) for r in cur]

    totals, = rows("""SELECT count(*) AS games, total(calls) AS calls, total(missing) AS missing,
        total(failed) AS failed, total(actual) AS actual, total(estimate) AS estimate,
        total(cost) AS cost, total(over) AS over, total(NOT known) AS incomplete,
        total(CASE WHEN status='settle' THEN gift+trial END) AS charged,
        total(CASE WHEN status='hold' THEN gift+trial END) AS frozen,
        total(returned) AS refunds, total(CASE WHEN status='settle' THEN face END) AS face,
        total(CASE WHEN status='refund' THEN cost END) AS refundCost,
        count(CASE WHEN status='settle' AND known THEN 1 END) AS priced,
        avg(CASE WHEN status='settle' AND known THEN cost END) AS average,
        100.0*sum(CASE WHEN status='settle' AND known THEN cost END) /
          sum(CASE WHEN status='settle' AND known THEN gift+trial END) AS costPerHundred,
        max(CASE WHEN status='settle' AND known THEN cost END) AS peak
        FROM ledger""")
    for key in ("charged", "frozen", "refunds", "calls", "failed", "over", "incomplete", "missing"):
        totals[key] = round(totals[key], 6) if key in ("charged","frozen","refunds") else int(totals[key])
    page = min(page, max(1, (totals["games"]+PAGE-1)//PAGE))
    items = rows("""SELECT number,match,player,game,stamp,status,gift,trial,returned,code,seats,models,basicRate,proRate,
        round(gift+trial,6) AS points, face,cost,calls,failed,missing,actual,estimate,known,over,
        CAST(cost*100*pack/fen+0.999999999 AS INTEGER) AS breakEven
        FROM ledger ORDER BY stamp DESC, number DESC""", page=page)
    costs = rows("""SELECT game, model, sum(calls) AS calls, sum(failed) AS failed,
        sum(missing) AS missing, sum(actual) AS actual, sum(estimate) AS estimate,
        count(DISTINCT c.match) AS games
        FROM credit_cost c JOIN selected USING(match)
        GROUP BY game,model ORDER BY sum(actual+estimate) DESC""")
    parts = {item["match"]: [] for item in items}
    if parts:
        placeholders = ",".join("?" for _ in parts)
        for mid, *detail in db.execute(f"""SELECT c.match,c.model,sum(c.calls),sum(c.failed),sum(c.missing),
            sum(c.actual),sum(c.estimate),n.reported,n.estimated,n.inp,n.outp,n.cached,n.no_tokens
            FROM credit_cost c LEFT JOIN credit_counts n USING(match,model)
            WHERE c.match IN ({placeholders}) GROUP BY c.match,c.model
            ORDER BY c.match,sum(c.actual+c.estimate) DESC""", tuple(parts)):
            parts[mid].append(detail)
    for item in items:
        mid = item.pop("match")
        models = Counter(json.loads(item.pop("models") or "[]"))
        item["ai"] = sum(models.values()) if item["seats"] else None
        item["cash"] = 0
        item["known"], item["over"] = bool(item["known"]), bool(item["over"])
        if not item["known"]:
            item["breakEven"] = None
        item["costs"] = [
            dict(model=m, seats=models.get(m), calls=n, failed=f, missing=u, actual=a, estimate=e,
                 reported=reported, estimated=estimated, input=inp, output=out, cached=hit, noTokens=unknown)
            for m,n,f,u,a,e,reported,estimated,inp,out,hit,unknown in parts[mid]]
    daily = budget.overview(db, now)
    policy = wallet.rules(db)
    return dict(totals, cash=0, rules=policy, packFen=policy["packFen"], packPoints=pricing.PACK_POINTS,
                usdCny=pricing.USD_CNY,
                budget=daily, today=daily["gift"], limit=policy["giftLimit"], costs=costs,
                days=days, page=page, size=PAGE, matches=items)


def samples(db):
    """Recent private replays, matched only by their original receipt key.

    Project the exact same token counts at another rate, without reusing a
    receipt for the old model. Never read the prompt/response blobs.
    """
    result = []
    policy = wallet.rules(db)
    pack_fen = policy["packFen"]
    for game, archive, key, table, field in (
        ("mafia", "mafia_replays", "trace_key", "mafia_traces", "game_key"),
        ("junqi", "junqi_replays", "json_extract(audience,'$.matchTag')", "junqi_usage", "tag"),
    ):
        replays = db.execute(f"""SELECT id, {key}, json_extract(header,'$.roomSeats'),
            json_extract(header,'$.created') FROM {archive}
            WHERE {key} IS NOT NULL ORDER BY id DESC LIMIT 5""")
        for number, tag, seats, stamp in replays:
            if not seats:
                continue
            roster = json.loads(seats)
            ai = sum(not p.get("human") and p.get("model") != "local" for p in roster.values())
            if not ai:
                continue
            rows = db.execute(f"SELECT started,meta FROM {table} WHERE {field}=?", (tag,))
            actual = estimate = 0.0
            qty = Counter()
            meters = []
            for started, raw in rows:
                meta = json.loads(raw)
                usage = meta.get("usage") or meta
                route = (meta.get("provider") or meta.get("platform") or "") + "|" + (meta.get("model") or "")
                kind, value = pricing.cost(route, dict(usage=usage, stamp=started))
                qty[kind] += 1
                if kind == "actual":
                    actual += value
                elif kind == "estimate":
                    estimate += value
                inp, out, hit = pricing.tokens(usage)
                if inp is None or out is None:
                    qty["noTokens"] += 1
                else:
                    meters.append(dict(input=inp, output=out, cached=hit))
            calls = len(meters) + qty["noTokens"]
            if not calls:
                continue
            scenarios = []
            if not qty["noTokens"]:
                for model, offer in pricing.OFFERS.items():
                    rates = [pricing.cost(model, m) for m in meters]
                    if any(kind == "missing" for kind, _ in rates):
                        continue
                    fee = sum(value for _, value in rates)
                    factor = policy["proRate" if offer.pro else "basicRate"]
                    points = round(fee * factor * pricing.PACK_POINTS / pack_fen, 6)
                    scenarios.append(dict(model=model, points=points,
                        face=points * pack_fen / 100 / pricing.PACK_POINTS,
                        cost=fee))
            result.append(dict(game=game, number=number, stamp=stamp, seats=len(roster), ai=ai,
                               calls=calls, actual=actual, estimate=estimate, missing=qty["missing"],
                               reported=qty["actual"], estimated=qty["estimate"], noTokens=qty["noTokens"],
                               scenarios=scenarios))
    return dict(samples=result)
