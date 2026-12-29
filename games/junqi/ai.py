"""The active seat submits one legal move from its own masked board."""

import json
import logging
import re
import time
import traceback
import unicodedata

from aiarena.models import connections, prompt_guard, usage_audit
from aiarena.models.model_names import route_key
from aiarena.models.router_pricing import metering
from games.junqi import engine as g
from games.junqi import facts, memory, orders, protocol, room_usage, table
from games.junqi.banter import numbered_square, public_quip  # noqa: F401 - public API
from games.junqi.dialogue import dialogue
from games.junqi.tactics import Board, Position, home


def menu_for(view):
    return Board(view).menu()


def best_move(state):
    return Position(memory.project(state, state["active"], "local")).best()


def settings_for(model, *, correction=False):
    return connections.game_settings(
        *route_key(model).split("|", 1), ceiling=None, game="junqi", provider_default_reasoning=True
    )


def idle_effort(model, *, deploying=False, retrying=False):
    # Idle seats have no request or budget yet. Only show an explicit override.
    route = route_key(model)
    if route == "local":
        return "local"
    return connections.game_options().get("junqi", {}).get(route, {}).get("effort", "auto")


def transport_options(model, opts):
    # A busy gateway must not change an explicitly disabled reasoning mode.
    if opts.get("mode") == "off":
        return dict(opts, preserve_effort_on_busy=True)
    return opts


def effort_for(model, opts=None):
    model = route_key(model)
    if model == "local":
        return "local"
    if opts is None or opts.get("provider_default_reasoning"):
        return "auto"
    provider, name = model.split("|", 1)
    return connections.reasoning_level(provider, name, opts)


def public_tactic(comment, dst, *, speak=str):
    # The wire limit applies before rendering seat nicknames. Check the entire
    # rendered line, including anything introduced by name expansion.
    if not comment or len(comment) > 24:
        return ""
    comment = speak(comment)
    compact = re.sub(r"[\W_]+", "", unicodedata.normalize("NFKC", comment))
    if not compact or any(rank in compact for rank in g.RANKS):
        return ""
    if re.search(r"坐标|编号|旗位|旗在|雷|炸|\d", compact) or numbered_square(compact):
        return ""
    if "旗" in compact and re.search(r"[左右东西南北]|这边|那边|这里|那里|本部|大本营", compact):
        return ""
    if dst not in g.CAMPS and re.search(r"入行?营|占领?行营|进驻行营", compact):
        return ""
    return comment


def cached_tokens(usage):
    return usage_audit.token_counts(usage)["cached"]


def record_usage(row, usage):
    counts = usage_audit.token_counts(usage)
    row.update(
        **metering(usage),
        input_tokens=counts["input"],
        output_tokens=counts["output"],
        reasoning_tokens=counts["reasoning"],
        cached_tokens=counts["cached"],
    )
    return counts


def temporary_outage(exc):
    return isinstance(exc, connections.PlatformError) and (
        exc.status == 503
        or (
            exc.category == "stream_error"
            and bool(
                re.search(
                    r"unavailable|not available|no available|暂不可用",
                    str(exc),
                    re.IGNORECASE,
                )
            )
        )
    )


def failure_kind(exc):
    """Only a small controlled category may leave the provider boundary."""
    if isinstance(exc, connections.EmptyReply):
        return "filtered" if exc.finish == "content_filter" else "empty"
    if isinstance(exc, connections.PlatformError):
        if exc.status in (401, 403):
            return "auth"
        if exc.status == 402:
            return "credit"
        if exc.status == 429:
            return "rate"
        if exc.status in (400, 404, 422):
            return "config"
        return "service"
    if isinstance(exc, OSError):
        return "service"
    return "config"


