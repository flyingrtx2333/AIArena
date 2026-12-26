"""Zero-extra-round local physics perception & tactical solver for Ricochet Tank Arena.

Computes exact wall/shell trajectories, coupled move×shell collision matrices,
and mirror-reflection firing solutions in Python so LLMs get full global awareness
with minimal prompt tokens and static Prompt-Cache-friendly system instructions.
"""

import math

MOVE_DIST = 0.85
SHELL_SPEED = 2.0
STEPS = 80
TANK_R = 0.23
SHELL_R = 0.055
HIT_R = 0.265
SEP_R = 0.46

DIRECTIONS = [
    (None, "原地"),
    (0, "东0°"),
    (45, "东南45°"),
    (90, "南90°"),
    (135, "西南135°"),
    (180, "西180°"),
    (225, "西北225°"),
    (270, "北270°"),
    (315, "东北315°"),
]

SYSTEM_PROMPT = (
    "反弹坦克12×8：无限反射、永不消失、反弹可杀己、1HP淘汰。\n"
    "角度:东0 东南45 南90 西南135 西180 西北225 北270 东北315。\n"
    "规则:禁选「必死/贴墙」避「下轮危」,优先「★射位」或逼近敌(防「窄」死角);禁射「禁射」角,优先「命中/预判」,弹少可打「安全角」。\n"
    "只输出一行：开火(1/0)|射角(或-)|移角(或-表示原地)|短战术(≤12字)|短喊话(或-)\n"
    "例：1|285|45|绕墙探头|接招！"
)


def _bearing(dx, dy):
    return round(math.degrees(math.atan2(dy, dx))) % 360


def _blocked(x, y, walls, radius):
    for a, b, c, d in walls:
        if min(a, c) - radius < x < max(a, c) + radius and min(b, d) - radius < y < max(b, d) + radius:
            return True
    return False


def simulate_shells(st, horizon=240):
    """Pre-simulate every active shell forward `horizon` ticks matching ricochet.step()."""
    walls = st["walls"]
    tracks = {}
    for b in st.get("shells") or []:
        x, y = b["x"], b["y"]
        vx, vy = b["vx"] / STEPS, b["vy"] / STEPS
        bounces = b.get("bounces", 0)
        pts = [(x, y, bounces)]
        for _ in range(horizon):
            x += vx
            if _blocked(x, y, walls, SHELL_R):
                x -= vx
                vx = -vx
                bounces += 1
            y += vy
            if _blocked(x, y, walls, SHELL_R):
                y -= vy
                vy = -vy
                bounces += 1
            pts.append((x, y, bounces))
        tracks[b["id"]] = {"id": b["id"], "owner": b["owner"], "pts": pts}
    return tracks


def _nearest_enemy_dist(st, seat, x, y):
    dists = [
        math.hypot(v["x"] - x, v["y"] - y)
        for s, v in st["tanks"].items()
        if s != seat and v["alive"]
    ]
    return min(dists) if dists else 0.0


