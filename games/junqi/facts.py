"""Observations shared by the turn, lookup tools and replay."""

from functools import lru_cache

from games.junqi import engine as g
from games.junqi import intelligence, table
from games.junqi.tactics import home

RULES = (
    "四国暗棋，对家结盟且互暗。区序南西北东，按区序轮行，跳过出局军。被夺旗或轮到无棋即出局，两敌出局胜，达任一和棋限则和。"
    "每军司军师旅团营连排工由大到小，司军各1，师旅团营各2，连排工各3，另炸2雷3旗1。同级同灭。炸弹碰雷同灭，碰旗同灭且夺旗，碰其他子也同灭。工兵最小，只能排雷存活、夺旗或与工兵炸弹同灭，撞排长以上必败。其他军衔碰雷单亡。司亡亮旗。旗雷不动。\n"
    "各区按区序加0/30/60/90，从前往后每排5格。"
    "公路横竖一步，行营7/9/13/17/19另通斜线，占营免攻。本部27邻22/26/28，29邻24/28/30，入内不动。旗在本部，雷限后两排，炸不在首排。"
    "铁路沿前五排外框和中央九宫横竖线，直行不限步，不能穿子，工可转弯。跨区1-127 3-128 5-129 31-121 33-124 35-127 61-123 63-122 65-121 91-129 93-126 95-123。外侧纵轨可续弯1-35 31-65 61-95 91-5。\n"
    "本军在下，按区序依次下、左、上、右。各阵从该军看，每排依次左翼两格、中路、右翼两格，行尾与下排开头不相邻。南在下时，中央九宫铁路从上到下每行从左到右为121至129。\n"
    "数字为格号，仅数字为空，·无格，军衔前无方位是我子，方位表示所属军。已动敌子列现格，无炸表示已排除炸弹。"
)

SYMBOL = {rank: letter for letter, rank in g.SYMBOLS.items()}


def symbols(ranks):
    return "".join(SYMBOL[r] for r in ranks)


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
        return f"{i + 1}{owner}{rank}" + pos.view.get("piece_tags", {}).get(i, "")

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


def outcomes(rank, candidates, *, defending=False):
    results = set()
    for other in candidates:
        if defending and other in ("地雷", "旗"):
            continue
        if other == "旗":
            results.add("夺旗")
            continue
        result = -g.duel(other, rank) if defending else g.duel(rank, other)
        results.add({1: "胜", 0: "同灭", -1: "败"}[result])
    if len(results) == 1:
        result = results.pop()
        return "必" + result if result in ("胜", "败") else result
    return "或".join(r for r in ("夺旗", "胜", "同灭", "败") if r in results)


def _junction(i):
    """Keep the names of the adjoining armies fixed as the diagram rotates."""
    exits = [g.NAMES[home(j)] for j in g.RAIL[i] if home(j)]
    return "中央接" + "、".join(exits) if exits else "正中央"


def wing(i):
    return ("左翼", "左翼", "中路", "右翼", "右翼")[i % 5]


def sector(i):
    if side := home(i):
        return f"{g.NAMES[side]}阵{wing(i)}{i % 30 // 5 + 1}排"
    return _junction(i)


def destination(pos, rank, dst):
    note = ""
    if dst in pos.enemy:
        note = outcomes(rank, pos.enemy[dst])
    elif dst in g.CAMPS:
        note = "行营"
    if not home(dst):
        note += f"（{_junction(dst)}铁路）"
    if dst in g.HQ:
        note = ("本" if "旗" in pos.enemy.get(dst, ()) else "假本") + "(永锁)" + note
    return f"{dst + 1}{note}"


def own_piece(pos, src):
    return pos.board[src][1:] + pos.view.get("piece_tags", {}).get(src, "")


def army(player, campaign):
    if not player["alive"]:
        turn = player.get("ko_turn")
        return f"已出局(第{turn}步)" if turn else "已出局"
    status = f"余{player['count']}子"
    if turn := campaign.get("reveal"):
        return f"{status}，第{turn}步司令阵亡，已亮旗"
    return status + ("，司令阵亡，已亮旗" if player["revealed"] else "")


def turn_order(seat, live):
    start = g.SEATS.index(seat)
    seats = g.SEATS[start:] + g.SEATS[:start]
    order = [g.NAMES[s] for s in seats if s in live]
    labels = {0: "(本步)", 1: "(下步)"}
    return [name + labels.get(i, "") for i, name in enumerate(order)]


def flag_sites(pos, live, pieces):
    """One entry per occupied home HQ that can still hold its owner's flag."""
    sites = {}
    for i in sorted(g.HQ):
        side = home(i)
        if side in live and pos.board[i].startswith(side):
            ranks = pieces[i].ranks
            if "旗" in ranks:
                sites[i] = ranks == ("旗",)
    return sites


def location(square, labels):
    side = home(square)
    if not side:
        return _junction(square)
    if square in g.HQ:
        return labels[side] + "本部"
    if square in g.CAMPS:
        return labels[side] + "行营"
    near = any(square in g.ROAD[h] for h in g.HQ if home(h) == side)
    return labels[side] + ("本部门口" if near else "阵地")


