"""Decisions use exactly the information visible at the active seat."""

import re
import time

import connections
from games.junqi import engine as g
from games.junqi.dialogue import dialogue
from games.tetris.banter import voice


def distance(a, b):
    x, y = g.POINTS[a]
    u, v = g.POINTS[b]
    return abs(x - u) + abs(y - v)


def menu_for(view):
    seat = view["active"]
    board = view["board"]
    friends = g.team(seat)
    targets = [
        i
        for i in g.HQ
        if board[i]
        and board[i][0] not in friends
        and board[i][1:] in ("?", "旗")
        and (board[i][1:] == "旗" or not view["players"][board[i][0]]["revealed"])
    ]
    # Captured headquarters can be empty or hold a piece of another army.
    targets = [i for i in targets if g.SEATS[i // 30] == board[i][0]]
    mine = board.index(seat + "旗")
    history = view["log"]
    # Track surviving pieces by their public trajectories. A defender that
    # repelled multiple probes is a better bomb target than an unknown piece.
    wins = {}
    for event in reversed(history):
        a, b = event["path"][0], event["path"][-1]
        count = wins.pop(a, 0)
        outcome = event["outcome"]
        if outcome == "失利":
            wins[b] = wins.get(b, 0) + 1
        elif outcome == "同归于尽":
            wins.pop(b, None)
        else:
            wins[b] = count + int(outcome == "攻克")
    moves = []
    for src, options in g.moves(view).items():
        kind = board[src][1:]
        for dst in options:
            target = board[dst]
            goal = min(
                targets,
                key=lambda i: distance(dst, i) + (0 if board[i][1:] == "旗" else 2),
            )
            dist = distance(dst, goal)
            score = (
                (distance(src, goal) - dist) * 2.4
                - 1.25 * dist
                + (4 if board[goal][1:] == "旗" else 0)
            )
            note = "逼近大本营"
            if dst in g.CAMPS:
                score += 2
                note = "进入行营"
            if target:
                possible_mine = (
                    dst < 120 and dst % 30 >= 20 and g.SEATS[dst // 30] == target[0]
                )
                score += 15
                note = "试探敌阵"
                if possible_mine:
                    score += (
                        18 if kind == "工兵" else -9 if kind in ("司令", "军长") else 0
                    )
                    note = "工兵排雷" if kind == "工兵" else "突破后防"
                if wins.get(dst):
                    if kind == "炸弹" or (kind == "工兵" and possible_mine):
                        note = "截击强子" if kind == "炸弹" else "工兵排雷"
                        score += 26
                    elif kind not in ("司令", "军长"):
                        score -= 18 + min(12, wins[dst] * 5)
                elif not possible_mine:
                    score += (
                        7
                        if kind in ("军长", "师长", "司令")
                        else -6
                        if kind == "炸弹"
                        else 0
                    )
                if distance(dst, mine) <= 3:
                    score += 45
                    note = "回防军旗"
                if dst in targets:
                    score += 250 if target[1:] == "旗" else 85
                    note = "争夺军旗"
            else:
                for e in history:
                    if e["seat"] == seat and dst == e["path"][0]:
                        score -= 21
                if distance(src, mine) <= 1 and any(
                    p and p[0] not in friends and distance(i, mine) < 4
                    for i, p in enumerate(board)
                ):
                    score -= 28
            moves.append((score, src, dst, note))
    moves.sort(reverse=True)
    return {chr(65 + i): (a, b, n) for i, (_, a, b, n) in enumerate(moves[:10])}


def best_move(state):
    return menu_for(g.view(state, state["active"]))["A"][:2]


def quip_cue(view, speak):
    """Invite a reaction to an already public event, never predict this move's result."""
    seat = view["active"]
    log = view["log"]
    if view["turn"] < 3 or any(
        e.get("report", {}).get("quip") and (i < 4 or e["seat"] == seat)
        for i, e in enumerate(log[:8])
    ):
        return ""
    partner = next(s for s in g.team(seat) if s != seat)
    if any(seat in e["reveal"] for e in log[:4]):
        if view["players"][partner]["alive"]:
            return f"你刚亮旗，赶紧跟{speak(partner)}求救"
        return "你刚亮旗又孤军奋战，装可怜求放过"
    for e in log[:4]:
        if not e["enemy"] or seat not in (e["seat"], e["enemy"]):
            continue
        attacking = e["seat"] == seat
        rival = speak(e["enemy"] if attacking else e["seat"])
        if e["outcome"] == "同归于尽":
            return f"刚和{rival}同归于尽，调侃这笔买卖"
        if e["outcome"] == "夺旗":
            return f"刚夺了{rival}的旗，假装谦虚一下"
        won = attacking != (e["outcome"] == "失利")
        if not won:
            return f"刚输给{rival}一子，嘴硬找借口或求饶"
        if not attacking:
            return f"刚挡下{rival}，激他再撞一次"
        return f"刚赢了{rival}一仗，得意地逗逗对方"
    if not any(e.get("report", {}).get("quip") for e in log[:6]):
        if view["turn"] == 3:
            return "开局跟对手开个玩笑叫阵"
        if view["players"][partner]["alive"]:
            return f"跟{speak(partner)}开个玩笑，催他配合"
        return "你在孤军奋战，跟对手虚张声势"
    return ""


def public_quip(line, speak, log):
    # Only accept a short, separate speech field. Keep commands, ranks and
    # positions out of the bubble even if a model ignores the format.
    if "|" in line or "｜" in line:
        return ""
    line = speak(line.strip(' “”"「」'))
    if (
        not 2 <= len(line) <= 18
        or not re.fullmatch(r"[一-鿿a-zA-Z ，。！？、…～~,.!?]+", line)
        or not re.search(r"[一-鿿]", line)
        or re.search(r"编号|选项|坐标|旗在|雷在|旗位|第.行|第.列", line)
        or (re.search("[旗雷]", line) and re.search("[左右东西南北]", line))
        or any(rank in line for rank in g.ARMY if rank != "旗")
        or any(line == e.get("report", {}).get("quip") for e in log)
    ):
        return ""
    return line


def prompts(view, menu, speak, cue="", *, correction=False):
    seat = view["active"]
    board = view["board"]
    partner = next(s for s in g.team(seat) if s != seat)
    lineup = " ".join(f"{g.NAMES[s]}:{speak(s)}" for s in g.SEATS)

    def label(i, *, hq=False):
        p = board[i]
        x, y = g.POINTS[i]
        piece = "" if not p else p[1:] if p[0] == seat else g.NAMES[p[0]] + p[1:]
        site = "营" if i in g.CAMPS else "本部" if i in g.HQ and not hq else ""
        return f"{piece}({x},{y}){site}"

    lines = [
        (
            f"{lineup}。你是{speak(seat)}，队友是{speak(partner)}。"
            f"己{label(board.index(seat + '旗'), hq=True)}，第{view['turn'] + 1}步。"
        )
    ]
    lines.append(
        "对方本部 "
        + " ".join(
            label(i, hq=True)
            for i in sorted(g.HQ)
            if g.SEATS[i // 30] not in g.team(seat) and board[i]
        )
    )
    for i, (a, b, note) in enumerate(menu.values(), 1):
        # Ordinary pushes, contacts and camps are visible in the destination.
        hint = "" if note in ("逼近大本营", "进入行营", "试探敌阵") else note
        lines.append(f"{i}. {label(a)}→{label(b)}{hint}")
    if cue:
        lines.append(
            f"喊话：{cue}。像朋友打棋，说一两句，合计18字内，别复述战术、泄密或骂人。"
        )
    fields = "编号|战术" + ("|喊话" if cue else "")
    rules = (
        "四国暗棋，右下为正，?为暗子。夺两敌旗护己旗，工兵排雷，炸弹同灭。"
        f"候选按评分降序，只选1至{len(menu)}中的一个整数。"
    )
    output = (
        "上次未能识别走法。这次只输出一个合法编号，不要解释、标点或其他文字。"
        if correction
        else f"只回一行：{fields}。战术用中文第一人称说目标和风险，限24字。"
        "用给定人名，不泄露暗子、旗位或编号。"
    )
    return [
        {"role": "system", "content": rules + output},
        {"role": "user", "content": "\n".join(lines)},
    ]


def effort_for(model, opts=None):
    if model == "local":
        return "local"
    provider, name = model.split("|", 1)
    opts = opts or connections.settings(provider, name)
    return opts.get("effort", "low") if opts["mode"] == "on" else opts["mode"]


def request_settings(opts, *, deploy=False):
    """Keep manual effort intact. Some gateways require low even when off."""
    if opts["mode"] == "auto":
        # Bound the gateway's low-effort fallback as well as the initial request.
        opts = dict(opts, mode="off", budget=min(opts["budget"], 512))
        return (opts["budget"] if deploy else min(opts["budget"], 256)), opts
    limit = min(opts["budget"], 256) if opts["mode"] == "off" else opts["budget"]
    return limit, opts


def describe_move(src, dst, note, view, speak):
    """A short board description for local moves, never a fabricated model quote."""
    target = view["board"][dst]
    if not target:
        if dst in g.CAMPS:
            return "先进入行营避战。只要留在营内，对手就不能直接进攻。"
        if dst >= 120:
            return "抢占中央铁路的交叉点，缩短向两翼调兵的距离。"
        side = g.NAMES[g.SEATS[dst // 30]]
        if dst in g.HQ:
            return f"进入{side}方大本营。落子后不能再移动。"
        if distance(src, dst) > 2:
            return f"沿铁路直接调往{side}方阵地，抢在对手封路前推进。"
        return f"向{side}方阵地推进一步，寻找靠近敌方大本营的路线。"

    enemy = speak(target[0])
    if note == "争夺军旗":
        if target[1:] == "旗":
            return f"{enemy}已经亮旗，直接进攻军旗就能让对方出局。"
        return f"攻入{enemy}的大本营。若这座营里是军旗，就能直接淘汰对手。"
    if note == "回防军旗":
        return f"{enemy}已经逼近后方，先拦住这枚棋子，保护大本营。"
    if note == "截击强子":
        return f"{enemy}的这枚棋子刚赢过交锋。争取兑掉它，阻止它继续推进。"
    if note in ("工兵排雷", "突破后防"):
        return f"试着打开{enemy}后排的缺口。这两排能布雷，贸然冲锋有风险。"
    if dst >= 120:
        return f"抢攻{enemy}占据的中央路口，避免它沿铁路转向另一侧。"
    if src // 30 == dst // 30 == g.SEATS.index(view["active"]):
        return f"迎击闯入本阵的{enemy}，先阻止它向后排渗透。"
    if distance(src, dst) > 2:
        return f"沿铁路突袭{enemy}，试探这枚暗子的实力。若失手，原来的路口会空出来。"
    return f"试探{enemy}的暗子。若对手守住这个位置，下次交锋就要格外小心。"


def record_usage(row, usage):
    row.update(
        input_tokens=usage.get("prompt_tokens"),
        output_tokens=usage.get("completion_tokens"),
        reasoning_tokens=(usage.get("completion_tokens_details") or {}).get(
            "reasoning_tokens"
        ),
        cached_tokens=(usage.get("prompt_tokens_details") or {}).get(
            "cached_tokens", usage.get("prompt_cache_hit_tokens")
        ),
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


def decide_turn(
    state, config, publish=None, on_done=None, *, banter=False, correction=False
):
    start = time.monotonic()
    seat = state["active"]
    model = config["models"][seat]
    speak = dialogue(config["models"])
    view = g.view(state, seat)
    menu = menu_for(view)
    action = "A"
    row = {"model": model, "response": "", "failed": "", "forced": len(menu) == 1}
    usage = {}
    comment = ""
    quip = ""
    effort = "local" if model == "local" else "auto"
    if model != "local" and not row["forced"]:
        platform, name = model.split("|", 1)
        try:
            opts = connections.settings(platform, name)
            effort = effort_for(model, opts)
            budget, opts = request_settings(opts)
            cue = quip_cue(view, speak) if banter else ""
            if cue:
                cue = f"{voice(model)}。{cue}"
            text, usage = connections.chat(
                platform,
                connections.token_for(platform, ""),
                name,
                "",
                budget,
                opts,
                (lambda text: publish(seat, text)) if publish else None,
                messages=prompts(view, menu, speak, cue, correction=correction),
            )
            if not isinstance(text, str):
                text = ""
            row["response"] = text
            choice, _, rest = text.strip().replace("｜", "|").partition("|")
            key = choice.strip().strip("`\"'").upper()
            # Accept a labelled number, never extract one from a sentence,
            # coordinates, or a list of conflicting moves.
            if match := re.fullmatch(
                r"(?:(?:选项|编号|我选)\s*[:：]?\s*)?(\d{1,2})[。.]?", key
            ):
                key = match[1]
            # Keep accepting legacy letter replies, but never prompt with seat letters.
            if key.isdecimal() and len(key) <= 2 and 1 <= int(key) <= len(menu):
                key = list(menu)[int(key) - 1]
            if key not in menu:
                row["failure_kind"] = "invalid" if text.strip() else "empty"
                raise ValueError("无效选项")
            action = key
            explanation, _, line = rest.partition("|")
            if not re.search(r"[\r\n<>]", rest):
                comment = explanation.strip()[:64]
                if cue and comment and line:
                    quip = public_quip(line, speak, view["log"])
        except (ValueError, OSError, LookupError, TypeError, AttributeError) as exc:
            usage = getattr(exc, "usage", None) or usage
            row.setdefault("failure_kind", failure_kind(exc))
            row["failed"] = f"{type(exc).__name__} · 本地接管"
        record_usage(row, usage)
    elif not row["forced"]:
        row["response"] = action
    src, dst, note = menu[action]
    summary = speak(comment) or describe_move(src, dst, note, view, speak)
    row.update(
        action=[src, dst],
        thought=usage.get("_thought") or summary,
        broadcast={
            "seat": seat,
            "model": model,
            "turn": state["turn"] + 1,
            "effort": "forced" if row["forced"] else effort,
            "source": "model" if comment else "fallback" if row["failed"] else "board",
            "text": summary,
        },
        seconds=round(time.monotonic() - start, 3),
    )
    if quip:
        row["broadcast"]["quip"] = quip
    if on_done:
        on_done(seat, row)
    return {seat: row}
