"""The active seat submits one legal move from its own masked board."""

import json
import logging
import re
import time
import traceback

from aiarena.agents import Rejected
from aiarena.models import connections, usage_audit
from aiarena.models.model_names import route_key
from aiarena.models.router_pricing import metering
from games.junqi import engine as g
from games.junqi import facts, general, memory, orders, player, room_usage, table
from games.junqi.tactics import Board, Position, home
from games.junqi.variations import Variation


def menu_for(view):
    return Board(view).menu()


def best_move(state):
    if general.enabled():
        view = general.observe(state)
        board = Board(view)
        moves = list(board.menu().values())
        return moves[general.bound(state).move(view, board.legal, moves) - 1][:2]
    return Position(memory.project(state, state["active"], "local")).best()


def settings_for(model):
    return connections.game_settings(
        *route_key(model).split("|", 1), ceiling=None, game="junqi", provider_default_reasoning=True
    )


def idle_effort(model):
    if general.enabled():
        return general.LABEL
    route = route_key(model)
    if route == "local":
        return "local"
    return effort_for(route, settings_for(route))


def transport_options(opts):
    # A busy gateway must not change an explicitly disabled reasoning mode.
    if opts.get("mode") == "off":
        return dict(opts, preserve_effort_on_busy=True)
    return opts


def agent_chat(model, opts, limit, **params):
    """Single audited send. The event owns its retries and usage receipts."""
    route = route_key(model)
    platform, name = route.split("|", 1)
    return room_usage.chat(
        platform, connections.token_for(platform, ""), name, "", limit,
        transport_options(opts), None, single_attempt=True, **params,
    )


def effort_for(model, opts=None):
    model = route_key(model)
    if model == "local":
        return "local"
    if opts is None or opts.get("provider_default_reasoning"):
        return "auto"
    provider, name = model.split("|", 1)
    return connections.reasoning_level(provider, name, opts)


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
    """A move caption contains only observable facts, never a private reason."""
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


MOVE_SECONDS = 75


def _submit(row, position, menu, *, agent, conversation, native, publish, on_effort):
    # Both the room and tournament enter here. Never extend a caller's deadline.
    outer = connections.request_deadline.get()
    deadline = time.monotonic() + MOVE_SECONDS
    token = connections.request_deadline.set(min(deadline, outer) if outer is not None else deadline)
    try:
        return _act(row, position, menu, agent, conversation, native, publish, on_effort)
    finally:
        connections.request_deadline.reset(token)


def _act(row, position, menu, agent, conversation, native, publish, on_effort):
    model = route_key(row["model"])
    platform, name = model.split("|", 1)
    seat = position.seat
    opts = settings_for(model)
    response_format = None if native else connections.agent_response_format(platform, name, opts)
    row["agent"] = True
    trace = row["requests"]
    heard = list(conversation)
    previews = set()

    def observed(tool, args):
        previews.update(player.preview_numbers(tool, args, menu))

    def refresh():
        fresh = room_usage.turn_conversation(row["model"])
        updates = [line for line in fresh if line not in heard]
        heard.extend(updates)
        return table.highlight(updates)

    def send(**params):
        if publish:
            publish(seat, "正在研判局面…" if len(trace) == 1 else "正在推演…")
        if response_format:
            params["response_format"] = response_format
            trace[-1]["response_format"] = response_format["type"]
        limit = opts["budget"]
        effort = effort_for(model, opts)
        trace[-1].update(method="native" if native else "json", effort=effort, limit=limit)
        if on_effort and (len(trace) == 1 or trace[-2]["effort"] != effort):
            on_effort(seat, effort)
        return agent_chat(model, opts, limit, **params)

    sim = Variation.start(position.view)
    try:
        command = agent.act(
            player.move_event(position, menu, conversation, agent, sim=sim),
            player.move_tools(position, menu, agent, sim=sim), send,
            instructions=player.MOVE, limits=player.MOVE_LIMITS, trace=trace, native=native, refresh=refresh,
            on_observation=observed, deadline=connections.request_deadline.get(),
            recover_length=True, retry_delay=lambda exc: 2 if temporary_outage(exc) else None,
        )
    except Rejected:
        error = trace[-1].get("error") if trace else None
        row["failure_kind"] = {"content_filter": "filtered", "length": "empty",
                               "max_tokens": "empty"}.get(error, "invalid")
        raise
    finally:
        # Rooms already meter *attempts then row. Each send owns its counters
        # exactly once, even when the final transport fails.
        attempts = row["attempts"] = []
        for index, send_info in enumerate(trace):
            entry = row
            if index < len(trace) - 1:
                entry = {
                    "model": row["model"], "response": "", "thought": "工具查询",
                    "seconds": send_info["seconds"], "requests": [send_info],
                    "failed": "未收到有效工具请求" if send_info.get("error") else "",
                }
                attempts.append(entry)
            for key in ("input", "output", "cached", "reasoning"):
                entry[key + "_tokens"] = send_info[key]
            if "billing" in send_info:
                entry["billing"] = send_info.pop("billing")
    trace[-1].update(preview_count=len(previews), chosen_previewed=command["move"] in previews)
    row["plan"] = command["plan"]
    for key in ("study", "intent", "continuation", "focus"):
        if command.get(key):
            row[key] = command[key]
    # The private patch travels only in the order. Replay has no use for it.
    row["response"] = json.dumps({k: command[k] for k in ("move", "reason")}, ensure_ascii=False)
    return command


