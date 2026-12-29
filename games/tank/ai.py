"""Per-seat submission, technical recovery and bounded same-model review."""

import json
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
from typing import NamedTuple

from aiarena.models import connections
from aiarena.models.model_names import portrait_models, route_key, speaker_text
from aiarena.models.router_pricing import metering
from games.tank import prompts, radar, reactions, ricochet, traces, turn_tool
from games.tank.physics import PhysicsContext, arena_obstacles
from games.tank.prompts import _classic_action


def _extract_usage_tokens(usage):
    usage = usage or {}
    in_tok = usage.get("prompt_tokens") if isinstance(usage.get("prompt_tokens"), int) else None
    out_tok = usage.get("completion_tokens") if isinstance(usage.get("completion_tokens"), int) else None
    out_details = usage.get("completion_tokens_details") or {}
    reason_tok = out_details.get("reasoning_tokens") if isinstance(out_details.get("reasoning_tokens"), int) else None
    in_details = usage.get("prompt_tokens_details") or {}
    cached_tok = in_details.get("cached_tokens") if isinstance(in_details.get("cached_tokens"), int) else (
        usage.get("prompt_cache_hit_tokens") if isinstance(usage.get("prompt_cache_hit_tokens"), int) else None
    )
    return in_tok, out_tok, reason_tok, cached_tok


def _is_structured_reply(text):
    return (text or "").lstrip().startswith(("{", "```"))


def _result(
    seat, model, start, *, action=None, thought="", response="", error="", usage=None
):
    inp, out, reasoning, cached = _extract_usage_tokens(usage)
    return {
        "seat": seat,
        "model": model,
        "action": action,
        "thought": thought,
        "response": response,
        "failed": error,
        "seconds": round(time.monotonic() - start, 2),
        "input_tokens": inp,
        "output_tokens": out,
        "reasoning_tokens": reasoning,
        **metering(usage),
        "cached_tokens": cached,
    }


def _incomplete_reason(finish, limit):
    if finish == "content_filter":
        return "模型回复被过滤"
    if finish in ("length", "max_tokens"):
        return f"模型未返回完整指令 · 输出被截断（上限 {limit} token）"
    return "模型回复为空"


def _with_feedback(messages, text, calls, raw, hint, *, warning=False):
    feedback = turn_tool.feedback(text, calls, raw, hint, warning=warning)
    if feedback[0]["role"] == "user" and messages[-1]["role"] in ("user", "tool"):
        tail = dict(messages[-1], content=messages[-1]["content"] + "\n" + feedback[0]["content"])
        return [*messages[:-1], tail]
    return messages + feedback


MAX_REVIEWS = 2


class TurnResume(NamedTuple):
    warning: str = ""
    interruption: str = ""
    reviews: int = 0
    previous: tuple = ()


@dataclass
class AttemptState:
    warning: str = ""
    interruption: str = ""
    reviews: int = 0
    previous: tuple = ()
    technical_retries: int = 0
    last_failure: dict | None = None
    truncated: bool = False
    action_only: bool = False

    def retry(self, failure):
        self.last_failure = failure
        if self.technical_retries >= 1:
            return False
        self.technical_retries += 1
        return True


@dataclass(frozen=True)
class ModelRoute:
    platform: str
    model: str
    token: str = field(repr=False)
    saved: dict
    grammar: bool


def _resolve_model_route(model_key):
    if not isinstance(model_key, str) or "|" not in model_key:
        raise ValueError("席位未配置有效模型")
    platform, _, model = route_key(model_key).partition("|")
    if not platform or not model:
        raise ValueError("席位未配置有效模型")
    try:
        saved = connections.game_settings(platform, model, ceiling=None, game="tank")
        token = connections.token_for(platform, "")
    except ValueError:
        raise ValueError("请检查模型配置和凭据") from None
    grammar = (connections.is_lan(platform) and saved["mode"] == "off"
               and bool(connections.profiles.get(platform, {}).get("gbnf")))
    return ModelRoute(platform, model, token, saved, grammar)


def _compute_token_budget(saved, state, truncated, interruption):
    limit = saved["budget"]
    if saved["mode"] == "on" or saved.get("game_budget"):
        return limit
    # Every player sees airborne shells, even before their own hull is threatened.
    extra = saved["mode"] == "auto" and (
        truncated or interruption or (state.get("mode") == "ricochet" and state["shells"])
    )
    return min(limit, 2048 if extra else 1024)


@dataclass
class SeatTurn:
    state: dict
    seat: str
    models: dict | None
    moment: str | None
    radio: bool
    scan: radar.Scan | None
    arena: PhysicsContext | None

    @property
    def arcade(self):
        return self.state.get("mode") == "ricochet"


@dataclass
class RequestFrame:
    messages: list
    tool: dict
    request: dict
    preference: dict
    json_system: str

    def feedback(self, reply, raw, hint, *, warning=False):
        self.messages = _with_feedback(self.messages, reply.text, reply.calls, raw, hint, warning=warning)
        if "tools" in self.request and len(self.messages) > 2:
            self.request["tool_fallback"] = turn_tool.plain_history(self.messages, self.tool, self.json_system)


