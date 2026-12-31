"""Retrieve table talk and settled evidence. Never send a board or notebook to chat."""

import re

from aiarena.cast import expressions
from games.junqi import engine as g
from games.junqi import memory, persona

HELP = re.compile(r"救|支援|帮|搭把手|接应|配合|掩护|撑不住|顶不住|快来|回防|联手|夹击")
PLAN = re.compile(
    r"进攻|干掉|夺.{0,12}旗|拿下|攻打|去打|去吃|去冲|去拆|怎么[打走下办防救攻]|咋[打走下办]|打谁|打哪|能打|该不该|要不要|思路|计划|打算|建议|为啥|为什么|你说好"
)
INTEL = re.compile(
    r"消息|信息|情报|线索|发现|有啥|知道|局势|形势|战况|注意|危险|威胁|小心|看法|看出来|怎么看|谁强|大子|标记"
)
PIECE = re.compile(r"这[个颗枚子]|那[个颗枚子]|多大|什么子|是啥|是雷|是炸|39|40")
FOLLOW = re.compile(
    r"然后呢|还有呢|后来呢|所以呢|哪[个颗枚]|你说的|真的吗|怎么说|接着说|凭啥|为啥|为什么|刚才|之前|上次|还记得|说好"
)


def action_request(line, target):
    """Use the same topic classification for routing and evidence retrieval."""
    words = line.get("quip", "")
    return bool(target and line.get("to") == target and (HELP.search(words) or PLAN.search(words)))


def key(line):
    return line.get("id") or f"{line['turn']}:{line['seat']}"


def _speech(line):
    face = expressions.NAMES.get(line.get("expression"))
    return line.get("quip", "") + (f"（{face}）" if face else "")


TRANSCRIPT = "本局公开聊天[步,谁,对谁,内容,可选引用第几条]"
CHAT_WINDOW = 12


def transcript(data, history, names):
    """Number only visible messages in the window, keeping full history for _thread."""
    recent = []
    for line in reversed(history):
        if line.get("quip", "").strip():
            recent.append((line, _speech(line)))
            if len(recent) == CHAT_WINDOW:
                break
    rows, indices = [], {}
    for line, text in reversed(recent):
        row = [line["turn"], names[line["seat"]], names.get(line.get("to"), "全桌"), text]
        if quote := indices.get(line.get("quote")):
            row.append(quote)
        rows.append(row)
        indices[key(line)] = len(rows)
    if rows:
        data[TRANSCRIPT] = rows


def _thread(data, history, question, seat, names):
    sender = question["seat"]
    pair = {sender, seat}
    past = []
    for row in history:
        if key(row) == key(question):
            break
        past.append(row)
    by_id = {key(r): r for r in past}
    parent = by_id.get(question.get("quote"))
    if parent and parent.get("quip"):
        data["引用原话"] = [parent["turn"], names[parent["seat"]], _speech(parent)]
    shared = [
        r
        for r in past
        if r["seat"] in pair and (r.get("to") is None or r["to"] in pair)
    ]
    # Follow a quote through a reply back to the original question/piece.
    anchor = parent
    if not anchor and FOLLOW.search(question["quip"]) and shared:
        anchor = shared[-1]
    chain = []
    while anchor and len(chain) < 4:
        chain.append(anchor)
        anchor = by_id.get(anchor.get("quote"))
    linked = next((r for r in [question, *chain] if "square" in r), None)
    topic = question["quip"]
    if FOLLOW.search(topic) or (parent and len(topic) <= 5):
        topic += " ".join(r["quip"] for r in chain)
    return topic, linked