def board_caption(src, dst, pos):
    """When a model omits public speech, report observable facts only."""
    if target := pos.board[dst]:
        foe = g.NAMES[target[0]] + "军"
        if dst in g.HQ and home(dst) == target[0]:
            return "进攻" + foe + "大本营。"
        if home(dst) in pos.friends:
            ally = "己方" if home(dst) == pos.seat else "队友"
            return "在" + ally + "阵地拦截" + foe + "。"
        if dst >= 120:
            return "在中央铁路迎击" + foe + "。"
        return "进攻" + foe + "棋子。"
    if dst in g.CAMPS:
        return "进入行营。"
    if dst >= 120:
        return "进入中央铁路。"
    if home(src) != home(dst):
        return "进入" + g.NAMES[home(dst)] + "军阵地。"
    return "沿铁路调动。" if len(pos.legal[src][dst]) > 2 else "调整阵位。"


def move_speech(say, state, dst, models):
    """Validate a voluntary public line separately from the private move and reason."""
    if not isinstance(say, dict) or not isinstance(say.get("text"), str):
        return {}
    text = say["text"]
    if len(text) > 18 or prompt_guard.suspicious(text):
        return {}
    text = public_tactic(text, dst, speak=dialogue(models))
    text = public_quip(text, str, state["log"], earlier=state.get("_quips", ()))
    if not text:
        return {}
    if say.get("to") == "全桌":
        return {"quip": text}
    for side, name in g.NAMES.items():
        if name == say.get("to") and side != state["active"] and state["players"][side]["alive"]:
            return {"quip": text, "to": side}
    return {}


def _submit(row, position, menu, *, conversation, native, correction, publish, on_effort):
    seat = position.seat
    model = route_key(row["model"])
    messages = facts.factual_messages(position, menu, correction=correction, conversation=conversation)
    platform, name = model.split("|", 1)
    opts = settings_for(model)
    effort = effort_for(model, opts)
    if on_effort:
        on_effort(seat, effort)
    params = protocol.request(messages, native)
    request = {
        "method": "native" if native else "json",
        "effort": effort,
        "limit": opts["budget"],
        "repair": "resubmit" if correction else None,
    }
    row["requests"] = [request]

    def preview(text):
        # A provider may prefix its JSON with prose, or stream partial JSON.
        publish(seat, "正在研判局面…" if any(c in text for c in "{[`") else text)

    sent = time.monotonic()
    usage = {}
    try:
        text, usage = room_usage.chat(
            platform,
            connections.token_for(platform, ""),
            name,
            "",
            opts["budget"],
            transport_options(model, opts),
            preview if publish else None,
            **params,
        )
    except (ValueError, OSError) as exc:
        usage = getattr(exc, "usage", None) or {}
        request["error"] = failure_kind(exc)
        raise
    finally:
        if not isinstance(usage, dict):
            usage = {}
        request.update(
            seconds=round(time.monotonic() - sent, 3),
            finish=usage.get("_finish"),
            **record_usage(row, usage),
        )
    calls = usage.get("_tool_calls")
    row["response"] = text if isinstance(text, str) else ""
    row["thought"] = usage.get("_thought")
    if usage.get("_tool_fallback"):
        request["method"] = "fallback"
    elif not calls:
        request["method"] = "json"
    try:
        if usage.get("_finish") == "content_filter":
            row["failure_kind"] = "filtered"
            raise ValueError("回复被拦截")
        if usage.get("_finish") in ("length", "max_tokens"):
            row["failure_kind"] = "empty"
            raise ValueError("回复截断")
        if calls and (not native or usage.get("_tool_fallback")):
            raise ValueError("本轮未启用工具")
        command = protocol.unpack(text, calls, len(menu))
    except ValueError as exc:
        # Only controlled local validation errors enter the request ledger.
        request["error"] = str(exc)
        if not row["failure_kind"]:
            row["failure_kind"] = (
                "invalid" if calls or row["response"].strip() else "empty"
            )
        raise
    if calls:
        row["response"] = json.dumps(command, ensure_ascii=False)
    return command


