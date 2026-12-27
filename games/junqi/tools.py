"""Bounded, side-effect-free queries over the exact same fog of war as the prompt."""

import json
from collections import deque
from heapq import heappop, heappush

from games.junqi import analysis
from games.junqi import engine as g
from games.junqi.tactics import possible

HELP = (
    '复杂交战可先查一轮。工具名不是JSON字段，仅写入ask数组，例如"ask":["比较 2 5"]。最多3条，move暂选。无需查填[]。可查比较 2 5（按编号推演反吃接应）、'
    "棋子 35（格号履历）、路线 3 57、威胁 27、回忆 12（起始步）、试算 1 3（两走法对照）、拆雷 55（目标格）。"
)


def discard_tool_echoes(command, routes):
    """Some text gateways copy the tool legend as extra response keys.

    Only ignore inert labels after checking both parts of the order. Never
    translate free-form commentary into a command or an extra tool invocation.
    """
    n = command.get("move")
    if (
        type(n) is not int
        or not 1 <= n <= len(routes)
        or command.get("route") != routes[n - 1]
        or command.get("ask") != []
    ):
        return
    for name in ("比较", "棋子", "路线", "威胁", "回忆", "试算", "拆雷"):
        if isinstance(command.get(name), str):
            del command[name]


def risk_check(pos, menu, chosen):
    """One optional second look at a flag race. No scoring, replacement or veto."""
    src, dst = menu[chosen][:2]
    actual = pos.intruders | pos.ally_intruders
    probing = dst in pos.targets
    if dst in pos.confirmed:
        return None
    if (
        not actual
        and analysis.flag_window(pos, src, dst)
        and not any(b in pos.confirmed for _, b, _ in menu.values())
    ):
        return None
    if (
        dst in actual
        and pos.enemy[dst]
        and all(g.duel(pos.board[src][1:], r) >= 0 for r in pos.enemy[dst])
    ):
        return None
    facts = []
    for number, (a, b, _) in enumerate(menu.values(), 1):
        if (a, b) == (src, dst):
            continue
        rank = pos.board[a][1:]
        if b in pos.confirmed:
            reason = "可立刻淘汰敌军"
        elif (
            b in actual
            and pos.enemy[b]
            and all(g.duel(rank, r) >= 0 for r in pos.enemy[b])
        ):
            reason = "必能清除已贴旗的敌子"
        elif actual:
            continue
        elif analysis.flag_window(pos, a, b) and not probing:
            reason = f"{rank}确定能贴明旗，接下来可夺旗。仍要检查敌方反击，但不能把疑炸当成必炸"
        elif probing:
            if (
                b != dst
                or pos.board[src][1:] not in ("司令", "军长", "师长")
                or rank not in ("排长", "连长", "营长", "团长", "旅长")
            ):
                continue
            reason = f"{rank}也可试同一处，猜错不会锁死主力"
        elif b in pos.targets:
            reason = "中则淘汰一军，错则坐实另一旗位"
        elif (
            dst not in pos.retake
            and b in pos.retake
            and pos.enemy[b]
            and all(g.duel(rank, r) >= 0 for r in pos.enemy[b])
        ):
            reason = "接力必能清除旗口移动子，存活即可攻本部"
        elif (
            (src, dst) in pos.guard_risks
            and (a, b) in pos.guard_risks
            and pos.guard_risks[a, b] < pos.guard_risks[src, dst]
            and not pos.counters[a, b]
        ):
            reason = f"{rank}有掩护，能挡下更多军衔的直冲"
        elif (
            pos.raiders
            and (a, b) in pos.guards
            and (src, dst) not in pos.guards
            and (not pos.board[dst] or (pos.direct_raiders and dst not in pos.raiders))
            and dst not in pos.gates
        ):
            reason = (
                f"{rank}封路或接应旗前反击"
                if pos.direct_raiders
                else "防可能的工兵抢旗"
            )
        elif (
            (a, b) in pos.redeploy
            and (src, dst) in pos.loops | pos.opens_rail
            and not pos.raiders
            and dst not in pos.gates
        ):
            reach, _, freed = pos.redeploy[a, b]
            reason = f"{rank}已闲置{pos.reserves[a]}手，转场后可达{reach}格"
            if freed:
                reason += "，给友军让路"
        else:
            continue
        facts.append([number, a + 1, b + 1, reason])
    alerts = analysis.alerts(pos, src, dst)
    reinforce = False
    if not actual and not probing:
        covers = analysis.reinforce(
            pos, {m[:2]: i for i, m in enumerate(menu.values(), 1)}
        )
        for source, flag, entry, n, rank, a, b, improved in covers:
            if (
                dst == entry - 1
                or (src, dst) == (a - 1, b - 1)
                or (src, dst) in pos.guards
            ):
                continue
            if dst == source - 1 and all(
                g.duel(pos.board[src][1:], r) >= 0 for r in pos.enemy[dst]
            ):
                continue
            reinforce = True
            alerts.append(
                f"若{source}进{entry}贴旗{flag}，原守子未必打得过。下轮才调兵可能来不及"
            )
            facts.append([n, a, b, f"{rank}可提前接应，多挡{'/'.join(improved)}"])
    if alerts and not reinforce:
        alternatives = sorted(
            (
                (pos.scores[a, b], i, a, b)
                for i, (a, b, _) in enumerate(menu.values(), 1)
                if (a, b) != (src, dst) and not analysis.alerts(pos, a, b)
            ),
            reverse=True,
        )
        for _, i, a, b in alternatives[:3]:
            facts.append([i, a + 1, b + 1, pos.board[a][1:] + pos.notes[a, b]])
    if not facts and not alerts:
        return None
    tempo = any(a.startswith("连续占自家营") for a in alerts)
    loss = ""
    if "末名工兵试非雷" in alerts:
        loss = f"{dst + 1}绝非地雷也不是旗。无论对方是谁，{src + 1}的最后工兵都会从盘上消失，本军再无工兵可拆雷或拐弯。"
    elif "交战必败" in alerts:
        loss = f"{pos.board[src][1:]}必定阵亡，敌子必定留在{dst + 1}，不能清障。"
    return {
        "暂选": [list(menu).index(chosen) + 1, src + 1, dst + 1],
        "原选后果": preview(pos, src, dst),
        **({"风险": alerts} if alerts else {}),
        "另有战果[编号,起,终,条件]": facts,
        **(
            {
                "确定代价": loss,
                "决策要求": "先找不损失这枚子的替手。若不能救旗、强拆关键堵点或争到具体先手，改选其他合法行动。若坚持牺牲，plan写清换来的战果，后续不能再使用阵亡的子。",
            }
            if loss
            else {}
        ),
        "复核": "对手在外面调兵，继续缩在家里可能丢掉先手。检查战局研判中的展开路线，若不能指出具体拦截对象或下一手突破口，换一个能施压的方案，并在plan里写下一手目标。"
        if tempo
        else "比较双方最快夺旗时机、确定性和代价。无战术补偿的必败交战请改选，保留末工兵。核实棋子和终点，最终决定权归你。",
    }


