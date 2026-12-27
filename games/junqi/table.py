"""The speaker chooses when and whom to address. No lines supplied by the house."""

from games import expressions
from games.junqi import engine as g
from games.junqi.banter import public_quip
from games.junqi.tactics import possible

FACES = [
    "fierce",
    "doubt",
    "smug",
    "wink",
    "sweat",
    "pout",
    "startle",
    "laugh",
    "sigh",
    "fury",
    "grit",
    "cackle",
    "star",
    "blank",
    "cry",
    "neutral",
]
SPEECH = (
    "speech可沉默填空。遇碰子、被怼、出糗时像老大厅损友接梗、诈唬、反问、讨救。拒绝套话和解说，"
    "有事直接点对方，别说中路热闹之类的空话。只损棋，18字内不泄密。to填南西北东或全桌，"
    "when为空即说，或指定本步战果攻克/失利/同归于尽/夺旗才表态。"
)
HELP = SPEECH + "表情expression选" + "/".join(FACES) + "，intensity为0到1。"


def context(view):
    seat = view["active"]
    spoken = [e for e in view["log"] if e.get("report", {}).get("quip")]
    messages = [e for e in spoken[:3] if view["turn"] - e["turn"] < 8]
    last = next((e for e in spoken if e["seat"] == seat), None)
    if last and last not in messages:
        messages.append(last)
    lines = []
    for e in reversed(messages):
        r = e["report"]
        target = g.NAMES.get(r.get("to"), "全桌")
        lines.append(f"{e['turn']}{g.NAMES[e['seat']]}对{target}「{r['quip']}」")
    guesses = ()
    rival = ""
    for i, e in enumerate(view["log"][:4]):
        if i and view["log"][i - 1]["seat"] == seat:
            break
        if not e["enemy"]:
            continue
        lost = e["outcome"] == "失利"
        if seat in (e["seat"], e["enemy"]):
            other = e["seat"] if e["enemy"] == seat else e["enemy"]
            rival = other
            if e["outcome"] == "同归于尽":
                lines.append("刚与" + g.NAMES[other] + "互换")
            elif (e["seat"] == seat) != lost:
                lines.append("刚吃了" + g.NAMES[other] + "的子")
            else:
                lines.append("刚被" + g.NAMES[other] + "吃了")
        if (lost and e["seat"] == seat) or (
            e["outcome"] == "攻克" and e["enemy"] == seat
        ):
            rival = e["enemy"] if lost else e["seat"]
            cell = e["path"][-1]
            for later in reversed(view["log"][:i]):
                if later["path"][0] == cell:
                    if later["outcome"] in ("同归于尽", "失利"):
                        break
                    cell = later["path"][-1]
                elif later["path"][-1] == cell and later["outcome"] != "失利":
                    break
            else:
                if view["board"][cell] == rival + "?":
                    ranks = possible(view, cell)
                    if 0 < len(ranks) <= 4 and "地雷" not in ranks:
                        guesses = tuple(
                            str(40 - i)
                            for i, r in enumerate(("司令", "军长", "师长"))
                            if r in ranks
                        )
            if guesses:
                lines.append("对手可能是" + "".join(x + "？" for x in guesses))
            break
    if not lines:
        lines.append("桌上暂静")
    return " ".join(lines), messages, rival, guesses


def reaction(command, line, context, speak, view):
    when = command.get("when")
    if when and when not in ("攻克", "失利", "同归于尽", "夺旗"):
        return {}, ""
    result = expressions.public(command)
    _, messages, rival, guesses = context
    target = next((s for s, n in g.NAMES.items() if command.get("to") == n), None)
    if "to" not in command:
        target = messages[0]["seat"] if messages else rival
    quip = public_quip(
        line,
        speak,
        view["log"],
        guesses=guesses if target == rival else (),
        earlier=view.get("quips", ()),
    )
    if quip:
        result["quip"] = quip
        if target and target != view["active"]:
            result["to"] = target
            parent = next((e for e in messages if e["seat"] == target), None)
            if parent:
                result["reply_to"] = parent["turn"]
    return result, when or ""
