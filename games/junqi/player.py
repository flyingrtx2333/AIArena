"""Junqi capabilities. The arena agent never gets a room handle or a referee board."""

import json
import os

from aiarena.agents import Agent, Limits, Rejected, Tool, intent
from aiarena.models import prompt_guard
from games.junqi import effects, facts, memory, orders, persona, protocol, table
from games.junqi import engine as g
from games.junqi.dialogue import dialogue
from games.junqi.protocol import agent_enabled as enabled
from games.junqi.tactics import Board, home
from games.junqi.variations import Variation


def reflection_enabled(state=None):
    return enabled(state) and os.environ.get("AIARENA_JUNQI_REFLECT") == "1"


def snapshot(state, seat, models, *, planning=False):
    """Rehydrate this player from the same saved game on every event.

    The common projection contains only things already said and done. Tactical
    notes belong to the private turn, never to a public speech request.
    """
    speak = dialogue(models)
    labels = table.labels_for(seat)
    identity = {
        "身份": labels[seat],
        "桌上": {labels[s]: speak(s) for s in g.SEATS},
    }
    exchanges = []
    for line in table.timeline(state):
        text = line.get("quip")
        sender, target = line["seat"], line.get("to")
        if (
            (seat in (sender, target) or not target)
            and text
            and not prompt_guard.suspicious(text)
        ):
            exchanges.append(
                (line["turn"], labels[sender], labels.get(target, "全桌"), text[:18])
            )
    shared = {
        "已结算到": state["turn"],
        "当前轮到": labels.get(state["active"], "已终局"),
    }
    if not planning:
        # The private event already carries the chronological battle log and
        # quotes. Do not replay the chat summary alongside it on every query.
        identity["口气"] = table.voice(models[seat])
        shared.update(
            _chat_memory(state, seat, labels, exchanges, {s: speak(s) for s in g.SEATS})
        )
    current = memory.objectives(state, seat, models[seat])
    if pinned := current.get("promise"):
        when, _, target, words = pinned["value"]
        shared["跟进中的原话"] = {
            "发言时已走完": when,
            "对谁": target,
            "我说": words,
            "此后我实际走过的步数": _actions_since(state, seat, when),
        }
    return Agent(identity, shared, tuple(exchanges))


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
    for row in facts.recent(view, lines):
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


def _actions(pos, menu, sim=None):
    groups = {}
    for n, (src, dst, _) in enumerate(menu.values(), 1):
        rank = pos.board[src][1:]
        group = groups.setdefault(f"{facts.own_piece(pos, src)}{src + 1}", [])
        item = f"{n}={facts.destination(pos, rank, dst)}"
        if sim and (replies := sim.replies_at(src, dst)):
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


