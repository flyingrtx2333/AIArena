"""Opt-in intelligence operations. Mail and third-party reports never issue orders."""

from .galaxy_age import remember
from .world import (
    active,
    can_address,
    diplomatic_peers,
    emit,
    fleet,
    order_limit,
    pact,
    pair,
)

WINDOW = 12
CAMPAIGN = 8


def _eligible(s, c, target):
    return (
        active(s, target)
        and can_address(s, c, target)
        and not pact(s, c, target)
        and pair(c, target) not in s["truces"]
    )


def _site(s, c, target, *, flank=False):
    # Only observed opponent holdings. Physical routing, assembly, and home
    # defense still belong to the admiralty.
    known = s["nations"][c]["known"]
    sites = []
    for key, info in known.items():
        if info["turn"] != s["turn"] or info["owner"] != target:
            continue
        at = int(key)
        border = any(
            known.get(str(i), {}).get("owner") == c for i in s["stars"][at]["links"]
        )
        sites.append(
            (
                border,
                bool(info.get("capital")) != flank,
                -info["ships"].get(target, 0),
                at if flank else -at,
            )
        )
    if sites:
        winner = max(sites)[-1]
        return winner if flank else -winner


def _invite(s, c, d):
    bid = s["age"].get("plots", {}).get(d)
    if bid and bid["to"] == c and s["turn"] < bid["until"]:
        return bid["target"]


def partner(s, c):
    """Return the earliest expiring invitation this seat can actually answer."""
    peers = diplomatic_peers(s, c)
    pending = [
        (bid["until"], d)
        for d, bid in s["age"].get("plots", {}).items()
        if d in peers and _invite(s, c, d) in peers
    ]
    return min(pending)[1] if pending else None


def options(s, c, d):
    if s["ruleset"] < 37 or d not in (peers := diplomatic_peers(s, c)):
        return []
    if (target := _invite(s, c, d)) in peers:
        answers = ["拒攻" + target]
        if (
            _eligible(s, c, target)
            and pair(c, d) not in s["wars"]
            and not any(c in key for key in s["age"].get("offensives", {}))
            and _site(s, c, target) is not None
        ):
            answers.insert(0, "应攻" + target)
        return answers
    age = s["age"]
    choices = []
    if (
        pair(c, d) not in s["wars"]
        and c not in age.get("plots", {})
        and not any(c in key for key in age.get("offensives", {}))
    ):
        candidates = [
            t
            for t in peers
            if t != d and _eligible(s, c, t) and _site(s, c, t) is not None
        ]
        if candidates:
            # The other cabinet's secret treaties, visibility and willingness
            # to join cannot be consulted when drafting an invitation.
            def rank(t):
                return pair(c, t) in s["wars"], pair(d, t) in s["wars"], t

            choices.append("密攻" + max(candidates, key=rank))
    if c not in age.get("rumors", {}):
        rivals = [
            t
            for t in peers
            if t != d and not pact(s, c, t) and pair(t, d) not in s["wars"]
        ]
        if rivals:
            rival = max(rivals, key=lambda t: (pair(c, t) in s["wars"], t))
            choices.append("离间" + rival)
        if not pact(s, c, d):
            choices.append("虚报")
    return choices


def order(s, c, d, op):
    """A simultaneous, explicit choice. Do not parse free text or another seat's intent."""
    if op not in options(s, c, d):
        return False
    agent = s["nations"][c]["agent"]
    if "covertOrder" in agent:
        return False
    agent["covertOrder"] = [d, op]
    return True


def _event(s, c, d, target, tag, text, audience):
    emit(s, "politics", text, c, other=d, target=target, tag=tag, private=audience)


def _blocked(s, orders, c, d, target):
    for seat, ally in ((c, d), (d, c)):
        if (
            seat not in orders
            or pair(c, d) in s["wars"]
            or not _eligible(s, seat, target)
            or f"战 {ally}" in orders[seat]
            or f"和 {seat}" in orders.get(target, ())
            or any(
                ally_order in orders[seat]
                for ally_order in (
                    f"盟 {target}",
                    f"密 {target}",
                    f"互 {target}",
                    f"和 {target}",
                    f"通 {target}",
                )
            )
            or any(
                seat in deal and target in deal for deal in s["age"].get("ratified", [])
            )
        ):
            return True
    return False


