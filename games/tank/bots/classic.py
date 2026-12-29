"""Local controller for Classic's grid arena."""

from collections import deque

from games.tank.engine import BRICK, BUSH, DIRS, EMPTY, SIZE, STEEL, in_safe_zone


def _line_of_sight_enemy(state, seat, d):
    t = state["tanks"][seat]
    dx, dy = DIRS[d]
    x, y = t["x"] + dx, t["y"] + dy
    while 0 <= x < SIZE and 0 <= y < SIZE:
        tile = state["grid"][y][x]
        if tile in (STEEL, BRICK):
            return None
        for s, ot in state["tanks"].items():
            if s != seat and ot["alive"] and ot["x"] == x and ot["y"] == y:
                return s
        x += dx
        y += dy
    return None


def _shell_threat(state, x, y):
    for sh in state.get("shells", []):
        dx, dy = DIRS[sh["dir"]]
        sx, sy = sh["x"], sh["y"]
        for _ in range(1, 5):
            sx += dx
            sy += dy
            if not (0 <= sx < SIZE and 0 <= sy < SIZE):
                break
            if state["grid"][sy][sx] in (STEEL, BRICK):
                break
            if sx == x and sy == y:
                return True
    return False


def _route(state, start, walkable, goal, *, retreat=False):
    # A cul-de-sac may require travelling away from every target at first.
    inset = state.get("storm_inset", 0)
    queue = deque([(start, None)])
    seen = {start}
    while queue:
        (x, y), first = queue.popleft()
        if goal(x, y):
            return first
        for d, (dx, dy) in DIRS.items():
            point = x + dx, y + dy
            if point in seen or not walkable(*point):
                continue
            seen.add(point)
            if not retreat and not in_safe_zone(*point, inset):
                continue
            if not _shell_threat(state, *point):
                queue.append((point, first or d))
    return None


def choose_heuristic(state, seat):
    t = state["tanks"][seat]
    x, y = t["x"], t["y"]
    inset = state.get("storm_inset", 0)
    enemies = [ot for s, ot in state["tanks"].items() if s != seat and ot["alive"]]

    def walkable(nx, ny):
        if not (0 <= nx < SIZE and 0 <= ny < SIZE):
            return False
        if state["grid"][ny][nx] not in (EMPTY, BUSH):
            return False
        for ot in state["tanks"].values():
            if ot["alive"] and ot["x"] == nx and ot["y"] == ny:
                return False
        return True

    if _shell_threat(state, x, y):
        safe_moves = []
        for d, (dx, dy) in DIRS.items():
            nx, ny = x + dx, y + dy
            if walkable(nx, ny) and not _shell_threat(state, nx, ny):
                safe_moves.append(d)
        if safe_moves:
            d = safe_moves[0]
            return (
                {"action": f"move_{d.lower()}", "plan": f"规避炮弹，向{d}侧移", "radio": "有来袭弹道！"},
                f"检测到弹道威胁当前格 ({x},{y})，优先横向规避至 {d}。",
            )

    if t["cd"] == 0:
        for d in DIRS:
            target = _line_of_sight_enemy(state, seat, d)
            if target:
                return (
                    {"action": f"fire_{d.lower()}", "plan": f"锁定 {target}，向{d}开火", "radio": f"瞄准 {target}！"},
                    f"方向 {d} 直视敌坦 {target}，无掩体阻挡，果断开火。",
                )

    if not in_safe_zone(x, y, inset):
        direction = _route(state, (x, y), walkable,
                           lambda u, v: in_safe_zone(u, v, inset), retreat=True)
        if direction:
            return (
                {"action": f"move_{direction.lower()}", "plan": "撤离电磁风暴", "radio": "向安全区转移"},
                f"处于风暴区外，向安全区方向 {direction} 撤离。",
            )

    supplies = {(p["x"], p["y"]) for p in state.get("powerups", ())}
    # The opponent's tile itself is occupied. Approach a firing position instead.
    adjacent = {(e["x"] + dx, e["y"] + dy) for e in enemies for dx, dy in DIRS.values()}
    for targets, label in ((supplies, "抢占补给"), (adjacent, "包抄敌坦")):
        if not targets:
            continue
        direction = _route(state, (x, y), walkable, lambda u, v, goals=targets: (u, v) in goals)
        if direction:
            return (
                {"action": f"move_{direction.lower()}", "plan": f"{label} · 向{direction}推进", "radio": ""},
                f"沿可通行路线向 {direction} 推进，{label}。",
            )

    if t["cd"] == 0 and (supplies or enemies):
        for d, (dx, dy) in DIRS.items():
            nx, ny = x + dx, y + dy
            if 0 <= nx < SIZE and 0 <= ny < SIZE and state["grid"][ny][nx] == BRICK:
                return (
                    {"action": f"fire_{d.lower()}", "plan": "爆破砖墙开路", "radio": ""},
                    f"周边移动受阻，向 {d} 开炮打通砖墙。",
                )

    return {"action": "hold", "plan": "原地警戒", "radio": ""}, "原地警戒观察局势。"
