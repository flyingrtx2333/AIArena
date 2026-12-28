"""Run model requests, validate player actions and manage bounded retries."""

import copy
import json
import random
import re
import time

from aiarena.models.model_names import route_key
from aiarena.models import connections
from aiarena.models import prompt_guard
from aiarena.models.router_pricing import metering
from games.mafia import debrief, dialogue, engine, identity, knowledge, player, protocol, recovery, traces
from games.mafia.engine import alive_seats, can_heal, eligible_seats, seer_targets, vote_targets, voters


def _seat_label(value):
    return re.sub(r"^([A-L])\s*号$", r"\1", str(value or "").strip().upper())


def _validate(state, seat, phase, parsed, extra=None):
    if not isinstance(parsed, dict):
        return None
    p = state["players"][seat]
    alive = alive_seats(state)
    others = [s for s in alive if s != seat]
    extra = extra or {}
    t = _seat_label(parsed.get("target"))

    if phase == "signup":
        return {"run": parsed["run"]} if isinstance(parsed.get("run"),bool) else None
    if phase == "badge":
        return {"target": ""} if t == "PASS" else {"target":t} if t in eligible_seats(state) else None
    if phase == "night":
        if p["role"] == "wolf":
            if t == "PASS":
                return {"target": "pass", "note": str(parsed.get("note") or "").strip()[:60]}
            if t in engine.wolf_targets(state):
                return {"target": t, "note": str(parsed.get("note") or "").strip()[:60]}
            return None
        if p["role"] == "seer":
            if t in seer_targets(state, seat):
                return {"target": t, "note": str(parsed.get("note") or "").strip()[:60]}
            return None
        if p["role"] == "witch":
            act = str(parsed.get("action") or "").strip().lower()
            if act not in ("save", "poison", "pass"):
                return None
            pot = state.get("witch_potions", {})
            if act == "save" and not can_heal(state, seat, extra.get("wolf_target")):
                act = "pass"
            if act == "poison" and not (pot.get("poison") and t in others):
                act = "pass"
            if act != "poison":
                t = extra["wolf_target"] if act == "save" else ""
            return {"action": act, "target": t, "note": str(parsed.get("note") or "").strip()[:60]}
    if phase == "day_vote":
        if seat not in voters(state):
            return None
        if t in ("ABSTAIN", "弃票"):
            t = "abstain"
        elif t not in vote_targets(state,seat):
            return None
        return {"target": t}
    if phase == "hunter_shot":
        if t == "PASS":
            return {"target": "", "note": str(parsed.get("note") or "").strip()[:60]}
        if t in others:
            return {"target": t, "note": str(parsed.get("note") or "").strip()[:60]}
        return None
    return None


def _tokens(usage):
    return {
        **metering(usage),
        "input": usage.get("prompt_tokens"), "output": usage.get("completion_tokens"),
        "reasoning": (usage.get("completion_tokens_details") or {}).get("reasoning_tokens"),
        "cached": (usage.get("prompt_tokens_details") or {}).get("cached_tokens", usage.get("prompt_cache_hit_tokens")),
    }


def _truncated(finish, usage, limit):
    if finish in ("length", "max_tokens"):
        return True
    counts = _tokens(usage)
    return (finish in (None, "unknown", "stop") and isinstance(counts["output"], int)
            and counts["output"] >= limit and counts["reasoning"] == counts["output"])


def _failure_kind(exc):
    # Never forward the upstream message to a player. It may name an actor.
    if isinstance(exc, connections.EmptyReply):
        return "empty"
    if isinstance(exc, connections.PlatformError):
        if exc.status == 400 and "reasoning" in str(exc).lower():
            return "reasoning"
        return {400: "parameters", 401: "access", 403: "access", 402: "credits",
                404: "unavailable", 429: "rate", 502: "upstream", 503: "upstream",
                504: "timeout"}.get(exc.status, "service")
    return "timeout" if isinstance(exc, TimeoutError) else "service"


