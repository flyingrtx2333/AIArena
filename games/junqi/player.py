"""Junqi capabilities. The arena agent never gets a room handle or a referee board."""

import os
from functools import cache

from aiarena.agents import Agent, Limits, Rejected, Tool, intent
from aiarena.cast import expressions
from games.junqi import effects, facts, memory, orders, persona, protocol, table
from games.junqi import engine as g
from games.junqi.dialogue import dialogue
from games.junqi.tactics import Board, home
from games.junqi.variations import Variation


def reflection_enabled():
    return os.environ.get("AIARENA_JUNQI_REFLECT") == "1"


def identity(seat, models, *, voice=False, names=None):
    labels = table.labels_for(seat)
    if names is None:
        speak = dialogue(models)
        names = {s: speak(s) for s in g.SEATS}
    data = {"身份": labels[seat], "桌上": {labels[s]: names[s] for s in g.SEATS}}
    if voice:
        data["口气"] = table.voice(models[seat])
    return data


def snapshot(state, seat, models, *, planning=False, history=None, names=None):
    """Rehydrate this player from the same saved game on every event.

    The common projection contains only things already said and done. Tactical
    notes belong to the private turn, never to a public speech request.
    """
    who = identity(seat, models, voice=not planning, names=names)
    labels = table.labels_for(seat)
    exchanges = tuple(table.exchanges(state, seat, history))
    shared = {
        "已结算到": state["turn"],
        "当前轮到": labels.get(state["active"], "已终局"),
    }
    if not planning:
        # The private event already carries the chronological battle log and
        # quotes. Do not replay the chat summary alongside it on every query.
        names = {s: who["桌上"][labels[s]] for s in g.SEATS}
        shared.update(_chat_memory(state, seat, labels, exchanges, names))
    current = memory.objectives(state, seat, models[seat])
    if pinned := current.get("promise"):
        when, _, target, words = pinned["value"]
        shared["跟进中的原话"] = {
            "发言时已走完": when,
            "对谁": target,
            "我说": words,
            "此后我实际走过的步数": _actions_since(state, seat, when),
        }
        if gone := [labels[s] for s, p in state["players"].items()
                    if (p.get("ko_turn") or 0) > when]:
            shared["跟进中的原话"]["此后出局"] = gone
    return Agent(who, shared, exchanges)


def _actions_since(state, seat, when):
    return [
        t for t, actor, *_ in state.get("_journal", ()) if actor == seat and t > when
    ][-4:]


def public_action(event, seat, names):
    """Fact shared with speech after settlement. No private tactical data."""
    labels = persona.perspective(seat, names)
    labels[seat] = "我"
    path = event["path"]
    result = {"谁": labels[event["seat"]], "结果": event["outcome"]}
    if path:
        result["从"] = facts.location(path[0], labels)
        result["到"] = facts.location(path[-1], labels)
    if event["enemy"]:
        result["攻谁"] = labels[event["enemy"]]
    if detail := persona.public_combat(event, labels):
        result["公开交锋"] = detail
    if event.get("reveal"):
        result["司令阵亡亮旗"] = [labels[s] for s in event["reveal"]]
    return result


def _chat_memory(state, seat, labels, exchanges, names):
    history = [
        {"步": e["turn"], **public_action(e, seat, names)}
        for e in reversed(state["log"][: len(g.SEATS)])
    ]
    # Include the partner's actions. The event already has the actual transcript.
    shared = {"最近四步（按先后）": history}
    # A quote recorded at ply t was already preceded by action t. Link only
    # later moves, never the current draft or hypothetical continuations.
    last = next((r for r in reversed(exchanges[-6:]) if r[1] == labels[seat]), None)
    if last:
        shared["我上次发言之后"] = {
            "原话": last[3],
            "发言时已走完": last[0],
            "我实际走过的步数": _actions_since(state, seat, last[0]),
        }
    return shared


def _offers(agent):
    if not agent:
        return []
    return [row for row in agent.history if row[1] == agent.identity["身份"]][-3:]


