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
    own_danger: frozenset
    enemy_danger: frozenset

    @property
    def danger(self):
        return self.own_danger | self.enemy_danger

    @property
    def urgent(self):
        return bool(self.now)

    def motion_risk(self):
        if not self.danger:
            return ""
        risk = "在途弹危险移动角"
        if self.own_danger:
            risk += f" 己方旧弹 move={_sectors(self.own_danger)}°"
        if self.enemy_danger:
            risk += f" 敌弹 move={_sectors(self.enemy_danger)}°"
        clear = _sectors(set(range(360)) - self.danger)
        if clear:
            risk += f"。与在途弹不相交的移动角 {clear}°，仍可能被新弹击中"
        return risk + "。按其他车静止估算，不计新弹或提前终局。"

    def describe(self):
        lines = [*self.now, *self.later]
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
        return frozenset(), frozenset()
    blocked = obstacles(walls, TANK_R)
    own_danger, enemy_danger = set(), set()
    for angle in range(360):
        path = escape.path(start, angle, blocked, tanks)
        for pts, own in threats:
            danger = own_danger if own else enemy_danger
            if angle not in danger and exchange.hit_tick(path, pts, own) <= STEPS:
                danger.add(angle)
    return frozenset(own_danger), frozenset(enemy_danger)


def _shot(start, aim, speed, wall, limit):
    vx, vy = vector(aim, speed)
    shell = {"x": start[0], "y": start[1], "vx": vx, "vy": vy, "bounces": 0}
    return track(shell, wall, STEPS, limit)


def return_moves(st, seat, aim):
    """For a fixed shot the shell leaves before movement, so track it once."""
    me = st["tanks"][seat]
    start = me["x"], me["y"]
    others = [t for s, t in st["tanks"].items() if s != seat and t["alive"]]
    pts = _shot(start, aim, shell_speed(st), obstacles(st["walls"], SHELL_R), st.get("max_bounces"))
    moves, _ = _danger(start, others, st["walls"], [(pts, True)])
    hold = exchange.hit_tick([start] * (STEPS + 1), pts, True) <= STEPS
    return moves, hold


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
        pts = _shot(start, aim, speed, wall, st.get("max_bounces"))
        if exchange.hit_tick(path, pts, True) <= STEPS:
            arcs.add(aim)
    return _sectors(arcs)


def rebound_risk(st, seat, move, aim):
    """Two conditional slices of the same collision, never a list of orders."""
    arcs = return_arcs(st, seat, move)
    moves, hold = return_moves(st, seat, aim)
    drives = [f"move={_sectors(moves)}°"] if moves else []
    if hold:
        drives.append("原地(move=-1)")
    return (
        f"新弹反弹未计他车拦截。保持move={-1 if move is None else move}，危险炮口aim={arcs}°。"
        f"保持aim={aim}°开火，危险走位{'、'.join(drives)}。"
        "两角同时改变需重新判断。停火只消除本次新弹风险。"
    )


def _covers_drive(start, others, speed, pts):
    """A sufficient bound, including staying still, without ranking moves.

    At tick i the hull centre cannot have moved farther than i drive steps.
    Keep the review if another hull could intercept the round, or if a new
    shot could reach another tank first. Never infer this from 360 angles
    alone: those exclude holding and ignore interceptions.
    """
    for i, (x, y, _) in enumerate(pts[1:], 1):
        reach = MOVE_DIST * i / STEPS
        if reach >= HIT_R:
            break
        for t in others:
            other = t["x"], t["y"]
            if (math.dist(other, (x, y)) <= HIT_R + reach
                    or math.dist(other, start) <= HIT_R + reach + speed * i / STEPS):
                return None
        if math.dist(start, (x, y)) + reach < HIT_R - 1e-9:
            return i
    return None


def forced_enemy_hit(st, seat, *, shell_id=None, after=None):
    """Check this frame or the end of one submitted drive if play continues.

    A stationary opponent may die in the preview but move in the actual
    frame, so extrapolate public tracks independently of that early win.
    """
    if after is not None and st["turn"] + 1 >= st["max_turns"]:
        return None
    me = st["tanks"][seat]
    start = me["x"], me["y"]
    others = [t for s, t in st["tanks"].items() if s != seat and t["alive"]]
    offset = 0
    if after is not None:
        offset = STEPS
        start = escape.path(start, after["move"], obstacles(st["walls"], TANK_R), others)[-1]
    wall = obstacles(st["walls"], SHELL_R)
    speed = shell_speed(st, ahead=int(after is not None))
    for b in st["shells"]:
        if b["owner"] == seat or (shell_id is not None and b["id"] != shell_id):
            continue
        pts = track(b, wall, offset + STEPS, st.get("max_bounces"))[offset:]
        tick = _covers_drive(start, others, speed, pts)
        if tick:
            return b["id"], tick
    return None


def observe(st, seat):
    """Coarse reachable disc first, then test actual wall slides for this turn."""
    me = st["tanks"][seat]
    start = me["x"], me["y"]
    others = [t for s, t in st["tanks"].items() if s != seat and t["alive"]]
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
        if hit and not own and _covers_drive(start, others, shell_speed(st), pts):
            hold += "，本回合所有走位均与此弹相交"
        crossing = "己弹回飞" if own else "敌弹来向"
        dx, dy = pts[reach - 1][0] - start[0], pts[reach - 1][1] - start[1]
        bearing = round(math.degrees(math.atan2(dy, dx))) % 360
        now.append(
            (
                hit or STEPS + reach,
                f"{label} {crossing}{bearing}° {hold}，{tick}步最近({x:.2f},{y:.2f})距{gap:.2f}",
            )
        )
    return Scan(
        tuple(line for _, line in sorted(now)),
        tuple(line for _, line in sorted(later)),
        distant_own,
        distant_enemy,
        *_danger(start, others, st["walls"], threats),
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
