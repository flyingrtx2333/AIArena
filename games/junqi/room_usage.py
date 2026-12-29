"""Private, per-send diagnostics. Never attach exchanges to shared room state."""
import json
import logging
import time
import zlib
from contextlib import contextmanager
from contextvars import ContextVar

from aiarena.models import connections, model_names, router_pricing, usage_audit
from games.junqi import protocol

_target = ContextVar("junqi_usage", default=None)


@contextmanager
def scope(service, room, seat, phase, turn):
    key = room.get("matchTag")
    binding = _target.set((service, key, seat, phase, turn, room["id"]) if key else None)
    try:
        yield
    finally:
        _target.reset(binding)


def reaction(fn, seat, *args, **kwargs):
    target = _target.get()
    if not target:
        return fn(*args, **kwargs)
    binding = _target.set((*target[:2], seat, *target[3:]))
    try:
        return fn(*args, **kwargs)
    finally:
        _target.reset(binding)


def _clean(value, token):
    if isinstance(value, dict):
        return {connections.redact(k, token): _clean(v, token) for k, v in value.items()
                if k.lower().replace("-", "").replace("_", "") not in {
                    "authorization", "apikey", "xapikey", "accesstoken", "cookie", "setcookie",
                    "headers", "thoughtsignature", "encryptedcontent", "signature", "token"}}
    if isinstance(value, (tuple, list)):
        return [_clean(v, token) for v in value]
    return connections.redact(value, token) if isinstance(value, str) else value


def chat(platform, token, model, *args, **kwargs):
    target = _target.get()
    if not target:
        return connections.chat(platform, token, model, *args, **kwargs)
    service, key, seat, phase, turn, rid = target

    def observe(send, payload):
        # A transport retry or follow-up tool call may outlive a concession.
        # Check again at the send boundary, never holding the lock over I/O.
        with service.lock:
            live = service._load(rid)
            if not live or live.get("matchTag") != key or live["phase"] != "playing" or live["paused"]:
                raise ValueError("对局已结束或暂停")
        started, clock = time.time(), time.monotonic()
        response = error = None
        try:
            response = send(payload)
            return response
        except Exception as exc:
            status = getattr(exc, "status", None)
            error = f"HTTP {status}" if type(status) is int else type(exc).__name__
            raise
        finally:
            try:
                if not isinstance(response, dict) or response.get("error"):
                    response, error = None, error or "平台响应异常"
                usage = (response or {}).get("usage") or {}
                meta = dict(seat=seat, phase=phase, turn=turn, model=model, platform=platform,
                            seconds=round(time.monotonic() - clock, 2), error=error,
                            **usage_audit.token_counts(usage))
                if platform == "openrouter":
                    meta.update(router_pricing.metering(usage))
                detail = _clean(dict(request=payload, response=response), token)
                blob = zlib.compress(json.dumps(detail, ensure_ascii=False).encode(), 3)
                with service.lock, service.db:
                    service.db.execute("INSERT INTO junqi_usage(tag,started,meta,detail) VALUES(?,?,?,?)",
                                       (key, started, json.dumps(_clean(meta, token)), blob))
            except Exception as exc:
                logging.getLogger(__name__).warning("Junqi usage unavailable (%s)", type(exc).__name__)

    binding = connections.request_observer.set(observe)
    try:
        return connections.chat(platform, token, model, *args, **kwargs)
    finally:
        connections.request_observer.reset(binding)


def read(db, tag, seq, owner, *, replay=False, actors=None):
    if not tag:
        return {"calls": [], "details": False}
    if seq is None:
        rows = db.execute("SELECT seq,started,meta FROM junqi_usage WHERE tag=? ORDER BY started DESC,seq DESC", (tag,))
        calls = []
        for i, t, meta in rows:
            row = json.loads(meta)
            if not owner:
                # Legacy receipts may include a provider error, billing quote and upstream IDs.
                actor = model_names.character((actors or {}).get(row["seat"]))
                row = {k: row[k] for k in ("seat", "phase", "turn", "seconds", "input", "output",
                                          "cached", "reasoning") if k in row} | {
                    "model": actor or model_names.character(row.get("model")) or "ai",
                    "error": "请求失败" if row.get("error") else None,
                }
            calls.append(dict(row, seq=i, created=t))
        return {"calls": calls, "details": owner}
    if not owner or type(seq) is not int or not 0 < seq < 2**63:
        raise PermissionError
    row = db.execute("SELECT detail,meta FROM junqi_usage WHERE tag=? AND seq=?", (tag, seq)).fetchone()
    if not row:
        raise PermissionError
    detail = json.loads(zlib.decompress(row[0]))
    if not replay and json.loads(row[1]).get("phase") == "行军":
        for choice in (detail.get("response") or {}).get("choices") or []:
            message = choice.get("message") or {}
            if "content" in message:
                message["content"], _ = protocol.live_response(message["content"])
            for call in message.get("tool_calls") or []:
                fn = call.get("function") or {}
                if "arguments" in fn:
                    fn["arguments"], _ = protocol.live_response(fn["arguments"])
    return detail
