"""Decision alternatives for budgeted cloud commanders. Never sample enemy orders."""

from functools import lru_cache
from math import ceil

from games.starorbit.ai import strategy
from games.starorbit.simulation import campaign, frontier, incidents
from games.starorbit.simulation.engine import visible
from games.starorbit.simulation.world import (
    BASE,
    active,
    address_book,
    alliance,
    alliance_brief,
    array_unlocked,
    can_address,
    diplomatic_peers,
    federation_rules,
    fleet,
    order_limit,
    owned,
    pact,
    pair,
    victory_rule,
)


def decisive(s):
    """One simultaneous resolution remains to protect or break a win."""
    return (
        s["turn"] + 1 >= s["deadline"]
        or 2 in s["streak"].values()
        or any(2 in n.get("progress", {}).values() for n in s["nations"].values())
    )


def can_contest(s, c):
    """Allow fog-aware staging on a technology race, even before seeing the mine."""
    n = s["nations"][c]
    if n.get("progress") or any(c in group for group in s["streak"]):
        return True
    if s["streak"]:
        return False
    for d, rival in s["nations"].items():
        for race in rival.get("progress", {}):
            if race == "外交胜利" and pair(c, d) not in s["truces"]:
                continue
            if (
                s.get("ruleset", 1) >= 14
                and race == "科技胜利"
                and any(k["turn"] == s["turn"] for k in n["known"].values())
            ):
                continue
            if not any(
                k["turn"] == s["turn"]
                and k["owner"] == d
                and (
                    (race == "科技胜利" and s["stars"][int(i)].get("vein"))
                    or (race == "经济胜利" and k.get("port", 0) >= 3)
                )
                for i, k in n["known"].items()
            ):
                return False
    return True


def blockaded(s, k):
    """An observed belligerent already closed this star at the last upkeep."""
    return any(
        peer != k["owner"] and pair(k["owner"], peer) in s["wars"]
        for peer in k["ships"]
    )


def race_warning(s, c):
    """A truce now could cover the entire window to restart a winning streak."""
    rows = []
    if s.get("ruleset", 1) >= 15 and s["turn"] + 3 <= s["deadline"]:
        for name, day in s["nations"][c].get("interrupted", {}).items():
            rows.append(f"己方{name}2/3于第{day}日中断，重启需再连3日")
    for d, races in campaign.recent_races(s, c).items():
        for name, day in races.items():
            risk = f"{d}{name}2/3于第{day}日中断，若重启最快第{s['turn'] + 3}日独胜"
            if pair(c, d) in s["wars"]:
                risk += f"，与{d}停战将撤出驻舰且期间禁攻"
            rows.append(risk)
    return "。".join(rows)


def claims_against(s, c):
    """Only publicly declared war goals, never the attacker's future orders."""
    return {
        i: a for (a, b), i in s.get("objectives", {}).items()
        if b == c and pair(a, c) in s["wars"] and s["stars"][i]["owner"] == c
    }


def staging_lanes(s, c, intel, progress):
    """One move now, then reassess an adjacent public mine after observation."""
    rivals = {
        d for d, races in progress.items()
        if d != c and races.get("科技胜利") == 1
        and pair(c, d) not in s["truces"] and not pact(s, c, d)
    }
    if not rivals or decisive(s):
        return {}
    stages = {}
    for x in s["stars"]:
        if not x.get("vein"):
            continue
        i = x["id"]
        # A stale report cannot identify today's owner. Prefer a known target.
        if i in intel and intel[i]["owner"] not in rivals:
            continue
        for j in x["links"]:
            if j in intel and (j not in stages or (i in intel and stages[j] not in intel)):
                stages[j] = i
    return stages


def supply_risks(s, c, sites):
    """Sites that would go dark if one supplied star fell or was blockaded."""
    home = s["nations"][c]["home"]
    linked = {i for i in owned(s, c) if s["stars"][i]["linked"]}
    risks = {}
    for cut in sorted(linked):
        # Losing the capital can move it. Treat a blockade as the worst case.
        seen = set()
        todo = [home]
        while todo:
            i = todo.pop()
            if i == cut or i in seen or i not in linked:
                continue
            seen.add(i)
            todo.extend(s["stars"][i]["links"])
        lost = set(sites) - seen
        if lost:
            risks[cut] = sorted(lost)
    return risks


def reconnects(s, c, intel, *, relief=False):
    """Count own colonies resupplied by taking a gap or clearing a blockade."""
    own = set(owned(s, c))
    connected = {i for i in own if s["stars"][i]["linked"]}
    border = {j for i in connected for j in s["stars"][i]["links"] if j in intel}
    if relief:
        border = {
            i for i in (border | {s["nations"][c]["home"]}) & (own - connected)
            if i in intel and blockaded(s, intel[i])
        }
    else:
        border -= own
    # Ships at war still block the lane after the gap has been taken.
    isolated = {
        i
        for i in own - connected
        if i in intel
        and not any(pair(c, d) in s["wars"] for d in intel[i]["ships"] if d != c)
    }
    result = {}
    for gap in border:
        todo = [gap]
        reached = {gap} if relief else set()
        while todo:
            for j in s["stars"][todo.pop()]["links"]:
                if j in isolated and j not in reached:
                    reached.add(j)
                    todo.append(j)
        if reached:
            result[gap] = len(reached)
    return result


