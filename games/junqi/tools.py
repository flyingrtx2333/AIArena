"""Bounded, side-effect-free queries over the exact same fog of war as the prompt."""

import json
from collections import deque
from heapq import heappop, heappush

from games.junqi import analysis, facts, table
from games.junqi import engine as g
from games.junqi.tactics import possible

HELP = (
    '复杂交战可先查一轮。工具名不是JSON字段，仅写入ask数组，例如"ask":["比较 2 5"]。最多3条，move暂选。无需查填[]。可查比较 2 5（按编号推演反吃接应）、'
    "棋子 35（格号履历）、路线 3 57、威胁 27、回忆 12（起始步）、试算 1 3（两走法对照）、拆雷 55（目标格）。需要更深推理可加“深算”。"
)


MENU_HELP = (
    "重点对照已执行比较，比较只查未列编号。能决定就填ask=[]。只为改变选择的新信息查一次，ask至多三个字符串，名称与参数空格分隔。"
    "比较或试算 后接1到4个编号，棋子、威胁、拆雷 后接格号，路线 起格 目标格，回忆 起始步。必要时可请求深算。"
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


def _missed_defense(pos, src, dst):
    crisis = pos.view.get("flag_emergency")
    if not crisis or pos.board[dst] or dst in pos.gates:
        return
    source, entry, flag = crisis["敌下手可进，随后可夺旗"]
    foe, gate = source - 1, entry - 1
    if dst == gate:
        return
    board = pos.board.copy()
    board[src], board[dst] = "", board[src]
    if gate not in g.destinations(board, foe):
        return
    board[foe], board[gate] = "", board[foe]
    rank = board[dst][1:]
    if gate not in g.destinations(board, dst):
        return f"若{source}进{entry}贴我旗{flag}，{rank}在{dst + 1}打不到{entry}"
    if all(g.duel(rank, r) < 0 for r in pos.enemy[foe]):
        return f"{rank}在{dst + 1}虽能打到{entry}，但对来敌所有可能身份都必败"


def risk_check(pos, menu, chosen):
    """One optional second look at a flag race. No scoring, replacement or veto."""
    src, dst = menu[chosen][:2]
    actual = pos.intruders | pos.ally_intruders
    probing = dst in pos.targets
    lone = analysis.last_army(pos)
    if lone and analysis.only_exit(pos, dst):
        return None
    if dst in g.HQ and lone:
        return {
            "暂选": [list(menu).index(chosen) + 1, src + 1, dst + 1],
            "复核": "你最后的活动子一旦入本部必然锁死或阵亡。夺掉一家后若另一家仍能走，下轮你会因无棋可走出局。先比较在本部外歼敌或守和。",
            "另有战果[编号,起,终,条件]": [
                [n, a + 1, b + 1, "留在本部外"]
                for n, (a, b, _) in enumerate(menu.values(), 1)
                if b not in g.HQ and not pos.board[b] and not pos.counters[a, b]
            ][:3],
        }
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
        if lone and b in g.HQ:
            continue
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
        elif not lone and analysis.flag_window(pos, a, b) and not probing:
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
            and (src, dst) not in pos.withdrawals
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
    if dst in pos.enemy and not probing:
        rank = pos.board[src][1:]
        removed = {r for r in pos.enemy[dst] if g.duel(rank, r) >= 0}
        ids = {m[:2]: n for n, m in enumerate(menu.values(), 1) if m[1] == dst}
        stronger = []
        for n, unit, origin, target, won, traded, risk in analysis.interceptions(
            pos, ids, analysis.gates(pos)
        ):
            if removed < set(won + traded):
                extra = "/".join(r for r in won + traded if r not in removed)
                reason = f"{unit}可多拦下{extra}。"
                if risk:
                    reason += f"同灭后还须防[入口,可能突入兵种]{risk}"
                stronger.append([n, origin, target, reason])
        if stronger:
            facts.extend(stronger)
            alerts.append("拦截失利可能来不及再挡。核对同格更强的替手和它离开后的防线")
    exposure = (
        pos.board[src].endswith("司令")
        and not pos.board[dst]
        and pos.counters[src, dst]
        and not actual
        and src not in pos.danger
        and dst not in pos.gates
        and (src, dst) not in pos.guards
    )
    if exposure and not pos.bomb_replies(src, dst):
        # Equal marshals would reveal both flags. A useful challenge
        # against the last opponent can be worth that symmetrical risk.
        alive = [s for s, p in pos.view["players"].items() if p["alive"]]
        if sum(s not in pos.friends for s in alive) == 1 and not pos.raiders:
            after = pos.board.copy()
            after[src], after[dst] = "", pos.board[src]
            threats = [
                j
                for j in g.destinations(after, dst)
                if j in pos.enemy and j not in g.HQ and "地雷" not in pos.enemy[j]
            ]
            if len(threats) > 1 or (
                threats
                and pos.view["quiet"] >= 12
                and len(alive) == 3
                and not pos.ally_intercepts
            ):
                exposure = False
    if exposure:
        alerts.append(
            (
                "司令从安全位置空走，若遭炸弹反击，我军立即亮旗。"
                if pos.bomb_replies(src, dst)
                else "司令若与敌司令同灭，双方亮旗。"
            )
            + "反击后格子为空，有接应也没有目标可反吃。先比较留在原位或低代价替手。"
        )
        for n, (a, b, _) in enumerate(menu.values(), 1):
            if b != dst or pos.board[a][1:] not in (
                "排长",
                "连长",
                "营长",
                "团长",
                "旅长",
                "师长",
            ):
                continue
            facts.append(
                [
                    n,
                    a + 1,
                    b + 1,
                    pos.board[a][1:] + "也能到同一格，有被反吃风险但不会亮旗",
                ]
            )
    cornered = False
    if (
        pos.board[src].endswith("工兵")
        and not actual
        and not probing
        and (dst in g.HQ or alerts)
    ):
        escapes = [
            (n, b)
            for n, (a, b, _) in enumerate(menu.values(), 1)
            if a == src
            and not pos.board[b]
            and b not in g.HQ
            and not pos.counters[a, b]
            and not analysis.scout_trap(pos, a, b)
        ]
        for n, b in sorted(escapes, key=lambda item: item[1] not in g.CAMPS)[:2]:
            facts.append(
                [
                    n,
                    src + 1,
                    b + 1,
                    "工兵进营避险" if b in g.CAMPS else "工兵可安全转场",
                ]
            )
        cornered = not escapes and all(
            b in g.HQ
            and b not in pos.targets
            or (b in pos.enemy and "地雷" not in pos.enemy[b] and b not in pos.targets)
            for b in pos.legal[src]
        )
        if cornered:
            alerts.append(
                "这名工兵已被困。进空本部就锁死，碰非雷必损，不能打赢移动子。可以先不动它。"
            )
    reinforce = False
    if not actual and not probing:
        if warning := _missed_defense(pos, src, dst):
            crisis = pos.view["flag_emergency"]
            routes = crisis["应对直冲"] or crisis["仅当敌缓一手才赶得上"]
            if routes and not any(
                path[:2] == [src + 1, dst + 1] for _, _, path, _ in routes
            ):
                return {
                    "暂选": [list(menu).index(chosen) + 1, src + 1, dst + 1],
                    "风险": [warning],
                    "旗防": crisis,
                    "复核": "核对原选能否阻断突入。直冲来不及挡时，比较对手缓一手时谁能赶回，以及能否抢先夺旗。由你定案。",
                }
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
    # A change of plan needn't erase an earlier approach. Ask about the
    # opportunity cost only on an otherwise quiet move, never during a rescue.
    staged = []
    if (
        not actual
        and not probing
        and not pos.raiders
        and not reinforce
        and not pos.board[dst]
        and dst not in pos.gates
        and dst not in g.HQ
        and src not in pos.danger
        and (src, dst) not in pos.guards
        and (src, dst) not in pos.routes
        and not alerts
        and not facts
    ):
        ids = {m[:2]: i for i, m in enumerate(menu.values(), 1)}
        for turn, a, b in analysis.staged_entries(pos):
            staged.append([turn, ids[a, b], preview(pos, a, b)])
            if len(staged) == 2:
                break
    deferred = []
    if (
        not staged
        and not facts
        and not alerts
        and not pos.board[dst]
        and dst not in g.HQ
        and dst not in pos.gates
        and (src, dst) not in pos.guards
        and src not in pos.danger
        and pos.view["quiet"] >= 7
    ):
        ids = {m[:2]: i for i, m in enumerate(menu.values(), 1)}
        # A staged breach need not threaten a mobile enemy on the very next
        # move. Keep independent safety and flag checks above in force.
        if pos.board[src].endswith("炸弹") and any(
            n == ids[src, dst] and not hits and relay
            for n, _, hits, relay, _ in analysis.bomb_routes(pos, ids).get(
                analysis.BOMB_LINES, ()
            )
        ):
            return None
        lines = analysis.attack_options(pos, ids)
        if lines and not any(
            path[:2] == [src + 1, dst + 1] for _, _, path, *_ in lines
        ):
            shadow = pos.board.copy()
            shadow[src], shadow[dst] = "", pos.board[src]
            if not (
                set(g.destinations(shadow, dst))
                & pos.enemy.keys() - pos.legal[src].keys()
            ):
                deferred = lines
    if alerts and not reinforce:
        alternatives = sorted(
            (
                (pos.scores[a, b], i, a, b)
                for i, (a, b, _) in enumerate(menu.values(), 1)
                if (a, b) != (src, dst)
                and not (lone and b in g.HQ)
                and not analysis.alerts(pos, a, b)
            ),
            reverse=True,
        )
        for _, i, a, b in alternatives[:3]:
            facts.append([i, a + 1, b + 1, pos.board[a][1:] + pos.notes[a, b]])
    if not facts and not alerts and not deferred and not staged:
        return None
    tempo = any(a.startswith("连续占自家营") for a in alerts)
    loss = ""
    if "末名工兵试非雷" in alerts:
        loss = f"{dst + 1}绝非地雷也不是旗。无论对方是谁，{src + 1}的最后工兵都会从盘上消失，本军再无工兵可拆雷或拐弯。"
    elif "工兵碰非雷至多同灭" in alerts:
        loss = f"{dst + 1}绝非雷旗。这一撞必损工兵，不能占格或继续开路。敌若不是工兵或炸弹，仍会留在原地。"
    elif "交战必败" in alerts:
        loss = f"{pos.board[src][1:]}必定阵亡，敌子必定留在{dst + 1}，不能清障。"
    mine = {}
    if (
        any(
            x.startswith(("主力试雷", "非旗口试雷", "再撞未动守子", "小子试雷"))
            for x in alerts
        )
        and not loss
    ):
        unit = pos.board[src][1:]
        price = ("最后一枚" if pos.field[unit] == 1 else "") + unit
        ids = {m[:2]: i for i, m in enumerate(menu.values(), 1)}
        paths = analysis.clearance(pos, ids, dst) or analysis.bomb_routes(pos, ids, dst)
        mine = {
            "试雷代价": (
                f"{dst + 1}未排除地雷。若是雷，{price}阵亡，雷仍在，通道没开。"
                "只看到自己阵亡也未必能确认是雷。"
                + ("即使吃赢，下一手也摸不到旗。" if dst not in pos.gates else "")
                + ("阵亡会公开军旗。" if unit == "司令" else "")
            ),
            "本手能占格的条件": analysis.entry_condition(pos, src, dst),
            **(
                {"旗口雷数下界": bounds}
                if (bounds := analysis.mine_blockade(pos))
                else {}
            ),
            "该处拆雷": paths
            or "目前没有畅通的短工兵路线。比较先让路、牵制或改攻另一处。",
        }
        review = (
            "仅为试探、搜集信息、缩短静态路线，不值得白送一枚。"
            "重新比较不撞疑雷的走法。如果只有立即强攻才来得及救旗或抢先结束比赛，"
            "自己决定是否下注，并说明等一手会错过什么。"
        )
    elif any(x.startswith("工兵落点受攻") for x in alerts):
        review = (
            "空走不会侦察出身份。若对方先吃，原定拆雷就无法执行。"
            "比较能否先消除反击源或安全接近；若要牺牲，确认换来的抢旗、救旗或接力机会。"
        )
    elif any(x.startswith("追撞强子") for x in alerts):
        review = (
            "之前赢过是线索，不能断言军衔。队友的暗子大小未知，不能认定比你的弱。"
            "比较换更有把握的子、调炸弹、绕开打另一家。若只是再试一次且没有后续战果，优先换手。"
        )
    elif any(x.startswith("工兵盲拆") for x in alerts):
        review = (
            "工兵只有撞到真雷才能活着占格。此格未证雷也没贴明旗，"
            "若它不是雷，或刚拆掉就被拦，哪枚子能立即利用这条路？优先比较先送接应、换线或打另一处。"
        )
    elif cornered:
        review = "比较其他棋子，让对方花一手来吃；只有能兑走关键子、抢节奏或救旗才考虑牺牲。不要在两种徒劳的自损之间换。"
    elif dst in g.HQ and dst not in pos.targets:
        review = (
            "这里已排除军旗，进入就再也出不来，不能从这里接应。"
            "本部里的子本来就不能动，打它不能消除任何贴旗威胁。"
            "先比较保留行动子去抢真旗、救旗或截击能移动的敌人。"
        )
    elif exposure:
        review = (
            ("此假设不代表敌子一定是炸弹。" if pos.bomb_replies(src, dst) else "")
            + "先比较能否立刻救旗、抢旗、强制兑掉关键子。若只是普通占位，优先改用低代价替手。最终决定权归你。"
        )
    elif staged:
        review = "前线已经到位。比较现在贴本部与先调兵一手的得失，核对谁能先拦。若暂缓，在plan写明理由。"
    elif any(a.startswith("重复调动") for a in alerts):
        review = "这手折返。空走不侦察也不拆雷。若无明确攻防收益，改选能让主力展开、腾出线路或新增攻击目标的一手。"
    elif deferred:
        review = (
            f"已{pos.view['quiet']}步未交战。原选没有新增可打的敌子。"
            "比较能马上接战、与队友夹击或切入的方案。若坚持调兵，核实能具体防谁，或下手从哪格打谁。"
            "别为交战送子，最终由你判断。"
        )
    elif tempo:
        review = "对手在外面调兵，继续缩在家里可能丢掉先手。检查战局研判中的展开路线，若不能指出具体拦截对象或下一手突破口，换一个能施压的方案，并在plan里写下一手目标。"
    else:
        review = "比较双方最快夺旗时机、确定性和代价。无战术补偿的必败交战请改选，保留末工兵。核实棋子和终点，最终决定权归你。"
    return {
        "暂选": [list(menu).index(chosen) + 1, src + 1, dst + 1],
        "原选后果": preview(pos, src, dst),
        **({"风险": alerts} if alerts else {}),
        "另有战果[编号,起,终,条件]": facts,
        **({"仍能贴本部[到位步,编号,后果]": staged} if staged else {}),
        **(
            {
                "确定代价": loss,
                "决策要求": "先找不损失这枚子的替手。若不能救旗、强拆关键堵点或争到具体先手，改选其他合法行动。若坚持牺牲，plan写清换来的战果，后续不能再使用阵亡的子。",
            }
            if loss
            else {}
        ),
        **(
            {"抢先手[编号,子,静态逐手格,时机,目标,队友可达起点,首手反击源]": deferred}
            if deferred
            else {}
        ),
        "复核": review,
        **mine,
    }


def simulation_context(pos, menu, replies):
    """Interpret only the moves actually sampled, using the same masked view."""
    if pos.view.get("facts"):
        return {}
    numbers = {
        line[0]
        for q, answer in replies
        if q.startswith("试算") and isinstance(answer, list)
        for line in answer
    }
    if not numbers:
        return {}
    rows = {}
    for n, (src, dst, _) in enumerate(menu.values(), 1):
        if n not in numbers:
            continue
        rank = pos.board[src][1:]
        facts = analysis.alerts(pos, src, dst)
        if warning := _missed_defense(pos, src, dst):
            facts.append(warning)
        if rank == "工兵" and "地雷" in pos.enemy.get(dst, ()):
            facts.append(
                "必为雷"
                if pos.enemy[dst] == ("地雷",)
                else "仅真雷能占格，若猜错原路可能仍堵"
            )
        if pos.counters[src, dst] and (
            not pos.board[dst] or any(g.duel(rank, r) > 0 for r in pos.enemy[dst])
        ):
            facts.append(
                "存活受攻于" + "/".join(str(i + 1) for i in pos.counters[src, dst])
            )
        rows[n] = [rank, src + 1, dst + 1, *facts]
    return {
        **(
            {"旗防": pos.view["flag_emergency"]}
            if pos.view.get("flag_emergency")
            else {}
        ),
        "试算列": "编号,样本,当场失利,一轮后同格同级己子仍在,灭敌军次,我队出局次,轮数",
        "试算走法[子,起,终,条件]": rows,
        "注意": "样本不代表胜率。比较先手收益与失败后谁接应。可另选菜单中未试算的走法。",
    }


def finish(
    messages, replies=None, review=None, *, coded=False, proposal=None, context=None
):
    """The second pass is a final order only. Never resubmit the provisional move."""
    draft = dict(proposal or {})
    evidence = {
        "来源": "对局程序·工具结果和复核，仍由你本人落子",
        "定案": "现在只提交最终决策，不要再提问，ask填空数组。",
    }
    if review:
        if "route" not in draft or "move" in draft:
            draft["move"] = review["暂选"][0]
            if coded:
                draft["move"] = f"M{draft['move']}"
        evidence.update(review)
    if replies:
        draft["ask"] = [q for q, _ in replies]
        evidence["查询结果"] = replies
        evidence.update(context or {})
    return [
        *messages,
        {
            "role": "assistant",
            "content": json.dumps(draft, ensure_ascii=False),
        },
        {
            "role": "user",
            "content": json.dumps(evidence, ensure_ascii=False, separators=(",", ":")),
        },
    ]


def result_label(enemy, result):
    # The outcome belongs to the attacker. "东攻克" wrongly suggests that
    # the defender won when the northern army captured an eastern piece.
    return f"攻{g.NAMES[enemy]}，{result}" if enemy else result


def _record(view, row):
    names = view.get("names", g.NAMES)
    t, side, a, b, other, result = row[:6]
    if result == "投降":
        return [t, g.NAMES[side], result]
    entry = [t, g.NAMES[side], a + 1, b + 1, result_label(other, result)]
    if lost := view.get("losses", {}).get(t):
        entry.append("我损" + lost)
    for line in table.journal_chat(row):
        entry.append(
            names[line["seat"]]
            + "对"
            + names.get(line.get("to"), "全桌")
            + "："
            + line["quip"]
        )
    return entry


def history(view):
    """Full settled transcript, also for old saves with only a rolling log."""
    records = {row[0]: _record(view, row) for row in view.get("journal", ())}
    for event in view["log"]:
        if event["turn"] not in records and event.get("path"):
            path = event["path"]
            row = [
                event["turn"],
                event["seat"],
                path[0],
                path[-1],
                event["enemy"],
                event["outcome"],
            ]
            records[row[0]] = _record(view, row)
    rows = [records[t] for t in sorted(records)]
    if len(rows) == view["turn"] and all(i == row[0] for i, row in enumerate(rows, 1)):
        return {"全部棋谱": rows}
    return {"存档棋谱（有缺步）": rows}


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
    equal depth. Never assume a bomb survives an exchange. Do not advertise
    paths requiring a blind mine probe as shortcuts when a scout can help. The
    full legal menu and explicit single-move analysis still include them.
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
                        if "地雷" in pos.enemy[dst] and (
                            unit[1:] in ("司令", "军长", "师长", "旅长")
                            or analysis.side_probe(pos, unit[1:], dst)
                        ):
                            continue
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
    if dst in pos.gates and (condition := analysis.entry_condition(pos, src, dst)):
        result["占格前提"] = condition + "。未取胜不能贴旗"
    if sample := analysis.opening_matchup(pos, rank, dst):
        result["若对手未换位，兼容公开阵型[胜,换,负]，非定论"] = sample
    if follow := analysis.engineer_followup(pos, src, dst):
        result["拆后接力"] = follow
    if rank == "工兵" and ranks and not {"旗", "地雷"}.intersection(ranks):
        result["确定"] = (
            "工兵同灭能清除贴旗来敌，代价是损失拆雷子"
            if analysis.trades_for_flag(pos, src, dst)
            else "必损工兵，无论如何都不能占领此格，不能当拆雷算"
        )
    if dst in pos.targets and dst not in pos.confirmed:
        result["试旗代价"] = "若扑空，即使攻克也永久不能移动"
    if dst in g.HQ or (ranks and "胜" not in results):
        return result
    board = pos.board.copy()
    board[dst], board[src] = board[src], ""
    hits = pos.counters[src, dst]
    result["若存活可被反击"] = [i + 1 for i in hits]
    if hits and rank == "工兵" and not ranks:
        result["确定"] = (
            f"此格是空的，没拆雷。{len(hits)}处敌子可能先吃掉工兵；没有能被工兵打赢的可移动棋子"
        )
        result["同一工兵无直接反击的空格"] = [
            b + 1
            for b in pos.legal[src]
            if not pos.board[b] and b not in g.HQ and not pos.counters[src, b]
        ][:6]
    if hits:
        if stops := analysis.gate_stops(pos, src, dst):
            result["当前可确定拦截[来源,反击后果]"] = [
                [
                    i + 1,
                    "我方单失"
                    if all(g.duel(r, rank) > 0 for r in pos.enemy[i])
                    else "同灭"
                    if all(g.duel(r, rank) == 0 for r in pos.enemy[i])
                    else "我方单失或同灭",
                ]
                for i in stops
            ]
        if survivors := pos.surviving_replies(src, dst):
            result["敌反吃后仍存活才可接力"] = [
                i + 1 for i in pos.backup_at(src, dst, survivors)
            ]
        else:
            result["反击上限"] = "只能同灭，无法再反吃"
        if bombs := pos.bomb_replies(src, dst):
            result["可能炸掉进攻子且无从反吃"] = [i + 1 for i in bombs]
    if exposed := pos.unsupported.get((src, dst)):
        result["若为大子本军可能无法换回"] = [i + 1 for i in exposed]
    targets = [i for i in g.destinations(board, dst) if i in pos.enemy and i != dst]
    if rank == "工兵":
        # Reach does not mean a scout can win. Keep risky clearing moves
        # distinct from stepping onto a flag or trading with another scout.
        result["若存活下手可试雷旗"] = [
            i + 1 for i in targets if {"地雷", "旗"}.intersection(pos.enemy[i])
        ]
        trades = [
            i + 1
            for i in targets
            if not {"地雷", "旗"}.intersection(pos.enemy[i])
            and {"工兵", "炸弹"}.intersection(pos.enemy[i])
        ]
        if trades:
            result["下手至多同灭"] = trades
    else:
        result["下手可进攻"] = [i + 1 for i in targets]
    if (src, dst) in pos.guards:
        result["守旗"] = "封路或有机会反吃旗前来敌"
    if (src, dst) in pos.opens_rail:
        result["风险"] = "放开旗前铁路，失去反吃接应"
    if pos.direct_raiders and (src, dst) not in pos.guards and not pos.board[dst]:
        result["风险"] = "没封住旗前直达路线，来敌不必是工兵"
    return result


def query(pos, menu, calls, *, deep=False):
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
        if name == "深算" and not args:
            response = "再算最影响决定的一处分歧，直接定案"
        elif values and len(values) == len(args):
            if (
                pos.view.get("facts")
                and name in ("比较", "试算")
                and len(values) <= 4
                and all(1 <= i <= len(moves) for i in values)
            ):
                response = {
                    i: facts.inspect_move(
                        pos, *moves[i - 1][:2], simulate=name == "试算"
                    )
                    for i in dict.fromkeys(values)
                }
            elif (
                name == "比较"
                and len(values) <= 4
                and all(1 <= i <= len(moves) for i in values)
            ):
                ready = set(pos.view.get("compared", ()))
                response = {
                    i: "见重点对照同编号，反击和接应无变化"
                    if i in ready
                    else preview(pos, *moves[i - 1][:2])
                    for i in dict.fromkeys(values)
                }
            elif (
                name == "试算"
                and len(values) <= 4
                and all(1 <= i <= len(moves) for i in values)
            ):
                response = (
                    analysis.compare(
                        pos, {i: moves[i - 1][:2] for i in values}, deep=deep
                    )
                    or "没有可靠样本"
                )
            elif name == "拆雷" and len(values) == 1 and 1 <= values[0] <= 120:
                if pos.view.get("facts"):
                    response = {
                        pos.board[src][1:] + str(src + 1): route(
                            pos, src, values[0] - 1
                        )
                        for src in pos.legal
                        if pos.board[src][1:] in ("工兵", "炸弹")
                    } or "没有可动工兵或炸弹"
                else:
                    ids = {m[:2]: i for i, m in enumerate(moves, 1)}
                    response = (
                        analysis.clearance(pos, ids, values[0] - 1)
                        or analysis.bomb_routes(pos, ids, values[0] - 1)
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
