"""Read-only counterfactuals. Never call providers, update a frame or advance a match."""

import re
from collections import Counter
from copy import deepcopy

from games.starorbit.ai import brain, cabinet
from games.starorbit.simulation import campaign, engine
from games.starorbit.simulation.orders import diplomacy, issue
from games.starorbit.simulation.world import Invalid, fleet


def _outcome(s, c, destination, src):
    x = s["stars"][destination]
    battle = next(
        (e for e in s["events"] if e["kind"] == "battle" and e["at"] == destination), {}
    )
    losses = Counter(battle.get("lost", {}))
    forces = Counter(battle.get("forces", {}))
    for e in s["events"]:
        if e.get("lane") == sorted([src, destination]) and c in e["participants"]:
            losses.update(e["lost"])
            landed = {t["id"] for t in battle.get("action", {}).get("tracks", ())}
            forces.update(t["of"] for t in e["action"]["tracks"] if t["id"] not in landed)
    return {
        "owner": x["owner"],
        "linked": x["linked"],
        "lost": losses.get(c, 0),
        "other": sum(v for k, v in losses.items() if k != c),
        "forces": dict(forces),
        "result": s["result"],
        "progress": {
            d: n["progress"] for d, n in s["nations"].items() if n.get("progress")
        },
        "influence": s["influence"].get(c, 0),
    }


def _failures(s, c):
    return Counter(
        e["text"] for e in s["events"] if e["kind"] == "invalid" and e["c"] == c
    )


def variants(before, frame, c, index, destination, tactic=""):
    """Change one move. Preserve all other orders, offers and the seed."""
    after, trace = frame["state"], frame["trace"]
    if (
        before.get("ruleset", 1) < 3
        or before["turn"] + 1 != after["turn"]
        or before["seed"] != after["seed"]
    ):
        raise ValueError("需要连续的战役存档")
    if not trace or any(
        not any(k in t for k in ("command", "executed", "scheduled"))
        for t in trace.values()
    ):
        raise ValueError("仅支持合并军令的战役")
    orders = {d: list(t["orders"]) for d, t in trace.items()}
    if c not in orders or not 0 <= index < len(orders[c]):
        raise ValueError("无此军令")
    original = orders[c][index]
    match = re.fullmatch(
        r"进 (\d+) (\d+) (\d+)( 突击| 集火| 防御| 侦察| 撤退)?", original
    )
    if not match or any(e.startswith(original + " · ") for e in _failures(after, c)):
        raise ValueError("请选择一条已执行的调动")
    src, old, amount = map(int, match.groups()[:3])
    original_tactic = (match[4] or "").strip()
    if tactic and (before.get("ruleset", 1) < 9 or tactic not in campaign.TACTICS):
        raise ValueError("此存档不支持该战术")
    tactic = tactic or original_tactic
    if destination not in before["stars"][src]["links"]:
        raise ValueError("航道不相连")
    answers = {}
    for seat, t in trace.items():
        if "command" in t:
            reply = t.get("replan", t["command"])
            lines = brain.lines(reply.get("complete", reply["text"]))
            answers[seat] = {
                "text": "\n".join(cabinet.canonical(x, seat) for x in lines)
            }
    if "age" in before:
        from games.starorbit.ai.sovereign import prepare

        decisions = {d: t.get("simulated") or t["command"]["text"] for d, t in trace.items()
                     if "command" in t or "simulated" in t}
        start, _, events = prepare(before, decisions, {d: trace[d]["alert"] for d in decisions})
        offers = {}
    else:
        start, events, offers = brain.open_round(before, answers)
    baseline = engine.resolve(start, orders, offers, events)
    if any(
        baseline[key] != after[key]
        for key in ("result", "stars", "ships", "influence", "wars", "pacts", "streak")
    ):
        raise ValueError("原局校验未通过，无法推演")
    # Work out capacity at the exact point of execution, including new ships and trades.
    trial = deepcopy(start)
    trial["turn"] += 1
    trial["events"] = list(events)
    diplomacy(trial, orders, offers)
    moving = {}
    for line in orders[c][:index]:
        try:
            issue(trial, c, line, moving)
        except Invalid:
            continue
    limit = sum(f["id"] not in moving for f in fleet(trial, c, src))
    original_errors = _failures(baseline, c)
    results = []
    for count in range(1, limit + 1):
        orders[c][index] = f"进 {src} {destination} {count} {tactic}".rstrip()
        s = engine.resolve(start, orders, offers, events)
        if _failures(s, c) - original_errors:
            # An unaffordable detour must not silently invalidate a later order.
            break
        results.append(_outcome(s, c, destination, src))
    if not results:
        raise ValueError("该航线受限或没有可调动的舰艇")
    return {
        "origin": src,
        "destination": destination,
        "original": old,
        "tactic": tactic,
        "original_tactic": original_tactic,
        "count": amount,
        "actual": _outcome(baseline, c, destination, src),
        "variants": results,
    }
