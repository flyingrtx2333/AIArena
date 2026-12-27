"""Decisions use exactly the information visible at the active seat."""

import re
import time

import connections
from games.junqi import analysis, memory, orders, table, tools
from games.junqi import engine as g
from games.junqi.banter import (
    conversation,
    public_quip,  # noqa: F401 - public API for existing room and replay clients
    sample_line,
)
from games.junqi.briefing import briefing as prompts
from games.junqi.dialogue import dialogue
from games.junqi.tactics import Position, distance, home
from games.router_pricing import metering


def menu_for(view):
    return Position(view).menu()


def best_move(state):
    return Position(memory.project(state, state["active"], "local")).best()


def quip_cue(view, speak, moment=None):
    moment = moment or conversation(view, speak)
    return moment.cue(view) if moment else ""


def settings_for(model, *, correction=False):
    platform, name = model.split("|", 1)
    opts = connections.settings(platform, name)
    if opts["mode"] != "auto" or connections.is_lan(platform):
        return opts
    family = name.split(":")[-1].removeprefix("models/")
    if not family.startswith(
        ("gpt-6", "gemini-3", "deepseek-v4", "hy4.1", "bytedance-seed/seed-2")
    ):
        return opts
    # Preserve manual choices. Only one bounded, lighter format-repair attempt.
    effort = opts.get("effort", "low")
    if effort == "low" and not correction:
        effort = "medium"
    mode = "on" if family.startswith("bytedance-seed/seed-2") else "auto"
    if (
        correction
        and model.startswith("flyingrtx|workbuddy_")
        and (family == "hy4.1-flash" or family.startswith("deepseek-v4"))
        and effort == "low"
    ):
        mode = "off"
    budget = opts["budget"]
    if budget == 4096:
        budget = 16384 if family.startswith(("deepseek-v4", "hy4.1")) else 8192
    return dict(opts, mode=mode, effort=effort, budget=budget)


def transport_options(model, opts):
    if (
        opts["mode"] == "off"
        and model.startswith("flyingrtx|workbuddy_")
        and ":deepseek-v4" in model
    ):
        return dict(opts, preserve_effort_on_busy=True)
    return opts


def effort_for(model, opts=None):
    if model == "local":
        return "local"
    provider, name = model.split("|", 1)
    opts = opts or settings_for(model)
    return connections.reasoning_level(provider, name, opts)


def critical(pos):
    """A real race needs thought even if the first candidate looks quiet."""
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
    rank = pos.board[a][1:]
    return bool(
        b in pos.gates
        or "地雷" in pos.enemy.get(b, ())
        or (rank in ("司令", "军长") and (b in pos.enemy or pos.counters[a, b]))
    )


def turn_settings(model, pos, correction):
    opts = settings_for(model, correction=correction)
    if correction or opts.get("effort") != "medium":
        return opts
    platform, name = model.split("|", 1)
    if not name.removeprefix("models/").startswith(
        ("gpt-6", "gemini-3", "bytedance-seed/seed-2")
    ) and not (model.startswith("flyingrtx|workbuddy_") and ":deepseek-v4" in name):
        return opts
    profile = connections.settings(platform, name)
    if (profile["mode"], profile.get("effort")) != ("auto", "low") or critical(pos):
        return opts
    # Low effort still triggers unbounded enumeration on WorkBuddy Flash.
    # A risk review or a player request can always reopen full deliberation.
    if model.startswith("flyingrtx|workbuddy_") and ":deepseek-v4" in model:
        return dict(opts, mode="off", effort="low")
    return dict(opts, effort="low")


def public_tactic(comment, dst):
    if not comment or len(comment) > 40:
        return ""
    if any(rank in comment for rank in (*g.RANKS, "炸弹")):
        return ""
    if re.search(r"坐标|编号|旗位|旗在|雷在|[0-9]|[一二三四五六七八九零]{2,}", comment):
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