def _recall(view, end, agent):
    rows = [r for r in view["journal"] if r[0] <= end][-10:]
    past = dict(view, journal=rows, log=[], turn=end)
    chat = agent.recall(max(0, end - 9), end) if agent else ()
    return {
        "当时战报": facts.recent(past, chat),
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


def _review(pos, menu):
    """Recheck a player-authored continuation against the actual next position."""
    view = pos.view
    records = view.get("decisions")
    last = view.get("last_execution")
    if not records or not last or records[-1]["步"] != last[0]:
        return {}
    prior = records[-1]
    review = {"上次落子": prior["实际走法"], "结算": last[1], "行动子现状": last[2]}
    if prior.get("行动子"):
        review["行动子"] = prior["行动子"]
    if prior.get("当时理由"):
        review["当时理由（可能有误）"] = prior["当时理由"]
    if prior.get("当时计划"):
        review["原计划"] = prior["当时计划"]
    if "预想下一手" not in prior:
        return review
    src, dst = prior["预想下一手"]
    review["原设想"] = [src, dst]
    if not prior["起格有我子"]:
        review["现在"] = "上手结算后起格没有我子"
        return review
    link = {"side": pos.seat, "square": src - 1, "turn": last[0]}
    now = memory.follow_piece(pos.board, view["journal"], view["turn"], link)
    if now is None:
        review["现在"] = "原棋子已离场或记录不全"
        return review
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
        review["现在"] = "原棋子当前走不到终格"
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


def move_tools(pos, menu, agent=None):
    view = pos.view
    sim = Variation.start(view)
    moves = list(menu.values())
    number = _number(len(moves))
    cell = _number(len(g.POINTS))
    play = {
        k: v
        for k, v in protocol.SCHEMA["properties"].items()
        if k in ("reason", "mind")
    }
    play.update(
        move=number, plan={"type": "string", "maxLength": 64}, next=_array(cell, 2, 2)
    )
    offers = _offers(agent)
    play.update(intent.fields(offers))
    play_help = "只需move整数编号和reason。plan记打算，next填下回合预想起终格，mind记发现。不需要的键省略。"
    if reflection_enabled(view):
        play["study"] = {"type": "string", "maxLength": 48}
        play_help += "study通常省略，仅在等待时需要额外查棋才填具体问题。"

    def submit(args):
        data = dict(args)
        plan = orders.private_text(data.pop("plan", ""), 64)
        study = orders.private_text(data.pop("study", ""), 48)
        continuation = data.pop("next", None)
        patch = intent.extract(data, offers, orders.private_text)
        cmd = protocol.unpack(json.dumps(data, ensure_ascii=False), None, len(moves))
        return dict(cmd, plan=plan, next=continuation, intent=patch, study=study)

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

    def compare(args):
        return [sim.compare(n, *moves[n - 1][:2]) for n in dict.fromkeys(args["moves"])]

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
            "从同一实盘独立比较多个走法，填合法编号。列各战果、下家回击、再攻和其他子受攻变化。",
            _fields({"moves": _array(number, 2, 6)}, "moves"),
            compare,
        ),
        Tool(
            "inspect",
            "查格、候选、路线和战果。after填试走编号。",
            _fields({"square": cell, "after": number}, "square"),
            inspect,
        ),
        Tool(
            "simulate",
            '试走看下家攻击与线路变化。例 {"tool":"simulate","move":1}。',
            _fields({"move": number}, "move"),
            simulate,
        ),
        Tool(
            "analyze",
            "按不同军交替推演，move填首手编号，moves按轮行顺序填起终格对，共≤6手。给move列下家可攻，empty=true加空格。",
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
            "回看截至end的十步战报、原话、决定及当前笔记。",
            _fields({"end": _number(max(1, view["turn"]))}),
            lambda args: _recall(
                view, min(view["turn"], args.get("end", view["turn"])), agent
            ),
        ),
        Tool(
            "play",
            play_help,
            _fields(play, "move", "reason"),
            submit,
            terminal=True,
            advisory=("plan", "mind", "next", "goal", "concern", "study"),
        ),
    ]


def move_event(pos, menu, conversation, agent=None):
    view = pos.view
    live = {s for s, p in view["players"].items() if p["alive"]}
    evidence, moved = facts.hidden(view)
    sim = Variation.start(view)
    return {
        "轮到我走": view["turn"] + 1,
        **intent.personal(view.get("intent", {})),
        "行动顺序": facts.turn_order(pos.seat, live),
        "四军": {
            g.NAMES[s]: facts.army(p, view["campaign"].get(s, {}))
            for s, p in view["players"].items()
        },
        "距上限": view["max_turns"] - view["turn"],
        "距无交战和棋": 70 - view["quiet"],
        "上次决定与实盘": _review(pos, menu)
        or {"上手计划": view["plan"], "上手执行": view.get("last_execution")},
        "我的行动效果": effects.recent(view, pos.seat),
        "我在行营内免攻": sorted(
            i + 1 for i in g.CAMPS if pos.board[i].startswith(pos.seat)
        ),
        "时间线": _timeline(view, conversation, agent),
        "暗子": evidence,
        "已动敌子": moved,
        "军旗": [
            [g.NAMES[home(i)], i + 1, "确定" if known else "可能"]
            for i, known in facts.flag_sites(pos, live).items()
        ],
        "棋盘": facts.diagram(pos),
        "地形": {
            "行营": sorted(i + 1 for i in g.CAMPS),
            "本部": sorted(i + 1 for i in g.HQ),
            "中央铁路": [i + 1 for i in range(len(g.POINTS)) if not home(i)],
        },
        "对手当前可攻（不含未证工兵转弯）": {
            g.NAMES[s]: sim.attacks(s, inferred_turns=False)
            for s in g.SEATS
            if s in live and s not in pos.friends
        },
        "合法行动": _actions(pos, menu, sim if view.get("_agent") else None),
    }