def _build_request_frame(turn, route, action_only, notice=""):
    moment = turn.moment if not action_only else None
    acting = turn.radio and not action_only
    event, choices = reactions.MOMENTS[moment] if moment else ("", ())
    previous = turn.state["tanks"][turn.seat].get("expression")
    faces = tuple(name for name in choices if name != previous)
    prefs = dict(route.saved)
    grammar = turn.arcade and route.grammar
    if grammar:
        prefs["grammar"] = turn_tool.grammar(acting, faces)
    protocol, tool, request = turn_tool.submission(
        route.platform, route.model, prefs, arcade=turn.arcade, radio=acting, faces=faces
    )
    system, prompt = prompts.build_prompts(
        turn.state, turn.seat, protocol=protocol, scan=turn.scan, models=turn.models, arena=turn.arena
    )
    topic = reactions.TOPICS.get(moment)
    prompt += prompts.event_note(event, topic, acting, grammar, faces) + notice
    messages = [{"role": "system", "content": system}, {"role": "user", "content": prompt}]
    return RequestFrame(messages, tool, request, prefs, prompts.json_system(turn.state, turn.seat, turn.models))


@dataclass
class Reply:
    text: str
    usage: dict
    error: str = ""
    empty: bool = False

    @property
    def calls(self):
        return self.usage.get("_tool_calls")


def _invoke_model(route, frame, limit, on_chunk):
    try:
        text, usage = connections.chat(
            route.platform, route.token, route.model, "", limit,
            dict(frame.preference, budget=limit), on_chunk,
            messages=frame.messages, **frame.request,
        )
    except connections.EmptyReply as exc:
        result = Reply("", exc.usage or {}, _incomplete_reason(exc.finish, limit), empty=True)
        return result, exc.finish != "content_filter", exc.finish in ("length", "max_tokens")
    except connections.PlatformError as exc:
        reason = f"模型服务 HTTP {exc.status}" if exc.status else {
            "stream_error": "模型流式服务异常",
            "stream_incomplete": "模型流式响应提前结束",
            "network": "模型连接中断",
            "response": "模型服务响应格式错误",
        }.get(exc.category, "模型服务响应异常")
        # The shared transport already retries 503. Do not loop on quota or auth.
        retryable = exc.status != 429 and connections.retryable(exc)
        return Reply("", exc.usage or {}, reason), retryable, False
    except (TimeoutError, ConnectionError):
        return Reply("", {}, "模型连接中断或超时"), True, False
    except Exception as exc:  # noqa: BLE001 - Provider exception strings may contain secrets.
        error = f"模型调用失败 · {type(exc).__name__}"
        return Reply("", getattr(exc, "usage", None) or {}, error), False, False
    finish = usage.get("_finish")
    result = Reply(text, usage, empty=not text and not usage.get("_tool_calls"))
    return result, finish != "content_filter", finish in ("length", "max_tokens")


def _review_order(turn, act, attempt):
    # A new line, expression or idle barrel angle does not change the trajectory.
    proposal = (act["move"], act["aim"] if act["fire"] else None)
    if proposal == attempt.previous or attempt.reviews >= MAX_REVIEWS:
        return ""
    warning = ricochet.action_warning(turn.state, turn.seat, act, check_stall=not attempt.reviews, arena=turn.arena)
    if not warning:
        return ""
    attempt.warning = prompts.review_hint(warning, attempt.previous, attempt.reviews)
    attempt.previous = proposal
    attempt.reviews += 1
    return attempt.warning


def _decode(turn, frame, route, reply, truncated, limit):
    if reply.error:
        return None, None, {"error": reply.error}
    decode = prompts.direct_action if turn.arcade else _classic_action
    act, raw = turn_tool.parse(reply.text, reply.calls, frame.tool, decode, route.token)
    finish = reply.usage.get("_finish")
    incomplete = truncated or reply.empty or finish == "content_filter"
    if not act or incomplete:
        return None, raw, {
            "error": _incomplete_reason(finish, limit) if incomplete else "指令无效",
            "response": json.dumps({"raw": raw, "rejected": True}, ensure_ascii=False),
        }
    return act, raw, None


def _accepted(turn, act, raw, action_only, speak):
    if action_only or not turn.radio or len(act["radio"]) > turn_tool.RADIO_ACCEPT_LIMIT:
        act["radio"] = ""
    elif act["radio"]:
        act["radio"] = speak(act["radio"])
    return json.dumps({**act, "raw": raw, "adjusted": False}, ensure_ascii=False)