def evaluate_moves(st, seat, shell_tracks=None):
    """Evaluate all 9 candidate moves (stay + 8 directions) against exact shell tracks."""
    if shell_tracks is None:
        shell_tracks = simulate_shells(st, horizon=160)
    t = st["tanks"][seat]
    walls = st["walls"]
    others = [v for s, v in st["tanks"].items() if s != seat and v["alive"]]
    cur_enemy_d = _nearest_enemy_dist(st, seat, t["x"], t["y"])
    track_list = list(shell_tracks.values())
    horizon_next = min((len(tr["pts"]) - 1 for tr in track_list), default=0)
    horizon_next = min(horizon_next, STEPS * 2)

    lethal, next_risk, stuck, safe = [], [], [], []
    results = {}

    for deg, label in DIRECTIONS:
        if deg is None:
            dx = dy = 0.0
        else:
            rad = math.radians(deg)
            dx = math.cos(rad) * MOVE_DIST / STEPS
            dy = math.sin(rad) * MOVE_DIST / STEPS

        x, y = t["x"], t["y"]
        sx, sy = x, y
        hit_now = None
        for tick in range(1, STEPS + 1):
            if dx or dy:
                nx = x + dx
                if not _blocked(nx, y, walls, TANK_R) and all(
                    math.hypot(nx - v["x"], y - v["y"]) >= SEP_R for v in others
                ):
                    x = nx
                ny = y + dy
                if not _blocked(x, ny, walls, TANK_R) and all(
                    math.hypot(x - v["x"], ny - v["y"]) >= SEP_R for v in others
                ):
                    y = ny
            for tr in track_list:
                if tick >= len(tr["pts"]):
                    continue
                bx, by, bb = tr["pts"][tick]
                if tr["owner"] == seat and not bb:
                    continue
                if math.hypot(bx - x, by - y) < 0.30:
                    hit_now = (tr["id"], tick)
                    break
            if hit_now:
                break

        dist_moved = math.hypot(x - sx, y - sy)
        if hit_now:
            lethal.append(f"{label}(撞#{hit_now[0]})")
            results[deg] = {"status": "lethal", "shell": hit_now[0], "tick": hit_now[1], "dist": dist_moved}
            continue

        hit_next = None
        for tick in range(STEPS + 1, horizon_next + 1):
            for tr in track_list:
                if tick >= len(tr["pts"]):
                    continue
                bx, by, bb = tr["pts"][tick]
                if tr["owner"] == seat and not bb:
                    continue
                if math.hypot(bx - x, by - y) < 0.36:
                    hit_next = (tr["id"], tick)
                    break
            if hit_next:
                break

        if hit_next:
            next_risk.append(f"{label}(#{hit_next[0]})")
            results[deg] = {"status": "risk", "shell": hit_next[0], "tick": hit_next[1], "dist": dist_moved}
            continue

        if deg is not None and dist_moved < 0.20:
            stuck.append(label)
            results[deg] = {"status": "stuck", "dist": dist_moved}
            continue

        new_enemy_d = _nearest_enemy_dist(st, seat, x, y)
        delta_d = new_enemy_d - cur_enemy_d
        tag = label
        if deg is not None:
            if delta_d <= -0.35:
                tag += "近"
            elif delta_d >= 0.35:
                tag += "远"
        # Check 4-way exits at landing to flag dead-end pockets ("窄")
        exits = 0
        for edeg in (0, 90, 180, 270):
            erad = math.radians(edeg)
            if not _blocked(x + math.cos(erad) * 0.55, y + math.sin(erad) * 0.55, walls, TANK_R):
                exits += 1
        if deg is not None and exits <= 1:
            tag += "窄"
        # Check if landing gives a clean direct line of sight ("★射位")
        if deg is not None and others and _has_direct_los(x, y, others, walls):
            tag += "★射位"
        safe.append(tag)
        results[deg] = {"status": "safe", "dist": dist_moved, "enemy_delta": delta_d, "exits": exits}

    parts = []
    if safe:
        parts.append(f"安全:{','.join(safe)}")
    else:
        parts.append("安全:无")
    if next_risk:
        parts.append(f"下轮危:{','.join(next_risk)}")
    if lethal:
        parts.append(f"必死(禁选):{','.join(lethal)}")
    if stuck:
        parts.append(f"贴墙:{','.join(stuck)}")
    return " | ".join(parts), results


def _has_direct_los(tx, ty, enemies, walls):
    for v in enemies:
        ex, ey = v["x"], v["y"]
        d = math.hypot(ex - tx, ey - ty)
        steps = max(4, int(d / 0.18))
        clear = True
        for i in range(1, steps):
            f = i / steps
            if _blocked(tx + (ex - tx) * f, ty + (ey - ty) * f, walls, SHELL_R):
                clear = False
                break
        if clear:
            return True
    return False