def _timeline(view, conversation, agent):
    """Render the same ten adjudications. Keep player speech in JSON values."""
    offers = _offers(agent)
    # Retain older addressable quotes even outside the ten-ply log.
    lines = [tuple(line) for line in conversation]
    lines.extend(line for line in offers if line not in lines)
    timeline = []
    for row in facts.recent(view, lines, details=False):
        t = row["步"]
        if "行动" in row:
            text = f"{t}步 {row['行动']}"
            if row["起"] is not None:
                text += f"{row['起']}→{row['终']}{row['地点']}"
            if defender := row.get("交战对象"):
                text += f" 攻{defender}"
            result = row["攻方结果"]
            if result != "行军":
                text += " " + {
                    "攻克": "攻留守亡",
                    "失利": "攻亡守留",
                    "同归于尽": "同灭",
                }.get(result, result)
            if loss := row.get("我损"):
                text += f" 我损{loss}"
            for role in ("行动子", "守子"):
                if prior := row.get(role + "上次出现步"):
                    text += f" {role}同第{prior}步"
            timeline.append(text)
        for msg in row.get("发言", ()):
            quote = (t, msg["谁"], msg["对谁"], msg["原话"])
            label = f"{t}步后 {msg['谁']}对{msg['对谁']}"
            if quote in offers:
                label += f" 原话{offers.index(quote) + 1}"
            timeline.append({label: msg["原话"]})
    return timeline


def _actions(pos, menu, sim):
    groups = {}
    for n, (src, dst, _) in enumerate(menu.values(), 1):
        rank = pos.board[src][1:]
        group = groups.setdefault(f"{facts.own_piece(pos, src)}{src + 1}", [])
        item = f"{n}={facts.destination(pos, rank, dst)}"
        if replies := sim.replies_at(src, dst):
            item += "〔" + "、".join(f"{side}{i}" for side, i in sorted(replies)) + "〕"
        group.append(item)
    return {piece: " ".join(items) for piece, items in groups.items()}


def _fields(properties, *required):
    return {
        "type": "object",
        "properties": properties,
        "required": list(required),
        "additionalProperties": False,
    }


def _number(high):
    return {"type": "integer", "minimum": 1, "maximum": high}


def _array(item, low, high):
    return {"type": "array", "items": item, "minItems": low, "maxItems": high}


def _objectives(view, key, seat):
    result = intent.personal(view.get(key, {}))
    if goal := result.get("我的目标"):
        rows = [r for r in view["journal"] if r[0] > goal["截至"]]
        turns = sum(r[1] == seat for r in rows)
        contacts = sum(bool(r[4]) and seat in (r[1], r[4]) for r in rows)
        goal["期间"] = f"本军{turns}手，交战{contacts}次"
    return result


def _recall(view, end, agent):
    # The current event already contains the recent adjudications. With an
    # explicit end, retrieve that historical window including the older quotes.
    history = {}
    if end is not None:
        end = min(end, view["turn"])
        rows = [r for r in view["journal"] if r[0] <= end][-10:]
        log = [e for e in view["log"] if e["turn"] <= end]
        chat = agent.recall(max(0, end - 9), end) if agent else ()
        history["当时战报"] = facts.recent(dict(view, journal=rows, log=log, turn=end), chat)
    else:
        end = view["turn"]
    return {
        **history,
        **({"已归档": _objectives(view, "archived", view["active"])} if view.get("archived") else {}),
        "当时已结算的决定": [
            r for r in view.get("decisions", ()) if end - 10 < r["步"] <= end
        ],
        "当前私人笔记": view["notes"],
        "当前疑标": {
            i + 1: facts.symbols(mark["ranks"])
            for i, mark in view["marks"].items()
            if not mark.get("inferred")
        },
    }


def _march(view, end):
    """Trace consecutive quiet moves of the same survivor, including defences in between."""
    trail = [end]
    for expected, row in enumerate(reversed(view["journal"])):
        t, side, src, dst, defender, result = row[:6]
        if t != view["turn"] - expected:
            break
        if side != view["active"]:
            if defender == view["active"] and dst == trail[-1]:
                break
            continue
        if result != "行军" or dst != trail[-1]:
            break
        trail.append(src)
        if len(trail) == 6:
            break
    if len(trail) >= 4:
        return "→".join(str(i + 1) for i in reversed(trail))


