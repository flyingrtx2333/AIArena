"""Project one private turn, send it and accept a single legal action."""

import json
import time

from aiarena.models import connections, model_names, prompt_guard
from games.mafia import engine, identity, protocol, recovery, traces
from games.mafia.player import build_messages, public_rules


def _context(state, seat, phase, models, extra):
    engine.require_dark(state)
    view = engine.agent_view(state, seat, phase=phase)
    if "_cast" not in view:
        view["_cast"] = identity.cast(view["seats"], models)
    # A hunter ticket contains the full settlement. Never pass it to a prompt.
    visible = {}
    if phase == "debrief":
        visible["thread"] = extra["thread"]
    elif phase == "whisper":
        visible["round"] = extra.get("round", 1)
    elif phase == "night" and view["witch_potions"].get("heal"):
        visible["wolf_target"] = extra.get("wolf_target")
    return view, visible


def parse_and_validate(text, usage, spec, system, rules=""):
    data, issue = protocol.unpack(text, usage, spec)
    if not prompt_guard.output_safe(text, system) or not prompt_guard.output_safe(data, system):
        # Only a verbatim public-rule quotation in a speech may be rephrased.
        # Never pass a blocked reply back to the model or accept it as a move.
        private = system.removeprefix(rules)
        if (not issue and spec.name in ("speak", "whisper", "farewell")
                and isinstance(data, dict) and isinstance(data.get("speech"), str)
                and rules and private and private != system
                and prompt_guard.output_safe(text, private) and prompt_guard.output_safe(data, private)
                and not prompt_guard.output_safe(data["speech"], rules)):
            return None, "rule_echo"
        return None, "guard"
    if issue:
        return None, issue
    return spec.validate(data)


def _delivery(messages, spec, wire):
    if wire == "tool":
        return dict(
            messages=messages,
            tools=[{"type": "function", "function": spec.function()}],
            tool_choice={"type": "function", "function": {"name": spec.name}},
        )
    return dict(
        messages=spec.json_messages(messages), response_format={"type": "json_object"} if wire == "json" else None
    )


def _request(provider, token, model, opts, messages, spec, wire, rules):
    """Return only bounded diagnostics. Never echo rejected drafts or platform error messages."""
    limit = opts["budget"]
    try:
        text, usage = connections.chat(
            provider,
            token,
            model,
            "",
            limit,
            opts,
            publish=None,
            single_attempt=True,
            **_delivery(messages, spec, wire),
        )
        if usage.get("_finish") == "content_filter":
            return None, usage, "guard", None
        move, issue = parse_and_validate(text, usage, spec, messages[0]["content"], rules)
        if move is not None or issue == "guard":
            return move, usage, issue, None
        retry = "json" if wire == "tool" and not usage.get("_tool_calls") else wire
        finish = usage.get("_finish")
    except connections.EmptyReply as exc:
        if exc.finish == "content_filter":
            return None, exc.usage, "guard", None
        usage, issue, finish = exc.usage, "empty", exc.finish
        retry = connections.action_retry(exc, wire)
    except (connections.PlatformError, OSError, ValueError) as exc:
        return None, getattr(exc, "usage", {}), connections.failure_kind(exc), connections.action_retry(exc, wire)
    if finish in ("length", "max_tokens") and issue in ("empty", "json"):
        return None, usage, "limit", wire
    return None, usage, issue, retry


def _record(seat, model, phase, move, usage, elapsed, **diagnostics):
    public = {k: v for k, v in (move or {}).items() if k not in ("memo", "thought")}
    if move is not None:
        public["phase"] = phase
    return dict(
        seat=seat,
        model=model,
        phase=phase,
        thought="",
        seconds=round(elapsed, 3),
        response=json.dumps(public, ensure_ascii=False),
        usage=traces.tokens(usage),
        failed="",
        **diagnostics,
    )


def _retry_ready(kind, can_retry):
    delay = 0.6 if kind in ("rate", "upstream") else 0

    def active(wait):
        deadline = connections.request_deadline.get()
        return (not can_retry or can_retry()) and (deadline is None or time.monotonic() + wait < deadline)

    if not active(delay):
        return False
    if delay:
        time.sleep(delay)
        return active(0)
    return True


def invoke_with_retry(view, seat, model_key, phase, extra, spec, messages, can_retry):
    provider, _, model = model_names.route_key(model_key).partition("|")
    opts = connections.game_settings(provider, model, ceiling=None, game="mafia")
    token = connections.token_for(provider, "")
    wire = connections.action_protocol(provider, model, opts)
    # This route often returns bare dialogue despite forced tool_choice.
    # Use the same bound action and validator as the JSON retry.
    if (provider, model) == ("flyingrtx", "workbuddy_4080:kimi-k3.2-flash") and spec.name in (
        "speak", "farewell", "whisper"
    ):
        wire = "json"
    attempts = []
    rules = public_rules(view)
    for number in (1, 2):
        started = time.monotonic()
        with traces.attempt(view, seat, phase, provider, token, number) as outcome:
            move, usage, issue, retry = _request(provider, token, model, opts, messages, spec, wire, rules)
            outcome["issue"] = issue
        row = _record(
            seat,
            model_key,
            phase,
            move,
            usage,
            time.monotonic() - started,
            protocol="tool" if usage.get("_tool_calls") else wire,
            effort=connections.reasoning_level(provider, model, opts),
            limit=opts["budget"],
        )
        if move is not None:
            break
        kind = issue if issue in recovery.FAILURES else "invalid"
        row.update(issue=issue, failure_kind=kind, failed=recovery.failure_label(kind))
        if number == 2 or not retry or not _retry_ready(kind, can_retry):
            break
        row["failed"] += "，已重试"
        attempts.append(row)
        wire = retry
        if kind in ("invalid", "limit", "empty", "rule_echo"):
            messages = [*messages, {"role": "user", "content": spec.correction(issue)}]
        if kind == "limit":
            spec = protocol.bind(view, seat, phase, extra, minimal=True, for_model=True)
    if attempts:
        row["attempts"] = attempts
    return move or {}, row


def _call_model(state, seat, model_key, phase, models, *, extra=None, can_retry=None):
    route = model_names.route_key(model_key) if isinstance(model_key, str) else ""
    provider, _, model = route.partition("|")
    if not provider or not model:
        raise ValueError(f"{seat} 席未配置可用大模型")
    view, visible = _context(state, seat, phase, {seat: model_key, **models}, extra or {})
    spec = protocol.bind(view, seat, phase, visible, for_model=True)
    if not spec.allowed:
        raise ValueError("当前玩家无法执行此行动")
    messages = build_messages(view, seat, phase, visible, spec=spec)
    try:
        return invoke_with_retry(view, seat, model_key, phase, visible, spec, messages, can_retry)
    except (connections.PlatformError, OSError, ValueError) as exc:
        kind = connections.failure_kind(exc)
        row = _record(seat, model_key, phase, None, {}, 0)
        row.update(failure_kind=kind, failed=recovery.failure_label(kind))
        return {}, row


def bot(state, task, models, *, can_retry=None):
    seat, kind, extra = task
    view = extra.get("view", state)
    if view is not state and "_cast" in state:
        view = dict(view, _cast=state["_cast"])
    return _call_model(
        view,
        seat,
        models[seat],
        kind,
        models,
        extra=extra,
        can_retry=can_retry,
    )
