"""V37. A private political identity and a bounded record of witnessed conduct."""

from random import Random

from .galaxy_age import remember
from .world import active, can_address, pact, pair

# Each government receives a distinct mandate before any country names are known.
PROGRAMS = {
    "重诺": "保全盟友",
    "善谋": "借刀制敌",
    "逐利": "垄断商路",
    "尚武": "夺回旧疆",
    "仁厚": "广结善缘",
    "多疑": "防范背刺",
    "记仇": "严惩背约",
    "强横": "迫敌纳贡",
    "务实": "通商止战",
    "隐忍": "联弱抗强",
    "投机": "趁乱倒戈",
    "孤傲": "拒绝臣服",
}

# Scores control recall, not the text of another cabinet's message.
GRIEVANCES = {"背盟", "背誓", "欺骗", "夺地", "勒索", "索贡", "失约"}
FAVORS = {"驰援", "军援", "赠矿", "守约", "守诺", "协击"}


def _program(trait):
    return {"trait": trait, "goal": PROGRAMS[trait], "memory": []}


def initialize(s):
    rng = Random(s["seed"] ^ 0x37CAB)
    deck = list(PROGRAMS)
    s["age"]["reputation"] = dict.fromkeys(s["nations"], 0)
    for i, seat in enumerate(sorted(s["nations"])):
        if i % len(deck) == 0:
            rng.shuffle(deck)
        s["nations"][seat]["agent"]["politics"] = _program(deck[i % len(deck)])


def _importance(item, day):
    text = item["text"]
    weight = 2 if text in GRIEVANCES or text in FAVORS else 1
    if text in ("背盟", "背誓", "欺骗"):
        weight = 4
    return weight * 12 - (day - item["day"])


def _recall(s, c, peer):
    history = s["nations"][c]["agent"]["politics"]["memory"]
    return max(
        (item for item in reversed(history) if item["peer"] == peer),
        key=lambda item: _importance(item, s["turn"]),
        default=None,
    )


def _known(s, c, d):
    return d != c and active(s, d) and can_address(s, c, d)


def brief(s, c, peer=None):
    cabinet = s["nations"][c]["agent"].get("politics")
    if not cabinet:
        return ""
    line = f"{cabinet['trait']}·私志{cabinet['goal']}"
    if not _known(s, c, peer):
        return line
    memory = _recall(s, c, peer)
    reputation = s["age"]["reputation"][peer]
    if memory or reputation:
        line += " " + peer
        if reputation:
            line += f"誉{reputation:+}"
        if memory:
            line += "曾" + memory["text"]
    return line


def bias(s, c, d):
    """A soft preference for cooperation. Never enacts a treaty or a war."""
    if not _known(s, c, d) or "politics" not in s["nations"][c]["agent"]:
        return 0
    n = s["nations"][c]
    cabinet = n["agent"]["politics"]
    trait = cabinet["trait"]
    score = round(s["age"]["reputation"][d] / 5)
    if item := _recall(s, c, d):
        if item["text"] in GRIEVANCES:
            score -= 8 if trait in ("记仇", "多疑") else 3
        elif item["text"] in FAVORS:
            score += 6 if trait in ("重诺", "仁厚") else 2
    key = pair(c, d)
    if trait == "逐利":
        score += 6 * (n["industry"]["need"] == s["nations"][d]["industry"]["supply"])
    elif trait == "重诺":
        score += 6 * bool(pact(s, c, d))
    elif trait == "仁厚":
        score += 3
    elif trait == "多疑":
        score -= 3
    elif trait in ("尚武", "强横"):
        score -= 5 if key in s["wars"] else 2
    elif trait == "务实" and key in s["wars"]:
        score += 5
    elif trait in ("善谋", "隐忍") and key not in s["wars"]:
        score += 4
    elif trait == "投机" and pact(s, c, d):
        score -= 4
    elif trait == "孤傲" and s["age"]["mandates"].get(c) == d:
        score -= 8
    return max(-12, min(12, score))


