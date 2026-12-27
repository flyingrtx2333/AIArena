"""Public floor cues and team-only tactics. Neither chooses a model's vote."""

from collections import Counter
import re

from games.mafia import identity
from games.mafia.memory import assertions


def floor(state):
    return [r for r in state["log"] if r["type"] == "speech" and not r.get("secret")
            and r["day"] == state["day"] and not (r.get("campaign") or r.get("defense") or r.get("reply_to"))]


def accused(row):
    """Only an explicit public claim. Never consult the real seer or the wolf list."""
    text = re.sub(r'“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"|‘[^’]*’', "…", identity.compact_text(row))
    for line in re.findall(r"[^。！？!?；;]+[？?]?", text):
        if re.search(r"[？?]|如果|要是|假如|假设|未必|不是|没有|他说|[A-L]号?说|别说|比如|听说", line):
            continue
        hit = re.search(r"(?:^|[ ，,：:])(?:我?(?:昨晚|昨夜|首夜)?(?:查验|验|摸)了?的?([A-L])号?[，, ]*(?:是|为)?(?:狼|查杀)|"
                        r"([A-L])号?(?:，摸到你了，)?查杀(?:$|[ ，,])|查杀([A-L]))", line)
        if hit:
            return next(s for s in hit.groups() if s)
        if re.fullmatch(r"我(?:是|跳)预言家[，,](?:昨晚|昨夜|首夜)(?:验了他，)?查杀", line):
            return row["target"]


def _question(text, target):
    # A request for a general opinion is not a reason to interrupt the vote.
    hit = re.search(rf"(?:^|[，,。！？]){target}号?[，,你]([^。！？!?]+)[？?]", text)
    return hit and re.search(r"改|投|查杀|身份|验|昨天|警上|站边|凭什么|保谁|前后|撒谎|说过", hit[1])


def challenge(state):
    """One outstanding challenge at most, only after the target's regular turn."""
    if state.get("pk") or state.get("election") or state.get("duel") or any(
        r.get("reply_to") and r["day"] == state["day"] for r in state["log"]
    ):
        return None
    rows = floor(state)
    spoke, claimants, pressure, options = set(), {}, Counter(), []
    for i, row in enumerate(rows):
        speaker, text = row["seat"], identity.compact_text(row)
        checked = accused(row)
        target = checked or row["target"]
        addressed = re.match(r"^([A-L])号?[，,你]", text)
        if not target and addressed and re.search("[？?]", text):
            target = addressed[1]
        role = next((value for kind, value, _ in assertions(text) if kind == "role"), "")
        if role and role != "民":
            if role in claimants:
                options.append((3, i, claimants[role], "对跳"))
            claimants[role] = speaker
        if target in spoke:
            if checked:
                options.append((4, i, target, "查杀"))
            elif _question(text, target):
                options.append((1, i, target, "点名追问"))
            elif (not re.search(r"如果|要是|不投|不出|不是|别投|[“「]", text)
                  and re.search(rf"(?:出|投|踩|怀疑|不信|不保|带走){target}|{target}号?(?:是|像|铁)狼", text)):
                pressure[target] += 1
                if pressure[target] >= 2:
                    options.append((2, i, target, "多人质疑"))
        spoke.add(speaker)
    if options:
        _, index, seat, reason = max(options, key=lambda o: (o[0], pressure[o[2]], o[1]))
        return {"seat": seat, "source": rows[index]["seat"], "reason": reason}


def delivery(state, seat):
    """Transient performance cues from public events, recomputed after a pause."""
    duel = state.get("duel")
    if duel:
        return "急切反驳" if duel["reason"] == "查杀" else "顶住压力"
    if state.get("pk"):
        return "背水一战"
    if state.get("election"):
        return ""
    critics = {r["seat"] for r in floor(state) if r["target"] == seat}
    previous = [r for r in state["log"] if not r.get("secret") and r["day"] == state["day"] - 1]
    votes = {r["seat"] for r in previous if r["type"] == "vote" and r["target"] == seat}
    defended = {target for r in previous if r["type"] == "speech" and r["seat"] == seat
                for kind, target, _ in assertions(r["text"]) if kind == "support"}
    if defended & (votes | critics):
        return "被反咬，委屈"
    if critics & votes or len(critics) >= 2:
        return "有点恼火"
    if "win_rule" in state and any(not state["players"][s]["alive"] and state["players"][s]["role"] == "wolf"
                                   for s in defended if s in state["players"]):
        return "看走眼，懊恼"
    if len(votes) >= 2:
        return "惊魂未定"
    return ""


def speech_tags(state, seat):
    tags = {}
    if state.get("duel"):
        tags.update(reply_to=state["duel"]["source"], challenge=state["duel"]["reason"])
    mood = delivery(state, seat)
    if mood:
        tags["mood"] = mood
    return tags


TACTICS = {"跳": "悍跳", "冲": "冲锋", "藏": "深水", "卖": "牺牲"}


def valid_plan(state, raw):
    if not isinstance(raw, str) or not re.fullmatch(r"[A-L][跳冲藏卖]", raw.strip()):
        return ""
    plan = raw.strip()
    if plan.endswith("跳") and not any(p["role"] == "seer" for p in state["players"].values()):
        return ""
    player = state["players"].get(plan[0])
    return plan if player and player["alive"] and player["role"] == "wolf" else ""


def wolf_plan(state, seat):
    if state["players"][seat]["role"] != "wolf":
        return ""
    plan = next((w["plan"] for w in reversed(state["wolf_history"])
                 if w["day"] == state["day"] and w.get("plan")), "")
    return valid_plan(state, plan)


def wolf_instruction(state, seat):
    plan = wolf_plan(state, seat)
    if not plan:
        return ""
    actor, play = plan
    return {
        "跳": ("你争预言家", f"{actor}悍跳，你别重复跳"),
        "冲": ("你带票施压", f"{actor}冲锋，视情况跟票"),
        "藏": ("你潜伏，别抱团", f"{actor}潜伏，别刻意捞"),
        "卖": ("你吸火力保队友", f"{actor}牺牲，可倒钩自保"),
    }[play][actor != seat]
