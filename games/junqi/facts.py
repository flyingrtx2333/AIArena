"""The complete move prompt, built exclusively from the acting seat's observations."""

from functools import lru_cache

from games.junqi import engine as g
from games.junqi import intelligence, orders
from games.junqi.tactics import home, possible

SYSTEM = (
    "四国暗棋，对家结盟且互暗。区序南西北东，按区序轮行，跳过出局军。被夺旗或轮到无棋即出局，两敌出局胜，达任一和棋限则和。"
    "每军司军师旅团营连排工由大到小，司军各1，师旅团营各2，连排工各3，另炸2雷3旗1。同级同灭。炸弹碰雷同灭，碰旗同灭且夺旗，碰其他子也同灭。工兵排雷存活，其他军衔碰雷单亡。司亡亮旗。旗雷不动。\n"
    "各区按区序加0/30/60/90，从前往后每排5格。"
    "公路横竖一步，行营7/9/13/17/19另通斜线，占营免攻。本部27邻22/26/28，29邻24/28/30，入内不动。旗在本部，雷限后两排，炸不在首排。"
    "铁路沿前五排外框和中央九宫横竖线，直行不限步，不能穿子，工可转弯。跨区1-127 3-128 5-129 31-121 33-124 35-127 61-123 63-122 65-121 91-129 93-126 95-123。外侧纵轨可续弯1-35 31-65 61-95 91-5。\n"
    "本军在下，按区序依次下、左、上、右。每区从本方看格号逐排从左至右增加。南在下时，中央九宫从上到下每行从左到右为121至129。\n"
    "图下我上对家。数字为格号，仅数字为空，·无格，军衔前无方位是我子，方位表示所属军。已动敌子列现格，无炸表示已排除炸弹。"
    "行动顺序从本步起列出存活军，敌方当前一步可攻按当前占位列出敌子可攻击的本军棋子和对家旗位（含候选），暗子按普通走法，仅已证工兵可转弯。"
    "合法行动按己子起点分组，号为编号，到为终点。攻表示战果未定，营为入行营，本为入本部，其余为确定战果。"
    '只提交一次JSON对象，必填move为合法行动中的整数编号。可选plan私有计划≤50字，mind私有增量≤3条各≤32字，如["标 35 司/军","记 左路空虚"]，tactic公开短评≤24字可空，勿泄露军衔和坐标。'
)

SYMBOL = {rank: letter for letter, rank in g.SYMBOLS.items()}


def symbols(ranks):
    return "".join(SYMBOL[r] for r in ranks)


def mine_evidence(pos, sides):
    """The mine inventory includes original squares whose pieces have since died."""
    if "constraints" not in pos.view:
        return {}
    _, domains, _ = pos.view["constraints"]
    result = {}
    for side in sorted(sides):
        candidates = [i for i, d in domains.items() if home(i) == side and "地雷" in d]
        fixed = [i for i in candidates if len(domains[i]) == 1]
        result[g.NAMES[side]] = {
            "未定位雷数": g.ARMY["地雷"] - len(fixed),
            "候选原位数含阵亡": len(candidates) - len(fixed),
            "在场已证雷格": [i + 1 for i in fixed if pos.enemy.get(i) == ("地雷",)],
        }
    return result


@lru_cache(maxsize=4)
def rows(seat):
    points = {}
    for i, (x, y) in enumerate(g.POINTS):
        for _ in range(g.SEATS.index(seat)):
            x, y = y, -x
        points[x, y] = i
    return tuple(tuple(points.get((x, y)) for x in range(-8, 9)) for y in range(-8, 9))


def diagram(pos):
    def token(i):
        if i is None:
            return "·"
        p = pos.board[i]
        if not p:
            return str(i + 1)
        owner = "" if p[0] == pos.seat else g.NAMES[p[0]]
        rank = "" if p[1:] == "?" else SYMBOL[p[1:]]
        return f"{i + 1}{owner}{rank}"

    lines = []
    for y, row in enumerate(rows(pos.seat)):
        core = " ".join(map(token, row[6:11]))
        if 6 <= y <= 10:
            lines.append(
                " ".join(map(token, row[:6]))
                + " | "
                + core
                + " | "
                + " ".join(map(token, row[11:]))
            )
        else:
            lines.append(" | " + core + " |")
    return "\n".join(lines)


def actions(pos, menu):
    groups = {}
    for n, (src, dst, _) in enumerate(menu.values(), 1):
        rank = pos.board[src][1:]
        item = {"号": n, "到": dst + 1}
        if dst in pos.enemy:
            results = {
                "夺旗"
                if r == "旗"
                else {-1: "必败", 0: "同灭", 1: "必胜"}[g.duel(rank, r)]
                for r in pos.enemy[dst]
            }
            item["注"] = results.pop() if len(results) == 1 else "攻"
        elif dst in g.CAMPS:
            item["注"] = "营"
        elif dst in g.HQ:
            item["注"] = "本"
        groups.setdefault(rank + str(src + 1), []).append(item)
    return groups


def army(player, campaign):
    if not player["alive"]:
        turn = player.get("ko_turn")
        return f"已出局(第{turn}步)" if turn else "已出局"
    status = f"余{player['count']}子"
    if turn := campaign.get("reveal"):
        return f"{status}，第{turn}步已亮旗"
    return status + ("，已亮旗" if player["revealed"] else "")