def notation(line, *, compact=False):
    """Short notation for an already validated command. Keep every quantity explicit."""
    op, *args = line.split()
    if op in ("进", "推"):
        return f"{args[0]}>{args[1]}×{args[2]}{args[-1]}"
    if op == "造":
        return f"造{args[0]}×{args[1]}"
    if op == "治":
        return f"{args[1]}{args[0]}"
    if op == "建":
        return f"在{args[0]}建{args[1]}({','.join(args[2:])})"
    if op == "守":
        return f"守{args[0]}{args[1]}"
    if op == "科":
        return "研" + args[0]
    if op == "谍":
        return args[1] + args[0]
    if compact and op == "和":
        return f"向{args[0]}求和3日"
    if compact and op == "通":
        return f"与{args[0]}议通行"
    return "".join(line.split())


def continuation_conflict(seq, line):
    """Don't schedule an empty-star push to today's objective or repeat a one-off order."""
    cmd = line.split()
    if not cmd:
        return False
    if cmd[0] == "推" and len(cmd) >= 3:
        return any(
            len(a) >= 3 and a[0] in ("进", "移") and a[2] == cmd[2]
            for a in map(str.split, seq)
        )
    return cmd[0] in ("科", "治") and line in seq


def _shortlist(choices, priority):
    """Preserve urgent orders and a spread of distinct options before repeating a role."""
    limit = 5
    if len(choices) <= limit:
        return choices
    first = {}
    for seq in choices:
        commands = [line.split()[0] for line in seq.splitlines()]
        if "守" in commands:
            role = "守"
        elif "进" in commands:
            role = "进"
        else:
            role = commands[0]
        first.setdefault((role, seq in priority), seq)
    ordered = sorted(choices, key=lambda seq: (seq not in priority, seq not in first.values()))
    keep = set(ordered[:limit])
    return {seq: label for seq, label in choices.items() if seq in keep}


def _story_choices(s, c, choices, feasible):
    """Pair each still actionable response with a compatible, prechecked plan."""
    story = incidents.pending(s, c)
    if not story:
        return {}
    at = story["at"]
    focus = s["stars"][at].get("focus")
    stationed = len(fleet(s, c, at))
    options = {}
    for key, _ in incidents.STORIES[story["topic"]][2]:
        if key == "else" or key == focus or (key == "scan" and story.get("scanned")):
            break  # Conditions are resolved in priority order.
        if key == "fleet":
            response = [f"守 {at} 防御"]
            if stationed < 2:
                response.insert(0, f"造 {at} {2 - stationed}")
        elif key == "scan":
            response = [f"探 {at}"]
        else:
            response = [f"治 {at} {key}"]
        for plan in [*choices, ""]:
            commands = plan.splitlines()
            if any(line.startswith(f"治 {at} ") for line in commands):
                continue
            if key == "fleet" and any(
                line.startswith((f"守 {at} ", f"造 {at} ", f"进 {at} ")) for line in commands
            ):
                continue
            if feasible(commands + response):
                options["\n".join(commands + response)] = "应变"
                break
        if key == "fleet" and stationed >= 2:
            break
    return options