def _log_error(stage, state, exc):
    # Exception messages can contain private plans or model responses.
    logging.getLogger(__name__).error(
        "Junqi %s turn=%d seat=%s (%s)\n%s",
        stage,
        state["turn"] + 1,
        state["active"],
        type(exc).__name__,
        "".join(traceback.format_tb(exc.__traceback__)),
    )


def public_decision(row):
    # The raw response may contain the same private text as thought and reason.
    return {
        "thought": row["broadcast"]["text"],
        "failed": row["failed"],
        "seconds": row["seconds"],
        "reasoning_tokens": row.get("reasoning_tokens"),
    }


def decide_turn(
    state,
    config,
    publish=None,
    on_done=None,
    *,
    banter=False,
    correction=False,
    on_effort=None,
    native=False,
    allow_assist=True,
):
    """One seat chooses its action, replay reason and optional words together."""
    start = time.monotonic()
    seat = state["active"]
    assignment = config["models"][seat]
    model = route_key(assignment)
    view = memory.project(state, seat, assignment)
    position = Board(view)
    menu = position.menu()
    moves = list(menu.values())
    row = {
        "model": assignment,
        "response": "",
        "failed": "",
        "failure_kind": "",
        "forced": len(moves) == 1,
        "audit": {},
        "mind": [],
        "requests": [],
    }
    record_usage(row, {})
    comment = ""
    reason = ""
    chosen = None
    if row["forced"]:
        chosen = 1
    elif model == "local":
        src, dst = Position(view).best()
        chosen = next(i for i, move in enumerate(moves, 1) if move[:2] == (src, dst))
        row["response"] = str(chosen)
    else:
        try:
            command = _submit(
                row,
                position,
                menu,
                conversation=table.at_turn(state),
                native=native,
                correction=correction,
                publish=publish,
                on_effort=on_effort,
            )
            chosen = command["move"]
        except (LookupError, TypeError, AttributeError) as exc:
            _log_error("decision", state, exc)
            raise RuntimeError("军棋决策处理异常") from None
        except (ValueError, OSError) as exc:
            row["failure_kind"] = row["failure_kind"] or failure_kind(exc)
            if temporary_outage(exc):
                row.update(backoff=2, failed="模型通道暂不可用")
            else:
                row["failed"] = f"{type(exc).__name__} · 未取得合法决策"
            if not allow_assist:
                row["seconds"] = round(time.monotonic() - start, 3)
                return {seat: row}
            src, dst = Position(view).best()
        else:
            # Optional annotations never veto an accepted move.
            reason = command.get("reason", "")
            try:
                row["mind"] = memory.notes(command.get("mind"))
            except Exception as exc:
                _log_error("mind", state, exc)
            if say := command.get("say"):
                try:
                    if line := move_speech(say, state, moves[chosen - 1][1], config["models"]):
                        row["reaction"] = line
                except Exception as exc:
                    _log_error("say", state, exc)
            elif tactic := command.get("tactic"):
                try:
                    comment = public_tactic(
                        tactic, moves[chosen - 1][1], speak=dialogue(config["models"])
                    )
                except Exception as exc:
                    _log_error("tactic", state, exc)

    effort = "forced" if row["forced"] else "local" if model == "local" else "auto"
    if row["requests"]:
        effort = row["requests"][0]["effort"]
    if chosen:
        src, dst, _ = moves[chosen - 1]
        row["audit"] = {
            "chosen": chosen,
            "route": orders.binding(position.board, (src, dst)),
            "effort": effort,
            "attempts": row["requests"],
        }
    summary = comment or board_caption(src, dst, position)
    row.update(
        action=[src, dst],
        reason=reason,
        thought=row.get("thought") or reason or summary,
        broadcast={
            "seat": seat,
            "model": assignment,
            "turn": state["turn"] + 1,
            "effort": effort,
            "source": "model" if comment else "fallback" if row["failed"] else "board",
            "text": summary,
        },
        seconds=round(time.monotonic() - start, 3),
    )
    if on_done:
        on_done(seat, public_decision(row))
    return {seat: row}
