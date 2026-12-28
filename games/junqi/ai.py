"""Decisions use exactly the information visible at the active seat."""

import json
import logging
import os
import re
import time
import traceback

from aiarena.models import connections
from aiarena.models.model_names import route_key
from aiarena.models.router_pricing import metering
from games.junqi import (
    analysis,
    facts,
    memory,
    orders,
    protocol,
    recall,
    room_usage,
    table,
    thinking,
    tools,
)
from games.junqi import engine as g
from games.junqi.banter import (
    conversation,
    numbered_square,
    public_quip,  # noqa: F401 - public API for existing room and replay clients
    sample_line,
)
from games.junqi.briefing import briefing as prompts
from games.junqi.dialogue import dialogue
from games.junqi.tactics import Board, Position, distance, home


def menu_for(view):
    return Position(view).menu()


def best_move(state):
    return Position(memory.project(state, state["active"], "local")).best()


def quip_cue(view, speak, moment=None):
    moment = moment or conversation(view, speak)
    return moment.cue(view) if moment else ""


def settings_for(model, *, correction=False):
    return thinking.choose(route_key(model), "repair" if correction else "deployment")


def factual_play():
    return os.getenv("JUNQI_BARE", "1") != "0"


def idle_effort(model, *, deploying=False, retrying=False):
    """Show normal move settings between turns. The live stream supplies the actual level."""
    model = route_key(model)
    if model == "local":
        return "local"
    if deploying or retrying:
        opts = settings_for(model, correction=retrying)
    else:
        opts = (thinking.play if factual_play() else thinking.choose)(model, "quiet")
    return effort_for(model, opts)


def transport_options(model, opts):
    if (
        opts["mode"] == "off"
        and model.startswith("flyingrtx|workbuddy_")
        and thinking.family(model).startswith(("deepseek-v4", "hy4.1"))
    ):
        return dict(opts, preserve_effort_on_busy=True)
    return opts


def effort_for(model, opts=None):
    model = route_key(model)
    if model == "local":
        return "local"
    provider, name = model.split("|", 1)
    opts = opts or settings_for(model)
    return connections.reasoning_level(provider, name, opts)


def critical(pos):
    """A real race needs thought even if the first candidate looks quiet."""
    if pos.view.get("facts"):
        return facts.critical(pos)
    if (
        analysis.no_interception(pos)
        and not pos.ally_intruders
        and not pos.ally_gates
        and not any(b in pos.enemy or b in pos.gates for _, b in pos.scores)
    ):
        # The flag cannot move and there is no capture of any kind. Explicit
        # requests to deepen and manual provider settings still take precedence.
        return False
    if (at := analysis.sealed_target(pos)) is not None:
        # Going into either HQ would strand their last man. Reserve deep
        # effort for a real interception, not every distant flag approach.
        return any(b == at for _, b in pos.scores)
    return bool(
        pos.intruders
        or pos.ally_intercepts
        or pos.retake
        or pos.direct_raiders
        or pos.blocked_pairs
        or any(analysis.staged_entries(pos))
        or analysis.urgent_gate(pos)
        or any(
            b in pos.targets
            or analysis.flag_window(pos, a, b)
            or (
                pos.enemy.get(b) == ("地雷",)
                and pos.board[a][1:] in ("工兵", "司令", "军长", "师长")
            )
            for a, b in pos.scores
        )
    )


def committed_risk(pos, a, b):
    # Most long railway menus contain some terrible moves. Charge for
    # deliberation on an actual commitment, not every hypothetical blunder.
    return bool(
        b in pos.gates
        or (a, b) in pos.opens_rail
        or (pos.board[a][1:] == "司令" and pos.counters[a, b])
        or ("地雷" in pos.enemy.get(b, ()) and pos.board[a][1:] != "工兵")
        or (
            b in pos.enemy
            and pos.board[a][1:] in ("司令", "军长")
            and all(g.duel(pos.board[a][1:], r) <= 0 for r in pos.enemy[b])
        )
    )