def _loc(i, names):
    if i >= 120:
        return "中央"
    row, col = divmod(i % 30, 5)
    area = ("前排", "前场", "中段", "中后场", "后排", "底排")[row]
    return (
        names[g.SEATS[i // 30]]
        + "家"
        + area
        + ("左侧" if col < 2 else "右侧" if col > 2 else "中间")
    )


def _evidence(view, i, names, alarm=""):
    side = view["board"][i][0]
    facts = [names[side], _loc(i, names)]
    if alarm:
        facts.append("下一手可试本部" if alarm == "gate" else "已逼近后排")
    if i in g.HQ:
        facts.append("入本部不能动")
    elif i in g.CAMPS:
        facts.append("营内免攻")
    track = view["tracks"].get(i, {})
    if track.get("engineer"):
        facts.append("走过铁路转弯")
    if track.get("wins"):
        facts.append(f"已赢{track['wins']}次")
    # Trace the token backwards, not the last occupant of the same square.
    cell = i
    moved = False
    for t, actor, src, dst, enemy, outcome, *_ in reversed(view["journal"]):
        if dst != cell:
            continue
        moved |= actor == side
        if enemy:
            loser = enemy if actor == side else actor
            facts.append(f"第{t}步吃过{names[loser]}的子")
            break
        cell = src
    if track.get("moved") or moved:
        facts.append("走动过")
    elif view["tracked_from_start"] and not any(row[3] == i for row in view["journal"]):
        facts.append("未移动过")
    return "，".join(facts)


def _public_view(state):
    """Keep only public tracks. Never forward private ranks, notes or loss lists."""
    view = g.view(state, None)
    view["journal"] = state.get("_journal", ())
    view["tracked_from_start"] = len(view["journal"]) == state["turn"]
    view["tracks"] = {
        int(cell): {k: track.get(k, 0) for k in ("wins", "moved", "engineer")}
        for cell, track in state.get("_tracks", {}).items()
        if view["board"][int(cell)]
    }
    return view


def _board(data, view, seat, names, tactics):
    team = g.team(seat)
    board = view["board"]
    data["各家余子"] = {
        names[s]: (
            str(p["count"]) + ("，已亮旗" if p["revealed"] else "")
            if p["alive"]
            else "已出局"
        )
        for s, p in view["players"].items()
    }
    intruders = [
        i
        for i, p in enumerate(board[:120])
        if p
        and p[0] not in team
        and g.SEATS[i // 30] in team
        and view["players"][g.SEATS[i // 30]]["alive"]
        and i not in g.HQ
    ]
    public = dict(view, _journal=view["journal"])
    alarms = {i: g.hq_alarm(public, i) for i in intruders}
    intruders.sort(
        key=lambda i: (
            alarms[i] == "gate",
            i % 30 // 5,
            view["tracks"].get(i, {}).get("wins", 0),
        ),
        reverse=True,
    )
    if intruders:
        data["仍在我方地盘的敌子（左右按守方视角）"] = [
            _evidence(view, i, names, alarms[i]) for i in intruders[:3]
        ]
    other = sorted(
        (
            i
            for i, track in view["tracks"].items()
            if track["wins"]
            and board[i][0] not in team
            and i not in intruders
            and i not in g.HQ
        ),
        key=lambda i: view["tracks"][i]["wins"],
        reverse=True,
    )
    if other:
        data["其余仍在场的交锋对象"] = [_evidence(view, i, names) for i in other[:2]]
    if not tactics:
        return
    # Only count routes guaranteed by public movement. A stationary rear
    # piece could be a mine. A bend needs an already demonstrated engineer.
    reachable = set()
    for src, piece in enumerate(board):
        if not piece.startswith(seat) or src in g.HQ:
            continue
        track = view["tracks"].get(src, {})
        if src // 30 == g.SEATS.index(seat) and src % 30 >= 20 and not track.get("moved"):
            continue
        route_board = board
        if track.get("engineer"):
            route_board = board.copy()
            route_board[src] = seat + "工兵"
        reachable.update(g.destinations(route_board, src))
    data["下一手轮到"] = names.get(view["active"], "已结束")
    if intruders:
        data["公开可确认我能直接攻击的入侵子，未必赢"] = [
            names[board[i][0]] + "在" + _loc(i, names)
            for i in intruders
            if i in reachable
        ][:3] or "没有"
    targets = [i for i in sorted(reachable) if board[i] and i not in intruders]
    if targets:
        data["公开可确认我另可碰到，胜负未知"] = [
            names[board[i][0]] + "在" + _loc(i, names) for i in targets[:3]
        ]


def recent_encounter(state, seat, sender, models):
    """Latest personal encounter with the same player, within three rounds."""
    book = state.get("_books", {}).get(seat, {})
    if book.get("owner") != models[seat]:
        return None
    for e in reversed(book.get("social", {}).get("encounters", ())):
        if e["other"] == sender and 0 <= state["turn"] - e["turn"] <= 12:
            return e if e["model"] == models[sender] else None
    return None


def direct(state, seat, models, names, question, history, *, settled=False):
    sender = question["seat"]
    ally = sender in g.team(seat)
    raw_names = names
    names = persona.perspective(seat, raw_names)
    data = {
        "对方": names[sender],
        "关系": "队友" if ally else "对手",
        "发给": names.get(question.get("to"), "全桌"),
        "第几步提问": question["turn"],
        "对方刚说": _speech(question),
    }
    transcript(data, history, names)
    topic, link = _thread(data, history, question, seat, names)
    asking = HELP.search(topic) or PLAN.search(topic)
    intel = INTEL.search(topic) or asking
    if not (intel or link or PIECE.search(topic) or FOLLOW.search(topic)):
        e = recent_encounter(state, seat, sender, models)
        if e and e["turn"] < state["turn"] and (
            result := persona.past_result(e, seat, raw_names, state.get("_journal", ()))
        ):
            data["此前交锋"] = persona.recalled(result, seat, raw_names)
        return data

    if not (link or intel):
        return data
    view = _public_view(state)
    if link:
        i = memory.follow_piece(view["board"], view["journal"], view["turn"], link)
        data["指的那一枚"] = (
            _evidence(view, i, names)
            if i is not None
            else names[link["side"]] + "的那枚已离场或记录不全，别认成后来占格的子"
        )
    if intel:
        _board(data, view, seat, names, asking and ally and not settled)
    return data