def _accept(s, orders, c, d, target, day):
    active_ops = s["age"].setdefault("offensives", {})
    if (
        _blocked(s, orders, c, d, target)
        or any(
            c in key or d in key or target in key and op["target"] in (c, d)
            for key, op in active_ops.items()
        )
        or any(_site(s, seat, target) is None for seat in (c, d))
    ):
        return False
    mobilize = [
        seat
        for seat in (c, d)
        if pair(seat, target) not in s["wars"] and f"战 {target}" not in orders[seat]
    ]
    if any(len(orders[seat]) >= order_limit(s, seat) for seat in mobilize):
        return False
    for seat in mobilize:
        orders[seat].append(f"战 {target}")
    active_ops[pair(c, d)] = {
        "target": target,
        "until": day + CAMPAIGN,
        "engaged": [],
    }
    _event(
        s,
        c,
        d,
        target,
        "plot_accept",
        f"{c} 与 {d} 签订联合进攻 {target} 的密约",
        c + d,
    )
    return True


def prepare(s, orders):
    """Resolve replies before new invitations, respecting today's signed peace."""
    if s["ruleset"] < 37:
        return
    age, day = s["age"], s["turn"] + 1
    pending = {
        c: action
        for c in sorted(orders)
        if (action := s["nations"][c]["agent"].pop("covertOrder", None))
    }
    for key, mission in list(age.get("offensives", {}).items()):
        if _blocked(s, orders, *key, mission["target"]):
            del age["offensives"][key]
            _event(
                s, *key, mission["target"], "plot_cancel", "战局变化，联合进攻中止", key
            )
    for d, (c, op) in pending.items():
        if op[:2] not in ("应攻", "拒攻") or _invite(s, d, c) != op[2:]:
            continue
        target = age["plots"].pop(c)["target"]
        if op.startswith("拒"):
            _event(
                s,
                c,
                d,
                target,
                "plot_reject",
                f"{d} 婉拒与 {c} 共同进攻 {target}",
                c + d,
            )
        elif not _accept(s, orders, c, d, target, day):
            _event(s, c, d, target, "plot_cancel", "联合进攻条件不再满足", c + d)
    for c, (d, op) in pending.items():
        if op.startswith(("应攻", "拒攻")) or d not in orders:
            continue
        target = op[2:] or c
        if op.startswith("密攻"):
            _event(s, c, d, target, "plot", f"{c} 邀 {d} 密议进攻 {target}", c)
            if (
                not _blocked(s, orders, c, d, target)
                and can_address(s, d, c)
                and can_address(s, d, target)
            ):
                age.setdefault("plots", {})[c] = {
                    "to": d,
                    "target": target,
                    "until": day + WINDOW,
                }
                _event(
                    s, c, d, target, "plot_invite", f"{c} 邀 {d} 密议进攻 {target}", d
                )
            continue
        bluff = op == "虚报"
        # A sender exaggerates only its own known reserves. Slander uses a
        # fixed false attribution, never the third party's actual fleet size.
        size = 12
        if bluff:
            size += 12 * (len(fleet(s, c, s["nations"][c]["home"])) // 12)
        tag = "bluff" if bluff else "smear"
        intent = "虚报首都兵力" if bluff else f"散布 {target} 欲进攻 {d} 的假军报"
        _event(s, c, d, target, tag, f"{c} 向 {d} {intent}", c)
        if can_address(s, d, c) and can_address(s, d, target):
            age.setdefault("rumors", {})[c] = {
                "to": d,
                "target": target,
                "size": size,
                "until": day + WINDOW,
            }


def objective(s, c, safe):
    for key, mission in s["age"].get("offensives", {}).items():
        target = mission["target"]
        if (
            c in key
            and target not in safe
            and s["turn"] + 1 < mission["until"]
            and _eligible(s, c, target)
        ):
            # Non-allies prefer opposite flanks. An invitation never signs a
            # transit pact and cannot reveal the other side's actual route.
            return _site(s, c, target, flank=c == key[1] and not pact(s, *key))
    return None


def _report(c, info):
    target = info["target"]
    motive = "备攻我方" if target != c else "设防"
    return f"{c}称{target}首都集结{info['size']}舰{motive}（未核）"


def inbox(s, c):
    lines = []
    if source := partner(s, c):
        lines.append(f"{source}邀密攻{_invite(s, c, source)}")
    reports = [
        (info["until"], source, _report(source, info))
        for source, info in s["age"].get("rumors", {}).items()
        if info["to"] == c
        and info["until"] > s["turn"]
        and can_address(s, c, source)
        and can_address(s, c, info["target"])
    ]
    if reports:
        lines.append(max(reports)[2])
    return " ".join(lines)


def deterrent(s, c, d):
    """Unverified strength makes an optional advance less attractive, never compulsory."""
    rumor = s["age"].get("rumors", {}).get(d)
    return (
        0
        if not rumor
        or rumor["to"] != c
        or rumor["target"] != d
        or rumor["until"] <= s["turn"]
        else 5
    )


def _verify(s, births):
    rumors = s["age"].get("rumors", {})
    for c, info in list(rumors.items()):
        d, target = info["to"], info["target"]
        fresh = all(seat not in births and active(s, seat) for seat in (c, d, target))
        # Only independent, current observations can disprove a report.
        observed = (
            fresh
            and s["turn"] < info["until"]
            and any(
                x["turn"] == s["turn"]
                and x.get("capital")
                and x["owner"] == target
                and x.get("source") != c
                and x["ships"].get(target, 0) < info["size"]
                for x in s["nations"][d]["known"].values()
            )
        )
        if not fresh or observed or s["turn"] >= info["until"]:
            del rumors[c]
            if info.get("penalty") and all(
                seat not in births and active(s, seat) for seat in (d, target)
            ):
                remember(
                    s["nations"][d],
                    target,
                    info["penalty"],
                    "撤销未证实军报影响",
                    s["turn"],
                )
            if observed:
                _event(
                    s, c, d, target, "exposed", f"{d} 侦察戳穿 {c} 的兵力假报", c + d
                )
        elif info["until"] == s["turn"] + WINDOW:
            if target != c:
                relations = s["nations"][d]["agent"]["relations"]
                trust = relations.get(target, {}).get("trust", 0)
                info["penalty"] = min(10, trust + 100)
                remember(
                    s["nations"][d],
                    target,
                    -info["penalty"],
                    "收到未核实军报",
                    s["turn"],
                )
            _event(s, c, d, target, "believed", _report(c, info), d)


def resolve(s):
    if s["ruleset"] < 37:
        return
    age, day = s["age"], s["turn"]
    births = {e["c"] for e in s["events"] if e.get("birth")}
    _verify(s, births)
    for c, bid in list(age.get("plots", {}).items()):
        d, target = bid["to"], bid["target"]
        if not all(i not in births and active(s, i) for i in (c, d, target)):
            del age["plots"][c]
        elif day >= bid["until"] or pair(c, d) in s["wars"]:
            del age["plots"][c]
            _event(s, c, d, target, "plot_cancel", "未达成密攻协议，邀约失效", c + d)
    for key, mission in list(age.get("offensives", {}).items()):
        target = mission["target"]
        if not births.isdisjoint(key + target):
            del age["offensives"][key]
            continue
        for event in s["events"]:
            if event["kind"] != "battle" or not event.get("action"):
                continue
            # Presence in a three-way battle is not a shot against the target.
            combat = event["action"]
            owners = {track["id"]: track["of"] for track in combat["tracks"]}
            for _, _, ship, enemy, _ in combat["shots"]:
                seat = owners[ship]
                if (
                    ship
                    and seat in key
                    and owners[enemy] == target
                    and seat not in mission["engaged"]
                ):
                    mission["engaged"].append(seat)
        if len(mission["engaged"]) == 2:
            _event(
                s,
                *key,
                target,
                "plot_strike",
                f"{key[0]}、{key[1]} 均已与 {target} 交火",
                key,
            )
            del age["offensives"][key]
        elif not all(active(s, i) and pair(i, target) in s["wars"] for i in key):
            del age["offensives"][key]
            _event(s, *key, target, "plot_cancel", "联合战线终止", key)
        elif day + 1 >= mission["until"]:
            del age["offensives"][key]
            _event(s, *key, target, "plot_cancel", "联合作战窗口届满", key)