def _blocked(piece, src, dst, when):
    empty = [""] * len(g.POINTS)
    empty[src] = piece
    return when + "受阻" if dst in g.destinations(empty, src) else "清盘也一步不可达"


def _review(pos, menu):
    """Recheck a player-authored continuation against the actual next position."""
    view = pos.view
    records = view.get("decisions")
    last = view.get("last_execution")
    if not records or not last or records[-1]["步"] != last[0]:
        return {}
    prior = records[-1]
    review = {"上次落子": prior["实际走法"], "结算": last[1], "行动子现状": last[2]}
    if trail := _march(view, prior["实际走法"][1] - 1):
        review["同子连续行军"] = trail
    if prior.get("行动子"):
        review["行动子"] = prior["行动子"]
    if view.get("prior_obsolete"):
        review["旧计划"] = "局面已变，归档可查"
        return review
    if prior.get("当时理由"):
        review["当时理由（可能有误）"] = prior["当时理由"]
    if prior.get("当时计划"):
        review["原计划"] = prior["当时计划"]
    if "预想下一手" not in prior:
        return review
    src, dst = prior["预想下一手"]
    if not prior["起格有我子"]:
        review["现在"] = "上手结算后起格没有我子"
        return review
    link = {"side": pos.seat, "square": src - 1, "turn": last[0]}
    now = memory.follow_piece(pos.board, view["journal"], view["turn"], link)
    if now is None:
        review["现在"] = "原棋子已离场或记录不全"
        return review
    if prior.get("当时可达") is False:
        review["上手结算时"] = _blocked(pos.board[now], src - 1, dst - 1, "当时")
    review["原设想"] = [src, dst]
    review["现在起格"] = now + 1
    labels = table.labels_for(pos.seat)
    review["终格地点"] = facts.location(dst - 1, labels)
    review["现在终格"] = (
        "空" if not pos.board[dst - 1] else labels[pos.board[dst - 1][0]] + "占据"
    )
    if now == dst - 1:
        review["现在"] = "原棋子已到预想终格"
    elif dst - 1 in pos.legal.get(now, {}):
        review["当前合法编号"] = next(
            n for n, m in enumerate(menu.values(), 1) if m[:2] == (now, dst - 1)
        )
    else:
        review["现在"] = _blocked(pos.board[now], now, dst - 1, "当前")
    return review


def preview_number(tool, args, menu):
    """Match the first hypothetical move of a delivered query to the real menu."""
    if tool == "inspect":
        return args.get("after")
    if tool in ("simulate", "analyze"):
        if "move" in args:
            return args["move"]
        # A line of explicit coordinates can start with an illegal move.
        src, dst = args["moves"][0]
        for n, (a, b, _) in enumerate(menu.values(), 1):
            if (a + 1, b + 1) == (src, dst):
                return n
    return None


def _parallel(args, menu):
    """A second legal move by the original army cannot be the next ply."""
    line = args.get("moves", ())
    numbers = [args["move"]] if "move" in args else []
    if len(numbers) + len(line) not in range(2, 7):
        return []
    index = {(a + 1, b + 1): n for n, (a, b, _) in enumerate(menu.values(), 1)}
    for pair in line:
        if tuple(pair) not in index:
            return []
        numbers.append(index[tuple(pair)])
    return numbers


def preview_numbers(tool, args, menu):
    if tool == "compare":
        return args["moves"]
    if tool == "analyze" and (ids := _parallel(args, menu)):
        return ids
    number = preview_number(tool, args, menu)
    return [number] if number else []


def _route_tool(sim, cell):
    return Tool(
        "route",
        "静态最少手，路径只列落点。避开占子，终点视空，空起点或未证暗子按普通子。",
        _fields({"from": cell, "to": cell}, "from", "to"),
        lambda args: sim.route(args["from"], args["to"]),
    )


