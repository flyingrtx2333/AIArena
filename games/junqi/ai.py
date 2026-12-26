"""Decisions use exactly the information visible at the active seat."""

import re
import time

import connections
from games.junqi import engine as g
from games.junqi import orders
from games.junqi.briefing import briefing as prompts
from games.junqi.dialogue import dialogue
from games.junqi.tactics import Position, distance
from games.tetris.banter import voice


def menu_for(view):
    return Position(view).menu()


def best_move(state):
    return Position(g.command_view(state, state["active"])).best()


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


def effort_for(model, opts=None):
    if model == "local":
        return "local"
    provider, name = model.split("|", 1)
    opts = opts or connections.settings(provider, name)
    return opts.get("effort", "low") if opts["mode"] == "on" else opts["mode"]


def request_settings(opts, *, deploy=False, critical=False, correction=False, model=""):
    """Use the configured ceiling. A correction needs one integer, not another long search."""
    if opts["mode"] == "auto":
        # With the four measured fast models, unbounded auto reasoning can
        # consume all 4096 tokens before producing a command.
        fast = model.startswith(
            (
                "openrouter|deepseek/deepseek-v4.1-flash",
                "openrouter|tencent/hy4.1-flash",
                "gemini|models/gemini-3.5-flash-lite",
                "openai|gpt-6-luna",
            )
        )
        if correction or opts["budget"] <= 512 or fast:
            opts = dict(opts, mode="off")
        else:
            effort = "high" if deploy or critical else "medium"
            if opts["budget"] < 2048:
                effort = "low"
            opts = dict(opts, effort=effort, native_reasoning=True)
    return opts["budget"], opts


def public_tactic(comment, dst):
    if not comment or len(comment) > 40:
        return ""
    if any(rank in comment for rank in (*g.RANKS, "炸弹")):
        return ""
    if re.search(r"坐标|编号|旗位|旗在|雷在|[0-9]", comment):
        return ""
    if dst not in g.CAMPS and re.search(r"入行?营|占领?行营|进驻行营", comment):
        return ""
    return comment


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
    if note == "救援队友":
        return f"{enemy}正在威胁队友的军旗，赶紧拦截。"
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
    view = g.command_view(state, seat)
    position = Position(view)
    menu = position.menu()
    src, dst = position.best()
    note = position.notes[src, dst]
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
            critical = bool(
                position.intruders
                or position.raiders
                or position.ally_intruders
                or position.confirmed
                or any(p["revealed"] for p in view["players"].values())
                or any(
                    view["board"][b] and view["board"][a][1:] in ("司令", "军长")
                    for a, b in position.scores
                )
            )
            budget, opts = request_settings(
                opts, critical=critical, correction=correction, model=model
            )
            cue = quip_cue(view, speak) if banter else ""
            if cue:
                cue = f"{voice(model)}。{cue}"

            def preview(text):
                # Owner-only streams may contain provider commentary. Withhold
                # partial JSON until the tactical caption has been validated.
                if text.lstrip().startswith(("{", "`", "[")):
                    text = "正在研判局面…"
                publish(seat, text)

            text, usage = connections.chat(
                platform,
                connections.token_for(platform, ""),
                name,
                "",
                budget,
                opts,
                preview if publish else None,
                messages=prompts(
                    view, menu, speak, cue, correction=correction, position=position
                ),
                **orders.format_for(
                    platform, count=len(menu), speech=bool(cue), correction=correction
                ),
            )
            if not isinstance(text, str):
                text = ""
            row["response"] = text
            if usage.get("_finish") in ("length", "max_tokens"):
                row["failure_kind"] = "empty"
                raise ValueError("回复截断")
            try:
                key, comment, line, plan = orders.choice(text, menu)
            except ValueError:
                row["failure_kind"] = "invalid" if text.strip() else "empty"
                raise
            src, dst, note = menu[key]
            comment = public_tactic(comment, dst)
            if plan:
                row["plan"] = plan
            if cue and line:
                quip = public_quip(line, speak, view["log"])
        except (ValueError, OSError, LookupError, TypeError, AttributeError) as exc:
            usage = getattr(exc, "usage", None) or usage
            row.setdefault("failure_kind", failure_kind(exc))
            row["failed"] = f"{type(exc).__name__} · 本地接管"
        record_usage(row, usage)
    elif not row["forced"]:
        row["response"] = str(
            next(i for i, move in enumerate(menu.values(), 1) if move[:2] == (src, dst))
        )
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
        on_done(seat, dict(row, thought=summary))
    return {seat: row}
