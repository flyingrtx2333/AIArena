"""Retrieve table talk and settled evidence. Never send a board or notebook to chat."""

import re

from aiarena.cast import expressions
from games.junqi import engine as g
from games.junqi import memory, persona, table

HELP = re.compile(r"求救|救|支援|帮|接应|配合|掩护|撑不住|顶不住|快来|回防|联手|夹击")
PLAN = re.compile(
    r"怎么[打走下办防救攻]|咋[打走下办]|打谁|打哪|能打|该不该|要不要|思路|计划|打算|建议|为啥|为什么|你说好"
)
INTEL = re.compile(
    r"消息|信息|情报|线索|发现|有啥|知道|局势|形势|战况|注意|危险|威胁|小心|看法|看出来|怎么看|谁强|大子|标记"
)
PIECE = re.compile(r"这[个颗枚子]|那[个颗枚子]|多大|什么子|是啥|是雷|是炸|39|40")
PROMISE = re.compile(r"我来|我帮|我去|交给我|我会|我替|我给你|等我|答应|说好")
FOLLOW = re.compile(
    r"然后呢|还有呢|后来呢|所以呢|哪[个颗枚]|你说的|真的吗|怎么说|接着说|凭啥|为啥|为什么|刚才|之前|上次|还记得|说好"
)


def key(line):
    return line.get("id") or f"{line['turn']}:{line['seat']}"


def coordination(state, seat):
    """Recent public topics for the post-move conversation."""
    ally = next(s for s in g.team(seat) if s != seat)
    if not state["players"][ally]["alive"]:
        return []
    result = {}
    for r in reversed(table.timeline(state)):
        if state["turn"] - r["turn"] > 8:
            break
        speaker, text = r["seat"], r["quip"]
        if speaker not in (seat, ally) or r.get("to") not in (None, seat, ally):
            continue
        if speaker == seat and PROMISE.search(text) and HELP.search(text):
            result.setdefault("我曾谈到接应", r["turn"])
        elif speaker == ally:
            if HELP.search(text):
                result.setdefault("队友谈到支援配合", r["turn"])
            elif INTEL.search(text):
                result.setdefault("队友关注敌情", r["turn"])
    return [[turn, label] for label, turn in result.items()][:2]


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
    guess = view["marks"].get(i, {}).get("ranks", ())
    if guess and set(guess) <= set(g.RANKS[-3:]):
        facts.append("你怀疑是大子，未证实")
    return "，".join(facts)


def _intent(text):
    for pattern, label in (
        (r"支援|接应|掩护|救援|协防", "接应"),
        (r"回防|防守|护旗|拦截|堵", "回防拦截"),
        (r"夺旗|抢旗|逼旗|试旗", "争旗"),
        (r"推进|进攻|压制|夹击", "进攻"),
        (r"撤|避|退", "撤离"),
    ):
        if re.search(pattern, text):
            return label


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
        key=lambda i: (view["tracks"][i]["wins"], bool(view["tracks"][i]["defeated"])),
        reverse=True,
    )
    if other:
        data["其余仍在场的交锋对象"] = [_evidence(view, i, names) for i in other[:2]]
    if not tactics:
        return
    # Only one's own legal reach. Even an ally's hidden ranks remain masked.
    reachable = {
        dst
        for src, p in enumerate(board)
        if p.startswith(seat)
        for dst in g.destinations(board, src)
    }
    data["下一手轮到"] = names.get(view["active"], "已结束")
    if intruders:
        data["按当前盘面我能直接攻击的入侵子，未必赢"] = [
            names[board[i][0]] + "在" + _loc(i, names)
            for i in intruders
            if i in reachable
        ][:3] or "没有"
    targets = [i for i in sorted(reachable) if board[i] and i not in intruders]
    if targets:
        data["我另可碰到，胜负未知"] = [
            names[board[i][0]] + "在" + _loc(i, names) for i in targets[:3]
        ]
    for label, text in (
        ("原计划", view["plan"]),
        ("笔记里的承诺", view["notes"].get("承诺", "")),
    ):
        if intent := _intent(text):
            data[label + "方向，未必执行"] = intent
    if execution := view.get("last_execution"):
        data["上次执行"] = execution


def recent_encounter(state, seat, sender, models):
    """Latest personal encounter with the same player, within three rounds."""
    book = state.get("_books", {}).get(seat, {})
    if book.get("owner") != models[seat]:
        return None
    for e in reversed(book.get("social", {}).get("encounters", ())):
        if e["other"] == sender and 0 <= state["turn"] - e["turn"] <= 12:
            return e if e["model"] == models[sender] else None
    return None


def direct(state, seat, models, names, question, history):
    sender = question["seat"]
    ally = sender in g.team(seat)
    raw_names = names
    names = persona.perspective(seat, raw_names)
    data = {
        "你": raw_names[seat],
        "队友": next(raw_names[s] for s in g.team(seat) if s != seat),
        "对手": [raw_names[s] for s in g.SEATS if s not in g.team(seat)],
        "习惯": table.voice(models[seat]),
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
    book = state.get("_books", {}).get(seat, {})
    social = book.get("social", {}) if book.get("owner") == models[seat] else {}
    now = state["log"][0] if state["log"] else None
    if (not now or not (now["enemy"] or now.get("hq"))) and (
        social.get("mood") and state["turn"] - social.get("turn", 0) <= 12
    ):
        data["心情"] = social["mood"]
    impression = social.get("people", {}).get(sender, {})
    if impression.get("model") == models[sender] and (
        not now or persona.threat(now, seat) != sender
    ):
        data["对他的旧印象，非事实"] = impression["note"]
    if not (intel or link or PIECE.search(topic) or FOLLOW.search(topic)):
        e = recent_encounter(state, seat, sender, models)
        if e and e["turn"] < state["turn"]:
            if result := persona.past_result(e, seat, raw_names, state.get("_journal", ())):
                data["此前交锋"] = persona.recalled(result, seat, raw_names)
        return data

    view = memory.project(state, seat, models[seat])
    if link:
        i = memory.follow_piece(view["board"], view["journal"], view["turn"], link)
        data["指的那一枚"] = (
            _evidence(view, i, names)
            if i is not None
            else names[link["side"]] + "的那枚已离场或记录不全，别认成后来占格的子"
        )
    if intel:
        _board(data, view, seat, names, asking and ally)
    rows = [
        r
        for r in view["journal"]
        if r[4]
        and r[0] < state["turn"]
        and (seat in (r[1], r[4]) if ally else {seat, sender} == {r[1], r[4]})
    ]
    if rows:
        data["我的过往交锋[步,攻方,守方,攻方结果]"] = [
            [r[0], names[r[1]], names[r[4]], r[5]] for r in rows[-(4 if intel else 2) :]
        ]
    return data
