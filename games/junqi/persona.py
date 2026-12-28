"""Bounded social recall. Only settled public outcomes can become shared memories."""


def role(now, seat, names):
    a, b = now["seat"], now["enemy"]
    if not b:
        return None
    attacker = "你" if a == seat else names[a]
    defender = "你" if b == seat else names[b]
    if now.get("hq") == "miss":
        if seat == b:
            return "你保住了旗，真旗位置暴露"
        return attacker + "试旗扑空"
    if now["outcome"] == "夺旗":
        return f"{attacker}夺了{defender}的旗"
    if now["outcome"] == "同归于尽":
        return f"{attacker}和{defender}互换"
    if now["outcome"] == "攻克":
        return f"{attacker}吃掉了{defender}"
    return f"{attacker}撞{defender}送了"


def focus(data, now, seat, names, models, memory, parent):
    """Pick at most one earlier encounter. A direct question takes precedence."""
    outcome = role(now, seat, names)
    if outcome:
        data["本步结果"] = outcome
    if now["reveal"] or now["out"] or now.get("hq") or data.get("终局"):
        data.pop("上一刻心情", None)
        return
    if not outcome or seat not in (now["seat"], now["enemy"]):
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
    data.pop("上一刻心情", None)
    if lost:
        data.pop("对" + names[other] + "的印象", None)
    if parent or any(
        k in data
        for k in (
            "接力",
            "旧账",
            "援救",
            "转折",
            "同一枚进攻子",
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
            data["记忆中的交锋（非当前）"] = e["result"]
        break


def update(memory, now, seat, names, models):
    if not now["enemy"] or seat not in (now["seat"], now["enemy"]):
        return
    other = now["enemy"] if now["seat"] == seat else now["seat"]
    recent = [e for e in memory.get("encounters", ()) if e["turn"] < now["turn"]]
    memory["encounters"] = [
        *recent[-5:],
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