def _compact_action(phase):
    fields = {
        "debrief": "只填 speech，用一句话答复。",
        "farewell": "只填speech遗言或pass为true。",
        "direction": "只填direction为cw或ccw。",
        "listen": "只填布尔值 request。",
        "day_speech": "只填 speech 一句不超过45字的公开发言，或 pass 为 true。",
        "whisper": "只填 speech 一句狼队密语，或 pass 为 true。",
        "signup": "只填布尔值 run。",
        "night": "狼或预言家只填 target，女巫只填 action，毒人时加 target。",
    }
    return ("上一条未能完整接收。保留原有记忆，本次省略 mind、表情和理由。"
            "只输出一个极短的 JSON 对象。" + fields.get(phase, "只填合法的 target。"))


def _prefer_direct(state, seat, model_key, phase, effort):
    """Choose the automatic reasoning mode without changing any game decisions."""
    assignment = model_key
    model_key = route_key(assignment)
    if dialogue.enabled(state, "light"):
        if phase == "listen" and model_key.startswith("flyingrtx|workbuddy_4080:"):
            return True
        # This route used 965/1024 tokens before starting its public action.
        if model_key == "flyingrtx|workbuddy_4080:minimax-m3.1-flash":
            return True
        # Low effort exhausted 2048 tokens on public turns and wolf chat.
        # This preference never overrides an explicit user setting.
        if (state.get("dialogue_version", 1) >= 5
                and model_key == "flyingrtx|workbuddy_4080:deepseek-v4.1-flash"):
            return True
    if effort in ("high", "xhigh", "max"):
        return True
    # Even low effort can exhaust the clock or the entire response budget
    # before a JSON action. This preference applies only in automatic mode.
    if (model_key.startswith("flyingrtx|volcengine_ark:doubao-seed-2-2-turbo-")
            or model_key == "flyingrtx|workbuddy_4080:hy4.1-flash"):
        return True
    # These simultaneous actions are keyed by seat. Only the specific
    # timed-out action is retried directly, never a later turn or teammate.
    if phase in ("day_vote", "whisper", "night") and model_key.startswith("flyingrtx|workbuddy_4080:"):
        ticket = recovery.record(state, seat, (seat, phase, {}), assignment)
        return ticket.get("cause") in ("timeout", "limit")
    if phase != "listen":
        return False
    # Give the short reaction window to the response itself. Unknown routes
    # keep provider defaults until a previous request has shown a timing issue.
    if effort in ("minimal", "low", "medium"):
        return True
    return state.get("_agency", {}).get("direct_listeners", {}).get(seat) == assignment