def phase_for(pos, correction=False):
    if correction:
        return "repair"
    if critical(pos):
        return "race"
    if any(
        b in pos.enemy and b not in g.HQ and "地雷" not in pos.enemy[b]
        for paths in pos.legal.values()
        for b in paths
    ):
        return "contact"
    return "quiet"


def turn_settings(model, pos, correction):
    choose = thinking.play if pos.view.get("facts") else thinking.choose
    return choose(route_key(model), phase_for(pos, correction))


def public_tactic(comment, dst):
    if not comment or len(comment) > 40:
        return ""
    if any(rank in comment for rank in (*g.RANKS, "炸弹", "地雷")):
        return ""
    if re.search(r"坐标|编号|旗位|旗在|雷在|\d", comment) or numbered_square(comment):
        return ""
    if dst not in g.CAMPS and re.search(r"入行?营|占领?行营|进驻行营", comment):
        return ""
    return comment


def describe_move(src, dst, note, position, speak):
    """A short board description for local moves, never a fabricated model quote."""
    target = position.board[dst]
    move = src, dst
    if not target:
        if move in position.guards or dst in position.watch:
            return "留在后方接应，要是有人沿铁路偷家，还能拦一手。"
        if dst in position.gates:
            if move in position.backup:
                return "先抢到大本营门前，后面还有一枚能跟上来。"
            return "已经贴到大本营了。只要守住这个口，下步就能攻进去。"
        if move in position.routes:
            arm = g.NAMES[home(position.routes[move])]
            return (
                f"先在行营落脚，下一步就能压到{arm}军大本营前。"
                if dst in g.CAMPS
                else f"这条线通到{arm}军大本营门口，趁路还没被堵上先抢位。"
            )
        if dst >= 120:
            return "抢占中央铁路的交叉点，缩短向两翼调兵的距离。"
        owner = home(dst)
        side = g.NAMES[owner]
        if dst in g.HQ:
            return f"进入{side}方大本营。落子后不能再移动。"
        if dst in g.CAMPS:
            if src in position.danger:
                return "刚才那格有人盯着，先钻进行营躲一手。"
            if owner not in position.friends:
                return f"借{side}军的行营站稳脚跟，等机会再往里走。"
            return "先进入行营避战，留着这枚棋子接应。"
        if src in g.CAMPS and g.RAIL[dst]:
            if owner == position.seat:
                return "从自家行营出来，守着铁路，方便往两头调兵。"
            if owner not in position.friends:
                return f"离开行营抢占{side}军的铁路，得提防对手反扑。"
            return f"从行营出来，重新接上{side}军这条铁路。"
        if owner == position.seat:
            if home(src) != owner:
                return "先撤回本阵，补上防线的空当。"
            if g.RAIL[dst] and dst % 30 < 5:
                return "沿自家前线换个路口，看看哪边先露出空当。"
            return "在本阵调一下位置，给后面的棋子腾路。"
        if owner in position.friends:
            return f"调到{side}军阵地，和队友互相接应。"
        if distance(src, dst) > 2:
            return f"沿铁路直奔{side}军阵地，抢在对手封路前推进。"
        return f"在{side}军阵地挪一步，找通往大本营的缺口。"

    enemy = speak(target[0])
    if note == "争夺军旗":
        if target[1:] == "旗":
            return f"{enemy}已经亮旗，直接进攻军旗就能让对方出局。"
        return f"攻入{enemy}的大本营。若这座营里是军旗，就能直接淘汰对手。"
    if note == "回防军旗":
        return f"{enemy}已经逼近后方，先拦住这枚棋子，保护大本营。"
    if note == "救援队友":
        return f"{enemy}正在威胁队友的军旗，赶紧拦截。"
    if note == "接力抢回旗口":
        return f"{enemy}刚反吃的子能动，肯定不是雷。趁现在抢回大本营门口。"
    if move in position.backup and position.board[src][1:] != "炸弹":
        return f"先碰一下{enemy}的后排，就算被反吃，后面还有子能接上。"
    if note == "大子冒险探雷":
        return f"尝试打通{enemy}的后排，这枚暗子没动过，可能有雷。"
    if note == "截击强子":
        return f"{enemy}的这枚棋子刚赢过交锋。争取兑掉它，阻止它继续推进。"
    if note in ("工兵排雷", "突破后防"):
        return f"试着打开{enemy}后排的缺口。这两排能布雷，贸然冲锋有风险。"
    if dst >= 120:
        return f"抢攻{enemy}占据的中央路口，避免它沿铁路转向另一侧。"
    if src // 30 == dst // 30 == g.SEATS.index(position.seat):
        return f"迎击闯入本阵的{enemy}，先阻止它向后排渗透。"
    if distance(src, dst) > 2:
        return f"沿铁路突袭{enemy}，试探这枚暗子的实力。若失手，原来的路口会空出来。"
    return f"试探{enemy}的暗子。若对手守住这个位置，下次交锋就要格外小心。"


