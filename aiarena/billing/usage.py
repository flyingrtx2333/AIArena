"""Usage billing. Room transactions serialize receipts and balance changes.

Prices are fen per pack, rates in hundredths and receipts in microcredits.
Only the accumulated charge is rounded. An overrun on the last call belongs
to the site and is never collected from a subsequent refill.
"""
import json
import secrets
import threading
import time
from contextlib import contextmanager
from math import ceil

from . import budget, pricing, wallet
from aiarena.models.connections import UNCAPPED_RESERVE

SCALE = 1_000_000
EMPTY = "积分已用完，补充积分后可继续本局"
PRO_EMPTY = "Pro 试用积分已用完，补充 Pro 积分后可继续"
CAP = "今日赠分用量已达上限，明日可继续"


def units(n):
    return round(n * SCALE)


def amounts(db, player, now):
    info = wallet.balance(db, player, now)
    cap = units(wallet.rules(db)["giftLimit"] - budget.spent(db, budget.day(now)))
    return units(info["gift"]), units(info["trial"]), max(0, cap)


def reason(db, room, now):
    row = db.execute("""SELECT player,models FROM credit_games JOIN credit_lineups USING(match)
        WHERE match=? AND status='hold'""", (room["matchTag"],)).fetchone()
    if not row:
        return "本局已结束"
    player, models = row
    gift, trial, cap = amounts(db, player, now)
    if not trial:
        if any(pricing.premium(model) for model in json.loads(models) if model not in room.get("unpriced", ())):
            return PRO_EMPTY
        if not gift:
            return EMPTY
        if not cap:
            return CAP
    return ""


def debit(db, room, model, row, amount):
    """Called inside the same transaction as cost and token accounting."""
    mid = room["matchTag"]
    key = row.get("receiptId") or secrets.token_hex(16)
    now = int(row.get("received", time.time()))
    player, game, status, basic, pro, bill, prev, fen, pack = db.execute("""
        SELECT player,game,status,basic,pro,bill,units,pack_fen,pack_points
        FROM credit_games JOIN credit_meters USING(match) JOIN credit_lineups USING(match)
        WHERE match=?""", (mid,)).fetchone()
    premium = pricing.premium(model)
    rate = 0 if model in room.get("unpriced", ()) else (pro if premium else basic)
    bill += amount * rate * pack / fen
    total = units(bill)
    gift, trial, cap = amounts(db, player, now)
    due = max(0, total - prev) if status == "hold" else 0
    free = 0 if premium else min(due, cap, gift)
    paid = min(due - free, trial)
    if not db.execute("""INSERT INTO credit_receipts VALUES(?,?,?,?,?,?,?,?)
                         ON CONFLICT(id) DO NOTHING""",
                      (key, mid, model, budget.day(now), amount, rate, free, paid)).rowcount:
        return False
    db.execute("UPDATE credit_meters SET bill=?,units=? WHERE match=?", (bill, total, mid))
    if free + paid:
        db.execute("""UPDATE credit_games SET gift=round(gift+?,6),trial=round(trial+?,6)
                      WHERE match=?""", (free/SCALE, paid/SCALE, mid))
        wallet.change(db, player, now, "usage", -free/SCALE, -paid/SCALE, game=game)
    return True


class Gate:
    """Transient authorizations. A crash cannot strand a player's reservation."""
    def __init__(self, service):
        self.service = service
        self.changed = threading.Condition(service.lock)
        self.pending = {}

    def busy(self, match):
        return any(mid == match for mid, *_ in self.pending.values())

    @contextmanager
    def request(self, room, model, payload):
        from aiarena.rooms.state import _RoomPause
        key = secrets.token_hex(16)
        service, mid = self.service, room["matchTag"]
        db = service.db
        with self.changed:
            while True:
                active = service._load(room["id"])
                if (service._closing or not active or active.get("matchTag") != mid or
                        active["paused"] or active["phase"] != "playing" or active["ticket"] != room["ticket"]):
                    raise _RoomPause("对局状态已改变")
                now = int(time.time())
                if error := reason(db, room, now):
                    raise _RoomPause(error)
                player, basic, pro, fen, pack = db.execute("""SELECT player,basic,pro,pack_fen,pack_points
                    FROM credit_games JOIN credit_lineups USING(match) JOIN credit_meters USING(match)
                    WHERE match=?""", (mid,)).fetchone()
                if model in room.get("unpriced", ()):
                    # Track the in-flight call without holding the whole wallet
                    # as a missing estimate on a chargeable route would.
                    self.pending[key] = (mid, player, 0, 0)
                    break
                gift, trial, cap = amounts(db, player, now)
                for _, owner, g, t in self.pending.values():
                    cap -= g
                    if owner == player:
                        gift -= g
                        trial -= t
                premium = pricing.premium(model)
                free = 0 if premium else max(0, min(gift, cap))
                available = free + max(0, trial)
                if not available:
                    self.changed.wait(timeout=0.5)
                    continue
                scale = (pro if premium else basic) * pack / fen * SCALE
                hold = _estimate_hold(model, payload, available, scale)
                reserved = min(free, hold)
                self.pending[key] = (mid, player, reserved, hold - reserved)
                break
        try:
            yield key
        finally:
            with self.changed:
                self.pending.pop(key, None)
                self.changed.notify_all()


def _estimate_hold(model, payload, available, scale):
    # Shorten output on a near-empty wallet. No prompt is retained by the ledger.
    completion = "max_completion_tokens" in payload or ("max_tokens" not in payload and model.startswith("openai|"))
    limit = "max_completion_tokens" if completion else "max_tokens"
    maximum = payload.get(limit) or UNCAPPED_RESERVE
    size = len(json.dumps(payload, ensure_ascii=False).encode())
    kind, prompt = pricing.cost(model, dict(input=size, output=0, cached=0))
    _, full = pricing.cost(model, dict(input=size, output=maximum, cached=0))
    if kind == "missing":
        return available
    if full > prompt and full * scale > available:
        tokens = int((available / scale - prompt) * maximum / (full - prompt))
        payload[limit] = min(maximum, max(128, tokens))
    return min(available, max(1, ceil(full * scale)))
