"""Retry a decision under its original seat. Never use another seat's context."""
import time

# Only these six routes may stand in for each other. A route is a fresh,
# stateless request with the affected player's prompt, never a second player.
POOL = (
    "openai|gpt-6-luna",
    "gemini|models/gemini-3.5-flash-lite",
    "openrouter|tencent/hy4.1-flash",
    "openrouter|deepseek/deepseek-v4.1-flash-1214",
    "flyingrtx|volcengine_ark:doubao-seed-2-2-turbo-261215",
    "flyingrtx|dashscope:qwen4-35b-a3b",
)
UNAVAILABLE = {"disabled", "access", "credits", "unavailable"}


def _key(slot, task):
    seat, kind, extra = task
    return "/".join((kind, slot, seat, extra.get("floor", "")))


def _store(state):
    # Existing pre-council rooms upgrade at the next complete decision.
    return state.get("_agency", state)


def record(state, slot, task, model):
    item = _store(state).get("retry", {}).get(_key(slot, task), {})
    return item if item.get("original") == model else {}


def route(model, item, available):
    if model not in POOL:
        return model
    choices = [k for k in POOL if k != model and k in available]
    if not choices:
        return model
    # Try an independent service first. After one sweep probe the primary again.
    choices.sort(key=lambda k: k.split("|")[0] == model.split("|")[0])
    n = item.get("failures", 0)
    if model not in available:
        return choices[n % len(choices)]
    if n < 2:
        return model
    return (choices + [model])[(n - 2) % (len(choices) + 1)]


def plan(state, tasks, models, available):
    routes = dict(models)
    now = time.time()
    delays = {}
    for slot, task in tasks.items():
        seat = task[0]
        item = record(state, slot, task, models[seat])
        routes[seat] = route(models[seat], item, available)
        delays[slot] = min(30, max(0, item.get("after", 0) - now))
    return routes, delays


def complete(state, slot, task, original, row):
    """Called only by the ticket owner, atomically with its answer checkpoint."""
    store = _store(state)
    key = _key(slot, task)
    if not row or not row.get("failed"):
        if store.get("retry"):
            store["retry"].pop(key, None)
            if not store["retry"]:
                store.pop("retry")
        return
    prior = record(state, slot, task, original)
    n = prior.get("failures", 0) + 1
    # An in-request repair already gave the original route its second try.
    # After that advance one route per wave so no healthy backup is skipped.
    if n == 1 and row.get("attempts"):
        n = 2
    if row.get("failure_kind") in UNAVAILABLE:
        n = max(2, n)
    # Bounded request rate even during a complete outage. The decision does
    # not expire and no player action is created by the retry clock.
    delay = min(30, .35 * 2 ** min(7, max(0, n - 2)))
    store.setdefault("retry", {})[key] = {
        "original": original, "failures": n, "after": time.time() + delay,
    }
    if row.get("failure_kind") in ("timeout", "limit") and "_agency" in state:
        store.setdefault("direct_listeners", {})[task[0]] = original