def cached_tokens(usage):
    details = usage.get("prompt_tokens_details") or {}
    for n in (
        details.get("cached_tokens"),
        usage.get("prompt_cache_hit_tokens"),
        usage.get("cached_tokens"),
    ):
        if type(n) is int and n >= 0:
            return n
    return None


def record_usage(row, usage):
    row.update(
        **metering(usage),
        input_tokens=usage.get("prompt_tokens"),
        output_tokens=usage.get("completion_tokens"),
        reasoning_tokens=(usage.get("completion_tokens_details") or {}).get(
            "reasoning_tokens"
        ),
        cached_tokens=cached_tokens(usage),
    )


def accumulate(row, usage):
    fields = {}
    record_usage(fields, usage)
    if bill := fields.pop("billing", None):
        total = row.setdefault("billing", {})
        for key, value in bill.items():
            total[key] = total.get(key, 0) + value
    for key, value in fields.items():
        if value is not None:
            row[key] = (row.get(key) or 0) + value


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


def consult(position, menu, command, row, *, deep=False):
    """Answer a batch and flag any immediate oversight in the same follow-up."""
    questions = command.get("ask")
    if isinstance(questions, list) and "深算" in questions[:3]:
        deep = True
    replies = tools.query(position, menu, questions, deep=deep) if questions else []
    if questions and not replies:
        raise ValueError("无效查询")
    move = command.get("move")
    review = None
    if type(move) is int and 1 <= move <= len(menu):
        if position.view.get("advisor"):
            review = tools.risk_check(position, menu, list(menu)[move - 1])
        row["draft"] = move
        src, dst, _ = list(menu.values())[move - 1]
        # A theoretical counterattack is already visible in the menu. Only
        # reconsider when the referee found a specific risk with this choice.
        if review and committed_risk(position, src, dst):
            row["deepen"] = True
        if (
            position.view.get("preplay")
            and position.view.get("coded")
            and dst in position.enemy
            and dst not in position.targets
            and orders.clean(command.get("speech"), 64)
            and not command.get("when")
            and not command.get("react")
        ):
            # Seed sometimes writes a pre-move narration instead of a combat
            # take. Use the existing single consultation, never a third call.
            other = position.view["names"][position.board[dst][0]]
            review = {
                **(review or {"暂选": [move]}),
                "演出核对": (
                    f"暂选正在碰{other}的暗子。结算才会播，不要预告走法。"
                    "若保留该手，对下列战果分别设想自己的真实反应。"
                    "把它们放进react数组，每项写on、speech、expression、intensity。"
                    "主句可空，允许沉默。若改选，按新走法作答。"
                ),
                "可用战果": table.outcomes(position, src, dst),
            }
        if (
            position.view.get("preplay")
            and dst in position.targets
            and dst not in position.confirmed
            and "speech" in command
            and not all(isinstance(command.get(k), dict) for k in ("hit", "miss"))
        ):
            review = {
                **(review or {"暂选": [move]}),
                "核对": "试暗旗后不能撤出。保留选择时分别用hit和miss写夺旗、扑空的表情与反应。",
            }
        if not orders.matches(command, position.view["routes"][move - 1]):
            review = {
                **(review or {"暂选": [move]}),
                "核对": "编号与棋子或起终点不一致，重新选择并核实route。",
                "该编号实际走法": position.view["routes"][move - 1],
            }
            routes = position.view["routes"]
            if position.view.get("coded") and command.get("route") in routes:
                # Both halves may identify a legal action. Ask the author to
                # resolve the conflict explicitly, never choose on their behalf.
                other = routes.index(command["route"]) + 1
                review["冲突的两种合法行动，按意图核实并成对填写"] = {
                    f"M{n}": routes[n - 1] for n in (move, other)
                }
    if not replies and not review:
        return None
    row["tools"] = [q.split()[0] for q, answer in replies if answer != "参数无效"]
    row["evidence"] = [[q, answer] for q, answer in replies if answer != "参数无效"]
    if review:
        row["review"] = (
            review.get("核对")
            or review.get("风险")
            or ("战果反应" if "演出核对" in review else "攻防比较")
        )
        row["tools"].append("复核")
    proposal = None
    if (
        (position.view.get("by_piece") or position.view.get("atlas"))
        and row.get("draft")
        and orders.matches(command, position.view["routes"][move - 1])
    ):
        # The second request has no conversation state at the provider.
        # Retain the tactical choice, never pass private drafts to other seats.
        proposal = {
            "move": move,
            "plan": orders.private_text(command.get("plan"), 180),
        }
        if position.view.get("by_piece"):
            proposal["route"] = position.view["routes"][move - 1]
    if position.view.get("route_only") and row.get("draft"):
        proposal = {"route": position.view["routes"][move - 1]}
    return replies, review, proposal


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


