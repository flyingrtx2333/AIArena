"""Bilateral consent, trade routes and the cost of prolonged frontier wars (v32)."""

import re

from .world import active, alliance, can_address, can_upgrade_truce, emit, pair

TRADE = ("贸", "长贸")
REPLIES = (*TRADE, "和", "盟", "互", "通", "密")

# Display only. The ledger, never the letter, supplies authorization and amounts.
_TRADE_NOTE = re.compile(
    r"贸|通商|商约|互市|互换|交换|交易|互供|互补|互通有无|报价|改价|调价|交割|续签|签约"
    r"|(?:供|付|收|换)[矿能晶]|[矿能晶](?:换|互|供)|(?:续|恢复|重开|开通)商路"
    r"|(?:改为|改成|改签|试行)(?:三|十二|3|12)[天日]"
    r"|^(?:我方|本国)?(?:同意|接受|照准|允|按约|成交|条件不变)(?:新?条件|贵方条件|[。！!，,]|$)"
)


def can_federate(s, c, d):
    return (
        not alliance(s, c)
        and not alliance(s, d)
        and any(k not in (c, d) and active(s, k) for k in s["nations"])
    )


def queue_contract(age, goods, op):
    age.setdefault("ratified", []).append(goods)
    if op == "长贸":
        age.setdefault("longDeals", []).append(pair(*goods))


def attach_terms(s):
    """Bind display prices to the effective ledger, even for same-day acceptance."""
    offers = s["age"]["treaties"]
    scoped = s.get("ruleset", 1) >= 35
    if scoped:
        # Identical outstanding proposals emit no new offer. Repricing or
        # changing the duration emits a fresh one in the sender's direction.
        quotes = {
            (e["c"], e["to"]): e["goods"]
            for e in s["events"]
            if e["kind"] == "offer" and e.get("goods") and not e.get("declined")
        }
    for i, event in enumerate(s["events"]):
        if event["kind"] != "mail" or len(event["to"]) != 1:
            continue
        if scoped and not _TRADE_NOTE.search(event.get("body", "")):
            continue
        c, d = event["c"], event["to"]
        deal = s.get("contracts", {}).get(pair(c, d))
        if deal:
            if scoped and deal.get("start") != s["turn"]:
                continue
            label, term = "合约", deal.get("term", 3)
        else:
            deal = offers.get(c, {})
            if deal.get("to") != d or not deal.get("goods"):
                continue
            if scoped and quotes.get((c, d)) != deal["goods"]:
                continue
            label, term = "提案", 12 if deal["op"] == "长贸" else 3
        goods = deal["goods"]
        terms = f"{term}日{label} · 每日我付{goods[c]}，收{goods[d]}"
        s["events"][i] = dict(event, terms=terms, text=event["text"] + " · " + terms)


def replies(s, orders):
    """One reply alongside a different initiative. Only yesterday's exact offer can bind."""
    age = s["age"]
    offers = age["treaties"]
    agents = {c: s["nations"][c]["agent"] for c in orders}
    # A rejection must not be undone by an assent or matching quote in the other field.
    for agent in agents.values():
        reply, primary = agent.get("reply"), agent.get("mandate")
        if (
            reply
            and primary
            and reply[0] == "拒"
            and reply[1] == primary[1]
            and primary[0] in (*REPLIES, "允", "保护", "附庸")
        ):
            agent["mandate"] = agent.pop("reply")
    actions = {c: a.get("mandate") for c, a in agents.items()}
    for c, a in agents.items():
        reply = a.pop("reply", None)
        if not reply:
            continue
        verb, d = reply
        offer = offers.get(d)
        if not offer or offer["to"] != c or d not in agents or not can_address(s, c, d):
            continue
        op = offer["op"]
        own, other = actions[c], actions[d]
        if own and (own[1] == d or own[0] in ("允", "拒")):
            continue
        # A sender can retract, reprice, or change the duration in the same batch.
        goods = offer.get("goods")
        if other and other[0] in (*REPLIES, "附庸", "保护", "战", "独立", "解", "允"):
            signed = [op, c] + ([goods[d], goods[c]] if goods else [])
            if other != signed:
                continue
            agents[d]["mandate"] = None
        key = pair(c, d)
        if verb == "拒":
            del offers[d]
            emit(
                s, "offer", f"{c} → {d} · 拒绝{op}", c, private=key, to=d, declined=True
            )
            continue
        if verb != "允" or op not in REPLIES:
            continue
        if op in TRADE:
            queue_contract(age, goods, op)
        else:
            if key in s["truces"] and not (op == "盟" and can_upgrade_truce(s, key)):
                continue
            if op == "盟" and (
                alliance(s, c) or alliance(s, d) or (own and own[0] == "盟")
            ):
                continue
            orders[c].append(f"{op} {d}")
            orders[d].append(f"{op} {c}")
        del offers[d]
        if offers.get(c, {}).get("to") == d:
            del offers[c]


def common_enemies(s, c, d):
    # Wars are public, but the identity of an uncontacted third party is not.
    return [
        k
        for k in s["nations"]
        if k not in (c, d)
        and active(s, k)
        and can_address(s, c, k)
        and pair(c, k) in s["wars"]
        and pair(d, k) in s["wars"]
    ]


def war_report(s):
    """Track only unambiguous losses. Quiet fronts recover without requiring a council call."""
    fronts = s["age"].setdefault("fronts", {})
    for key in list(fronts):
        if key not in s["wars"]:
            del fronts[key]
    day = s["turn"]
    for key in s["wars"]:
        fronts.setdefault(
            key,
            dict(
                since=day,
                last=day,
                loss=dict.fromkeys(key, 0),
                fatigue=dict.fromkeys(key, 0),
            ),
        )
    for e in s["events"]:
        if e["kind"] == "battle" and len(e["participants"]) == 2:
            key = pair(*e["participants"])
            losses = e["lost"]
        elif e["kind"] == "claim" and e.get("old"):
            key = pair(e["old"], e["c"])
            losses = {}
        else:
            continue
        if key not in fronts:
            continue
        war = fronts[key]
        war["last"] = day
        for c in key:
            lost = losses.get(c, 0)
            war["loss"][c] += lost
            cost = lost + 2 * (e.get("old") == c)
            war["fatigue"][c] = min(20, war["fatigue"][c] + cost)
    for key, war in fronts.items():
        if day > war["last"]:
            for c in key:
                war["fatigue"][c] = max(0, war["fatigue"][c] - 1)


def mobilization(s, c, income):
    """Only the most costly front restricts domestic production, even in a many-sided war."""
    burden = max(
        (
            w["fatigue"][c]
            for k, w in s["age"].get("fronts", {}).items()
            if c in k and k in s["wars"]
        ),
        default=0,
    )
    if burden >= 8:
        loss = 1 if burden < 16 else 2
        for i in (0, 1):
            income[i] -= max(0, income[i]) * loss // 10
    ally = alliance(s, c)
    if ally and common_enemies(s, c, ally):
        s["nations"][c]["economy"]["alloy"] += 2