def _call_model(state, seat, model_key, phase, models, on_stream=None, extra=None,
                can_retry=None):
    t0 = time.monotonic()
    usage = None
    if phase != "debrief":
        engine.require_dark(state)
        # The hunter task contains a full settlement snapshot. It is never
        # an input to a strategy. Only a witch with a heal sees the victim.
        victim = (extra or {}).get("wolf_target")
        extra = {k: v for k, v in (extra or {}).items()
                 if k in ("catchup", "floor", "round", "captain", "skills_only")}
        if (phase == "night" and state["players"][seat]["role"] == "witch"
                and state["witch_potions"]["heal"]):
            extra["wolf_target"] = victim
    actual = route_key(model_key) if isinstance(model_key, str) else ""
    provider, _, model_id = actual.partition("|")
    if not provider or not model_id:
        raise ValueError(f"{seat} 席未配置可用大模型")

    if "_cast" not in state:
        state = dict(state, _cast=identity.cast(state["seats"], {seat: model_key, **models}))
    if phase != "debrief" and "_agency" not in state:
        # Direct adapter calls use the same privacy boundary as a room.
        state = dict(state, _agency={"minds": {}, "history": {}})
    single_shot = dialogue.optional_listener(state, seat, phase)
    extra = extra or {}
    if phase == "day_speech" and "floor" not in extra:
        extra = dict(extra, floor="base")
    structured = phase != "debrief" and dialogue.optimized(state)
    use_tools = structured and provider in ("openai", "gemini", "openrouter", "flyingrtx")
    # Even the start/end signal names the acting seat. Only the public floor
    # can reveal it. Sealed ballots and private notes must never stream.
    if phase != "day_speech":
        on_stream = None

    failed = ""
    failure_kind = ""
    attempts = []
    direct_retry = False
    system = ""
    diagnostics = {}
    if on_stream:
        on_stream(seat, "")
    try:
        if phase == "debrief":
            # The provider validates budget as a preset. The shorter per-call
            # token limit is independent, including when a route needs reasoning.
            opts = dict(connections.settings(provider, model_id), mode="off")
            cap = min(opts["budget"], 4096)
            opts["budget"] = min(cap, 1024)
            direct = connections.reasoning_level(provider, model_id, opts) == "off"
            limit = min(cap, 384) if direct else opts["budget"]
        else:
            opts = connections.settings(provider, model_id)
            cap = opts["budget"]
            effort = connections.reasoning_level(provider, model_id, opts)
            # Luna rejects a forced function alongside low effort. Respect a
            # manual reasoning setting by using the JSON path in that case.
            luna = use_tools and actual == "openai|gpt-6-luna"
            if opts["mode"] == "auto" and (luna or _prefer_direct(state, seat, model_key, phase, effort)):
                fast = dict(opts, mode="off")
                if connections.reasoning_level(provider, model_id, fast) == "off":
                    opts, effort = fast, "off"
            if luna and effort != "off":
                use_tools = False
            # Reasoning and JSON consume the same budget. Some providers force high effort.
            ceiling = {"off": player.LIMITS.get(phase, 512), "auto": 1024,
                       "minimal": 1024, "low": 2048}.get(effort, cap)
            # Even routes accepting "none" can bill hundreds of reasoning
            # tokens before returning a decision. Respect the configured cap.
            if structured:
                observed = state["_agency"].get("output_floor", {}).get(seat, {})
                ceiling = max(ceiling, observed.get(model_key, 0))
                if phase in ("whisper", "night"):
                    ceiling = max(ceiling, 1024)
                if phase == "farewell":
                    ceiling = max(ceiling, 2048)
            limit = cap if opts["mode"] == "on" else min(cap, ceiling)
            opts = dict(opts, budget=limit)
            if use_tools:
                opts["preserve_effort_on_busy"] = True
        token = connections.token_for(provider, "")
        if phase == "debrief":
            system = debrief.SYSTEM
            prompt = debrief.prompt(state, seat, extra["thread"])
        else:
            view = engine.agent_view(state, seat, phase=phase)
            if state["phase"] == "day_speech":
                from games.mafia import forum
                view["_agency"]["floor"] = {"base": list(forum.floor(state)["base"])}
            system, prompt = player.system(view, seat, phase), player.prompt(view, seat, phase, extra, models)
        messages = [{"role": "system", "content": system}, {"role": "user", "content": prompt}]
        # A player may quote the public rulebook verbatim. Keep checking the
        # entire private instruction and all meta-instructions as before.
        guarded = (system.removeprefix(knowledge.public_rules(view) + "\n")
                   if structured and knowledge.enabled(view) else system)
        function = protocol.action(view, seat, phase, extra) if structured else None
        if structured and phase in ("day_speech", "farewell", "whisper"):
            prior = recovery.record(state, seat, (seat, phase, extra), model_key)
            if prior.get("speech_issue"):
                function = protocol.action(view, seat, phase, extra, compact=True)
                messages.append({"role": "user", "content": protocol.correction(function, prior["speech_issue"])})
        # Constrain the envelope, never the player's choice or notebook.
        json_reply = provider in ("openai", "gemini", "openrouter", "flyingrtx")
        for attempt in range(2):
            empty = False
            transient = False
            diagnostics = (dict(protocol="tool" if use_tools else "json", limit=limit,
                                effort=connections.reasoning_level(provider, model_id, opts))
                           if structured else {})
            try:
                delivery = {"response_format": {"type": "json_object"} if json_reply else None}
                transcript = messages
                if structured:
                    fallback = protocol.json_messages(messages, function)
                    if not use_tools:
                        transcript = fallback
                if use_tools:
                    delivery = dict(tools=[{"type": "function", "function": function}],
                                    tool_choice={"type": "function", "function": {"name": function["name"]}},
                                    tool_fallback=fallback)
                with traces.attempt(state, seat, phase, provider, token, attempt + 1):
                    text, usage = connections.chat(
                        provider, token, model_id, "", limit, opts,
                        publish=None, messages=transcript, **delivery,
                    )
                finish = usage.get("_finish")
                if structured:
                    parsed, wire, issue = protocol.submission(text, usage, function)
                    diagnostics["protocol"] = wire
                else:
                    parsed = player.decode(text)
                # Validate the complete free-text fields before clipping or
                # storing them; never surface or retry suspected prompt leakage.
                if not prompt_guard.output_safe(text, guarded) or not prompt_guard.output_safe(parsed, guarded):
                    failed, failure_kind = "安全校验拦截异常模型输出", "invalid"
                    if structured:
                        diagnostics["issue"] = "guard"
                    break
                result = player.validate(state, seat, phase, parsed, extra, _validate)
                if (structured or phase == "debrief") and _truncated(finish, usage, limit):
                    result = None
                if result is not None:
                    break
                if structured:
                    diagnostics["issue"] = issue or protocol.issue(function, parsed)
            except connections.EmptyReply as exc:
                usage, finish = exc.usage, exc.finish
                empty = True
                if not _truncated(finish, usage, limit) and (single_shot or finish not in ("stop", "unknown")):
                    raise
            except (OSError, connections.PlatformError) as exc:
                busy = use_tools and getattr(exc, "status", None) == 503 and provider == "flyingrtx"
                if single_shot or attempt or not (busy or connections.retryable(exc)):
                    raise
                transient = True
                kind, reason = _failure_kind(exc), "临时连接异常"
                usage = getattr(exc, "usage", None) or {}
            # Truncation and malformed answers share a single extra attempt.
            # Keep the original seat, private view, explicit preferences and ticket.
            if transient:
                retry = True
            elif _truncated(finish, usage, limit):
                reason, kind = "输出上限不足，未取得完整行动", "limit"
                retry = True
            else:
                reason, kind = ("回复为空", "empty") if empty else ("格式无效", "invalid")
                retry = finish in (None, "stop", "unknown") or (structured and finish == "tool_calls")
            if structured and kind != "invalid":
                diagnostics["issue"] = kind
            deadline = connections.request_deadline.get()
            if phase != "debrief" and transient and (not can_retry or can_retry()):
                time.sleep(.8 if kind == "rate" else .25)
            if phase == "debrief" and (kind != "limit" or cap <= limit):
                retry = False
            if (single_shot or attempt or not retry or (deadline is not None and time.monotonic() >= deadline)
                    or (can_retry and not can_retry())):
                failed, failure_kind = reason, kind
                break
            if kind == "limit":
                limit, opts = cap, dict(opts, budget=cap)
                # Automatic reasoning can consume the entire reply even at the higher limit.
                if opts["mode"] == "auto":
                    fast = dict(opts, mode="off")
                    if connections.reasoning_level(provider, model_id, fast) == "off":
                        opts = fast
                        direct_retry = True
            if structured and not transient:
                # Diagnose only the rejected field. Do not replay a draft as
                # an assistant message, even if it looked like valid JSON.
                instruction = protocol.correction(function, diagnostics.get("issue", "fields"))
                function = protocol.action(view, seat, phase, extra, compact=True)
                # A gateway may accept tool_choice but answer in plain text.
                # On an invalid text reply use its JSON mode for this repair
                # only. Keep native calls for future actions and field errors
                # inside an actual tool call.
                if use_tools and diagnostics["protocol"] in ("json", "fallback"):
                    use_tools = False
                messages = [*messages, {"role": "user", "content": instruction + "重新提交一次，只填行动，省略笔记和表情。"}]
            elif not transient:
                # Do not echo a malformed reply, which may contain private notes.
                user = messages[-1]
                instruction = _compact_action(phase)
                if dialogue.conversation(state, phase):
                    instruction = (f"重交一个完整JSON，speech必须是{player.SPEECH_LIMIT}字以内的字符串。"
                                   "只说最要紧的那件事，省略笔记、表情。不发言可用pass=true。")
                elif state.get("dialogue_version", 1) >= 2 and phase in ("listen", "day_speech"):
                    instruction = "只交一个完整JSON对象，保留合法行动，省略笔记与表情。"
                    if phase == "listen" and (choices := dialogue.skills(state, seat)):
                        instruction += "顶层必填布尔字段 " + "、".join(choices)
                messages = [messages[0], dict(user, content=user["content"] + "\n" + instruction)]
            now = time.monotonic()
            attempts.append(dict(seat=seat, model=model_key, phase=phase, thought="", response="",
                                 failed=reason + "，已重试", seconds=round(now - t0, 3), usage=_tokens(usage),
                                 **diagnostics))
            t0, usage = now, None
            if on_stream:
                on_stream(seat, "")
    except (ValueError, OSError, connections.EmptyReply, connections.PlatformError) as exc:
        usage = getattr(exc, "usage", None) or usage
        failure_kind = _failure_kind(exc)
        failed = recovery.failure_label(failure_kind)
    finally:
        if on_stream:
            on_stream(seat, None)
    if failed:
        if structured:
            diagnostics.setdefault("issue", failure_kind)
        result = {}
    elif direct_retry:
        result["_direct_listener"] = model_key
    usage = usage or {}
    response = {k: v for k, v in result.items() if k != "vote" and not k.startswith("_") and k != "request"}
    if not failed:
        response["phase"] = phase
    return result, {
        **diagnostics,
        "seat": seat, "model": model_key, "phase": phase,
        "thought": "",
        "response": json.dumps(response, ensure_ascii=False),
        "failed": failed, "seconds": round(time.monotonic() - t0, 3),
        "usage": _tokens(usage),
        **({"attempts": attempts} if attempts else {}),
        **({"failure_kind": failure_kind} if failure_kind else {}),
    }