def _run_decision(turn, route, attempt, record, publish, speak):
    def on_chunk(text):
        if not _is_structured_reply(text):
            publish(turn.seat, text)

    attempt.action_only = bool(attempt.warning or attempt.interruption)
    notice = prompts.resume_notice(attempt.warning, attempt.interruption) if attempt.action_only else ""
    frame = _build_request_frame(turn, route, attempt.action_only, notice)
    while True:
        limit = _compute_token_budget(route.saved, turn.state, attempt.truncated, attempt.interruption)
        start = time.monotonic()
        with traces.capture() as sends:
            reply, retryable, attempt.truncated = _invoke_model(route, frame, limit, on_chunk if publish else None)
        act, raw, error = _decode(turn, frame, route, reply, attempt.truncated, limit)
        if error:
            failure = record(start, sends, usage=reply.usage, **error)
            if not retryable:
                return failure
            if not attempt.retry(failure):
                break
            if attempt.truncated or reply.empty:
                # Rebuild the schema too. A shortened request must not demand a performance.
                attempt.action_only = True
                notice = prompts.retry_notice(attempt.warning, attempt.truncated)
                frame = _build_request_frame(turn, route, True, notice)
            elif not reply.error:
                frame.feedback(reply, raw, prompts.repair_hint(turn.arcade, "tools" in frame.request))
            if publish:
                publish(turn.seat, "等待原模型重新出招…")
            continue

        thought = (reply.usage.get("_thought") or "").strip() or act["plan"]
        warning = _review_order(turn, act, attempt) if turn.arcade else ""
        if not warning:
            response = _accepted(turn, act, raw, attempt.action_only, speak)
            return record(start, sends, action=act, thought=thought, response=response, usage=reply.usage)

        # A reviewed proposal is metered but must never be executed after a pause.
        rejected = {"raw": raw, "rejected": True, "action_warning": warning, "reviewed_order": attempt.previous}
        record(start, sends, thought=thought, response=json.dumps(rejected, ensure_ascii=False), usage=reply.usage)
        if publish:
            publish(turn.seat, warning + "等待原模型重新决定…")
        if attempt.reviews == MAX_REVIEWS:
            # Earlier feedback can contain obsolete angles or the same call ID.
            frame = _build_request_frame(turn, route, attempt.action_only)
        frame.feedback(reply, raw, prompts.confirm_hint(warning), warning=True)
    assert attempt.last_failure is not None
    return attempt.last_failure


def choose_heuristic(state, seat, local_options=None):
    """Compatibility entry point for callers explicitly requesting a local player."""
    from games.tank import bots

    return bots.choose_local_action(state, seat, local_options)


def _decide_seat(
    state, seat, model_key, publish=None, models=None, local_options=None, on_attempt=None,
    *, resumed=None, arena=None,
):
    start = time.monotonic()
    actors = portrait_models(state["seats"], models or {seat: model_key})
    speak = speaker_text(actors, numbered=False)
    moment = reactions.moment(state, seat)
    radio = bool(moment and seat == reactions.speaker(state))
    token = ""

    def record(start, sends=(), **kwargs):
        row = _result(seat, model_key or "", start, **kwargs)
        if on_attempt:
            # Keep the private exchange out of live updates and replay state.
            on_attempt(seat, dict(row, trace=traces.encode(sends, token)) if sends else row)
        return row

    if model_key == "local":
        act, thought = choose_heuristic(state, seat, local_options)
        if act.get("radio"):
            act["radio"] = speak(act["radio"]) if radio else ""
        return record(start, action=act, thought=thought, response=json.dumps(act, ensure_ascii=False))

    try:
        route = _resolve_model_route(model_key)
    except ValueError as exc:
        return record(start, error=str(exc))
    token = route.token
    if state.get("mode") == "ricochet":
        arena = arena or arena_obstacles(state)
    scan = radar.observe(state, seat, arena=arena) if arena else None
    turn = SeatTurn(state, seat, models, moment, radio, scan, arena)
    attempt = AttemptState(*TurnResume(*(resumed or ())))
    return _run_decision(turn, route, attempt, record, publish, speak)


def decide_turn(
    state, config, publish=None, on_done=None, *, pending=None, on_attempt=None, resumed=None
):
    models = (config or {}).get("models") or {}
    alive = [s for s in state["seats"] if state["tanks"][s]["alive"]]
    results = {}
    for seat in alive:
        saved = (pending or {}).get(seat)
        if (
            saved
            and saved["model"] == models.get(seat)
            and saved["action"]
            and not saved["failed"]
        ):
            results[seat] = saved
            if on_done:
                on_done(seat, saved)
    missing = [s for s in alive if s not in results]
    if not missing:
        return results
    local = {s for s in missing if models.get(s) == "local"}
    options = {}
    arena = arena_obstacles(state) if state.get("mode") == "ricochet" else None
    if local and arena:
        from games.tank import bots

        options = bots.prepare_turn(state, arena=arena)
    with ThreadPoolExecutor(max_workers=min(4, len(missing))) as pool:
        futs = {
            pool.submit(
                _decide_seat,
                state,
                s,
                models.get(s),
                publish,
                models,
                options.get(s) if s in local else None,
                on_attempt,
                resumed=(resumed or {}).get(s),
                arena=arena,
            ): s
            for s in missing
        }
        for fut in as_completed(futs):
            s = futs[fut]
            res = fut.result()
            results[s] = res
            if on_done:
                on_done(s, res)
    return results