def _record(s, c, d, text, trust=0):
    n = s["nations"][c]
    day = s["turn"]
    history = n["agent"]["politics"]["memory"]
    # A battle across several systems or repeated deliveries need one slot.
    superseded = {text}
    if text in ("背誓", "守诺", "背盟"):
        superseded.add("许诺不攻")
    if text == "索贡":
        superseded.add("勒索")
    history[:] = [m for m in history if m["peer"] != d or m["text"] not in superseded]
    history.append({"day": day, "peer": d, "text": text})
    if len(history) > 8:
        history.remove(min(history, key=lambda m: _importance(m, day)))
    if trust:
        remember(n, d, trust, text, day)


def _succession(s):
    """An old seat number does not transfer state secrets or blame."""
    governments = {e["c"] for e in s["events"] if e.get("birth")}
    if governments:
        rng = Random(s["seed"] ^ (s["turn"] << 8))
        held = {
            n["agent"]["politics"]["trait"]
            for c, n in s["nations"].items()
            if c not in governments
        }
        for c in sorted(governments):
            s["age"]["reputation"][c] = 0
            pool = [trait for trait in PROGRAMS if trait not in held]
            trait = rng.choice(pool or tuple(PROGRAMS))
            held.add(trait)
            s["nations"][c]["agent"]["politics"] = _program(trait)
        for n in s["nations"].values():
            memory = n["agent"]["politics"]["memory"]
            memory[:] = [m for m in memory if m["peer"] not in governments]
    return governments


def resolve(s):
    """Only simulation events can change standing. Private evidence stays bilateral."""
    if s.get("ruleset", 1) < 37:
        return
    if "reputation" not in s["age"]:
        initialize(s)
    day = s["turn"]
    rep = s["age"]["reputation"]
    new = _succession(s)
    breaches = {
        (e["c"], e["other"])
        for e in s["events"]
        if e["kind"] == "pact" and e.get("relation") == "毁约"
    }
    for e in s["events"]:
        kind, c = e["kind"], e["c"]
        d = e.get("old") if kind == "claim" else e.get("other")
        if not d or not c or c == d or new.intersection((c, d)):
            continue
        relation = e.get("relation")
        if kind == "claim":
            _record(s, d, c, "夺地")
        elif kind == "support" and relation == "增援":
            _record(s, d, c, "驰援", 8)
        elif kind == "trade":
            if e.get("offer") in ("军援", "援助"):
                _record(s, d, c, "军援" if e["offer"] == "军援" else "赠矿")
            if e.get("installment") == e.get("term", 3):
                _record(s, c, d, "守约")
                _record(s, d, c, "守约")
        elif kind == "pact":
            # galaxy_age already books trust for trade, aid and conquests.
            for offender in e.get("defaulters", ()):
                _record(s, c if offender == d else d, offender, "失约")
            if relation == "毁约":
                _record(s, d, c, "背盟", -35)
                if not e["private"]:
                    rep[c] = max(-100, rep[c] - 25)
            elif relation == "退出":
                _record(s, d, c, "退约", -4)
            elif relation == "停战" and not e["private"]:
                truce = s["truces"].get(pair(c, d))
                if truce and truce["until"] - day >= 8:
                    for signer in (c, d):
                        rep[signer] = min(100, rep[signer] + 2)
        elif kind == "politics":
            tag = e.get("tag")
            if tag == "oath":
                _record(s, d, c, "许诺不攻")
            elif tag == "broken" and (c, d) not in breaches:
                _record(s, d, c, "背誓", -24)
            elif tag == "honored":
                _record(s, d, c, "守诺", 6)
            elif tag == "exposed":
                _record(s, d, c, "欺骗", -20)
            elif tag == "demand":
                _record(s, d, c, "勒索", -8)
            elif tag == "tribute_paid":
                _record(s, c, d, "索贡")
                _record(s, d, c, "已纳贡")
            elif tag == "refused":
                _record(s, d, c, "拒纳贡")
            elif tag == "plot_strike":
                _record(s, d, c, "协击")
                _record(s, c, d, "协击")
