"""Retry a decision under its original seat. Never use another seat's context."""
import time

# Only these six routes may cover a failed cloud action. A route is a fresh,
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
    if item.get("original") != model:
        return {}
    # Old servers retried these primaries indefinitely. Start the first backup
    # sweep at its beginning, without carrying over a long outage delay.
    if model not in POOL and "cause" not in item and item.get("failures", 0) >= 2:
        return dict(item, failures=2, after=0)
    return item


def route(model, item, available):
    if "|" not in model:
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


def status(state, tasks, models, available, speaker=None):
    """Only a public speech may identify its actor. Ignore deferred retries."""
    hidden = None
    for slot, task in tasks.items():
        seat, kind, _ = task
        if seat not in models:
            continue
        original = models[seat]
        item = record(state, slot, task, original)
        if not item:
            continue
        info = {"cause": item.get("cause", "service"),
                "backup": route(original, item, available) != original}
        if kind == "day_speech" and seat == speaker:
            return dict(info, seat=seat)
        hidden = info
    return hidden


def reset_seat(state, seat):
    store = _store(state)
    for key in list(store.get("retry", {})):
        parts = key.split("/")
        if len(parts) == 4 and parts[2] == seat:
            del store["retry"][key]
    if not store.get("retry"):
        store.pop("retry", None)
    store.get("direct_listeners", {}).pop(seat, None)
    store.get("output_floor", {}).pop(seat, None)


def observe_usage(state, seat, row):
    """Reserve headroom only for the route that actually consumed it.

    A gateway may report reasoning after accepting a direct-response request.
    Learn from the failed first attempt too, not only the successful repair.
    """
    brain = state.get("_agency")
    if not brain or not row:
        return
    for attempt in (*row.get("attempts", ()), row):
        model, limit = attempt.get("model"), attempt.get("limit")
        if not model or type(limit) is not int or limit <= 0:
            continue
        tokens = (attempt.get("usage") or {}).get("reasoning") or 0
        if type(tokens) is not int:
            tokens = 0
        if attempt.get("issue") != "limit" and tokens < 256:
            continue
        needed = max(tokens + 512, limit * 2 if attempt.get("issue") == "limit" else 0)
        floor = min(4096, 1 << (needed - 1).bit_length())
        observed = brain.setdefault("output_floor", {}).setdefault(seat, {})
        observed[model] = max(observed.get(model, 0), floor)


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
    cause = row.get("failure_kind")
    if cause not in ("timeout", "invalid", "limit", "empty", "rate"):
        cause = "service"
    store.setdefault("retry", {})[key] = {
        "cause": cause,
        "original": original, "failures": n, "after": time.time() + delay,
        **{k: row[k] for k in ("action_id", "started") if k in row},
    }
    if task[1] in ("day_speech", "whisper", "farewell") and row.get("model") == original:
        for attempt in (row, *row.get("attempts", ())):
            if attempt.get("issue") in ("speech_length", "missing_speech", "ambiguous_speech"):
                store["retry"][key]["speech_issue"] = attempt["issue"]
                break
    if row.get("failure_kind") in ("timeout", "limit") and "_agency" in state:
        store.setdefault("direct_listeners", {})[task[0]] = original
