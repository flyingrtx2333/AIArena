"""Public industrial specializations. Private balances never enter a partner's quote."""

from random import Random

from games.starorbit.simulation.world import RES, alliance, emit

LOT = {"矿": 8, "能": 8, "晶": 3}


def initialize(s):
    # Independent of map generation, roster models and the order of their replies.
    rng = Random(s["seed"] ^ 0xF1A)
    seats = sorted(s["nations"])
    sectors = list(RES)
    rng.shuffle(seats)
    rng.shuffle(sectors)
    # Each pair has a two-way supply chain. For odd rosters the last three
    # form a ring so that every country still has a potential supplier.
    for i, c in enumerate(seats):
        if len(seats) % 2 and i >= len(seats) - 3:
            supply, need = sectors[i % 3], sectors[(i + 1) % 3]
        else:
            j = (i // 2) % 3
            supply, need = sectors[j], sectors[(j + 1) % 3]
            if i % 2:
                supply, need = need, supply
        s["nations"][c]["industry"] = dict(supply=supply, need=need)


def quote(s, c, d):
    a, b = (s["nations"][seat]["industry"]["supply"] for seat in (c, d))
    if a == b:
        return None
    return [f"{a}{LOT[a]}", f"{b}{LOT[b]}"]


def produce(s, c, income):
    """Apply sector pressure to fresh planetary output, never to savings or shipments."""
    n = s["nations"][c]
    e, role, day = n["economy"], n["industry"], s["turn"]
    supply, need = role["supply"], role["need"]
    disrupted = day <= e.get("disruptedUntil", 0)
    ally = alliance(s, c)
    shared = bool(ally and quote(s, c, ally))
    e["jointLabs"] = shared
    index = RES.index(need)
    # When a stockpile falls below two shipments, local capacity switches
    # to self-supply. No new export lot can be produced on the same day.
    e["selfSupply"] = day > 6 and n["bank"][index] < 2 * LOT[need]
    if day > 6 and not e["selfSupply"] and income[index] > 0:
        # A matching alliance shares extraction techniques but not its stockpile.
        supported = shared and s["nations"][ally]["industry"]["supply"] == need
        income[index] = (
            (income[index] + 1) // 2 if supported else (income[index] + 3) // 4
        )
    if not disrupted and not e["selfSupply"]:
        income[RES.index(supply)] += LOT[supply]
    if day <= e.get("recoveryUntil", 0):
        e["alloy"] += 1
        e["recovered"] = e.get("recovered", 0) + 1


def process(s, customer, supplier, item):
    """Refine one imported lot per day, only after both legs actually settled."""
    n = s["nations"][customer]
    e = n["economy"]
    need = n["industry"]["need"]
    if (
        item[0] != need
        or s["nations"][supplier]["industry"]["supply"] != need
        or int(item[1:]) < LOT[need]
        or e.get("processedDay") == s["turn"]
    ):
        return
    n["bank"][RES.index(need)] -= LOT[need]
    e["processedDay"] = s["turn"]
    e["processed"] = e.get("processed", 0) + 1
    e["alloy"] += 3
    e["prosperity"] += 3
    emit(
        s,
        "trade",
        f"{customer} 加工 {supplier} 的{need}{LOT[need]} · 合金+3 繁荣+3",
        customer,
        other=supplier,
        private=customer + supplier,
        relation="进口加工",
    )


def exposure(s, live):
    # Cycle among sectors that are still in play. An alert names a sector,
    # not the undiscovered countries that depend on it.
    supply = sorted({s["nations"][c]["industry"]["supply"] for c in live})
    return supply[(s["seed"] + len(s["age"]["history"])) % len(supply)]


def recovery(s, event, live):
    contributors = [c for c in live if event["aid"].get(c, 0) >= 6]
    if event["success"]:
        if len(contributors) >= 2:
            event["recovery"] = contributors
            for c in contributors:
                s["nations"][c]["economy"]["recoveryUntil"] = s["turn"] + 6
                emit(
                    s,
                    "relief",
                    "联合重建 · 未来6日每天回收1合金",
                    c,
                    private=c,
                    recovery=True,
                )
        return
    for c in live:
        n = s["nations"][c]
        if n["industry"]["supply"] == event["sector"]:
            n["economy"]["disruptedUntil"] = s["turn"] + 8
            emit(
                s,
                "relief",
                f"{event['sector']}业受灾 · 暂停增产8日",
                c,
                private=c,
                disruption=True,
            )
