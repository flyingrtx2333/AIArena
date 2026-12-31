"""V37 political instructions, addressed by the morning's bilateral agenda.

Unlike a ratified pact, a personal assurance constrains standing orders only.
An explicit declaration can break it. No text from another seat is parsed.
"""

from . import covert
from .world import active, can_address, emit, pact, pair

TERM = 12
PRICE = 12
ASSURE = ("守诺", "佯和")
DEMAND = "索贡"
PAY = "纳贡"
REFUSE = "拒贡"


def _live(s, group, c, d):
    return s["age"].get(group, {}).get(c + d, 0) > s["turn"]


def partner(s, c):
    """A demand can wait until the normal council, never trigger a model call."""
    pending = [
        (end, key[0])
        for key, end in s["age"].get("demands", {}).items()
        if key[1] == c
        and end > s["turn"]
        and active(s, key[0])
        and can_address(s, c, key[0])
    ]
    if pending:
        return min(pending)[1], "回应索贡"
    if sender := covert.partner(s, c):
        return sender, "回应密邀"
    return None


def _available(s, c):
    ore = s["nations"][c]["bank"][0]
    for goods in [
        *(deal["goods"] for deal in s.get("contracts", {}).values()),
        *s["age"].get("ratified", []),
    ]:
        if goods.get(c, "").startswith("矿"):
            ore -= int(goods[c][1:])
    return ore


def options(s, c, d):
    """Same set in the prompt and in validation, bounded by one conversation."""
    if not d or c == d or not active(s, d) or not can_address(s, c, d):
        return []
    if _live(s, "demands", d, c):
        return ([PAY] if _available(s, c) >= PRICE else []) + [REFUSE]
    ops = covert.options(s, c, d)
    if covert.partner(s, c) == d:
        return ops
    trait = s["nations"][c]["agent"]["politics"]["trait"]
    key = pair(c, d)
    neutral = key not in s["truces"] and not pact(s, c, d)
    if neutral and not _live(s, "demands", c, d):
        if trait in ("强横", "尚武", "孤傲") or key in s["wars"]:
            ops = [DEMAND, *ops]
        if key not in s["wars"] and not _live(s, "assurances", c, d):
            invitation = "佯和" if trait in ("投机", "多疑", "善谋", "隐忍") else "守诺"
            ops = [invitation, *ops]
    # Give every trait access to deception without forcing it. Rotate choices
    # after each strategic review rather than repeating a fixed menu.
    if len(ops) > 3:
        i = s["nations"][c]["agent"]["reviews"] % len(ops)
        ops = (ops[i:] + ops[:i])[:3]
    return ops


def brief(s, c, d):
    fields = []
    if notice := covert.inbox(s, c):
        fields.append(notice)
    for key, end in s["age"].get("assurances", {}).items():
        if c in key and end > s["turn"]:
            fields.append(f"{key[0]}诺不攻{key[1]}至{end}日")
    if d and (ops := options(s, c, d)):
        fields.append(f'对{d}选填"谋"=' + "/".join(ops))
        if "佯和" in ops:
            fields.append("佯和假诺12日不攻")
        elif "守诺" in ops:
            fields.append("守诺12日不攻")
        if DEMAND in ops or PAY in ops:
            fields.append(f"贡{PRICE}矿")
    return " ".join(fields)


def order(before, s, c, d, op):
    if op not in options(before, c, d):
        return
    if op in (*ASSURE, DEMAND, PAY, REFUSE):
        s["nations"][c]["agent"]["intrigue"] = [d, op]
    else:
        covert.order(s, c, d, op)


def _event(s, c, d, tag, text, *, secret=False):
    emit(
        s,
        "politics",
        f"{c} → {d} · {text}",
        c,
        private=c if secret else c + d,
        other=d,
        tag=tag,
    )


def prepare(s, orders):
    """Only yesterday's debt can be paid. Deduct before the domestic budget."""
    day = s["turn"] + 1
    age = s["age"]
    for c in sorted(orders):
        action = s["nations"][c]["agent"].pop("intrigue", None)
        if not action:
            continue
        d, op = action
        if op in ASSURE:
            age.setdefault("assurances", {})[c + d] = day + TERM - 1
            _event(s, c, d, "oath", f"口头承诺至第{day + TERM - 1}日不进攻")
            if op == "佯和":
                _event(s, c, d, "feint", "以虚假承诺掩饰意图", secret=True)
        elif op == DEMAND:
            age.setdefault("demands", {})[c + d] = day + TERM - 1
            _event(
                s,
                c,
                d,
                "demand",
                f"限第{day + TERM - 1}日前缴纳{PRICE}矿，否则威胁动武",
            )
        elif _live(s, "demands", d, c):
            if op == PAY:
                if _available(s, c) < PRICE:
                    _event(s, c, d, "unpaid", "预留交割后矿产不足，未支付", secret=True)
                    continue
                s["nations"][c]["bank"][0] -= PRICE
                s["nations"][d]["bank"][0] += PRICE
                _event(s, c, d, "tribute_paid", f"缴纳{PRICE}矿")
            else:
                _event(s, c, d, "refused", "拒绝纳贡")
            del age["demands"][d + c]
    covert.prepare(s, orders)
    # A chance encounter is not evidence of breaking one's word. Keep only
    # explicit offensive orders to compare with actual declarations after combat.
    for key in age.get("assurances", {}):
        if f"战 {key[1]}" in orders.get(key[0], ()):
            age.setdefault("oathAttacks", []).append(key)


def protected(s, c, seq):
    return {
        k[1]
        for k, end in s["age"].get("assurances", {}).items()
        if k[0] == c and end > s["turn"] and f"战 {k[1]}" not in seq
    }


def resolve(s):
    age, day = s["age"], s["turn"]
    commanded = age.pop("oathAttacks", [])
    wars = {
        pair(e["c"], e["other"])
        for e in s["events"]
        if e["kind"] == "war" and e.get("relation") == "交战"
    }
    for group in ("assurances", "demands"):
        store = age.get(group, {})
        for key, end in list(store.items()):
            c, d = key
            if any(
                not active(s, p) or s["nations"][p].get("governmentSince") == day
                for p in key
            ):
                del store[key]
                continue
            if group == "assurances" and pair(c, d) in wars:
                if key in commanded:
                    _event(s, c, d, "broken", "承诺期内主动宣战，背弃诺言")
                else:
                    _event(s, c, d, "interrupted", "战事中断承诺")
            elif day < end:
                continue
            elif group == "assurances":
                _event(s, c, d, "honored", "如约未进攻")
            else:
                _event(s, c, d, "expired", "索贡期满，未获支付")
            del store[key]
