"""Decision alternatives for budgeted cloud commanders. Never sample enemy orders."""

from functools import lru_cache
from math import ceil

import campaign
import frontier
import strategy
from world import BASE, active, fleet, order_limit, owned, pact, pair


def decisive(s):
    """One simultaneous resolution remains to protect or break a win."""
    return (
        s["turn"] + 1 >= s["deadline"]
        or 2 in s["streak"].values()
        or any(2 in n.get("progress", {}).values() for n in s["nations"].values())
    )


def can_contest(s, c):
    """Don't constrain the commander to a menu when the threat is out of sight."""
    n = s["nations"][c]
    if n.get("progress") or any(c in group for group in s["streak"]):
        return True
    if s["streak"]:
        return False
    for d, rival in s["nations"].items():
        for race in rival.get("progress", {}):
            if race == "外交胜利" and pair(c, d) not in s["truces"]:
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


def reconnects(s, c, intel):
    """For each visible gap, count own colonies that capturing it could resupply."""
    own = set(owned(s, c))
    connected = {i for i in own if s["stars"][i]["linked"]}
    border = {j for i in connected for j in s["stars"][i]["links"] if j in intel} - own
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
        reached = set()
        while todo:
            for j in s["stars"][todo.pop()]["links"]:
                if j in isolated and j not in reached:
                    reached.add(j)
                    todo.append(j)
        if reached:
            result[gap] = len(reached)
    return result


def notation(line):
    """Short notation for an already validated command. Keep every quantity explicit."""
    op, *args = line.split()
    if op in ("进", "推"):
        return f"{args[0]}>{args[1]}×{args[2]}{args[-1]}"
    if op == "造":
        return f"造{args[0]}×{args[1]}"
    if op == "治":
        return f"贸易{args[0]}"
    if op == "建":
        return f"在{args[0]}建{args[1]}({','.join(args[2:])})"
    if op == "守":
        return f"守{args[0]}防御"
    if op == "科":
        return "研" + args[0]
    if op == "谍":
        return args[1] + args[0]
    return "".join(line.split())