def decide_turn(
    state,
    config,
    publish=None,
    on_done=None,
    *,
    banter=False,
    correction=False,
    on_effort=None,
    native=True,
    repair=None,
):
    start = time.monotonic()
    seat = state["active"]
    assignment = config["models"][seat]
    model = route_key(assignment)
    speak = dialogue(config["models"])
    view = memory.project(state, seat, assignment)
    if config.get("interactive"):
        view["coordination"] = recall.coordination(state, seat, for_move=True)
    clock = config.get("interactive") and model.startswith("flyingrtx|workbuddy_")
    view["live_clock"] = bool(
        clock
        and thinking.family(model).startswith(("minimax-m3.1-flash", "glm-5.3-flash"))
    )
    view["names"] = {s: speak(s) for s in g.SEATS}
    view["voice"] = table.voice(assignment)
    platform = model.partition("|")[0]
    view["schema"] = platform in ("openai", "gemini") or connections.is_lan(platform)
    view["coded"] = model.startswith("openrouter|bytedance-seed/seed-2.0-mini")
    view["atlas"] = native and not banter and model != "local"
    view["facts"] = view["atlas"] and factual_play()
    position = Board(view) if view["facts"] else Position(view)
    menu = position.menu()
    view["advisor"] = not view["facts"] and model != "local" and len(menu) > 1
    native = (
        view["atlas"]
        and not correction
        and not view["json_only"]
        and protocol.enabled(model)
    )
    if view["atlas"]:
        view["coded"] = False
    view["routes"] = [orders.binding(position.board, m) for m in menu.values()]
    view["route_only"] = platform == "gemini" and not correction and not view["atlas"]
    src, dst, note = next(iter(menu.values()))
    row = {"model": assignment, "response": "", "failed": "", "forced": len(menu) == 1}
    usage = {}
    reaction = {}
    comment = ""
    quip = ""
    moment = (
        conversation(view, speak, position)
        if model == "local" and banter and not correction
        else None
    )
    effort = "local" if model == "local" else "auto"
    if model != "local" and not row["forced"]:
        platform, name = model.split("|", 1)
        record_usage(row, {})
        try:
            phase = phase_for(position, correction)
            choose = thinking.live if view["live_clock"] else thinking.choose
            if view["facts"]:
                choose = thinking.play
            opts = choose(model, phase)
            if model == "openai|gpt-6-luna" and opts["mode"] != "off":
                # Luna's reasoning Chat Completions reject function tools.
                # Keep the requested reasoning and use the constrained menu.
                native = False
            effort = effort_for(model, opts)
            view["by_piece"] = model.startswith(
                "flyingrtx|workbuddy_"
            ) and thinking.family(model).startswith(("deepseek-v4", "hy4.1"))
            if on_effort:
                on_effort(seat, effort)
            budget = opts["budget"]
            context = table.context(view) if banter and not correction else None
            view["preplay"] = bool(context)
            probes = {
                b
                for _, b, _ in menu.values()
                if b in position.targets and b not in position.confirmed
            }
            messages = prompts(
                view,
                menu,
                speak,
                context[0] if context else "",
                correction=correction,
                position=position,
                grouped=True,
            )
            token = connections.token_for(platform, "")
            attempts = row["requests"] = []
            if repair and not correction:
                notice = {
                    "来源": "对局程序·上次未落子",
                    "原因": repair["reason"],
                    "重交": f"自主选择1至{len(menu)}的整数编号，保留plan、mind和tactic，勿再查询。",
                }
                if repair.get("evidence"):
                    notice["上次核对结果"] = repair["evidence"]
                messages.append(
                    {"role": "user", "content": json.dumps(notice, ensure_ascii=False)}
                )
                if repair.get("json"):
                    native = False
            wire = protocol.start(messages, view) if native else None
            json_only = view["json_only"]
            for attempt in range(2):

                def preview(_text, attempt=attempt):
                    if _text.lstrip().startswith(("{", "`", "[")):
                        _text = "正在核对推演…" if attempt else "正在研判局面…"
                    publish(seat, _text)

                params = protocol.request(
                    platform,
                    view,
                    messages,
                    wire if native else None,
                    final=bool(attempt or repair),
                    correction=correction,
                    speech=bool(context),
                    probe=bool(probes),
                )
                sent = time.monotonic()
                budget = opts["budget"]
                request = {
                    "facts": view["facts"],
                    "history": len(view["journal"]),
                    "phase": phase,
                    "effort": effort,
                    "limit": budget,
                    "method": "native" if params.get("tools") else "json",
                    "repair": "number"
                    if correction
                    else "resubmit"
                    if repair
                    else None,
                }
                attempts.append(request)
                try:
                    text, usage = room_usage.chat(
                        platform,
                        token,
                        name,
                        "",
                        budget,
                        transport_options(model, opts),
                        preview if publish else None,
                        **params,
                    )
                except (
                    ValueError,
                    OSError,
                    LookupError,
                    TypeError,
                    AttributeError,
                ) as exc:
                    usage = getattr(exc, "usage", None) or {}
                    request["error"] = failure_kind(exc)
                    raise
                finally:
                    request.update(
                        seconds=round(time.monotonic() - sent, 3),
                        input=usage.get("prompt_tokens"),
                        output=usage.get("completion_tokens"),
                        cached=cached_tokens(usage),
                        reasoning=(usage.get("completion_tokens_details") or {}).get(
                            "reasoning_tokens"
                        ),
                        finish=usage.get("_finish"),
                    )
                if usage.get("_tool_fallback"):
                    json_only = True
                    native = False
                    request["method"] = "fallback"
                elif not usage.get("_tool_calls"):
                    request["method"] = "json"
                accumulate(row, usage)
                text = text if isinstance(text, str) else ""
                row["response"] = text
                if usage.get("_finish") in ("length", "max_tokens"):
                    request["error"] = "回复截断"
                    row["failure_kind"] = "empty"
                    raise ValueError("回复截断")
                try:
                    if not native and usage.get("_tool_calls"):
                        raise ValueError("本轮未启用工具")
                    command, calls = protocol.unpack(
                        text, usage, final=bool(attempt or repair)
                    )
                    if calls:
                        text = json.dumps(command, ensure_ascii=False)
                        row["response"] = text
                        attempts[-1]["calls"] = [c["function"]["name"] for c in calls]
                    elif native:
                        # Some compatible endpoints silently ignore tools.
                        json_only = True
                        native = False
                    if (
                        command
                        and isinstance(command.get("move"), str)
                        and re.fullmatch(r"M[1-9][0-9]{0,3}", command["move"])
                    ):
                        command["move"] = int(command["move"][1:])
                    if command:
                        if (
                            view["route_only"]
                            and "move" not in command
                            and command.get("route") in view["routes"]
                        ):
                            command["move"] = view["routes"].index(command["route"]) + 1
                        if view["coded"]:
                            orders.normalize_speech(command, view["routes"])
                        tools.discard_tool_echoes(command, view["routes"])
                    if (
                        command
                        and command.get("ask")
                        and (attempt or correction or repair)
                    ):
                        raise ValueError("超过查询轮数")
                    if (
                        command
                        and not attempt
                        and not correction
                        and not (repair and repair.get("evidence"))
                    ):
                        deep = protocol.deep_requested(calls)
                        evidence = consult(position, menu, command, row, deep=deep)
                        if evidence:
                            replies, review, proposal = evidence
                            sampled = tools.simulation_context(position, menu, replies)
                            row["checked"] = {
                                "复核": review,
                                "查询结果": replies,
                                **sampled,
                            }
                            if view.get("compared"):
                                request["previews"] = list(view["compared"])
                            if native:
                                wire = protocol.followup(
                                    wire, calls, review, replies, sampled
                                )
                            # Keep a separate, plain transcript for a gateway
                            # that rejects the follow-up tool declaration.
                            messages = tools.finish(
                                messages,
                                replies,
                                review,
                                coded=view["coded"],
                                proposal=proposal,
                                context=sampled,
                            )
                            if "深算" in row.get("tools", ()) or deep:
                                phase = "study"
                            elif phase == "race" or row.get("deepen"):
                                phase = "race"
                            else:
                                phase = "apply"
                            opts = choose(model, phase)
                            effort = effort_for(model, opts)
                            if on_effort:
                                on_effort(seat, effort)
                            continue
                    key, tactic, line, plan = orders.choice(
                        text, menu, command=command, board=view["board"]
                    )
                    command = command or {}
                    number = list(menu).index(key) + 1
                    if not orders.matches(command, view["routes"][number - 1]):
                        raise ValueError("棋子与行动不符")
                    src, dst, note = menu[key]
                    row["audit"] = {
                        "version": 5,
                        "facts": view["facts"],
                        "json_only": json_only,
                        "tool_spec": protocol.VERSION,
                        **(
                            {"follow": view["follow"][number]}
                            if number in view.get("follow", {})
                            else {}
                        ),
                        "chosen": number,
                        "route": view["routes"][number - 1],
                        "draft": row.get("draft"),
                        "review": row.get("review"),
                        "queries": row.get("tools", []),
                        "answers": row.get("evidence", []),
                        "attempts": attempts,
                        "target": position.enemy.get(menu[key][1], ()),
                        "effort": effort,
                        "budget": budget,
                    }
                except ValueError as exc:
                    request["error"] = protocol.reason(exc)
                    if usage.get("_tool_calls"):
                        request["rejected"] = protocol.diagnostics(usage["_tool_calls"])
                    row["failure_kind"] = (
                        "invalid"
                        if text.strip() or usage.get("_tool_calls")
                        else "empty"
                    )
                    raise
                # From this point the model's order is final. An optional
                # annotation failure must never substitute another move.
                row["audit"]["critical"] = critical(position)
                row["audit"]["alerts"] = (
                    [] if view["facts"] else analysis.alerts(position, src, dst)
                )
                comment = public_tactic(speak(tactic), dst)
                if plan:
                    row["plan"] = plan
                    if view["facts"] and (
                        match := re.match(r"盯\s*(\d{1,3})(?:\s|$)", plan)
                    ):
                        target = int(match[1]) - 1
                        if target in position.enemy and target != dst:
                            row["audit"]["follow"] = [dst + 1, target + 1]
                if patch := memory.notes(command.get("mind")):
                    row["mind"] = patch
                if context:
                    reaction, row["when"] = table.reaction(
                        command, line, context, speak, view
                    )
                    combat, listen = table.branches(command, speak, view)
                    if combat and view["board"][dst]:
                        row["combat"] = combat
                    if listen:
                        row["listen"] = listen
                        if dst in position.gates:
                            row["gate_attempt"] = True
                    if dst in probes:
                        row["probe"] = table.probe_reactions(
                            view, home(dst), speak, command
                        )
                break
        except (ValueError, OSError, LookupError, TypeError, AttributeError) as exc:
            if "audit" in row or isinstance(
                exc, (LookupError, TypeError, AttributeError)
            ):
                # Avoid logging exception text: a provider may include raw
                # arguments or credentials. The stack still locates the bug.
                logging.getLogger(__name__).error(
                    "Junqi %s turn=%d seat=%s (%s)\n%s",
                    "annotation" if "audit" in row else "decision",
                    state["turn"] + 1,
                    seat,
                    type(exc).__name__,
                    "".join(traceback.format_tb(exc.__traceback__)),
                )
                if "audit" not in row:
                    raise RuntimeError("军棋决策处理异常") from None
            else:
                if extra := getattr(exc, "usage", None):
                    accumulate(row, extra)
                row.setdefault("failure_kind", failure_kind(exc))
                if temporary_outage(exc):
                    row["backoff"] = (
                        5 if model.startswith("flyingrtx|workbuddy_") else 2
                    )
                    row["failed"] = "模型通道暂不可用"
                else:
                    row["failed"] = f"{type(exc).__name__} · 未取得合法决策"
                fallback = Position(view) if view["facts"] else position
                src, dst = fallback.best()
    elif not row["forced"]:
        src, dst = position.best()
        note = position.notes[src, dst]
        row["response"] = str(
            next(i for i, move in enumerate(menu.values(), 1) if move[:2] == (src, dst))
        )
    if row["forced"] and model != "local":
        row["audit"] = {
            "version": 2,
            "chosen": 1,
            "route": view["routes"][0],
            "effort": "forced",
            "attempts": [],
            "alerts": [],
        }
    if model == "local" and banter and not correction and dst in position.targets:
        row["probe"] = table.probe_reactions(view, home(dst), speak)
    elif model == "local" and moment:
        quip = sample_line(moment, view)
        if face := moment.face():
            reaction.update(expression=face, intensity=0.86)
    summary = comment or (
        describe_move(src, dst, note, position, speak)
        if model == "local"
        else board_caption(src, dst, position)
    )
    row.update(
        action=[src, dst],
        thought=usage.get("_thought") or summary,
        broadcast={
            "seat": seat,
            "model": assignment,
            "turn": state["turn"] + 1,
            "effort": "forced"
            if row["forced"]
            else row.get("audit", {}).get("effort", effort),
            "source": "model" if comment else "fallback" if row["failed"] else "board",
            "text": summary,
        },
        seconds=round(time.monotonic() - start, 3),
    )
    row["broadcast"].update(reaction)
    if quip and moment:
        row["broadcast"]["quip"] = quip
        if moment.target:
            row["broadcast"]["to"] = moment.target
        if moment.reply_to:
            row["broadcast"]["reply_to"] = moment.reply_to
    if on_done:
        on_done(seat, dict(row, thought=summary))
    return {seat: row}
