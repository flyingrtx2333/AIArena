"""Bounded social recall. Only settled public outcomes can become shared memories."""

from games.junqi import engine as g


def perspective(seat, names):
    return {
        s: "你" if s == seat else ("队友" if s in g.team(seat) else "对手") + name
        for s, name in names.items()
    }


def owner(event):
    return g.SEATS[event["path"][-1] // 30] if event.get("hq") else ""


def threat(now, seat):
    """Opponent who beat our side, exposed our flag or threatened our HQ."""
    team = g.team(seat)
    if any(s in team for s in now.get("reveal") or ()):
        # A mutual kill can still cost us our commander and flag secrecy.
        return now["enemy"] if now["seat"] in team else now["seat"]
    if now.get("hq") in ("gate", "miss") and owner(now) in team:
        return now["seat"]
    if now["outcome"] in ("攻克", "夺旗") and now["enemy"] in team:
        return now["seat"]
    if now["outcome"] == "失利" and now["seat"] in team:
        return now["enemy"]
    return ""


def recalled(result, seat, names):
    """Label a saved public result for the reader without changing the book."""
    labels = perspective(seat, names)
    lookup = {name: labels[s] for s, name in names.items()}
    actors = {"进攻方", "防守方", "胜方", "败方", "夺旗方", "被夺旗方"}
    return {
        key: lookup.get(value, value) if key in actors else value
        for key, value in result.items()
    }


def role(now, seat, names):
    a, b = now["seat"], now["enemy"]
    if not b:
        return None
    result = {"步": now["turn"], "进攻方": names[a], "防守方": names[b]}
    involved = seat in (a, b)
    if involved:
        result["你的身份"] = "进攻方" if seat == a else "防守方"
    outcome = now["outcome"]
    if outcome == "夺旗":
        # A bomb can take the flag too. The public outcome alone doesn't
        # establish whether the attacker survived.
        result.update(夺旗方=names[a], 被夺旗方=names[b])
        if involved:
            result["你的结果"] = "夺旗成功" if seat == a else "军旗被夺，出局"
    elif outcome == "同归于尽":
        result.update(进攻棋子="阵亡", 防守棋子="阵亡")
        if involved:
            result["你的结果"] = "双方各损失一枚棋子"
    else:
        winner, loser = (a, b) if outcome == "攻克" else (b, a)
        result.update(
            胜方=names[winner],
            败方=names[loser],
            进攻棋子="存活" if winner == a else "阵亡",
            防守棋子="存活" if winner == b else "阵亡",
        )
        if involved:
            result["你的结果"] = "获胜，棋子存活" if seat == winner else "战败，损失一枚棋子"
    if now.get("hq") == "miss":
        result["试旗结果"] = "进攻方扑空，防守方保住军旗，真旗位置暴露"
    return result


def past_result(entry, seat, names, journal):
    """Recover old saves from the public journal, never parse free-form banter."""
    if isinstance(entry["result"], dict):
        return entry["result"]
    other = entry["other"]
    for turn, a, _, dst, b, outcome, *_ in reversed(journal):
        if turn == entry["turn"] and {a, b} == {seat, other}:
            event = dict(turn=turn, seat=a, enemy=b, outcome=outcome)
            if dst in g.HQ and g.SEATS[dst // 30] == b and outcome != "夺旗":
                event["hq"] = "miss"
            return role(event, seat, names)
    if entry.get("won") is not None:
        winner, loser = (seat, other) if entry["won"] else (other, seat)
        return {"步": entry["turn"], "胜方": names[winner], "败方": names[loser]}
    return None


def focus(data, now, seat, names, models, memory, parent, journal=()):
    """Pick at most one earlier encounter. A direct question takes precedence."""

    def forget(side):
        data.pop("对" + names[side] + "的印象", None)
        data.pop("对" + perspective(seat, names)[side] + "的印象", None)

    special = now["reveal"] or now["out"] or now.get("hq") or data.get("终局")
    if now["enemy"] or special:
        data.pop("上一刻心情", None)
    if opponent := threat(now, seat):
        forget(opponent)
    if special:
        return
    if not now["enemy"] or seat not in (now["seat"], now["enemy"]):
        return
    other = now["enemy"] if now["seat"] == seat else now["seat"]
    lost = data.get("仅你知道的本步损失，禁止明说")
    if now["outcome"] == "同归于尽" and lost:
        if lost == "炸弹":
            data["交换中的未知"] = "对方大小未知"
        elif lost not in ("旗", "地雷"):
            data["交换中的未知"] = "对方可能同级或炸弹"
    if (
        seat == now["seat"]
        and now["outcome"] == "失利"
        and lost == "工兵"
        and now["path"][-1] < 120
        and now["path"][-1] % 30 >= 20
    ):
        data["你刚排除的可能"] = "那颗不是雷"
    if lost:
        forget(other)
    if parent or any(
        k in data
        for k in (
            "接力",
            "旧账",
            "援救",
            "转折",
            "连胜那颗",
            "两人接连打同一家",
            "你刚排除的可能",
        )
    ):
        return
    history = memory.get("encounters", ())
    for e in reversed(history):
        if (
            e["other"] != other
            or e["model"] != models[other]
            or not 4 <= now["turn"] - e["turn"] <= 64
        ):
            continue
        # Only a true reversal merits a callback. Don't reach past an
        # uneventful or same-result encounter to manufacture a rivalry.
        if (
            e.get("won") is not None
            and now["outcome"] in ("攻克", "失利")
            and e["won"] != ((seat == now["seat"]) == (now["outcome"] == "攻克"))
        ):
            if result := past_result(e, seat, names, journal):
                data["记忆中的交锋（非当前）"] = recalled(result, seat, names)
        break


def update(memory, now, seat, names, models, journal=()):
    # Older saves have ungrounded model-written labels. Keep factual encounters.
    memory.pop("people", None)
    if now["enemy"] or now.get("hq") or now["out"] or now["reveal"]:
        memory.pop("mood", None)
    if not now["enemy"] or seat not in (now["seat"], now["enemy"]):
        return
    other = now["enemy"] if now["seat"] == seat else now["seat"]
    recent = [e for e in memory.get("encounters", ()) if e["turn"] < now["turn"]]
    history = []
    for e in recent[-5:]:
        if result := past_result(e, seat, names, journal):
            history.append(dict(e, result=result))
    memory["encounters"] = [
        *history,
        {
            "turn": now["turn"],
            "other": other,
            "model": models[other],
            "result": role(now, seat, names),
            "won": ((seat == now["seat"]) == (now["outcome"] == "攻克"))
            if now["outcome"] in ("攻克", "失利")
            else None,
        },
    ]