def proposals(s, c):
    """Each row authorizes a complete, ordered set of commands, including any builds."""
    modern = s.get("ruleset", 1) >= 21
    science = s.get("science", {})
    array = modern and science.get("mode") == "array"
    if federation_rules(s) and science.get("days") and not array:
        # A research lead requires unrestricted orders, not a blockade of old mine objectives.
        return None
    unlocked = array_unlocked(s)
    lost = {
        e["at"]: e["lost"][c] for e in s["events"]
        if modern and e["kind"] == "battle" and not e.get("lane") and e.get("lost", {}).get(c) and visible(s, c, e)
    }
    n = s["nations"][c]
    own = set(owned(s, c))
    intel = {int(i): k for i, k in n["known"].items() if k["turn"] == s["turn"]}
    quota = campaign.navy(s, c)
    mines = frontier.mines(s, c)
    ports = frontier.ports(s, c)
    focused = s.get("ruleset", 1) >= 12
    guarded = s.get("ruleset", 1) >= 13
    tactical = s.get("ruleset", 1) >= 14
    strategic = s.get("ruleset", 1) >= 15
    claims = claims_against(s, c) if tactical else {}
    progress = {d: v["progress"] for d, v in s["nations"].items() if v.get("progress")}
    if array:
        # Only the lead commander carries the public countdown in nation.progress.
        # The linked core and mines, however, may belong to either federation member.
        sides = c if c in science["bloc"] else science["bloc"]
        progress = {d: {"科技胜利": science["days"]} for d in sides}
    if guarded and s["turn"] + 1 == s["deadline"]:
        progress = {
            d: {k: v for k, v in races.items() if v == 2}
            for d, races in progress.items() if 2 in races.values()
        }
    recent = campaign.recent_races(s, c)
    active_race = bool(progress)
    for d, races in recent.items():
        progress[d] = {**dict.fromkeys(races, 0), **progress.get(d, {})}
    gaps = reconnects(s, c, intel) if guarded else {}
    race = progress.get(c, {})
    assets = mines if "科技胜利" in race else ports if "经济胜利" in race else []
    if array and race and 0 in own:
        assets = [0, *assets]
    risks = supply_risks(s, c, assets) if focused and assets else {}
    contenders = set(progress).union(*s["streak"])
    recovery = strategic and bool(n.get("interrupted")) and s["turn"] + 3 <= s["deadline"]
    urgent = bool(s["streak"] or progress or recovery or s["turn"] >= s["deadline"] - 3)
    ore, energy, _ = n["bank"]
    # Extra ships are expensive beyond the supply limit. Only offer sustainable
    # builds at yesterday's income unless the empire is racing the clock.
    room = max(0, quota["supported"] - quota["ships"])
    capacity = min(12, quota["room"], ore // sum(BASE), energy // 2)

    def sustainable(extra):
        burden = (
            campaign.upkeep(quota["ships"] + extra, quota["supported"])
            - quota["energy_per_day"]
        )
        return (
            urgent
            or burden <= n["income"][1]
            or (extra <= room and energy - 2 * extra >= 2 * (burden - n["income"][1]))
        )

    reserve = guarded and not decisive(s)
    while capacity and not sustainable(capacity):
        capacity -= 1
    if reserve:
        capacity = strategy.build_limit(n, quota, capacity)
    # The 12-ship limit is per build order. Separate yards can reinforce and
    # attack in parallel, subject to the same fleet and resource constraints.
    total_build = quota["room"] if focused and urgent else capacity
    choices = {}
    priority_orders = set()
    # Combat telemetry is immutable input to the viewer, irrelevant to order legality.
    trial = dict(s, events=[])

    @lru_cache(maxsize=64)
    def affordable(seq):
        built = sum(int(line.split()[2]) for line in seq if line.startswith("造 "))
        return (
            built <= total_build
            and len(seq) <= order_limit(s, c)
            and not strategy.preflight(trial, c, seq, reserve=reserve)
        )

    def feasible(seq):
        return affordable(tuple(seq))

    def add(label, orders, *extras, critical=False):
        if not orders or not feasible(orders):
            return
        for extra in extras:
            if extra and extra not in orders and feasible([*orders, extra]):
                orders = [*orders, extra]
        key = "\n".join(orders)
        choices.setdefault(key, label)
        if critical:
            priority_orders.add(key)

    def enemies(i):
        return sum(
            v for d, v in intel[i]["ships"].items() if d != c and not pact(s, c, d)
        )

    def landmark(i):
        if modern and i == 0:
            return "银心"
        return (
            "◆"
            if s["stars"][i].get("vein")
            else "港"
            if intel[i].get("port", 0) >= 3
            else ""
        )

    def danger(i):
        near = max(
            (enemies(j) for j in s["stars"][i]["links"] if j in intel), default=0
        )
        return (
            10 * enemies(i)
            + near
            + 5 * (i == n["home"])
            + 7 * bool(landmark(i))
            + 10 * (unlocked and i == 0)
            - len(fleet(s, c, i))
        )

    techs = list(campaign.affordable_research(n, s))

    def research(index):
        return "科 " + techs[index % len(techs)] if techs else ""

    # Blockading a supply lane can stop a victory without capturing the mine.
    # We don't know the rival's network. Only flag possible links where both
    # endpoints have been observed this turn, never read their linked flags.
    approaches = {}
    objective_marks = {}
    renew = set()
    withdrawals = {}
    stages = staging_lanes(s, c, intel, progress) if tactical else {}
    if unlocked and 0 not in own and not decisive(s) and not (array and race):
        # Public topology suffices to stage at a gateway. A distant core's owner,
        # garrison and supply are never read here.
        if not any(j in own for j in s["stars"][0]["links"]):
            stages.update((j, 0) for j in s["stars"][0]["links"] if j in intel)
    if focused:
        for i, k in sorted(intel.items()):
            d = k["owner"]
            if not d or d == c or d not in progress:
                continue
            mine = (
                "科技胜利" in progress[d]
                and s["stars"][i].get("vein")
                and k.get("offline", -1) <= s["turn"]
            )
            port = "经济胜利" in progress[d] and k.get("port", 0) >= 3
            core = array and i == 0
            if not (mine or port or core):
                continue
            if tactical and blockaded(s, k):
                if not strategic:
                    continue
                # The defenders can remove a token blockade before the next upkeep.
                renew.add(i)
            objective_marks[i] = "银心" if core else ("◆" if mine else "") + ("港" if port else "")
            if (
                strategic and pact(s, c, d) and pair(c, d) not in s["truces"]
                and (core or (mine and progress[d]["科技胜利"] == 2)
                     or (port and progress[d]["经济胜利"] == 2))
            ):
                withdrawals[i] = d
            if i in renew:
                continue
            for j in s["stars"][i]["links"]:
                if (
                    j in intel and intel[j]["owner"] == d
                    and not (tactical and blockaded(s, intel[j]))
                ):
                    approaches.setdefault(j, i)
    objectives = objective_marks.keys()
    if tactical:
        for i in objectives:
            approaches.pop(i, None)
        for i in objectives | approaches.keys():
            stages.pop(i, None)
    targets_to_block = objectives | approaches.keys() | stages.keys()

    def intercept(j):
        if guarded:
            return j in targets_to_block
        return focused and intel[j]["owner"] in contenders and bool(landmark(j))

    # Protect the whole route to the capital. A mine can stop counting even if
    # its owner doesn't change. Use only ships and yards on currently seen lanes.
    shield = []
    weak = []
    if risks:
        for i in risks:
            nearby = [j for j in s["stars"][i]["links"] if j in intel]
            threat = enemies(i) + sum(enemies(j) for j in nearby)
            border = any(
                (d := intel[j]["owner"]) and not pact(s, c, d)
                for j in nearby
            )
            stationed = len(fleet(s, c, i))
            deficit = min(10, threat + 3 * border + int(i in assets)) - stationed
            if deficit > 0 or i in assets:
                weak.append((i, deficit, stationed, threat))
        weak.sort(key=lambda row: (-row[1], -len(risks[row[0]]), row[0]))
        # Split scarce builds across exposed points. Don't drain a second link.
        remaining = capacity
        reserves = {i: len(fleet(s, c, i)) - 2 for i in own - risks.keys() - claims.keys()}
        for index, (i, deficit, stationed, _) in enumerate(weak[:4]):
            needed = max(0, deficit)
            for j in sorted(s["stars"][i]["links"], key=lambda j: -reserves.get(j, 0)):
                count = min(needed, reserves.get(j, 0))
                if count <= 0 or j not in intel or enemies(j):
                    continue
                move = f"进 {j} {i} {count} 防御"
                if feasible(shield + [move]):
                    shield.append(move)
                    reserves[j] -= count
                    needed -= count
                    break
            other = any(row[1] > 0 for row in weak[index + 1 : 4])
            build = min(ceil(remaining / 2) if other else remaining, needed)
            if build and feasible(shield + [f"造 {i} {build}"]):
                shield.append(f"造 {i} {build}")
                remaining -= build
            hold = f"守 {i} 防御"
            if (stationed or build) and feasible(shield + [hold]):
                shield.append(hold)
        for i in sorted(set(assets) & set(mines)):
            sweep = f"谍 {i} 反谍"
            if (
                s["stars"][i].get("security", -1) <= s["turn"]
                and feasible(shield + [sweep])
            ):
                shield.append(sweep)
        add("守阵列" if array else "保连胜", shield, critical=True)

    # Holding defensively can leave one hostile ship in orbit and keep the
    # entire downstream network offline. Offer to clear it before upkeep.
    if recovery or (not array and (unlocked or (strategic and s["turn"] + 1 == s["deadline"]))):
        relief = reconnects(s, c, intel, relief=True)
        for i in sorted(relief, key=lambda i: (-relief[i], i))[:2]:
            stationed = len(fleet(s, c, i))
            enemy = enemies(i)
            extra = min(capacity, max(0, enemy + 2 - stationed))
            sortie = [f"造 {i} {extra}"] if extra else []
            if extra or stationed:
                sortie.append(f"守 {i} 集火")
            title = f"解围{landmark(i)}{i}驻{stationed}敌{enemy}可复联{relief[i]}星"
            add(title, sortie, critical=True)
            for j in sorted(s["stars"][i]["links"]):
                if j not in own or j not in intel or j in claims or j in risks or enemies(j):
                    continue
                spare = min(12, len(fleet(s, c, j)) - 1)
                if spare > 0:
                    move = f"进 {j} {i} {spare} 集火"
                    if feasible([move]):
                        add(title + "·援军", [move], f"守 {i} 集火" if stationed else "", critical=True)
                        break

    if array and race and (partner := alliance(s, c)):
        # Reinforce a partner without borrowing their inventory, orders or supply map.
        for j in sorted(intel):
            if intel[j]["owner"] != partner or (j and not s["stars"][j].get("vein")):
                continue
            for i in sorted(own.intersection(s["stars"][j]["links"]) - claims.keys()):
                spare = max(0, len(fleet(s, c, i)) - 1)
                count = min(5, spare + capacity)
                if count and not enemies(i):
                    build = [f"造 {i} {count - spare}"] if count > spare else []
                    seq = [*build, f"进 {i} {j} {count} 防御"]
                    if feasible(seq):
                        add(f"援{partner}{landmark(j)}", seq, critical=True)
                        break

    # A successful limited war forces three days of peace. A seemingly empty
    # adjacent enemy yard can launch on the same day, before we can react.
    for i, rival in sorted(claims.items()):
        if i in risks or i not in intel:
            continue
        stationed = len(fleet(s, c, i))
        border = any(
            j in intel and (intel[j]["owner"] == rival or rival in intel[j]["ships"])
            for j in s["stars"][i]["links"]
        )
        extra = min(capacity, max(0, max(enemies(i), 12 if border else 0) - stationed))
        hold = f"守 {i} 防御"
        label = f"防{rival}夺{landmark(i)}{i}驻{stationed}"
        if extra:
            add(label, [f"造 {i} {extra}", hold])
        if stationed:
            add(label, [hold], research(0))

    # Pair at most one source per target with an exact build deficit. No overflight.
    routes = []
    for src in sorted(own | {f["at"] for f in fleet(s, c)}):
        here = len(fleet(s, c, src))
        if src in intel and enemies(src) and src in own:
            continue
        keep = int(here > 1 and (src == n["home"] or src in mines))
        if src in risks:
            keep = max(1, here)
        for j in s["stars"][src]["links"]:
            if j not in intel:
                continue
            k = intel[j]
            d = k["owner"]
            leaving = withdrawals.get(j)
            if d == c or (d and (pair(c, d) in s["truces"] or (pact(s, c, d) and not leaving))):
                continue
            if any(peer not in (c, leaving) and pact(s, c, peer) for peer in k["ships"]):
                continue
            foe = enemies(j) + (k["ships"].get(d, 0) if leaving else 0)
            defense = foe + ceil(k["guard"] / 2)
            kind = landmark(j)
            denies = j in objectives if guarded else focused and (
                (kind == "◆" and "科技胜利" in progress.get(d, {}))
                or (kind == "港" and "经济胜利" in progress.get(d, {}))
            )
            # A defending yard can launch new ships simultaneously. Allow a
            # larger strike when this is the last chance to stop a rival.
            margin = 3 if (denies and 2 in progress[d].values()) or j in stages else 0
            if j in lost:
                # Empty after yesterday's clash does not imply uncontested.
                margin = max(margin, min(4, lost[j]))
            reserve_here = here if src in claims and not denies else keep
            ships = min(
                12,
                here - reserve_here + (capacity if src in own else 0),
                defense + max(2, ceil(foe / 2)) + int(bool(d)) + margin,
            )
            if ships <= 0 or (
                ships < defense and not (d in contenders and (kind or j in approaches))
            ):
                continue
            linked = any(
                x in own and s["stars"][x]["linked"] for x in s["stars"][j]["links"]
            )
            priority = (
                12 * linked
                + (400 if tactical else 150) * denies
                + (180 if guarded else 110) * (j in approaches)
                + 175 * (j in stages)
                + min(95, 30 * gaps.get(j, 0))
                + 120 * (d in contenders and bool(kind))
                + 48 * (kind == "◆")
                + 210 * (unlocked and not array and kind == "◆" and len(mines) < 2)
                + (220 if unlocked else 38) * (kind == "银心")
                + 20 * (kind == "港")
                + 14 * (not d)
                + 8 * (pair(c, d) in s["wars"] if d else False)
                + min(12, sum(s["stars"][j]["prod"]))
                - 5 * max(0, defense - ships + 1)
            )
            if tactical and denies:
                # A smaller build bill is no advantage if the fleet cannot hold orbit.
                priority += 4 * ships
                if (
                    ("◆" in objective_marks[j] and progress[d]["科技胜利"] == 2)
                    or ("港" in objective_marks[j] and progress[d]["经济胜利"] == 2)
                ):
                    priority += 300
            routes.append((-priority, max(0, ships + reserve_here - here), src, j, ships, foe))
    advances = {}
    for _, build, src, j, size, foe in sorted(routes):
        if j in advances:
            continue
        k = intel[j]
        # Speed affects dispatch costs. The engine verifies every candidate as written.
        base = [f"造 {src} {build}"] if build else []
        tactic = "集火" if foe else "突击"
        line = f"进 {src} {j} {size} {tactic}"
        prefix = ["解 " + withdrawals[j]] if j in withdrawals else []
        seq = prefix + base + [line]
        if focused and not feasible(seq):
            # The yard may have enough ore but not enough launch energy.
            floor = (
                1 if k["owner"] in contenders and (landmark(j) or j in approaches)
                else max(1, foe + ceil(k["guard"] / 2))
            )
            for amount in range(size - 1, floor - 1, -1):
                count = max(0, build - (size - amount))
                smaller = prefix + ([f"造 {src} {count}"] if count else []) + [
                    f"进 {src} {j} {amount} {tactic}"
                ]
                if feasible(smaller):
                    seq = smaller
                    break
        if not feasible(seq):
            continue
        label = (k["owner"] or "空") + landmark(j)
        if tactical and j in objectives:
            label = ("续封" if j in renew else "直封") + k["owner"] + objective_marks[j]
        elif j in approaches:
            if tactical:
                label += "路径未证实·"
            label += f"尝试断供{approaches[j]}"
        elif j in stages:
            i = stages[j]
            goal = "银心" if i == 0 else f"◆{i}"
            label += f"抢位争取明攻{goal}" + ("归属未知" if i not in intel else "")
        if j in gaps:
            label += f"可复联{gaps[j]}星"
        if (not tactical or j not in targets_to_block) and not any(
            x in own and s["stars"][x]["linked"] for x in s["stars"][j]["links"]
        ):
            label += "离网"
        if foe:
            label += f"敌{foe}"
        if j in lost:
            label += f"昨损{lost[j]}"
        if k["guard"]:
            label += f"防{k['guard']}"
        advances[j] = (label, seq)
        if len(advances) == 4:
            break
    if focused:
        strikes = [
            (j, seq)
            for j, (_, seq) in advances.items()
            if intercept(j) and (not tactical or j not in stages)
        ]
        if len(strikes) >= 2:
            (i, a), (j, b) = strikes[:2]
            if not set(a).intersection(b):
                rivals = "".join(dict.fromkeys([intel[i]["owner"], intel[j]["owner"]]))
                label = f"双线阻{rivals}"
                if tactical:
                    label = "+".join(
                        ("续封" if x in renew else "直封") + f"{intel[x]['owner']}{objective_marks[x]}{x}"
                        if x in objectives else f"试断{approaches[x]}补给"
                        for x in (i, j)
                    )
                add(label, a + b, research(0), critical=True)
        if shield:
            for j, (_, seq) in advances.items():
                if not landmark(j):
                    continue
                if not any(
                    x in own and s["stars"][x]["linked"]
                    for x in s["stars"][j]["links"]
                ):
                    continue
                combined = shield + seq
                # If both wings launch from the same yard, give it one total.
                # Two equal builds would otherwise be deduplicated at settlement.
                if seq[0].startswith("造 "):
                    _, src, amount = seq[0].split()
                    for index, line in enumerate(shield):
                        if line.startswith(f"造 {src} "):
                            count = int(line.split()[2]) + int(amount)
                            combined[index] = f"造 {src} {count}"
                            combined.pop(len(shield))
                            break
                add("保线兼夺" + landmark(j), combined, critical=True)
    paired = set()
    if unlocked and not array and 0 in advances:
        # When both components are within reach, let the commander choose a
        # two-front attack instead of endlessly reinforcing a contested core.
        core = advances[0][1]
        for j, (_, mine) in advances.items():
            if landmark(j) == "◆" and not set(core).intersection(mine) and feasible(core + mine):
                add(f"银心兼夺◆{j}", core + mine, research(0), critical=True)
                paired = {0, j}
                break
    expansion = [(j, seq) for j, (_, seq) in advances.items() if not intel[j]["owner"]]
    if len(expansion) > 1:
        (i, a), (j, b) = expansion[:2]
        # Identical builds are de-duplicated by the engine. Do not offer an ambiguous pair.
        if {i, j} != paired and not set(a).intersection(b):
            add(f"开拓{landmark(i)}{i}及{landmark(j)}{j}", a + b, research(0))
    direct = {
        (intel[i]["owner"], mark)
        for i in objectives & advances.keys()
        for mark in objective_marks[i]
    }
    for index, (j, (label, seq)) in enumerate(advances.items()):
        block = intercept(j)
        if block and not tactical:
            label = "阻" + label
        if (
            tactical and j in approaches and decisive(s)
            and any((intel[j]["owner"], mark) in direct for mark in objective_marks[approaches[j]])
        ):
            # With one day left, don't trade a direct strike for an uncertain flank.
            continue
        add(label, seq, research(index), critical=block or (unlocked and not array and j == 0))
        if not modern and strategic and j in objectives and s["turn"] + 1 == s["deadline"]:
            # Denial alone may hand the same rival a score win. Offer a simultaneous
            # attempt to restore our supply network, without spending the fleet twice.
            for gap in sorted(gaps, key=lambda i: (-gaps[i], i)):
                if gap not in advances or gap in targets_to_block:
                    continue
                flank = advances[gap][1]
                if set(seq).intersection(flank) or not feasible(seq + flank):
                    continue
                owner = intel[gap]["owner"] or "空"
                title = f"{label}兼争{owner}{gap}复联{gaps[gap]}星"
                add(title, seq + flank, research(index), critical=True)
                if seq[-1].endswith(" 集火"):
                    close = seq[:-1] + [seq[-1].rsplit(" ", 1)[0] + " 突击"]
                    add(title + "·近袭", close + flank, research(index), critical=True)
                break
        if tactical and j in objectives and (enemies(j) or j in withdrawals) and decisive(s):
            add(
                label + "·近袭",
                seq[:-1] + [seq[-1].rsplit(" ", 1)[0] + " 突击"],
                research(index), critical=True,
            )
        if index == 0 and enemies(j) and not (focused and progress):
            add(
                label + "·保舰",
                seq[:-1] + [seq[-1].rsplit(" ", 1)[0] + " 防御"],
                research(index + 1),
            )

    # Re-route reserves toward breaches, even when the exposed yard itself is empty.
    if own and not shield:
        target = max(sorted(own), key=danger)
        paths = []
        for i in sorted(own - {target} - claims.keys()):
            count = len(fleet(s, c, i)) - 2
            if count <= 0 or enemies(i):
                continue
            path = strategy.route(s, c, i, target)
            if path and all(k in own for k in path):
                paths.append((len(path), -min(count, 12), i, path[1]))
        defense = []
        if paths:
            _, amount, i, j = min(paths)
            defense.append(f"进 {i} {j} {-amount} 防御")
        reinforcement = capacity if enemies(target) or urgent else min(room, capacity)
        if reinforcement:
            defense.append(f"造 {target} {min(4, reinforcement)}")
        if fleet(s, c, target) or reinforcement:
            defense.append(f"守 {target} 防御")
        if defense and not feasible(defense) and paths:
            defense = defense[1:]
        counter = f"谍 {target} 反谍" if target in mines else ""
        add(
            f"守{landmark(target)}{target}驻{len(fleet(s, c, target))}敌{enemies(target)}",
            defense,
            counter,
            research(1),
        )

    sites = sorted(
        (
            i
            for i in own
            if s["stars"][i].get("linked")
            and s["stars"][i].get("focus") != "贸易"
            and not enemies(i)
        ),
        key=lambda i: (-s["stars"][i].get("population", 1), i),
    )
    port = f"治 {sites[0]} 贸易" if sites and len(ports) < 3 else ""
    if guarded and n["income"][1] < 0 and not decisive(s):
        # One new trade colony can raise energy immediately if supply holds.
        # Don't append research to the recovery order or disrupt a mature port.
        if sites:
            add("回能", [f"治 {sites[0]} 贸易"])
        if n["home"] in own and s["stars"][n["home"]]["linked"]:
            add("日产能+5", [f"建 {n['home']} 电站 0 5 0"])
    if port:
        add("", [port], research(2))
    if techs:
        add("", [research(0)])
    targets = sorted(
        (
            i
            for i, k in intel.items()
            if k["owner"]
            and k["owner"] != c
            and (not federation_rules(s) or pact(s, c, k["owner"]) != "盟")
            and s["stars"][i].get("vein")
            and k.get("offline", -1) < s["turn"]
        ),
        key=lambda i: (tactical and i not in objectives, intel[i]["owner"] not in contenders, i),
    )
    for i in targets[:2]:
        d = intel[i]["owner"]
        action = "破坏" if n.get("agents", {}).get(str(i)) == d else "渗透"
        if focused and action == "渗透" and progress.get(d, {}).get("科技胜利") == 2:
            continue  # Only sabotage can take effect in time.
        critical = i in objectives and (not tactical or "◆" in objective_marks[i])
        add(d + "◆", [f"谍 {i} {action}"], research(1) or port, critical=critical)

    for d in s["nations"]:
        if (
            d == c
            or not active(s, d)
            or not can_address(s, c, d)
            or pair(c, d) in s["truces"]
            or (d not in contenders and not frontier.contacted(s, c, d))
        ):
            continue
        if progress.get(d, {}).get("外交胜利") and pair(c, d) not in s["wars"]:
            add("阻外交胜利", ["战 " + d], research(0), critical=True)
        if d in contenders and pact(s, c, d):
            add("仅解约" if strategic else "解约阻胜", ["解 " + d], research(0))
        elif pair(c, d) in s["wars"] and d not in contenders:
            add("" if strategic else "求和3日", ["和 " + d], port or research(0))
        elif not pact(s, c, d) and d not in contenders and pair(c, d) not in s["wars"]:
            add("" if strategic else "议通行", ["通 " + d], research(1) or port)
    if array and not priority_orders:
        # With no relevant manoeuvre in sight, allow the model to negotiate or scout.
        return None
    if guarded and priority_orders and active_race:
        # Keep a non-race alternative and an explicit pass. A combined
        # defense still refers to the first plan, always the shield if present.
        other = next((seq for seq in choices if seq not in priority_orders), None)
        selected = {seq: choices[seq] for seq in choices if seq in priority_orders}
        if other:
            selected[other] = choices[other]
        choices = selected
    if modern:
        choices = _shortlist(choices, priority_orders)
        for seq, label in _story_choices(s, c, choices, feasible).items():
            choices.setdefault(seq, label)
    if not choices or all(cmd.split()[0] in ("和", "通", "解") for cmd in choices):
        return None

    tomorrow = []
    if not urgent:
        # The first plan often takes both top-ranked unoccupied systems. Show
        # another lane first, then a defensive option even after expansion ends.
        if modern:
            expansion = expansion[2:] + expansion[:2]
        for j, seq in (expansion if modern else expansion[:2]):
            _, src, _, amount, tactic = seq[-1].split()
            if int(src) in own and not enemies(j):
                tomorrow.append(f"推 {src} {j} {amount} 0 {tactic}")
                if len(tomorrow) == 2:
                    break
        if modern and own:
            target = max(sorted(own), key=danger)
            if fleet(s, c, target):
                tomorrow.append(f"守 {target} 防御")
            if capacity and len(tomorrow) < 3:
                tomorrow.append(f"造 {target} {min(capacity, 2)}")
    choices["待"] = ""
    if focused:
        return briefing(
            s, c, choices, tomorrow, weak, risks, shield, mines, ports, quota,
            direct,
        )
    score = " ".join(f"{d}{v}" for d, v in s["influence"].items())
    linked = sum(bool(s["stars"][i].get("linked")) for i in own)
    status = " ".join(
        d + key + str(v) + "/3"
        for d, races in progress.items()
        for key, v in races.items()
    )
    status += " " + " ".join(d + "领土" + str(v) + "/3" for d, v in s["streak"].items())
    menu = "\n".join(
        f"{i}.{label} " + " ".join(notation(x) for x in seq.splitlines())
        for i, (seq, label) in enumerate(choices.items(), 1)
    )
    follow = ""
    if tomorrow:
        follow = "\n可续明日补造标准舰抢仍空星 " + " ".join(
            f"{i}.{notation(cmd)}" for i, cmd in enumerate(tomorrow, 1)
        )
    economy = f"商港{len(ports)}/3"
    need = ceil(len(s["stars"]) / 3)
    if linked >= need - 2 or len(ports) >= 2:
        economy += f"连通{linked}/{need}收{sum(n['income'])}/100存{sum(n['bank'])}/500"
    alert = f"净能{n['income'][1]}" if n["income"][1] < 0 else ""
    war = (
        "战" + ",".join(key for key in s["wars"] if c in key)
        if any(c in key for key in s["wars"])
        else ""
    )
    text = (
        f"{c}国{s['turn'] + 1}/{s['deadline']}日 {n['doctrine'].split('，')[0]} {n['plan'][:12]}。截止高分胜{score} {war}{alert}。{status}\n"
        f"连3日胜：科技{len(n.get('branches', []))}/6且连通3星含◆{len(mines)}/2，经济{economy}，领土{len(own)}/{s['target']}。能{energy} 舰{quota['ships']}/{quota['supported']}。\n"
        f"{menu}{follow}\n"
        "抢胜阻敌，首行写选N(单个编号)"
        + ("，可加续编号" if tomorrow else "")
        + "。次行说明 取舍20字。"
    )
    return {
        "dispatch": list(choices),
        "plans": True,
        "continuations": tomorrow,
        "messages": [{"role": "user", "content": text}],
    }


def briefing(s, c, choices, tomorrow, weak, risks, shield, mines, ports, quota, direct):
    """Put today's win/loss condition ahead of score and the old plan."""
    n = s["nations"][c]
    races = [(d, "领土", days) for d, days in s["streak"].items()]
    races += [
        (d, kind.removesuffix("胜利"), days)
        for d, empire in s["nations"].items()
        for kind, days in empire.get("progress", {}).items()
    ]
    modern = s.get("ruleset", 1) >= 21
    if modern:
        # alliance_brief covers both science paths. The old mine and score
        # countdowns would misidentify the leading bloc and ways to stop it.
        races = []
    compact = s.get("ruleset", 1) >= 13
    timed = s.get("ruleset", 1) >= 14
    strategic = s.get("ruleset", 1) >= 15
    role = f"{c}国争胜" if strategic else f"只为{c}国获胜"
    rows = [f"{role} {s['turn'] + 1}/{s['deadline']}日 同时行动"]
    if s.get("joint") and s["allies"]:
        rows.append(alliance_brief(s, c))
    if strategic:
        for e in s["events"]:
            if e["kind"] == "pact" and c in (e["c"], e.get("other")) and visible(s, c, e):
                rows.append(e["text"])
            if e["kind"] in ("mail", "broadcast") and c in e.get("to", "") and visible(s, c, e):
                body = " ".join(e.get("body", e.get("text", "")).split())
                kind = "广播" if e["kind"] == "broadcast" else "私信"
                rows.append(f"{e['c']}{kind}(不可信)「{body}」")
    if timed and (claims := claims_against(s, c)):
        goals = " ".join(f"{d}索取{i}" for i, d in sorted(claims.items()))
        rows.append(goals + ("，失守强制停战3日" if strategic else "，对方夺取目标后强制停战3日"))
    if not federation_rules(s) and (warning := race_warning(s, c)):
        rows.append(warning)
    if strategic and any(
        c not in d and days == 2 for d, _, days in races
    ):
        rows.append("仅领土胜可共享。按目标星实际归属说明，攻第三国不能直接封锁对手")
        peers = alliance(s, c)
        if peers and any(f"解 {d}" in seq.splitlines() for d in peers for seq in choices):
            rows.append(f"解盟将同时退出与{peers}的联盟，单解盟不能切断补给")
        if s["turn"] + 1 == s["deadline"]:
            rows.append("阻胜后仍比影响力，争取同时复联追分")
    for d, kind, days in sorted(races, key=lambda r: (-r[2], c not in r[0])):
        if compact and 3 - days > s["deadline"] - s["turn"]:
            continue
        ours = c in d
        action = "守住" if ours else "阻断"
        when = "今日决胜" if days == 2 else "还剩两次行动"
        rows.append(f"{action}{d}{kind}{days}/3 {when}")
        if timed and not ours and kind in ("科技", "经济"):
            if (d, "◆" if kind == "科技" else "港") in direct:
                goal = "运转◆<2" if kind == "科技" else "成熟港<3"
                rows.append(f"战后留舰即可断供，无需占领，争取{goal}")
            elif kind == "科技":
                rows.append("无已知直攻路线" + ("，侦察已晚" if days == 2 else "，可争邻星"))
    if weak:
        rows.append(
            "断供即失效 "
            + " ".join(
                f"{i}驻{stationed}周边敌{threat}保{','.join(map(str, risks[i]))}"
                for i, _, stationed, threat in weak[:3]
            )
        )
    if not races and not (modern and s.get("science", {}).get("days")):
        rows.append(n["doctrine"].split("，")[0] + " " + n["plan"][:14])
    if federation_rules(s):
        rows.extend([victory_rule(s), alliance_brief(s, c)])
        if array_unlocked(s):
            core = n["known"].get("0", {})
            owner = (core.get("owner") or "空") if core.get("turn") == s["turn"] else "?"
            if owner == c:
                owner += "通" if s["stars"][0]["linked"] else "断"
            rows.append(f"银心{owner} 己方运转◆{mines}")
        rows.append(f"能{n['bank'][1]}净{n['income'][1]} 舰{quota['ships']}/{quota['supported']}")
    else:
        score = " ".join(f"{d}{v}" for d, v in s["influence"].items())
        own = owned(s, c)
        linked = sum(s["stars"][i]["linked"] for i in own)
        need = ceil(len(s["stars"]) / 3)
        economy = f"港{len(ports)}/3"
        if linked >= need - 2 or len(ports) >= 2:
            economy += f"通{linked}/{need}收{sum(n['income'])}/100存{sum(n['bank'])}/500"
        rows.append(
            f"截止高分胜 {score} 能{n['bank'][1]}净{n['income'][1]} "
            f"舰{quota['ships']}/{quota['supported']}"
        )
        if compact and (decisive(s) or races):
            rows.append(f"运转◆{mines} 成熟港{ports}")
        else:
            rows.append(
                f"连3日胜 科技{len(n.get('branches', []))}/6连通≥3星含2运转◆现{mines} "
                f"经济{economy} 领土{len(own)}/{s['target']}"
            )
    for i, (seq, label) in enumerate(choices.items(), 1):
        commands = seq.splitlines()
        if label == "应变":
            for number, base in enumerate(choices, 1):
                if number < i and seq.startswith(base + "\n"):
                    label = f"方案{number}+"
                    commands = seq.removeprefix(base + "\n").splitlines()
                    break
        elif shield and len(commands) > len(shield) and commands[:len(shield)] == shield:
            label = "含方案1并夺" + label[-1]
            commands = commands[len(shield):]
        detail = " ".join(notation(x, compact=strategic) for x in commands)
        prefix = f"{label} " if label or not strategic else ""
        rows.append(f"{i}.{prefix}{detail}")
    if tomorrow:
        header = "明日可续抢仍空星 "
        if modern:
            header = "明日续" + ("（补舰抢未选空星）" if tomorrow[0].startswith("推 ") else " ")
        rows.append(
            header + " ".join(f"{i}.{notation(cmd)}" for i, cmd in enumerate(tomorrow, 1))
        )
    follow = "。明天可不选或只续一项，格式如2续1" if tomorrow else ""
    if modern:
        recipients = diplomatic_peers(s, c)
        follow = "如2续1" if tomorrow else ""
        rows.append(
            f"单选{follow}或重议。可另行「说明 取舍」≤20字、「信 国或全 内容」限{'/'.join([*recipients, '全'])}"
            + address_book(s, c)
        )
    elif strategic:
        follow = "，可续如2续1" if tomorrow else ""
        rows.append(f"单选1~{len(choices)}{follow}，次行「说明 取舍」≤20字。自拟只写「重议」")
    elif timed:
        follow = "，可续一项如2续1" if tomorrow else ""
        rows.append(f"首行单选1~{len(choices)}{follow}。次行「说明 取舍」≤20字")
    elif compact:
        rows.append(f"首行只写一个编号(1至{len(choices)}){follow}。次行「说明 取舍」限20字。")
    else:
        rows.append(
            f"今日整组单选，首行只写一个编号(1至{len(choices)}){follow}。"
            "次行写「说明 具体取舍」，限20字。"
        )
    return {
        "dispatch": list(choices),
        "plans": True,
        "continuations": tomorrow,
        "messages": [{"role": "user", "content": "\n".join(rows)}],
        **({"reopen": True} if strategic else {}),
        **({"check_continuation": True, "recipients": recipients} if modern else {}),
    }