def move_tools(pos, menu, agent=None, *, sim=None):
    view = pos.view
    sim = sim or Variation.start(view)
    moves = list(menu.values())
    number = _number(len(moves))
    cell = _number(len(g.POINTS))
    play = {
        "move": number,
        "reason": {"type": "string", "maxLength": protocol.REASON_LIMIT},
        "mind": _array({"type": "string", "maxLength": 32}, 0, 3),
        "plan": {"type": "string", "maxLength": 64},
        "next": _array(cell, 2, 2),
        "focus": {"type": "string", "enum": memory.directions(pos.seat, view["players"])},
    }
    offers = _offers(agent)
    play.update(intent.fields(offers))
    play_help = "plan记打算，next填预想下手起终格，mind记发现。"
    if view.get("allow_study"):
        play["study"] = {"type": "string", "maxLength": 48}
        play_help += "study通常省略，仅在等待时需要额外查棋才填具体问题。"

    def submit(args):
        # Only validated, game-owned fields leave the agent. Never reparse a wire draft.
        return {
            "move": args["move"],
            "reason": protocol.replay_reason(args["reason"]),
            "plan": orders.private_text(args.get("plan", ""), 64),
            "study": orders.private_text(args.get("study", ""), 48),
            "continuation": args.get("next"),
            "focus": args.get("focus"),
            "intent": intent.extract(args, offers, orders.private_text),
            "mind": [text for item in args.get("mind", ()) if (text := orders.private_text(item, 32))],
        }

    def inspect(args):
        i = args["square"]
        if n := args.get("after"):
            return [
                {**event, "查格": nxt.inspect(i) if nxt else "已终局"}
                for nxt, event in sim.step(*moves[n - 1][:2])
            ]
        result = sim.inspect(i)
        track = view["tracks"].get(i - 1, {})
        if track:
            result["原格"] = track.get("origin", i - 1) + 1
            result["胜数"] = track.get("wins", 0)
            result["轨迹"] = [j + 1 for j in track.get("trail", ())]
        return result

    def simulate(args):
        n = args["move"]
        return sim.simulate(n, *moves[n - 1][:2])

    @cache
    def candidate(n):
        # Overlapping batches and coordinate comparisons share this event only.
        return sim.compare(n, *moves[n - 1][:2])

    def compare(args):
        return [candidate(n) for n in dict.fromkeys(args["moves"])]

    def analyze(args):
        if ids := _parallel(args, menu):
            return {"均为本军当前合法走法，已分别从原盘比较": compare({"moves": ids})}
        line = args.get("moves", [])
        follow = "move" in args
        if follow:
            src, dst, _ = moves[args["move"] - 1]
            line = [[src + 1, dst + 1], *line]
        if not line or len(line) > 6:
            raise Rejected("推演需要1到6手，含首手", code="line_length")
        result = sim.analyze(line, continuations=follow, empty=args.get("empty", False))
        branches = [item["推演"] if follow else item for item in result]
        if all("此分支不可走" in branch[-1] for branch in branches):
            last = max(branches, key=len)
            raise Rejected(
                f"各分支均中止，最远到第{len(last)}手，轮到{last[-1]['轮到']}。"
                "可缩短推演或用compare分别比较本军走法编号。",
                code="illegal_line",
            )
        return result

    return [
        Tool(
            "compare",
            "从实盘分别查反击、再攻和受攻变化，空项省略。",
            _fields({"moves": _array(number, 2, 6)}, "moves"),
            compare,
        ),
        Tool(
            "inspect",
            "查格、候选、路线和战果。after填试走编号。",
            _fields({"square": cell, "after": number}, "square"),
            inspect,
        ),
        _route_tool(sim, cell),
        Tool(
            "simulate",
            '试走一个编号，查下家攻击与线路变化。',
            _fields({"move": number}, "move"),
            simulate,
        ),
        Tool(
            "analyze",
            "轮流推演≤6手，move首手编号，moves后续起终格对，empty加空格。",
            _fields(
                {
                    "move": number,
                    "moves": _array(_array(cell, 2, 2), 1, 6),
                    "empty": {"type": "boolean"},
                }
            ),
            analyze,
        ),
        Tool(
            "recall",
            "查本人决定、笔记和疑标。填end补看截至该步的十步战报和原话。",
            _fields({"end": _number(max(1, view["turn"]))}),
            lambda args: _recall(view, args.get("end"), agent),
        ),
        Tool(
            "play",
            play_help,
            _fields(play, "move", "reason"),
            submit,
            terminal=True,
            advisory=("plan", "mind", "next", "goal", "concern", "study", "focus"),
        ),
    ]