def finish(messages, replies=None, review=None):
    """The second pass is a final order only. Never resubmit the provisional move."""
    system, data = messages
    final = dict(
        system,
        content=system["content"].replace(HELP, "现在只提交最终决策，不要再提问。"),
    )
    draft = {}
    evidence = {}
    if review:
        draft["move"] = review["暂选"][0]
        evidence.update(review)
    if replies:
        draft["ask"] = [q for q, _ in replies]
        evidence["查询结果"] = replies
    return [
        final,
        data,
        {
            "role": "assistant",
            "content": json.dumps(draft, ensure_ascii=False),
        },
        {
            "role": "user",
            "content": json.dumps(evidence, ensure_ascii=False, separators=(",", ":")),
        },
    ]


def _record(view, row):
    names = view.get("names", g.NAMES)
    t, side, a, b, other, result, *speech = row
    entry = [t, g.NAMES[side], a + 1, b + 1, g.NAMES.get(other, "") + result]
    if lost := view.get("losses", {}).get(t):
        entry.append("我损" + lost)
    if speech and speech[0]:
        entry.append(
            names[side] + "对" + names.get(speech[1], "全桌") + "：" + speech[0]
        )
    if len(row) > 9:
        entry.extend(
            names[r["seat"]] + "：" + r["quip"] for r in row[9] if r.get("quip")
        )
    return entry


