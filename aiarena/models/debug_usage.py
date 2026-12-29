"""Meter standalone model experiments in the site's owner-only usage audit."""

import hashlib
import sqlite3
import time
import uuid
from contextlib import closing, contextmanager
from pathlib import Path

from aiarena.models import connections, usage, usage_audit


@contextmanager
def ledger(path=None):
    """Never silently create a second ledger in an isolated checkout."""
    target = Path(path or usage.locations()[1]).resolve(strict=True)
    with closing(
        sqlite3.connect(target.as_uri() + "?mode=rw", uri=True, timeout=15)
    ) as db:
        if not db.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='usage_extra'"
        ).fetchone():
            raise ValueError("请指定主站已初始化的 AI 用量库")
        usage_audit.initialize_debug(db)
        yield db


def record(
    db, source, phase, model, counters, seconds, failed, *, event, created, turn=None
):
    """One opaque key per transport attempt. Imports may be safely repeated."""
    key = hashlib.sha256(event.encode()).hexdigest()
    with db:
        db.execute("BEGIN IMMEDIATE")
        prior = db.execute(
            "SELECT seq FROM usage_debug WHERE event=?", (key,)
        ).fetchone()
        if prior:
            return prior[0]
        seq = usage_audit.insert_extra(
            db, source, model, counters, seconds, failed, int(created)
        )
        db.execute(
            "INSERT INTO usage_debug(seq,event,phase,turn) VALUES(?,?,?,?)",
            (seq, key, phase, turn),
        )
        return seq


def _failed(result):
    # Leave malformed payloads to the normal adapter, preserving any counters.
    try:
        choice = result["choices"][0]
        message = choice["message"]
        text = message.get("content")
        return (
            bool(result.get("error"))
            or choice.get("finish_reason") in ("length", "max_tokens", "content_filter")
            or not (
                (isinstance(text, str) and text.strip()) or message.get("tool_calls")
            )
        )
    except (KeyError, IndexError, TypeError, AttributeError):
        return True


def chat(platform, token, model, *args, source, phase, turn=None, path=None, **kwargs):
    """Drop-in for unmetered scripts only. Count each send, including internal retries."""
    if connections.usage_observer.get() is not None:
        raise RuntimeError("已有用量观察器，请勿重复计量")
    previous = connections.request_observer.get()
    with ledger(path) as db:

        def observe(send, payload):
            def measured(body):
                start = time.monotonic()
                created = time.time()
                counters, failed = None, True
                try:
                    result = send(body)
                    if isinstance(result, dict):
                        counters = result.get("usage")
                        failed = _failed(result)
                    return result
                except Exception as exc:
                    counters = getattr(exc, "usage", None)
                    raise
                finally:
                    record(
                        db,
                        source,
                        phase,
                        f"{platform}|{model}",
                        counters,
                        time.monotonic() - start,
                        failed,
                        event=uuid.uuid4().hex,
                        created=created,
                        turn=turn,
                    )

            return previous(measured, payload) if previous else measured(payload)

        hook = connections.request_observer.set(observe)
        try:
            return connections.chat(platform, token, model, *args, **kwargs)
        finally:
            connections.request_observer.reset(hook)