def move_event(pos, menu, conversation, agent=None, *, sim=None):
    view = pos.view
    sim = sim or Variation.start(view)
    live = set(sim.live)
    evidence, moved = facts.hidden(view, sim.pieces)
    event = {
        "轮到我走": view["turn"] + 1,
        **_objectives(view, "intent", pos.seat),
        "行动顺序": facts.turn_order(pos.seat, live),
        "四军": {
            g.NAMES[s]: facts.army(p, view["campaign"].get(s, {}))
            for s, p in view["players"].items()
        },
        "距上限": view["max_turns"] - view["turn"],
        "距无交战和棋": 70 - view["quiet"],
        "时间线": _timeline(view, conversation, agent),
        "军旗": [
            [g.NAMES[home(i)], i + 1, "确定" if known else "可能", facts.wing(i)]
            for i, known in facts.flag_sites(pos, live, sim.pieces).items()
        ],
        "棋盘": facts.diagram(pos),
        "对手当前可攻（不含未证工兵转弯）": {
            g.NAMES[s]: sim.attacks(s, inferred_turns=False)
            for s in g.SEATS
            if s in live and s not in pos.friends
        },
    }
    event.update(facts.public_position(g.view(view, None), pos.seat, table.labels_for(pos.seat)))
    if gone := [f"{g.NAMES[s]}军已清盘（原阵地{i * 30 + 1}至{i * 30 + 30}）"
                for i, s in enumerate(g.SEATS) if s not in live]:
        event["已出局"] = gone
    if idle := {facts.own_piece(pos, i) + str(i + 1): n
                for i, n in sorted(view.get("inactive", {}).items())
                if n >= 4 and pos.legal.get(i)}:
        event["距上次移动或防守的本军手数"] = idle
    addressed = [
        r for r in conversation if 0 <= view["turn"] - r[0] <= len(g.SEATS) and table.ally_mention(r)
    ]
    if addressed:
        event["队友最近点名（步后、原话）"] = [[r[0], r[3]] for r in addressed[-2:]]
    if review := _review(pos, menu):
        event["上次决定与实盘"] = review
    elif view["plan"] or view.get("last_execution"):
        event["上次决定与实盘"] = {"上手计划": view["plan"], "上手执行": view.get("last_execution")}
    if history := effects.recent(view, pos.seat):
        event["我的行动效果"] = history
    if camps := sorted(i + 1 for i in g.CAMPS if pos.board[i].startswith(pos.seat)):
        event["我在行营内免攻"] = camps
    if evidence:
        event["暗子"] = evidence
    if moved:
        event["已动敌子"] = moved
    event["合法行动"] = _actions(pos, menu, sim)
    return event


# A single contact can branch three ways. Four simultaneous previews of
# different attacks can exceed the generic 6k observation limit.
MOVE_LIMITS = Limits(result_chars=12_288, query_batches=2)

MOVE = (
    facts.RULES
    + intent.GUIDE
    + (
        "合法行动按棋子起格分组，编号=终格，战果从我看。字母跟随同一子。"
        "〔东5〕指落子若存活，下家东5可吃或兑，未标不保证安全。"
        "箭头两侧各格均相通，若能动、若为工兵是条件。历史效果只看当时线路。"
        "可达格数按走前、走后列，假定盘面不再变。"
        "试走从实盘开始，暗子独立分支，不联算数量、后续亮旗或困毙。先手指我再走前能出手。"
        '可直接落子。比较用{"tool":"compare","moves":[1,2]}。'
        '提交如{"tool":"play","move":1,"reason":"我想引他出来，让队友腾个手。"}。'
        "理由给自己和回放看，用第一人称说打算和风险。军衔写全，不念格号，猜测别当事实。"
    )
)