def proposals(s, c):
    """Each row authorizes a complete, ordered set of commands, including any builds."""
    n = s["nations"][c]
    own = set(owned(s, c))
    intel = {int(i): k for i, k in n["known"].items() if k["turn"] == s["turn"]}
    quota = campaign.navy(s, c)
    mines = frontier.mines(s, c)
    ports = frontier.ports(s, c)
    focused = s.get("ruleset", 1) >= 12
    guarded = s.get("ruleset", 1) >= 13
    progress = {d: v["progress"] for d, v in s["nations"].items() if v.get("progress")}
    if guarded and s["turn"] + 1 == s["deadline"]:
        progress = {
            d: {k: v for k, v in races.items() if v == 2}
            for d, races in progress.items() if 2 in races.values()
        }
    gaps = reconnects(s, c, intel) if guarded else {}
    race = progress.get(c, {})
    assets = mines if "科技胜利" in race else ports if "经济胜利" in race else []
    risks = supply_risks(s, c, assets) if focused and assets else {}
    contenders = set(progress).union(*s["streak"])
    urgent = bool(s["streak"] or progress or s["turn"] >= s["deadline"] - 3)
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
            - len(fleet(s, c, i))
        )

    techs = list(campaign.affordable_research(n, s))

    def research(index):
        return "科 " + techs[index % len(techs)] if techs else ""

    # Blockading a supply lane can stop a victory without capturing the mine.
    # We don't know the rival's network. Only flag possible links where both
    # endpoints have been observed this turn, never read their linked flags.
    approaches = {}
    objectives = set()
    if focused:
        for i, k in sorted(intel.items()):
            d = k["owner"]
            if not d or d == c or not (
                (
                    "科技胜利" in progress.get(d, {})
                    and s["stars"][i].get("vein")
                    and k.get("offline", -1) <= s["turn"]
                )
                or ("经济胜利" in progress.get(d, {}) and k.get("port", 0) >= 3)
            ):
                continue
            objectives.add(i)
            for j in s["stars"][i]["links"]:
                if j in intel and intel[j]["owner"] == d:
                    approaches.setdefault(j, i)
    targets_to_block = objectives.union(approaches)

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
        reserves = {i: len(fleet(s, c, i)) - 2 for i in own - risks.keys()}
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
        add("保连胜", shield, critical=True)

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
            if d == c or (d and (pair(c, d) in s["truces"] or pact(s, c, d))):
                continue
            if any(peer != c and pact(s, c, peer) for peer in k["ships"]):
                continue
            foe = enemies(j)
            defense = foe + ceil(k["guard"] / 2)
            kind = landmark(j)
            denies = j in objectives if guarded else focused and (
                (kind == "◆" and "科技胜利" in progress.get(d, {}))
                or (kind == "港" and "经济胜利" in progress.get(d, {}))
            )
            # A defending yard can launch new ships simultaneously. Allow a
            # larger strike when this is the last chance to stop a rival.
            margin = 3 if denies and 2 in progress[d].values() else 0
            ships = min(
                12,
                here - keep + (capacity if src in own else 0),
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
                + 150 * denies
                + (180 if guarded else 110) * (j in approaches)
                + min(95, 30 * gaps.get(j, 0))
                + 120 * (d in contenders and bool(kind))
                + 48 * (kind == "◆")
                + 20 * (kind == "港")
                + 14 * (not d)
                + 8 * (pair(c, d) in s["wars"] if d else False)
                + min(12, sum(s["stars"][j]["prod"]))
                - 5 * max(0, defense - ships + 1)
            )
            routes.append((-priority, max(0, ships + keep - here), src, j, ships, foe))
    advances = {}
    for _, build, src, j, size, foe in sorted(routes):
        if j in advances:
            continue
        k = intel[j]
        # Speed affects dispatch costs. The engine verifies every candidate as written.
        base = [f"造 {src} {build}"] if build else []
        tactic = "集火" if foe else "突击"
        line = f"进 {src} {j} {size} {tactic}"
        seq = base + [line]
        if focused and not feasible(seq):
            # The yard may have enough ore but not enough launch energy.
            floor = (
                1 if k["owner"] in contenders and (landmark(j) or j in approaches)
                else max(1, foe + ceil(k["guard"] / 2))
            )
            for amount in range(size - 1, floor - 1, -1):
                count = max(0, build - (size - amount))
                smaller = ([f"造 {src} {count}"] if count else []) + [
                    f"进 {src} {j} {amount} {tactic}"
                ]
                if feasible(smaller):
                    seq = smaller
                    break
        if not feasible(seq):
            continue
        label = (k["owner"] or "空") + landmark(j)
        if j in approaches:
            label += f"尝试断供{approaches[j]}"
        if j in gaps:
            label += f"可复联{gaps[j]}星"
        if not any(
            x in own and s["stars"][x]["linked"] for x in s["stars"][j]["links"]
        ):
            label += "离网"
        if foe:
            label += f"敌{foe}"
        if k["guard"]:
            label += f"防{k['guard']}"
        advances[j] = (label, seq)
        if len(advances) == 4:
            break
    if focused:
        strikes = [
            (j, seq)
            for j, (_, seq) in advances.items()
            if intercept(j)
        ]
        if len(strikes) >= 2:
            (i, a), (j, b) = strikes[:2]
            if not set(a).intersection(b):
                rivals = "".join(dict.fromkeys([intel[i]["owner"], intel[j]["owner"]]))
                add(f"双线阻{rivals}", a + b, research(0), critical=True)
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
    expansion = [(j, seq) for j, (_, seq) in advances.items() if not intel[j]["owner"]]
    if len(expansion) > 1:
        (i, a), (j, b) = expansion[:2]
        # Identical builds are de-duplicated by the engine. Do not offer an ambiguous pair.
        if not set(a).intersection(b):
            add(f"开拓{landmark(i)}{i}及{landmark(j)}{j}", a + b, research(0))
    for index, (j, (label, seq)) in enumerate(advances.items()):
        block = intercept(j)
        if block:
            label = "阻" + label
        add(label, seq, research(index), critical=block)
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
        for i in sorted(own - {target}):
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
            and s["stars"][i].get("vein")
            and k.get("offline", -1) < s["turn"]
        ),
        key=lambda i: (intel[i]["owner"] not in contenders, i),
    )
    for i in targets[:2]:
        d = intel[i]["owner"]
        action = "破坏" if n.get("agents", {}).get(str(i)) == d else "渗透"
        if focused and action == "渗透" and progress.get(d, {}).get("科技胜利") == 2:
            continue  # Only sabotage can take effect in time.
        add(d + "◆", [f"谍 {i} {action}"], research(1) or port, critical=i in objectives)

    for d in s["nations"]:
        if (
            d == c
            or not active(s, d)
            or pair(c, d) in s["truces"]
            or (d not in contenders and not frontier.contacted(s, c, d))
        ):
            continue
        if "外交胜利" in progress.get(d, {}) and pair(c, d) not in s["wars"]:
            add("阻外交胜利", ["战 " + d], research(0), critical=True)
        if d in contenders and pact(s, c, d):
            add("解约阻胜", ["解 " + d], research(0))
        elif pair(c, d) in s["wars"] and d not in contenders:
            add("求和3日", ["和 " + d], port or research(0))
        elif not pact(s, c, d) and d not in contenders and pair(c, d) not in s["wars"]:
            add("议通行", ["通 " + d], research(1) or port)
    if not choices or all(cmd.split()[0] in ("和", "通", "解") for cmd in choices):
        return None

    if guarded and priority_orders and progress:
        # Keep a non-race alternative and an explicit pass. A combined
        # defense still refers to the first plan, always the shield if present.
        other = next((seq for seq in choices if seq not in priority_orders), None)
        selected = {seq: choices[seq] for seq in choices if seq in priority_orders}
        if other:
            selected[other] = choices[other]
        choices = selected

    tomorrow = []
    if not urgent:
        for j, seq in expansion[:2]:
            _, src, _, amount, tactic = seq[-1].split()
            if int(src) in own and not enemies(j):
                tomorrow.append(f"推 {src} {j} {amount} 0 {tactic}")
    choices["待"] = ""
    if focused:
        return briefing(
            s, c, choices, tomorrow, weak, risks, shield, mines, ports, quota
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


def briefing(s, c, choices, tomorrow, weak, risks, shield, mines, ports, quota):
    """Put today's win/loss condition ahead of score and the old plan."""
    n = s["nations"][c]
    races = [(d, "领土", days) for d, days in s["streak"].items()]
    races += [
        (d, kind.removesuffix("胜利"), days)
        for d, empire in s["nations"].items()
        for kind, days in empire.get("progress", {}).items()
    ]
    compact = s.get("ruleset", 1) >= 13
    rows = [f"只为{c}国获胜 {s['turn'] + 1}/{s['deadline']}日 同时行动"]
    for d, kind, days in sorted(races, key=lambda r: (-r[2], c not in r[0])):
        if compact and 3 - days > s["deadline"] - s["turn"]:
            continue
        ours = c in d
        action = "守住" if ours else "阻断"
        when = "今日决胜" if days == 2 else "还剩两次行动"
        rows.append(f"{action}{d}{kind}{days}/3 {when}")
    if weak:
        rows.append(
            "断供即失效 "
            + " ".join(
                f"{i}驻{stationed}周边敌{threat}保{','.join(map(str, risks[i]))}"
                for i, _, stationed, threat in weak[:3]
            )
        )
    if not races:
        rows.append(n["doctrine"].split("，")[0] + " " + n["plan"][:14])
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
        if shield and len(commands) > len(shield) and commands[:len(shield)] == shield:
            label = "含方案1并夺" + label[-1]
            commands = commands[len(shield):]
        rows.append(f"{i}.{label} " + " ".join(notation(x) for x in commands))
    if tomorrow:
        rows.append(
            "明日可续抢仍空星 "
            + " ".join(f"{i}.{notation(cmd)}" for i, cmd in enumerate(tomorrow, 1))
        )
    follow = "。明天可不选或只续一项，格式如2续1" if tomorrow else ""
    if compact:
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
    }