def inspect(view, i):
    piece = view["board"][i]
    if not piece:
        return "空格"
    track = view.get("tracks", {}).get(i, {})
    current = i
    history = []
    for row in reversed(view.get("journal", ())):
        _, seat, a, b, other, result = row[:6]
        if b != current:
            continue
        if other == piece[0] and result == "失利":
            history.append(_record(view, row))
        elif seat == piece[0] and result in ("行军", "攻克", "夺旗"):
            history.append(_record(view, row))
            current = a
        else:
            break
        if len(history) == 10:
            break
    return {
        "军": g.NAMES[piece[0]],
        "候选": possible(view, i),
        **(
            {"本席疑标": mark["ranks"]}
            if (mark := view.get("marks", {}).get(i))
            else {}
        ),
        "起点": track.get("origin", i) + 1
        if track or view.get("tracked_from_start") or not view["turn"]
        else None,
        "近期履历": history[::-1] or [j + 1 for j in track.get("trail", [])],
        "胜": track.get("wins", 0),
        "击败我": track.get("defeated", []),
    }


def threats(pos, dst):
    """Separate direct attacks from hypothetical turning engineers."""
    board = pos.board.copy()
    if dst in g.CAMPS:
        return "占营免攻"
    board[dst] = pos.seat + "连长"
    direct, scouts = [], []
    for src, ranks in pos.enemy.items():
        if src == dst or ranks == ("地雷",):
            continue
        if dst in g.destinations(board, src):
            direct.append(src + 1)
        elif "工兵" in ranks:
            old = board[src]
            board[src] = old[0] + "工兵"
            if dst in g.destinations(board, src):
                (direct if ranks == ("工兵",) else scouts).append(src + 1)
            board[src] = old
    return {"可达": direct, "若为工兵": scouts}


def route(pos, src, goal):
    """Shortest legal path in plies with stationary blockers and no assumed captures."""
    board = pos.board.copy()
    unit = board[src]
    if not unit.startswith(pos.seat) or goal == src:
        return "需指定己子与另一格"
    board[src] = ""
    pending = deque([(src, [src + 1])])
    seen = {src}
    while pending:
        i, path = pending.popleft()
        board[i] = unit
        steps = g.destinations(board, i)
        board[i] = ""
        if goal in steps:
            return {"静态逐手落点": [*path, goal + 1], "末步需交战": bool(board[goal])}
        for j in steps:
            if not board[j] and j not in seen:
                seen.add(j)
                pending.append((j, [*path, j + 1]))
    return "无不经交战的通路"


def advances(pos, ids, horizon=5):
    """One short approach per possible HQ, conditional on winning marked fights.

    Other pieces stand still. Start from each mobile piece separately so a scout
    cannot pass its ability to another piece. Prefer fewer contested squares at
    equal depth. Never assume a bomb survives an exchange.
    """
    targets = set(pos.targets)
    found = {}
    for src in pos.legal:
        unit = pos.board[src]
        board = pos.board.copy()
        board[src] = ""
        pending = [(0, 0, (src,), ())]
        seen = set()
        while pending:
            depth, fights, path, risks = heappop(pending)
            i = path[-1]
            if i in seen or depth >= horizon:
                continue
            seen.add(i)
            old, board[i] = board[i], unit
            next_steps = g.destinations(board, i)
            board[i] = old
            for dst in next_steps:
                if dst in seen:
                    continue
                if dst in targets:
                    first = (src, path[1] if depth else dst)
                    line = (
                        depth + 1,
                        fights,
                        len(pos.counters[first]),
                        (*path, dst),
                        risks,
                    )
                    if dst not in found or line < found[dst]:
                        found[dst] = line
                elif dst not in g.HQ and depth + 1 < horizon:
                    obstacles = risks
                    if board[dst]:
                        if not any(g.duel(unit[1:], r) > 0 for r in pos.enemy[dst]):
                            continue
                        obstacles = (*risks, dst)
                    heappush(
                        pending, (depth + 1, len(obstacles), (*path, dst), obstacles)
                    )
    return [
        [ids[path[:2]], [i + 1 for i in path], [i + 1 for i in risks], hits]
        for _, (_, _, hits, path, risks) in sorted(found.items())
    ]