def turn_order(seat, live):
    start = g.SEATS.index(seat)
    seats = g.SEATS[start:] + g.SEATS[:start]
    order = [g.NAMES[s] for s in seats if s in live]
    labels = {0: "(本步)", 1: "(下步)"}
    return [name + labels.get(i, "") for i, name in enumerate(order)]


def flag_sites(pos, live):
    """One entry per occupied home HQ that can still hold its owner's flag."""
    sites = {}
    for i in sorted(g.HQ):
        side = home(i)
        if side in live and pos.board[i].startswith(side):
            ranks = possible(pos.view, i)
            if "旗" in ranks:
                sites[i] = ranks == ("旗",)
    return sites


def enemy_attacks(pos, sites):
    """Current reach on the masked board, without simulating moves or combat."""
    board = pos.board.copy()
    result = []
    for src, ranks in pos.enemy.items():
        side = board[src][0]
        if src in g.HQ or not pos.view["players"][side]["alive"]:
            continue
        if not any(r not in ("旗", "地雷") for r in ranks):
            continue
        # The engine treats '?' as an ordinary mover. Only a proven engineer turns.
        board[src] = side + ("工兵" if ranks == ("工兵",) else "?")
        for dst in sorted(g.destinations(board, src)):
            target = board[dst]
            if target.startswith(pos.seat):
                label = SYMBOL[target[1:]]
            elif dst in sites:
                label = "旗" if sites[dst] else "候选旗位"
            else:
                continue
            result.append(
                {
                    "敌": g.NAMES[side],
                    "起": src + 1,
                    "目标": dst + 1,
                    "目标子": g.NAMES[target[0]] + label,
                }
            )
    return result


def recent(view):
    rows = {row[0]: row[:6] for row in view["journal"][-10:]}
    for e in view["log"][:10]:
        if e["turn"] not in rows and e["path"]:
            rows[e["turn"]] = [
                e["turn"],
                e["seat"],
                e["path"][0],
                e["path"][-1],
                e["enemy"],
                e["outcome"],
            ]
    result = []
    for t in sorted(rows):
        if t <= view["turn"] - 10:
            continue
        _, seat, a, b, defender, outcome = rows[t]
        if outcome == "夺旗" and defender in g.NAMES:
            outcome = f"夺{g.NAMES[defender]}军旗"
        record = {
            "步": t,
            "行动军": g.NAMES[seat],
            "起": a + 1 if a is not None else None,
            "终": b + 1 if b is not None else None,
            "攻方结果": outcome,
        }
        if t in view["losses"]:
            record["我损"] = view["losses"][t]
        result.append(record)
    return result


def hidden(view):
    result = {}
    moved = []
    friends = g.team(view["active"])
    for i, piece in enumerate(view["board"]):
        if not piece.endswith("?"):
            continue
        ranks = possible(view, i)
        track = view["tracks"].get(i, {})
        if track.get("wins"):
            result[i + 1] = {
                "候选": symbols(ranks),
                "原格": track["origin"] + 1,
                "胜数": track["wins"],
                "吃我": symbols(track["defeated"]),
            }
        elif len(ranks) <= len(intelligence.MOBILE) // 2:
            result[i + 1] = {"候选": symbols(ranks)}
        elif track.get("moved") and piece[0] not in friends:
            moved.append(i + 1 if "炸弹" in ranks else f"{i + 1}无炸")
    return result, moved


def factual_messages(pos, menu, *, correction=False):
    view = pos.view
    ally = next(s for s in pos.friends if s != pos.seat)
    live = {s for s, p in view["players"].items() if p["alive"]}
    sites = flag_sites(pos, live)
    notes = view["notes"].copy()
    notes.pop("性格", None)
    if view["turn"] >= 24:
        notes.pop("承诺", None)
    if notes.get("events"):
        notes["events"] = notes["events"][-4:]
    evidence, moved = hidden(view)
    data = {
        "步": view["turn"] + 1,
        "本军": g.NAMES[pos.seat],
        "对家": g.NAMES[ally],
        "行动顺序": turn_order(pos.seat, live),
        "距上限": view["max_turns"] - view["turn"],
        "距无交战和棋": 70 - view["quiet"],
        "四军": {
            g.NAMES[s]: army(p, view["campaign"].get(s, {}))
            for s, p in view["players"].items()
        },
        "军旗": [
            {
                "军": g.NAMES[home(i)],
                "位置" if known else "候选位置": i + 1,
                "相邻格": sorted(j + 1 for j in g.ROAD[i]),
            }
            for i, known in sites.items()
        ],
        "地雷": mine_evidence(pos, live - set(pos.friends)),
        "战报": recent(view),
        "暗子": evidence,
        "已动敌子": moved,
        "上轮私有计划": view.get("plan", "")[:50],
        "私人笔记": notes,
        "疑标": {
            i + 1: symbols(mark["ranks"])
            for i, mark in view["marks"].items()
            if not mark.get("inferred")
        },
        "棋盘": diagram(pos),
        "敌方当前一步可攻": enemy_attacks(pos, sites),
        "合法行动": actions(pos, menu),
    }
    messages = orders.messages(
        SYSTEM,
        {k: v for k, v in data.items() if v or v == 0 or k == "敌方当前一步可攻"},
    )
    if correction:
        messages.append(
            {
                "role": "user",
                "content": "上次提交无效，请重交JSON，move填菜单中的整数编号。",
            }
        )
    return messages