def reflect(state, seat, models, send, trace):
    """Consider the position from our side while another player has the turn."""
    if (
        state["result"]
        or state["active"] == seat
        or not state["players"][seat]["alive"]
    ):
        raise Rejected("当前不能旁观研判")
    agent = snapshot(state, seat, models, planning=True)
    offers = _offers(agent)
    # The diagram and evidence are relative to the observer. Projecting a
    # variation must instead start with the actual current actor.
    view = memory.project(state, seat, models[seat])
    if not view.get("study"):
        raise Rejected("没有本轮待研判的问题")
    sim = Variation.start(view)
    own = dict(view, active=seat)
    cell = _number(len(g.POINTS))
    event = {
        "等待期间": "其他人正在走，尚未轮到你",
        "我上手留下的问题": view["study"],
        **_objectives(view, "intent", seat),
        "上手计划": view["plan"],
        "上手实际结果": view.get("last_execution"),
        "棋盘": facts.diagram(Board(own)),
        "战报": _timeline(
            own, agent.recall(max(0, view["turn"] - 8), view["turn"]), agent
        ),
        "当前行动军可攻": sim.attacks(state["active"]),
    }
    tools = [
        _route_tool(sim, cell),
        Tool(
            "inspect",
            "查询格子",
            _fields({"square": cell}, "square"),
            lambda args: sim.inspect(args["square"]),
        ),
        Tool(
            "analyze",
            "从当前行动军起按轮序试走若干对起终格",
            _fields({"moves": _array(_array(cell, 2, 2), 1, 6)}, "moves"),
            lambda args: sim.analyze(args["moves"]),
        ),
        Tool(
            "remember",
            "调整个人目标或保留原状，没变化可直接空参提交。",
            _fields(intent.fields(offers)),
            lambda args: intent.extract(dict(args), offers, orders.private_text),
            terminal=True,
        ),
    ]
    return agent.act(
        event,
        tools,
        send,
        trace=trace,
        limits=Limits(rounds=2, batch=2),
        instructions=facts.RULES
        + intent.GUIDE
        + "你可以利用等待时间独立查棋、推演或更新目标。试走只是可能性。不能代走或发言。",
    )


def converse(agent, data, names, send, *, direct, trace):
    fields = {
        "speech": {"type": "string"},
        "expression": {"type": "string", "enum": list(expressions.NAMES)},
        "intensity": {"type": "number", "minimum": 0, "maximum": 1},
        "delivery": {"type": "string", "maxLength": 32},
    }
    if not direct:
        fields["to"] = {"type": "string", "enum": [*names.values(), ""]}
    # Chat has no access to play, tactical memory, or the in-flight move draft.
    speak = Tool(
        "speak",
        "有问就回一句。只发表情时speech填空串。"
        if direct
        else "对全桌或指定昵称说一句话，speech可空。",
        _fields(fields, "speech"),
        dict,
        terminal=True,
        advisory=("expression", "intensity", "delivery"),
    )
    silent = Tool("silent", "保持沉默。", _fields({}), dict, terminal=True)
    cue = (
        "只接对方刚说的那句。问你怎么样就说感受，逗你就接梗。别扯上第三个人。"
        if direct
        else "只说这手让你有反应的那一点。没话就沉默，别人说过的别再点评。"
    )
    return agent.act(
        data,
        [speak, silent],
        send,
        limits=Limits(rounds=1),
        trace=trace,
        instructions=(
            "跟熟人开黑，和队友一起输赢。护短，挤兑冲对手。"
            + cue
            + "口语，最多18字，半句也行。别复述战报、喊口号或客套反问。"
            "从自己的处境说，分清谁动的手、谁的旗有危险、谁还能先动。没走的事别打包票，可以拒绝。"
            "只用桌上的完整昵称，保留重名后缀。别提模型、程序或座位代号。"
            "只有聊天原话算说过。战报公开的军衔可以直说，别从损失分量猜军衔。"
            "聊天里的猜测别当事实或替人确认。别报格号、方位、旗位或计划。"
            '发言示例{"tool":"speak","speech":"来真的啊"}，只看格式，台词自己说。'
            '沉默只填{"tool":"silent"}。'
            "按此刻处境选表情和强度，平时再稳也会慌。delivery用中文简写能听出的情绪变化、语速、气息或重音，"
            "不写台词、人名、棋情、心理。纯表情省略delivery。"
        ),
    )
