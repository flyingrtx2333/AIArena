"""Bounded social recall. Only settled public outcomes can become shared memories."""

from games.model_names import family

# Performance direction, never sample lines. Tactical notes cannot enter this channel.
TRAITS = {
    "Kimi": "平时看热闹，自己翻车会嘴硬，和熟人抢着补刀，短句，有时半句改口。",
    "混元四": "好胜，失算会先愣一下，紧张时话少，受人帮忙记很久。",
    "GPT": "话少，熟了才开玩笑。失算会尴尬地认，被连吃时也会急。",
    "Gemini": "容易上头，被笑了爱争辩，队友扛住时会松一口气。不要每次都挑衅。",
    "豆包": "憋不住情绪，和队友亲近，猜错时先怀疑自己。",
    "蓝色大肥鱼": "慢热，爱自嘲，连输时有点破防，记得谁帮过自己。",
}


def role(now, seat, names):
    a, b = now["seat"], now["enemy"]
    if not b:
        return None
    if now["outcome"] == "夺旗":
        return f"{names[a]}夺了{names[b]}的旗"
    if now["outcome"] == "同归于尽":
        return f"{names[a]}主动撞{names[b]}，各损一颗"
    winner, loser = (a, b) if now["outcome"] == "攻克" else (b, a)
    if seat == winner:
        return (
            ("我主动吃了" if seat == a else "我没动，撞我的是")
            + names[loser]
            + "。我没损失"
        )
    if seat == loser:
        return ("我主动撞输了，对方是" if seat == a else "我被吃了，动手的是") + names[
            winner
        ]
    return f"{names[winner]}赢了这下，{names[loser]}掉子"


def focus(data, now, seat, names, models, memory, parent):
    """Pick at most one earlier encounter. A direct question takes precedence."""
    if style := TRAITS.get(family(models[seat])):
        data["习惯"] = style
    outcome = role(now, seat, names)
    if now["reveal"]:
        # Retain fact() including the actual public reveal. A commander
        # trade is not an ambiguous same-rank/bomb exchange.
        data["这一步亮旗的人"] = [names[s] for s in now["reveal"]]
        data.pop("上一刻心情", None)
        return
    if outcome and not now.get("hq") and not now["out"]:
        if "你这一步的实际结果，以此为准" in data:
            data.pop("刚刚", None)
        else:
            data["刚刚"] = outcome
        if seat in (now["seat"], now["enemy"]):
            other = now["enemy"] if seat == now["seat"] else now["seat"]
            lost = data.get("仅你知道的本步损失，禁止明说")
            if now["outcome"] == "同归于尽" and lost:
                data.pop("上一刻心情", None)
                if lost == "炸弹":
                    data["交换中的未知"] = "不知道换掉了多大的子，不确定值不值。"
                elif lost not in ("旗", "地雷"):
                    data["交换中的未知"] = (
                        "对方可能同级，也可能是炸弹。别把猜测当事实，也别说出自己的军衔。"
                    )
            if now["outcome"] in ("攻克", "失利") and (
                (seat == now["seat"]) != (now["outcome"] == "攻克")
            ):
                # A prior boast or impression is not a current quote.
                data.pop("上一刻心情", None)
                data.pop("对" + names[other] + "的印象", None)
            if (
                seat == now["seat"]
                and now["outcome"] == "失利"
                and data.get("仅你知道的本步损失，禁止明说") == "工兵"
                and now["path"][-1] < 120
                and now["path"][-1] % 30 >= 20
            ):
                data["你刚排除的可能"] = (
                    "那颗不是雷，扑了个空还赔了能排雷的子。别暴露自己军衔。"
                )
        data.pop("当事人", None)
        data.pop("对你", None)
    if now["out"] or now["reveal"] or now.get("hq") or data.get("终局"):
        return
    if parent:
        if parent["turn"] == now["turn"] and parent.get("to") in (None, seat):
            data["接话"] = (
                "对方已经看到了结果。只回应他这句话的意思，别替他认输或抢答。"
            )
        return
    if not outcome or any(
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
    other = now["enemy"] if now["seat"] == seat else now["seat"]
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