def _trace(record, previous, labels, details):
    """Link surviving pieces only through consecutive public moves, never hidden IDs."""
    src, dst = record["起"], record["终"]
    actor, defender = record["行动"], record.get("交战对象")
    result = record["攻方结果"]
    if details and defender:
        if result == "攻克":
            record["交战后"] = f"{defender}的棋子离场，{actor}的棋子占住{dst}"
        elif result == "失利":
            record["交战后"] = f"{actor}的棋子离场，{defender}的棋子仍在{dst}"
        elif result == "同归于尽":
            record["交战后"] = f"{actor}的棋子和{defender}的棋子都离场，{dst}变空"
    record["地点"] = location(dst - 1, labels)
    for key, side, square in (("行动子", actor, src), ("守子", defender, dst)):
        last = previous.pop(square, None)
        if side and last and last[0] == side:
            record[key + "上次出现步"] = last[1]
    survivor = {"行军": actor, "攻克": actor, "失利": defender}.get(result)
    if survivor:
        previous[dst] = survivor, record["步"]
    elif result.startswith("夺"):
        # A flag capture removes an army and may also consume the attacker.
        previous.clear()


def recent(view, conversation=(), *, details=True):
    """Merge seat-visible moves and speech at the turn each was recorded."""
    labels = table.labels_for(view["active"])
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
    quotes = {}
    for t, sender, target, text in conversation:
        quotes.setdefault(t, []).append({"谁": sender, "对谁": target, "原话": text})
    result, previous = [], {}
    last_turn = None
    for t in sorted(rows.keys() | quotes.keys()):
        if t not in rows or t <= view["turn"] - 10:
            if t in quotes:
                result.append({"步": t, "发言": quotes[t]})
            continue
        _, seat, a, b, defender, outcome = rows[t]
        if outcome == "夺旗" and defender in g.NAMES:
            outcome = f"夺{g.NAMES[defender]}军旗"
        record = {
            "步": t,
            "行动": labels[seat],
            "起": a + 1 if a is not None else None,
            "终": b + 1 if b is not None else None,
        }
        if defender:
            record["交战对象"] = labels[defender]
        record["攻方结果"] = outcome
        if t in view["losses"]:
            record["我损"] = view["losses"][t]
        if t in quotes:
            record["发言"] = quotes[t]
        if last_turn != t - 1 or a is None or b is None:
            previous.clear()
        last_turn = t
        if a is not None and b is not None:
            _trace(record, previous, labels, details)
        result.append(record)
    return result


def hidden(view, pieces):
    result = {}
    moved = []
    friends = g.team(view["active"])
    for i, piece in enumerate(view["board"]):
        if not piece.endswith("?"):
            continue
        ranks = pieces[i].ranks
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


def public_position(view, seat, names):
    """Rebuild persistent public facts from the board, never infer an HQ."""
    live = [s for s in g.SEATS if view["players"][s]["alive"]]
    data = {}
    if out := [names[s] for s in g.SEATS if s not in live]:
        data["已出局"] = out
    board = view["board"]
    flags = {s: i for i in sorted(g.HQ) if (s := home(i)) in live
             and view["players"][s].get("revealed") and board[i] == s + "旗"}
    if flags:
        data["已亮旗"] = [names[s] for s in flags]
        if open_gates := [names[s] for s, i in flags.items() if not board[i - 5]]:
            data["已亮旗正前一格为空"] = open_gates
    occupied = []
    for i in sorted(g.CAMPS):
        side, intruder = home(i), board[i][:1]
        if side in live and side in g.team(seat) and intruder and intruder not in g.team(seat):
            camp = "旗上营" if flags.get(side) == i + 10 else "行营"
            occupied.append(f"{names[intruder]}占着{names[side]}的{camp}")
    if occupied:
        data["敌子仍在我方营内"] = occupied
    active = view.get("active")
    if view.get("result") or active not in live:
        return data
    ours = sum(s in g.team(seat) for s in live)
    data["局面"] = {(1, 2): "一打二", (2, 1): "二打一", (1, 1): "一对一"}.get(
        (ours, len(live) - ours), "二对二"
    )
    order = live[live.index(active):] + live[:live.index(active)]
    threats = []
    for defender, flag in flags.items():
        # A foreign piece beside this HQ necessarily travelled here.
        # All mobile ranks can take a flag along this one road.
        attackers = {board[i][:1] for i in g.ROAD[flag] if i not in g.HQ}
        for index, side in enumerate(order):
            if view["turn"] + index >= view["max_turns"]:
                break
            if side not in attackers or side in g.team(defender):
                continue
            before = [names[s] for s in order[:index] if s in g.team(defender)]
            timing = "此前" + "、".join(before) + "可行动" if before else "此前守方全队无行动机会"
            end = "，夺下即胜" if sum(s in g.team(defender) for s in live) == 1 else ""
            when = "若盘面不变轮到时" if index else "本手"
            threats.append(f"{names[side]}{when}可夺{names[defender]}已亮的旗，{timing}{end}")
            if not before and seat in live:
                if defender == seat:
                    role = "危险的是我自己的旗，对手出手前我方已不能再动"
                elif defender in g.team(seat):
                    role = "危险的是队友的旗，对手出手前我方已不能再动"
                elif side == seat:
                    role = "我有机会夺旗，对方来不及再动"
                elif side in g.team(seat):
                    role = "队友有机会夺旗，对方来不及再动"
                else:
                    continue
                data.setdefault("我的处境", []).append(role)
    if threats:
        data["公开夺旗机会"] = threats
    return data