def _hunter_view(state, hunter, *, ballots=None, actions=None):
    """The dying hunter acts after simultaneous casualties, before victory is checked."""
    if ballots is None:
        view, _ = engine.prepare_night(state, actions)
        view["phase"] = "dawn"
        return view
    view = copy.deepcopy(state)
    view["pk"] = []
    view["players"][hunter].update(alive=False, death_day=state["day"],
                                   death_cause="放逐")
    for voter, target in ballots.items():
        view["log"].append({"day": state["day"], "type": "vote", "turn": state["turn"] + 1,
                            "text": "选择弃票" if target == "abstain" else f"投给 {target} 号",
                            "seat": voter, "target": "" if target == "abstain" else target})
    return view


def wolf_order(state):
    wolves = alive_seats(state, team="wolf")
    if len(wolves) > 2:
        offset = (state["day"] - 1) % len(wolves)
        wolves = wolves[offset:] + wolves[:offset]
    elif state["day"] % 2 == 0:
        wolves.reverse()
    return wolves


def speech_order(state):
    alive = alive_seats(state)
    if not alive:
        return []
    if state.get("remaining_speakers"):
        return list(state["remaining_speakers"])
    if special := state.get("pk") or state.get("election"):
        if engine.modern(state):
            rng = random.Random(f"campaign:{state['seed']}:{state['day']}:{bool(state.get('pk'))}")
            participants = special if state.get("pk") else state.get("registered", special)
            order = [s for s in state["seats"] if s in participants]
            if rng.randrange(2):
                order.reverse()
            offset = rng.randrange(len(order))
            return [s for s in order[offset:] + order[:offset] if s in special]
        return list(special)
    seats = state["seats"]
    rng = random.Random(f"floor:{state['seed']}:{state['day']}")
    anchor = state.get("sheriff") or state.get("start_at") or rng.choice(alive)
    direction = state.get("direction") if state.get("sheriff") else rng.choice(("cw", "ccw"))
    step = -1 if direction == "ccw" else 1
    order = [seats[(seats.index(anchor) + i * step) % len(seats)] for i in range(1, len(seats) + 1)]
    return [s for s in order if s in alive]
