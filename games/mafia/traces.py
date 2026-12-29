"""Owner-only provider exchanges, separate from public calls, game state and replay frames."""
import hashlib
import json
import logging
import time
import zlib
from contextlib import contextmanager
from contextvars import ContextVar

from aiarena.models import connections, usage_audit
from aiarena.models.router_pricing import metering

destination = ContextVar("mafia_trace_destination", default=None)
ISSUES = {
    "limit": "输出未完成", "empty": "空回复", "guard": "安全校验拦截", "rule_echo": "发言照抄规则",
    "speech_length": "发言超长", "target": "目标无效", "json": "回复格式异常",
    "missing_speech": "未发言或过麦", "ambiguous_speech": "发言与其他行动冲突",
    "tool_count": "工具调用数量异常", "tool_name": "工具名称不匹配",
    "fields": "包含多余字段", "potion_target": "用药与目标不匹配",
}


def initialize(db):
    db.execute("""CREATE TABLE IF NOT EXISTS mafia_traces(
        seq INTEGER PRIMARY KEY, game_key TEXT NOT NULL, started REAL NOT NULL,
        meta TEXT NOT NULL, detail BLOB NOT NULL)""")
    db.execute("CREATE INDEX IF NOT EXISTS mafia_trace_game ON mafia_traces(game_key,started)")


def room_key(room):
    # Room IDs are reused across games, and action tickets rotate during a game.
    tag = room.get("matchTag")
    return hashlib.sha256(tag.encode()).hexdigest() if tag else None


@contextmanager
def scope(store, key):
    binding = destination.set((store, key) if key else None)
    try:
        yield
    finally:
        destination.reset(binding)


def tokens(usage):
    return {**metering(usage), **usage_audit.token_counts(usage)}


def _clean(obj, token):
    if isinstance(obj, dict):
        return {connections.redact(k, token): _clean(v, token) for k, v in obj.items()
                if k.lower().replace("-", "").replace("_", "") not in {
                    "authorization", "apikey", "xapikey", "accesstoken", "cookie", "setcookie",
                    "headers", "token", "signature", "thoughtsignature", "encryptedcontent"}}
    if isinstance(obj, (list, tuple)):
        return [_clean(v, token) for v in obj]
    return connections.redact(obj, token) if isinstance(obj, str) else obj


@contextmanager
def attempt(state, seat, phase, provider, token, number):
    outcome = {}
    target = destination.get()
    if not target:
        yield outcome
        return
    store, key = target
    sends = 0
    receipts = []

    def observe(perform, payload):
        nonlocal sends
        sends += 1
        started, clock = time.time(), time.monotonic()
        reply = error = None
        try:
            reply = perform(payload)
            return reply
        except Exception as exc:
            # Exception strings and HTTP error bodies can contain credentials.
            status = getattr(exc, "status", None)
            error = f"HTTP {status}" if isinstance(status, int) else type(exc).__name__
            raise
        finally:
            try:
                seconds = round(time.monotonic() - clock, 3)
                if isinstance(reply, dict) and reply.get("error"):
                    error = "平台返回错误"
                usage = reply.get("usage") if isinstance(reply, dict) else None
                meta = dict(day=state.get("day"), turn=state.get("turn"), seat=seat, phase=phase,
                            provider=provider, model=payload.get("model"), attempt=number,
                            send=sends, seconds=seconds, error=error,
                            usage=tokens(usage))
                # Only the private, per-send blob contains prompts and model output.
                detail = _clean({"request": payload, "response": reply}, token)
                data = zlib.compress(json.dumps(detail, ensure_ascii=False, separators=(",", ":")).encode(), 3)
                receipts.append((key, started, _clean(meta, token), data))
            except Exception as exc:
                logging.getLogger(__name__).warning("Council trace unavailable (%s)", type(exc).__name__)

    binding = connections.request_observer.set(observe)
    try:
        yield outcome
    finally:
        connections.request_observer.reset(binding)
        if receipts:
            # HTTP success alone doesn't establish that the action was accepted.
            # Keep rejected drafts out of the usage listing.
            meta = receipts[-1][2]
            if "issue" in outcome:
                issue = outcome["issue"]
                meta["accepted"] = not issue
                if issue and not meta["error"]:
                    meta["error"] = ISSUES.get(issue, f"回复无效（{issue}）")
            try:
                with store.lock, store.db:
                    store.db.executemany("INSERT INTO mafia_traces(game_key,started,meta,detail) VALUES(?,?,?,?)",
                                         [(k, t, json.dumps(m), d) for k, t, m, d in receipts])
            except Exception as exc:
                logging.getLogger(__name__).warning("Council trace unavailable (%s)", type(exc).__name__)


def read(store, mid, seq=None, *, participant=None, room_id=None, match=None):
    """The HTTP handler requires the site owner. Private rooms also require a seat."""
    with store.lock:
        if room_id is not None:
            room = store._load(room_id)
            if (not room or room["game"] != "mafia" or room["phase"] == "lobby"
                    or not match or room_key(room) != match or not participant or not participant(room)):
                raise KeyError(room_id)
            key = match
        elif mid < 0:
            row = store.db.execute("SELECT trace_key,audience FROM mafia_replays WHERE id=?", (-mid,)).fetchone()
            if not row or not participant or not participant(json.loads(row[1])):
                raise KeyError(mid)
            key = row[0]
        else:
            if not store.db.execute("SELECT 1 FROM matches WHERE id=?", (mid,)).fetchone():
                raise KeyError(mid)
            key = str(mid)
        if seq is not None:
            row = store.db.execute("SELECT detail FROM mafia_traces WHERE game_key=? AND seq=?", (key, seq)).fetchone()
            if not row:
                raise KeyError(seq)
            detail = row[0]
        else:
            rows = store.db.execute("""
                SELECT seq, started, meta, CASE WHEN json_type(meta,'$.usage') IS NULL
                    OR (json_type(meta,'$.accepted') IS NULL AND json_extract(meta,'$.usage.output') > 0
                        AND json_extract(meta,'$.usage.output') = json_extract(meta,'$.usage.reasoning'))
                    THEN detail END
                FROM mafia_traces WHERE game_key=? ORDER BY started,seq""", (key,)).fetchall()
    if seq is not None:
        return json.loads(zlib.decompress(detail))
    # Older games only kept token counts in the compressed reply. Decode off the room lock.
    calls = []
    previous = {}
    for i, started, meta, legacy in rows:
        call = dict(json.loads(meta), seq=i, started=started)
        if legacy:
            response = json.loads(zlib.decompress(legacy)).get("response") or {}
            usage = call.setdefault("usage", tokens(response.get("usage") or {}))
            if (not call.get("error") and "accepted" not in call and usage.get("output")
                    and usage["output"] == usage.get("reasoning")
                    and any(c.get("finish_reason") in ("length", "max_tokens") for c in response.get("choices", []))):
                call["error"] = "输出未完成"
        # Old receipts only recorded transport failures. Match the immediately
        # preceding attempt for this seat, not simultaneous calls or new rounds.
        group = tuple(call.get(k) for k in ("day", "turn", "seat", "phase", "provider", "model"))
        prior = previous.get(group)
        if (prior and "accepted" not in prior and not prior.get("error")
                and call.get("attempt", 1) == prior.get("attempt", 1) + 1):
            prior["error"] = "回复无效"
        previous[group] = call
        calls.append(call)
    return {"calls": calls}