def _predictive_angles(t, enemies, walls):
    """Add lead angles predicting where moving enemies will be in ~1.25 turns."""
    angles = set()
    tx, ty = t["x"], t["y"]
    w_max, h_max = 12.0, 8.0
    for s, v in enemies:
        evx, evy = v.get("vx", 0.0) or 0.0, v.get("vy", 0.0) or 0.0
        if abs(evx) + abs(evy) < 0.25:
            continue
        px = max(0.4, min(w_max - 0.4, v["x"] + evx * 1.25))
        py = max(0.4, min(h_max - 0.4, v["y"] + evy * 1.25))
        angles.add((_bearing(px - tx, py - ty), s))
        for ang in _mirror_bounce_angles(t, [(s, {"x": px, "y": py})], walls):
            angles.add((ang, s))
    return angles


def _mirror_bounce_angles(t, enemies, walls):
    """Analytically reflect each enemy across every axis-aligned wall segment to find exact 1-bounce angles."""
    angles = set()
    tx, ty = t["x"], t["y"]
    for _, v in enemies:
        ex, ey = v["x"], v["y"]
        for x1, y1, x2, y2 in walls:
            if y1 == y2:
                # Horizontal wall at y = y1
                wy = y1
                min_x, max_x = min(x1, x2), max(x1, x2)
                my = 2 * wy - ey
                if my == ty or (ty - wy) * (ey - wy) < 0:
                    continue
                frac = (wy - ty) / (my - ty)
                if 0 < frac < 1:
                    hx = tx + frac * (ex - tx)
                    if min_x <= hx <= max_x:
                        angles.add(_bearing(ex - tx, my - ty))
            elif x1 == x2:
                # Vertical wall at x = x1
                wx = x1
                min_y, max_y = min(y1, y2), max(y1, y2)
                mx = 2 * wx - ex
                if mx == tx or (tx - wx) * (ex - wx) < 0:
                    continue
                frac = (wx - tx) / (mx - tx)
                if 0 < frac < 1:
                    hy = ty + frac * (ey - ty)
                    if min_y <= hy <= max_y:
                        angles.add(_bearing(mx - tx, ey - ty))
    return angles


def _trace_shot(st, seat, deg, max_steps=400, stride=2):
    t = st["tanks"][seat]
    walls = st["walls"]
    tanks = st["tanks"]
    rad = math.radians(deg)
    x, y = t["x"], t["y"]
    vx = SHELL_SPEED * math.cos(rad) / STEPS * stride
    vy = SHELL_SPEED * math.sin(rad) / STEPS * stride
    bounces = 0
    for tick in range(stride, max_steps + 1, stride):
        x += vx
        if _blocked(x, y, walls, SHELL_R):
            x -= vx
            vx = -vx
            bounces += 1
        y += vy
        if _blocked(x, ny := y, walls, SHELL_R):
            y = ny - vy
            vy = -vy
            bounces += 1
        for s, v in tanks.items():
            if not v["alive"]:
                continue
            if s == seat and not bounces:
                continue
            hit_r = 0.55 if (s == seat and tick <= 40) else HIT_R
            if math.hypot(x - v["x"], y - v["y"]) < hit_r:
                if s == seat:
                    return ("self", tick, bounces)
                return ("enemy", s, tick, bounces)
    return ("clear", max_steps, bounces)


def _merge_angles(angles, step=15):
    """Merge sorted degree samples into compact ranges like '135°~225°,270°'."""
    if not angles:
        return "无"
    pts = sorted(set(angles))
    ranges = []
    start = prev = pts[0]
    for a in pts[1:]:
        if a - prev <= step:
            prev = a
        else:
            ranges.append(f"{start}°" if start == prev else f"{start}°~{prev}°")
            start = prev = a
    ranges.append(f"{start}°" if start == prev else f"{start}°~{prev}°")
    return ",".join(ranges)


