"""Public observations only. No prediction of orders, candidate list or ranking."""

import math
from dataclasses import dataclass

from games.tank import escape, exchange
from games.tank.physics import (
    HIT_R,
    MOVE_DIST,
    SHELL_R,
    STEPS,
    TANK_R,
    obstacles,
    shell_speed,
    track,
    vector,
)


def _sectors(angles):
    # Exact integer intervals, including single-degree gaps. Never fill a gap
    # to compress the display: even a narrow gap can matter on a rebound.
    spans = []
    for angle in sorted(angles):
        if spans and angle == spans[-1][1] + 1:
            spans[-1][1] = angle
        else:
            spans.append([angle, angle])
    return ",".join(str(a) if a == b else f"{a}–{b}" for a, b in spans)


@dataclass(frozen=True)
class Scan:
    now: tuple
    later: tuple
    distant_own: int
    distant_enemy: int
    danger: frozenset

    @property
    def urgent(self):
        return bool(self.now)

    def motion_risk(self):
        if not self.danger:
            return ""
        risk = f"危险移动角 move={_sectors(self.danger)}°。"
        clear = _sectors(set(range(360)) - self.danger)
        if clear:
            risk += f"不与在途弹相交的移动角 {clear}°。"
        return risk + "按其他车静止估算，不计新弹或提前终局。"

    def describe(self, compact):
        lines = list(self.now)
        if not compact:
            lines.extend(self.later)
        elif self.later:
            lines.append(f"下回合可能接近{len(self.later)}枚")
        if self.distant_own or self.distant_enemy:
            lines.append(f"远弹 己{self.distant_own} 敌{self.distant_enemy}")
        if self.danger:
            lines.append(self.motion_risk())
        if not lines:
            return "无在途弹"
        if self.now:
            lines.insert(0, "在途弹(本回合，未计他车截弹)")
        else:
            lines.insert(0, "在途弹本回合无威胁")
        return "\n".join(lines)


def _danger(start, tanks, walls, threats):
    if not threats:
        return frozenset()
    blocked = obstacles(walls, TANK_R)
    danger = set()
    for angle in range(360):
        path = escape.path(start, angle, blocked, tanks)
        if any(exchange.hit_tick(path, pts, own) <= STEPS for pts, own in threats):
            danger.add(angle)
    return frozenset(danger)


def return_arcs(st, seat, move):
    """Muzzle angles that intersect this one drive after bouncing off a wall.

    The observation is conditional on the drive and ignores interceptions by
    other cars. Do not score shots against opponents or pick a drive for them.
    """
    me = st["tanks"][seat]
    start = me["x"], me["y"]
    others = [t for s, t in st["tanks"].items() if s != seat and t["alive"]]
    path = escape.path(start, move, obstacles(st["walls"], TANK_R), others)
    wall = obstacles(st["walls"], SHELL_R)
    speed = shell_speed(st)
    arcs = set()
    for aim in range(360):
        vx, vy = vector(aim, speed)
        shell = {"x": start[0], "y": start[1], "vx": vx, "vy": vy, "bounces": 0}
        pts = track(shell, wall, STEPS, st.get("max_bounces"))
        if exchange.hit_tick(path, pts, True) <= STEPS:
            arcs.add(aim)
    return _sectors(arcs)


def observe(st, seat):
    """Coarse reachable disc first, then test actual wall slides for this turn."""
    me = st["tanks"][seat]
    start = me["x"], me["y"]
    blocked = obstacles(st["walls"], SHELL_R)
    now, later, threats = [], [], []
    distant_own = distant_enemy = 0
    horizon = min(2, st["max_turns"] - st["turn"]) * STEPS
    for idx, b in enumerate(st["shells"], 1):
        own = b["owner"] == seat
        pts = track(b, blocked, horizon, st.get("max_bounces"))
        # An unreflected round cannot hit its shooter. Old rounds keep their
        # original velocity, and expired rounds have no terminal impact tick.
        eligible = [
            (math.dist(start, (x, y)), tick, x, y)
            for tick, (x, y, rebounds) in enumerate(pts[1:], 1)
            if rebounds or not own
        ]
        reach = next(
            (
                tick
                for gap, tick, *_ in eligible
                if gap < HIT_R + MOVE_DIST * tick / STEPS
            ),
            None,
        )
        if reach is None:
            if own:
                distant_own += 1
            else:
                distant_enemy += 1
            continue
        label = f"{'己' if own else '敌'}({b['owner']})#{b.get('id', idx)}"
        if reach > STEPS:
            x, y = pts[reach][:2]
            later.append(
                (reach, f"{label} 下回合第{reach - STEPS}步可能接近({x:.1f},{y:.1f})")
            )
            continue
        threats.append((pts, own))
        gap, tick, x, y = min(p for p in eligible if p[1] <= STEPS)
        hit = next((i for d, i, *_ in eligible if i <= STEPS and d < HIT_R), None)
        hold = f"原地{hit}/{STEPS}步中弹" if hit else "原地不相交"
        crossing = "己弹回飞" if own else "敌弹来向"
        dx, dy = pts[reach - 1][0] - start[0], pts[reach - 1][1] - start[1]
        bearing = round(math.degrees(math.atan2(dy, dx))) % 360
        now.append(
            (
                hit or STEPS + reach,
                f"{label} {crossing}{bearing}° {hold}，{tick}步最近({x:.2f},{y:.2f})距{gap:.2f}",
            )
        )
    others = [t for s, t in st["tanks"].items() if s != seat and t["alive"]]
    return Scan(
        tuple(line for _, line in sorted(now)),
        tuple(line for _, line in sorted(later)),
        distant_own,
        distant_enemy,
        _danger(start, others, st["walls"], threats),
    )


def clearance(st, seat):
    """Unobstructed cardinal distances over one drive, before other tanks move."""
    tank = st["tanks"][seat]
    start = tank["x"], tank["y"]
    blocked = obstacles(st["walls"], TANK_R)
    limits = []
    for angle, name in ((0, "右"), (90, "下"), (180, "左"), (270, "上")):
        end = escape.path(start, angle, blocked, ())[-1]
        distance = math.dist(start, end)
        if distance < MOVE_DIST - 1e-6:
            limits.append(f"{name}{distance:.2f}")
    return "轴向墙距(车身可移) " + " ".join(limits) if limits else "四正向均无近墙"