# A single contact can branch three ways. Four simultaneous previews of
# different attacks can exceed the generic 6k observation limit.
MOVE_LIMITS = Limits(result_chars=12_288, query_batches=2)

MOVE = (
    facts.RULES
    + intent.GUIDE
    + (
        "合法行动按己子起点列编号=终格，胜败从我看。工具中箭头由攻到守，若能动、若为工兵均为假设。"
        "我的行动效果按当时走前→刚走完列该子可攻目标、指向它的对方普通走法起格（只看线路，不判暗子能否动或胜负）。"
        '比较多个本军候选用compare，如{"tool":"compare","moves":[1,2]}。各战果是可能性，不按概率排序。先手指下家能在我再走前出手，仍能攻我指同一敌子走前走后都威胁我。可直接落子，缺信息再追查。'
        "攻击表中同一箭头两侧各格均相通。试走从实盘开始，暗子独立推演，未联算数量、后续亮旗和无棋出局。"
        "同军衔的字母跟着同一颗子走。落点〔东5〕指若我子走后留在该格，下家东5可吃或兑它，"
        "仅列无需假定军衔就能走到的攻击者，省略不保证安全。"
        '落子格式如{"tool":"play","move":1,"reason":"我想把他引出来，让队友腾个手。"}。'
        "没有要记的事就省略可选字段。reason留给自己和回放看，用第一人称讲我图什么、怕什么，别复述走法。"
        "指自己人用军衔全名，别念字母或格号。能打不等于一定打赢。猜测别当事实，改主意可以讲讲缘由。"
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
        **intent.personal(view.get("intent", {})),
        "上手计划": view["plan"],
        "上手实际结果": view.get("last_execution"),
        "棋盘": facts.diagram(Board(own)),
        "战报": _timeline(
            own, agent.recall(max(0, view["turn"] - 8), view["turn"]), agent
        ),
        "当前行动军可攻": sim.attacks(state["active"]),
    }
    tools = [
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


def converse(agent, data, fields, send, *, direct, trace):
    # Chat has no access to play, tactical memory, or the in-flight move draft.
    speak = Tool(
        "speak",
        "有问就回一句。只发表情时speech填空串。"
        if direct
        else "对全桌或指定昵称说一句话，speech可空。",
        fields,
        dict,
        terminal=True,
        advisory=("expression", "intensity", "delivery"),
    )
    silent = Tool("silent", "保持沉默。", _fields({}), dict, terminal=True)
    # Dialogue already contains a public transcript and a personality. A
    # second voice prompt or sampled catchphrases compete with the actual line.
    data = {
        key: value
        for key, value in data.items()
        if key
        not in (
            "你",
            "队友",
            "对手",
            "习惯",
            "词风参考",
            "上一刻心情",
            "心情",
            "我的过往交锋[步,攻方,守方,攻方结果]",
        )
    }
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
            "你跟三个熟人开黑，队友和你一起输赢。护短，挤兑冲对手。"
            + cue
            + "用你平时打字的口气，短半句也行，通常2到10字。别播报人名和战报，别用打气套话或客套反问收尾。"
            "聊天里的原话才算说过。按实战分清功劳，自己挪了不等于帮上忙。没赶上、看走眼都可以认。"
            "大家都听得到，不报军衔、格号、方位、旗位或计划。"
            "开口时一起选表情expression、情绪强度intensity（0到1），用delivery写这句怎么说。"
            "先体会这手对自己意味着什么，平时再稳也有绷不住的时候。"
            "delivery只写能听出的情绪和变化，如语速、气息、重音、尾音，短短一句中文。"
            "不写台词、人物、棋情或心理分析。只发表情时省略delivery。"
            '发言用{"tool":"speak",...}，沉默用{"tool":"silent"}。'
        ),
    )