def preview(pos, src, dst):
    rank = pos.board[src][1:]
    ranks = pos.enemy.get(dst, ())
    results = {}
    for other in ranks:
        outcome = {0: "同灭", 1: "胜", -1: "负"}[g.duel(rank, other)]
        results.setdefault("夺旗" if other == "旗" else outcome, []).append(other)
    result = {"走法": [rank, src + 1, dst + 1], "分支": results or "行军"}
    if dst in pos.targets and dst not in pos.confirmed:
        result["试旗代价"] = "若扑空，即使攻克也永久不能移动"
    if dst in g.HQ or (ranks and "胜" not in results):
        return result
    board = pos.board.copy()
    board[dst], board[src] = board[src], ""
    hits = pos.counters[src, dst]
    result["若存活可被反击"] = [i + 1 for i in hits]
    if hits:
        result["敌反吃后仍存活才可接力"] = [
            i + 1 for i in pos.backup_at(src, dst, hits)
        ]
        if bombs := pos.bomb_replies(src, dst):
            result["可能炸掉进攻子且无从反吃"] = [i + 1 for i in bombs]
    if exposed := pos.unsupported.get((src, dst)):
        result["若为大子本军可能无法换回"] = [i + 1 for i in exposed]
    result["下手可进攻"] = [
        i + 1 for i in g.destinations(board, dst) if i in pos.enemy and i != dst
    ]
    if (src, dst) in pos.guards:
        result["守旗"] = "封路或有机会反吃旗前来敌"
    if (src, dst) in pos.opens_rail:
        result["风险"] = "放开旗前铁路，失去反吃接应"
    if pos.direct_raiders and (src, dst) not in pos.guards and not pos.board[dst]:
        result["风险"] = "没封住旗前直达路线，来敌不必是工兵"
    return result


def query(pos, menu, calls):
    """Portable JSON tool protocol. Never accept paths, state, or a seat from the caller."""
    if not isinstance(calls, list):
        return []
    moves = list(menu.values())
    replies = []
    for question in calls[:3]:
        if not isinstance(question, str) or not 1 <= len(question) <= 40:
            continue
        name, *args = question.replace("：", " ").replace(",", " ").replace(
            "，", " "
        ).split() or [""]
        values = [int(arg) for arg in args if arg.isdecimal() and len(arg) <= 3]
        response = "参数无效"
        if values and len(values) == len(args):
            if (
                name == "比较"
                and len(values) <= 4
                and all(1 <= i <= len(moves) for i in values)
            ):
                response = {i: preview(pos, *moves[i - 1][:2]) for i in values}
            elif (
                name == "试算"
                and len(values) <= 4
                and all(1 <= i <= len(moves) for i in values)
            ):
                response = (
                    analysis.compare(pos, {i: moves[i - 1][:2] for i in values})
                    or "没有可靠样本"
                )
            elif name == "拆雷" and len(values) == 1 and 1 <= values[0] <= 120:
                response = (
                    analysis.clearance(
                        pos, {m[:2]: i for i, m in enumerate(moves, 1)}, values[0] - 1
                    )
                    or "未找到短通路"
                )
            elif (
                name == "回忆"
                and len(values) == 1
                and 1 <= values[0] <= pos.view["turn"]
            ):
                n = values[0]
                response = {
                    "记录": [
                        _record(pos.view, r)
                        for r in pos.view.get("journal", [])
                        if n <= r[0] < n + 8
                    ],
                    "个人笔记": [
                        r
                        for r in pos.view.get("notes", {}).get("events", [])
                        if n <= r[0] < n + 8
                    ],
                }
            elif all(1 <= i <= len(pos.board) for i in values):
                i = values[0] - 1
                if name == "棋子" and len(values) == 1:
                    response = inspect(pos.view, i)
                if name == "威胁" and len(values) == 1:
                    response = threats(pos, i)
                if name == "路线" and len(values) == 2:
                    response = route(pos, i, values[1] - 1)
        replies.append(
            [
                " ".join([name, *args]) if response != "参数无效" else "未知查询",
                response,
            ]
        )
    return replies