def _timing(row, start):
    elapsed = round(time.monotonic() - start, 3)
    if row.get("agent") and row["requests"]:
        row["turn_seconds"] = elapsed
        return row["requests"][-1]["seconds"]
    return elapsed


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


def _total_reasoning(row):
    values = [r.get("reasoning_tokens") for r in (*row.get("attempts", ()), row)]
    return sum(v for v in values if v is not None) if any(v is not None for v in values) else None


def public_decision(row):
    # The raw response may contain the same private text as thought and reason.
    return {
        "thought": row["broadcast"]["text"],
        "failed": row["failed"],
        "seconds": row.get("turn_seconds", row["seconds"]),
        "reasoning_tokens": _total_reasoning(row),
    }


def decide_turn(
    state,
    config,
    publish=None,
    on_done=None,
    *,
    on_effort=None,
    native=False,
    allow_study=False,
):
    """Only the active agent may propose a move. Public speech follows settlement."""
    start = time.monotonic()
    seat = state["active"]
    assignment = config["models"][seat]
    model = route_key(assignment)
    neural = general.enabled()
    policy = general.bound(config if "decisionEngine" in config else state)
    view = general.observe(state) if neural else memory.project(state, seat, assignment)
    view["allow_study"] = allow_study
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
    reason = ""
    if row["forced"]:
        chosen = 1
    elif neural:
        row["decision_model"] = policy.model
        try:
            chosen = policy.move(view, position.legal, moves)
        except Exception as exc:
            _log_error("general", state, exc)
            row.update(failure_kind="policy", failed=f"{policy.label} 暂不可用", seconds=_timing(row, start))
            return {seat: row}
        row["response"] = str(chosen)
    elif model == "local":
        src, dst = Position(view).best()
        chosen = next(i for i, move in enumerate(moves, 1) if move[:2] == (src, dst))
        row["response"] = str(chosen)
    else:
        try:
            history = table.timeline(state)
            agent = player.snapshot(state, seat, config["models"], planning=True, history=history)
            command = _submit(
                row, position, menu, agent=agent,
                conversation=table.at_turn(state, agent.history),
                native=native,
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
            row["seconds"] = _timing(row, start)
            return {seat: row}
        else:
            # Optional annotations never veto an accepted move.
            reason = command["reason"]
            try:
                row["mind"] = memory.notes(command.get("mind"))
            except Exception as exc:
                _log_error("mind", state, exc)

    effort = "forced" if row["forced"] else "local" if model == "local" else "auto"
    if neural and not row["forced"]:
        effort = policy.label
    if row["requests"]:
        effort = row["requests"][0]["effort"]
    src, dst, _ = moves[chosen - 1]
    if row.get("agent"):
        row["piece"] = facts.own_piece(position, src)
    row["audit"] = {
        "chosen": chosen,
        "route": orders.binding(position.board, (src, dst)),
        "effort": effort,
        "attempts": row["requests"],
    }
    summary = board_caption(src, dst, position)
    if neural and not row["forced"]:
        reason = f"{policy.label} · {summary}"
    row.update(
        action=[src, dst],
        reason=reason,
        thought=reason or summary,
        broadcast={
            "seat": seat,
            "model": assignment,
            "turn": state["turn"] + 1,
            "effort": effort,
            "source": "board",
            "text": summary,
        },
        seconds=_timing(row, start),
    )
    if on_done:
        on_done(seat, public_decision(row))
    return {seat: row}