def solve_shots(st, seat, max_steps=400, stride=2):
    """Find top direct/mirror-bounce hits and merged close-range suicide angles."""
    t = st["tanks"][seat]
    enemies = [(s, v) for s, v in st["tanks"].items() if s != seat and v["alive"]]
    grid_angles = list(range(0, 360, 15))
    direct_angles = {_bearing(v["x"] - t["x"], v["y"] - t["y"]) for _, v in enemies}
    mirror_angles = _mirror_bounce_angles(t, enemies, st["walls"])
    lead_pairs = _predictive_angles(t, enemies, st["walls"])
    lead_set = {ang for ang, _ in lead_pairs}
    all_angles = sorted(set(grid_angles) | direct_angles | mirror_angles | lead_set)

    suicides = []
    hits = []
    safe_angles = []
    for deg in all_angles:
        res = _trace_shot(st, seat, deg, max_steps=max_steps, stride=stride)
        if res[0] == "self" and res[1] <= 120:
            suicides.append(deg)
        elif res[0] == "enemy":
            _, target, tick, bounces = res
            hits.append((bounces, tick, deg, target, False))
        elif deg % 15 == 0 or deg in direct_angles or deg in mirror_angles or deg in lead_set:
            safe_angles.append(deg)

    # Also test predicted lead angles directly against predicted enemy positions
    suicide_set = set(suicides)
    lead_hits = []
    for deg, target in lead_pairs:
        if deg in suicide_set:
            continue
        lead_hits.append((1, 0, deg, target, True))

    # Deduplicate near-identical hit angles per target
    hits.sort()
    chosen_hits = []
    for b, tk, deg, target, is_lead in hits:
        if any(
            t2 == target and min(abs(deg - d2), 360 - abs(deg - d2)) <= 4
            for _, _, d2, t2, _ in chosen_hits
        ):
            continue
        chosen_hits.append((b, tk, deg, target, is_lead))
        if len(chosen_hits) >= 2:
            break
    if len(chosen_hits) < 3 and lead_hits:
        for b, tk, deg, target, is_lead in sorted(lead_hits)[:1]:
            if any(min(abs(deg - d2), 360 - abs(deg - d2)) <= 4 for _, _, d2, _, _ in chosen_hits):
                continue
            chosen_hits.append((b, tk, deg, target, is_lead))

    parts = []
    if chosen_hits:
        hs = [
            f"{deg}°(预判{target})" if is_lead else f"{deg}°({'直' if b == 0 else f'{b}弹'}{target},{tk / STEPS:.1f}轮)"
            for b, tk, deg, target, is_lead in chosen_hits
        ]
        parts.append(f"命中:{','.join(hs)}")
    else:
        parts.append("命中:无")

    suicide_grid = [d for d in suicides if d % 15 == 0]
    parts.append(f"禁射:{_merge_angles(suicide_grid or suicides, step=15)}")

    if not chosen_hits and enemies and safe_angles:
        nearest = min(enemies, key=lambda kv: math.hypot(kv[1]["x"] - t["x"], kv[1]["y"] - t["y"]))[1]
        nearest_ang = _bearing(nearest["x"] - t["x"], nearest["y"] - t["y"])
        best_safe = min(safe_angles, key=lambda d: min(abs(d - nearest_ang), 360 - abs(d - nearest_ang)))
        parts.append(f"安全角:{best_safe}°")

    return " | ".join(parts), {"hits": chosen_hits, "suicides": suicides, "safe": safe_angles}


def build_prompts(st, seat, shell_tracks=None):
    """Build static cached system prompt and compact global-awareness user summary."""
    if shell_tracks is None:
        shell_tracks = simulate_shells(st, horizon=240)
    t = st["tanks"][seat]
    enemies = [
        f"{s}({v['x']:.1f},{v['y']:.1f},距{math.hypot(v['x']-t['x'],v['y']-t['y']):.1f},{_bearing(v['x']-t['x'],v['y']-t['y'])}°)"
        for s, v in st["tanks"].items()
        if s != seat and v["alive"]
    ]
    move_str, _ = evaluate_moves(st, seat, shell_tracks=shell_tracks)
    shot_str, _ = solve_shots(st, seat)
    shells = st.get("shells") or []
    last = t.get("last_action") or "无"
    user = (
        f"T{st['turn']+1} {seat}({t['x']:.1f},{t['y']:.1f}) 敌:{' '.join(enemies) or '无'} | 上轮:{last} | 场弹:{len(shells)}\n"
        f"移：{move_str}\n"
        f"射：{shot_str}"
    )
    return SYSTEM_PROMPT, user