def record_usage(row, usage):
    row.update(
        **metering(usage),
        input_tokens=usage.get("prompt_tokens"),
        output_tokens=usage.get("completion_tokens"),
        reasoning_tokens=(usage.get("completion_tokens_details") or {}).get(
            "reasoning_tokens"
        ),
        cached_tokens=(usage.get("prompt_tokens_details") or {}).get(
            "cached_tokens", usage.get("prompt_cache_hit_tokens")
        ),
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


def consult(position, menu, command, messages, row):
    """Answer a batch and flag any immediate oversight in the same follow-up."""
    questions = command.get("ask")
    replies = tools.query(position, menu, questions) if questions else []
    if questions and not replies:
        raise ValueError("无效查询")
    move = command.get("move")
    review = None
    if type(move) is int and 1 <= move <= len(menu):
        review = tools.risk_check(position, menu, list(menu)[move - 1])
        row["draft"] = move
        src, dst, _ = list(menu.values())[move - 1]
        if committed_risk(position, src, dst) and (review or position.view.get("fast")):
            row["deepen"] = True
            if not review and not replies:
                review = {
                    "暂选": [move],
                    "原选后果": tools.preview(position, src, dst),
                    "复核": "涉及主力、雷或本部。比较实际收益与最坏反击后定案。",
                }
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
        position.view.get("by_piece")
        and row.get("draft")
        and orders.matches(command, position.view["routes"][move - 1])
    ):
        # The second request has no conversation state at the provider.
        # Retain the tactical choice, never pass private drafts to other seats.
        proposal = {
            "move": move,
            "route": position.view["routes"][move - 1],
            "plan": orders.clean(command.get("plan"), 60),
        }
    if position.view.get("route_only") and row.get("draft"):
        proposal = {"route": position.view["routes"][move - 1]}
    return tools.finish(
        messages, replies, review, coded=position.view.get("coded"), proposal=proposal
    )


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
):
    start = time.monotonic()
    seat = state["active"]
    model = config["models"][seat]
    speak = dialogue(config["models"])
    view = memory.project(state, seat, model)
    view["names"] = {s: speak(s) for s in g.SEATS}
    view["voice"] = table.voice(model)
    platform = model.partition("|")[0]
    view["schema"] = platform in ("openai", "gemini") or connections.is_lan(platform)
    view["coded"] = model.startswith("openrouter|bytedance-seed/seed-2.0-mini")
    position = Position(view)
    menu = position.menu()
    view["advisor"] = model != "local" and len(menu) > 1
    view["routes"] = [orders.binding(position.board, m) for m in menu.values()]
    view["route_only"] = platform == "gemini" and not correction
    src, dst, note = next(iter(menu.values()))
    row = {"model": model, "response": "", "failed": "", "forced": len(menu) == 1}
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
            opts = turn_settings(model, position, correction)
            effort = effort_for(model, opts)
            view["by_piece"] = (
                model.startswith("flyingrtx|workbuddy_") and ":deepseek-v4" in model
            )
            if on_effort:
                on_effort(seat, effort)
            budget = opts["budget"]
            context = table.context(view) if banter and not correction else None
            view["preplay"] = bool(context)
            view["fast"] = (
                effort == "off"
                and view["by_piece"]
                and connections.settings(platform, name)["mode"] == "auto"
            )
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
            attempts = []
            for attempt in range(2):

                def preview(_text, attempt=attempt):
                    if _text.lstrip().startswith(("{", "`", "[")):
                        _text = "正在核对推演…" if attempt else "正在研判局面…"
                    publish(seat, _text)

                sent = time.monotonic()
                text, usage = connections.chat(
                    platform,
                    token,
                    name,
                    "",
                    budget,
                    transport_options(model, opts),
                    preview if publish else None,
                    messages=messages,
                    **orders.format_for(
                        platform,
                        count=len(menu),
                        routes=view["routes"],
                        speech=bool(context),
                        recipients=[view["names"][s] for s in g.SEATS if s != seat],
                        probe=bool(probes),
                        correction=correction,
                        consult=not attempt,
                    ),
                )
                accumulate(row, usage)
                attempts.append(
                    {
                        "effort": effort,
                        "input": usage.get("prompt_tokens"),
                        "output": usage.get("completion_tokens"),
                        "reasoning": (usage.get("completion_tokens_details") or {}).get(
                            "reasoning_tokens"
                        ),
                        "seconds": round(time.monotonic() - sent, 2),
                    }
                )
                text = text if isinstance(text, str) else ""
                row["response"] = text
                if usage.get("_finish") in ("length", "max_tokens"):
                    row["failure_kind"] = "empty"
                    raise ValueError("回复截断")
                try:
                    command = orders.read(text)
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
                    if command and command.get("ask") and (attempt or correction):
                        raise ValueError("超过查询轮数")
                    if command and not attempt and not correction:
                        followup = consult(position, menu, command, messages, row)
                        if followup:
                            if (
                                view["by_piece"]
                                and effort == "medium"
                                and connections.settings(platform, name)["mode"]
                                == "auto"
                                and row.get("draft")
                                and "深算" not in row.get("tools", ())
                            ):
                                # The player has already deliberated. Let the
                                # same player apply the newly computed evidence
                                # without starting another full board search.
                                opts = dict(opts, mode="off")
                                effort = effort_for(model, opts)
                                if on_effort:
                                    on_effort(seat, effort)
                            elif row.get("deepen") or "深算" in row.get("tools", ()):
                                # Routine route checks retain the current effort.
                                opts = settings_for(model)
                                effort = effort_for(model, opts)
                                if on_effort:
                                    on_effort(seat, effort)
                            messages = followup
                            continue
                    key, comment, line, plan = orders.choice(
                        text, menu, command=command, board=view["board"]
                    )
                    command = command or {}
                    number = list(menu).index(key) + 1
                    if not orders.matches(command, view["routes"][number - 1]):
                        raise ValueError("棋子与行动不符")
                    row["audit"] = {
                        "version": 3,
                        **(
                            {"follow": view["follow"][number]}
                            if number in view.get("follow", {})
                            else {}
                        ),
                        "critical": critical(position),
                        "chosen": number,
                        "route": view["routes"][number - 1],
                        "draft": row.get("draft"),
                        "review": row.get("review"),
                        "queries": row.get("tools", []),
                        "answers": row.get("evidence", []),
                        "attempts": attempts,
                        "target": position.enemy.get(menu[key][1], ()),
                        "alerts": analysis.alerts(position, *menu[key][:2]),
                        "effort": "medium"
                        if any(x["effort"] == "medium" for x in attempts)
                        else effort,
                        "budget": budget,
                    }
                except ValueError:
                    row["failure_kind"] = "invalid" if text.strip() else "empty"
                    raise
                src, dst, note = menu[key]
                comment = public_tactic(comment, dst)
                if plan:
                    row["plan"] = plan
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
            if extra := getattr(exc, "usage", None):
                accumulate(row, extra)
            row.setdefault("failure_kind", failure_kind(exc))
            if temporary_outage(exc):
                row["backoff"] = 2
                row["failed"] = "模型通道暂不可用"
            else:
                row["failed"] = f"{type(exc).__name__} · 未取得合法决策"
            src, dst = position.best()
            note = position.notes[src, dst]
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
    summary = speak(comment) or (
        describe_move(src, dst, note, position, speak)
        if model == "local"
        else board_caption(src, dst, position)
    )
    row.update(
        action=[src, dst],
        thought=usage.get("_thought") or summary,
        broadcast={
            "seat": seat,
            "model": model,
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
