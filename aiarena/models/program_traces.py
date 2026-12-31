"""Private transport exchanges for one model decision attempt."""

import json
import logging
import zlib
from contextlib import contextmanager

from aiarena.models import connections


def _clean(value, token):
    if isinstance(value, dict):
        return {connections.redact(k, token): _clean(v, token) for k, v in value.items()
                if k.lower().replace("-", "").replace("_", "") not in {
                    "authorization", "apikey", "xapikey", "accesstoken", "cookie", "setcookie",
                    "headers", "token", "signature", "thoughtsignature", "encryptedcontent"}}
    if isinstance(value, (list, tuple)):
        return [_clean(v, token) for v in value]
    return connections.redact(value, token) if isinstance(value, str) else value


@contextmanager
def capture():
    sends = []

    # One metered attempt may include an HTTP retry or a tool-to-JSON fallback.
    def observe(perform, payload):
        response = None
        try:
            response = perform(payload)
            return response
        finally:
            # Never retain exception strings or provider error bodies.
            if not isinstance(response, dict) or response.get("error"):
                response = None
            sends.append({"request": payload, "response": response})

    binding = connections.request_observer.set(observe)
    try:
        yield sends
    finally:
        connections.request_observer.reset(binding)


def encode(sends, token):
    try:
        data = _clean(sends, token)
        return zlib.compress(json.dumps(data, ensure_ascii=False).encode(), 3)
    except Exception as exc:
        logging.getLogger(__name__).warning("Strategy trace unavailable (%s)", type(exc).__name__)
        return None


def read(manager, mid, seq):
    with manager.lock:
        row = manager.db.execute(
            "SELECT trace,thought,response,seconds FROM calls WHERE match_id=? AND seq=?", (mid, seq)
        ).fetchone()
    if not row:
        raise KeyError(seq)
    blob, thought, response, seconds = row
    try:
        action = json.loads(response)
    except ValueError:
        action = response
    if blob:
        sends = json.loads(zlib.decompress(blob))
        data = {**sends[-1], "previous": sends[:-1]}
        if isinstance(action, dict) and (action.get("transport") or action.get("transport_retry")):
            data["transport"] = {**action.get("transport", {}), "seconds": seconds,
                                 "retry": bool(action.get("transport_retry"))}
        return data
    # Old rows have only a stored thought (sometimes a plan) and an action record.
    return {"record": {"thought": thought, "action": action}}
