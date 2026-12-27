"""Public ricochet observations and the separate local heuristic player."""

import json
import math
import random
import re
import unicodedata
from collections import deque
from dataclasses import dataclass, field
from functools import lru_cache

from games import expressions
from games.tank import escape, exchange
from games.tank.physics import (
    HIT_R,
    MOVE_DIST,
    SHELL_R,
    STEPS,
    TANK_R,
    advance,
    drive,
    obstacles,
    reach,
    shell_speed,
    vector,
)

_ROLE = "你操控一辆坦克，对局程序每回合自动发送战场快照。目标是击毁对手并存活。限时即时决策，凭第一判断出招，不逐墙计算或搜索最优解。"
_RULES = (
    "所有车辆同时行动，一击淘汰。炮弹从移动前的位置发射，碰墙反弹，反弹后也会击中自己。"
    "坦克遇墙受阻。左上角是原点，x向右，y向下。右0°、下90°、左180°、上270°，顺时针。"
)
_CONTROLS = "移动角 move 和炮口角 aim 独立，均为0至359的整数。move=-1表示原地。fire 为布尔值，决定是否开火。"
_TOOL = "调用一次 submit_turn。"
SYSTEM_PROMPT = _ROLE + _RULES + _CONTROLS + _TOOL
QUICK_SYSTEM_PROMPT = (
    _ROLE + "一击淘汰。先发射再移动，碰墙反弹可自伤。左上原点，右0°下90°顺时针。"
    + _CONTROLS + _TOOL
)
JSON_SYSTEM_PROMPT = _ROLE + _RULES + _CONTROLS + "只提交一个 JSON 对象。"


@lru_cache(maxsize=1024)
def _flight(blocked, limit, x, y, vx, vy, bounces):
    # Reuse an airborne shell's tail on the next public frame. The wall
    # index, bounce budget and actual velocity are all part of the key.
    b = {"x": x, "y": y, "vx": vx, "vy": vy, "bounces": bounces}
    pts = []
    for _ in range(STEPS):
        if not advance(b, blocked, limit):
            break
        pts.append((b["x"], b["y"], b["bounces"]))
    return tuple(pts), b["vx"], b["vy"]


def _track(shell, blocked, horizon, limit):
    pts = [(shell["x"], shell["y"], shell["bounces"])]
    vx, vy = shell["vx"], shell["vy"]
    while horizon > 0:
        x, y, bounces = pts[-1]
        segment, vx, vy = _flight(blocked, limit, x, y, vx, vy, bounces)
        pts.extend(segment[:horizon])
        if len(segment) < STEPS:
            break
        horizon -= STEPS
    return pts


def simulate_shells(st, horizon=None):
    if horizon is None:
        horizon = (st["max_turns"] - st["turn"]) * STEPS
    blocked = obstacles(st["walls"], SHELL_R)
    return {
        b["id"]: {
            "id": b["id"],
            "owner": b["owner"],
            "pts": _track(b, blocked, horizon, st.get("max_bounces")),
        }
        for b in st["shells"]
    }


def _danger(path, tracks, blocked, others):
    """Survival now, then check for an exit if holding next round would be fatal."""
    hit = min(
        (exchange.hit_tick(path, pts, own) for pts, own in tracks), default=STEPS + 1
    )
    if hit <= STEPS:
        return hit, 0
    hold = [path[-1]] * (STEPS + 1)
    threats = [(pts, own) for pts, own in tracks if len(pts) > STEPS + 1]
    if any(exchange.hit_tick(hold, pts, own, STEPS) <= STEPS for pts, own in threats):
        for angle in escape.HEADINGS:
            route = escape.path(path[-1], angle, blocked, others)
            if not any(
                exchange.hit_tick(route, pts, own, STEPS) <= STEPS
                for pts, own in threats
            ):
                return None, 0.55
        return None, math.inf
    return None, 0


def _bearing(dx, dy):
    return round(math.degrees(math.atan2(dy, dx))) % 360


def _routes(enemies, blocked, width, height):
    """Unit walls lie on tile edges. Flood across open edges from live opponents."""
    queue = deque((int(t["x"]), int(t["y"])) for t in enemies)
    cost = dict.fromkeys(queue, 0)
    while queue:
        x, y = queue.popleft()
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            n = x + dx, y + dy
            if n in cost or not (0 <= n[0] < width and 0 <= n[1] < height):
                continue
            if not blocked(x + 0.5 + dx / 2, y + 0.5 + dy / 2):
                cost[n] = cost[x, y] + 1
                queue.append(n)
    return cost


def _route_distance(x, y, cost, blocked):
    # Distance to the next open crossing makes progress visible inside a tile,
    # including when the shortest path initially leads away from the enemy.
    i, j = int(x), int(y)
    if not cost.get((i, j)):
        return 0
    distance = math.inf
    for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        u, v = i + 0.5 + dx / 2, j + 0.5 + dy / 2
        steps = cost.get((i + dx, j + dy), math.inf)
        if steps < cost[i, j] and not blocked(u, v):
            distance = min(distance, steps + math.hypot(x - u, y - v))
    return distance


@dataclass
class Move:
    angle: int | None
    path: list
    score: float
    hit: int | None

    @property
    def key(self):
        return self.angle if self.angle is not None else "-"


def _moves(st, seat, enemies, tracks, blocked):
    me = st["tanks"][seat]
    start = me["x"], me["y"]
    last = start[0] - me.get("vx", 0), start[1] - me.get("vy", 0)
    routes = _routes(enemies, blocked, st["width"], st["height"])
    enemy = min(enemies, key=lambda e: math.hypot(e["x"] - start[0], e["y"] - start[1]))
    ex, ey = enemy["x"] - start[0], enemy["y"] - start[1]
    dist = math.hypot(ex, ey)
    # A nearby tank behind a partition is still a navigation problem.
    wall = obstacles(st["walls"], SHELL_R)
    # Keep the same reaction time when shells get faster. Start traversing
    # a clear firing lane sooner, without backing away from a solid wall.
    speed = shell_speed(st)
    exposed = dist <= 1.4 * speed and not any(
        wall(start[0] + ex * i / STEPS, start[1] + ey * i / STEPS)
        for i in range(1, STEPS)
    )

    def assess(angle):
        path = escape.path(start, angle, blocked, enemies)
        x, y = path[-1]
        moved = math.dist(start, (x, y))
        hit, risk = _danger(path, tracks, blocked, enemies)
        near = min(math.hypot(e["x"] - x, e["y"] - y) for e in enemies)
        # At range favour closing the maze distance. Up close, drive across
        # the likely firing line instead of straight down the barrel.
        if not exposed:
            score = -_route_distance(x, y, routes, blocked) - 0.35 * near
        else:
            lateral = abs(ex * (y - start[1]) - ey * (x - start[0])) / max(0.01, dist)
            # Faster late volleys shouldn't make both tanks retreat in lockstep.
            score = 1.7 * lateral - abs(near - 0.825 * st.get("shell_speed", 2.0))
        score += 0.55 * moved - risk
        if moved < 0.2:
            score -= 1 if angle is None else 2
        if moved > 0.35 and math.dist(last, (x, y)) < 0.38:
            score -= 1.4
        return Move(angle, path, score, hit)

    candidates = [assess(None)] + [assess(a) for a in sorted(escape.HEADINGS)]
    if sum(not m.hit and math.isfinite(m.score) for m in candidates) < 6:
        # Search the narrow gaps between the normal directions in an emergency.
        candidates.extend(assess(a) for a in range(5, 360, 5) if a % 45)
        if all(m.hit for m in candidates):
            tried = {m.angle for m in candidates}
            candidates.extend(assess(a) for a in range(360) if a not in tried)
    safe = [m for m in candidates if m.hit is None]
    latest = max(m.hit or 0 for m in candidates)
    pool = safe or [m for m in candidates if m.hit == latest]
    pool.sort(key=lambda m: -m.score)
    # Near a live gun, score dodges against enemy fire *before* pruning
    # retreats. A short wall slide may be the only way off the firing line.
    choices = []
    # A shot that cannot reach us yet can still seal an exit next turn.
    close = dist <= reach(st) or (
        bool(tracks)
        and (dist <= reach(st) + MOVE_DIST or any(m.hit for m in candidates))
    )
    for move in pool:
        if not close and move.score < pool[0].score - 1.15:
            break
        if not math.isfinite(move.score) and math.isfinite(pool[0].score):
            break
        if all(math.dist(m.path[-1], move.path[-1]) > 0.26 for m in choices):
            choices.append(move)
            if len(choices) == (9 if close else 5):
                break
    # A short slide can stay behind a wall tip while a slightly longer
    # one clears it. Keep fine alternatives in a constrained gunfight.
    target = 6 if dist <= reach(st) and len(choices) <= 3 else 3
    if len(choices) < target and any(m.hit for m in candidates):
        for move in pool:
            if math.isfinite(move.score) and all(
                math.dist(m.path[-1], move.path[-1]) > 0.07 for m in choices
            ):
                choices.append(move)
                if len(choices) == target:
                    break
    # When multiple opponents can box us in, reserve one small correction
    # per route. Taking all refinements from the highest-scoring route
    # would leave the other flank at the coarse steering resolution.
    if (
        len(enemies) > 1
        and len(choices) < 6
        and dist <= reach(st)
        and any(own for _, own in tracks)
    ):
        for route in list(choices):
            for move in pool:
                if not math.isfinite(move.score):
                    continue
                end = move.path[-1]
                if math.dist(route.path[-1], end) < 0.26 and all(
                    math.dist(m.path[-1], end) > SHELL_R for m in choices
                ):
                    choices.append(move)
                    break
    return choices


def _angles(start, goal, walls):
    """Direct bearing and single-bank mirror solutions, verified by simulation below."""
    x, y = start
    u, v = goal
    yield _bearing(u - x, v - y)
    for a, b, c, d in walls:
        vertical = a == c
        origin, target, wall = (x, u, a) if vertical else (y, v, b)
        if (origin - wall) * (target - wall) <= 0:
            continue
        face = wall + math.copysign(SHELL_R, origin - wall)
        mirror = 2 * face - target
        if mirror == origin:
            continue
        f = (face - origin) / (mirror - origin)
        if not 0 < f < 1:
            continue
        if vertical and min(b, d) <= y + f * (v - y) <= max(b, d):
            yield _bearing(mirror - x, v - y)
        if not vertical and min(a, c) <= x + f * (u - x) <= max(a, c):
            yield _bearing(u - x, mirror - y)


@dataclass
class Shot:
    angle: int
    target: str
    lead: bool
    bounces: int
    tick: int
    forbidden: list
    path: list = field(repr=False)
    cuts: int = 0


def _shots(st, seat, enemies, tracks, blocked, routes):
    moves = routes[seat]
    speed = shell_speed(st)
    me = st["tanks"][seat]
    start = me["x"], me["y"]
    shell_blocked = obstacles(st["walls"], SHELL_R)
    paths = {}
    remaining = (st["max_turns"] - st["turn"]) * STEPS
    probe = min(remaining, 6 * STEPS)

    def trajectory(angle, horizon):
        vx, vy = vector(angle, speed)
        shell = {"x": start[0], "y": start[1], "vx": vx, "vy": vy, "bounces": 0}
        return _track(shell, shell_blocked, horizon, st.get("max_bounces"))

    found = []
    for enemy in enemies:
        pos = enemy["x"], enemy["y"]
        vx, vy = enemy.get("vx", 0), enemy.get("vy", 0)
        goals = [(pos, None, st["walls"])]
        if math.hypot(vx, vy) > 0.15:
            # Extrapolate at most one turn; respect walls on the predicted course.
            forecast = [pos]
            for _ in range(STEPS):
                forecast.append(
                    drive(*forecast[-1], vx / STEPS, vy / STEPS, blocked, ())
                )
            # At close range the shell can arrive well before the turn ends.
            intercept = next(
                (
                    p
                    for i, p in enumerate(forecast)
                    if math.dist(start, p) <= speed * i / STEPS
                ),
                forecast[-1],
            )
            if math.dist(pos, intercept) > HIT_R:
                goals.append((intercept, forecast, st["walls"]))
        # Lead the opponent along viable escape paths too. Last-turn velocity
        # alone misses sudden lateral dodges and enforced turns at a wall.
        if math.dist(start, pos) <= reach(st):
            for route in routes[enemy["seat"]]:
                for i, point in enumerate(route.path):
                    if math.dist(start, point) <= speed * i / STEPS:
                        goals.append((point, route.path, ()))
                        break
        for goal, prediction, walls in goals:
            for angle in dict.fromkeys(_angles(start, goal, walls)):
                if angle not in paths:
                    paths[angle] = trajectory(angle, probe)
                pts = paths[angle]
                for tick, (x, y, bounces) in enumerate(pts[1:], 1):
                    target = prediction[min(STEPS, tick)] if prediction else goal
                    if math.hypot(x - target[0], y - target[1]) < HIT_R:
                        found.append(
                            (
                                tick + bounces * 16,
                                angle,
                                enemy["seat"],
                                bool(prediction),
                                bounces,
                                tick,
                            )
                        )
                        break

    shots = []
    for _, angle, target, lead, bounces, tick in sorted(found):
        if any(shot.angle == angle for shot in shots):
            continue
        # Test against the moving shooter even if the intended target dodges.
        # A first-turn hit or no escape early next turn vetoes this pairing.
        pts = paths[angle]
        forbidden = []
        for move in moves:
            hit, risk = _danger(move.path, [*tracks, (pts, True)], blocked, enemies)
            if hit or not math.isfinite(risk):
                forbidden.append(move.key)
        if len(forbidden) < len(moves):
            # Aim search is short; if the target dodges, the projectile can
            # remain dangerous to the shooter long after the intended hit.
            if remaining > probe and len(pts) > probe:
                pts = trajectory(angle, remaining)
            shots.append(Shot(angle, target, lead, bounces, tick, forbidden, pts))
        if len(shots) == 5:
            break
    return shots


@dataclass
class Options:
    moves: list[Move]
    shots: list[Shot]
    seed: str

    races: dict = field(default_factory=dict)
    counters: dict = field(default_factory=dict)
    menu: dict = field(default_factory=dict)
    space: dict[str, escape.Space] = field(default_factory=dict)
    mirrored: bool = False

    def replies(self, index, move):
        for j, shot in enumerate(self.shots, 1):
            if move.key in shot.forbidden:
                continue
            # Long banks into an empty lane mostly add returning hazards.
            budget = (4, 3, 2)[min(2, shot.bounces)]
            if shot.bounces <= 2 and shot.tick <= budget * STEPS:
                yield f"{index}{j}", shot
        yield f"{index}0", None

    def shortlist(self, crowding=0, *, duel=True):
        ranked = []
        for i, move in enumerate(self.moves, 1):
            for key, shot in self.replies(i, move):
                race = self.races.get(key)
                # In a close duel, winning the shot race outranks path length.
                counter = self.counters.get(key)
                score = 8 * race.value if race else 0
                if counter:
                    score += 3 * (counter.value - race.value)
                threat = counter or race
                if threat:
                    score -= threat.trade_penalty
                    # A slightly less favoured reply can still trade on the
                    # same tick. Don't lose that risk in the best-reply filter.
                    if counter and race.trades and not counter.trades:
                        score -= 1.2 * race.trades / race.trials
                score += (
                    0.4 * max(-3, move.score - self.moves[0].score)
                    if math.isfinite(move.score)
                    else 0
                )
                if shot:
                    score += 0.65 - 0.12 * shot.tick / STEPS - 0.10 * shot.bounces
                    score += 0.12 * min(shot.cuts, 3)
                    # Don't crowd the arena with speculative shots that
                    # neither hit nor close exits.
                    if not (race and race.wins):
                        speculative = 1 - min(shot.cuts, 3) / 3
                        score -= (
                            crowding
                            * speculative
                            * min(1.8, 0.65 + 0.4 * shot.tick / STEPS)
                        )
                space = self.space.get(key)
                if space:
                    # Only the final kill ends play. In a melee even a sure
                    # kill leaves other opponents and their shells in play.
                    unresolved = 1 - race.wins / race.trials if duel and race else 1
                    if counter:
                        unresolved = max(unresolved, 1 - counter.wins / counter.trials)
                    if space.trapped:
                        penalty = 3 + 7 * space.trapped / space.trials
                        if not duel:
                            penalty = (
                                0.5
                                + 3 * space.trapped / space.trials
                                + 6 * space.strong_risk
                            )
                        score -= unresolved * penalty
                    else:
                        score -= unresolved * 0.24 * (3 - space.exits)
                    if space.return_turn:
                        score -= unresolved * 0.9 / (space.return_turn - 1)
                ranked.append((score, key, move, shot))
        ranked.sort(key=lambda item: -item[0])
        # Retain distinct manoeuvres, alternate targets, and the choice to
        # hold fire when a long shot has no immediate tactical advantage.
        drives, aims = set(), set()
        shortlist = [item for item in ranked if item[0] >= ranked[0][0] - 0.92]
        # Reserve room for a different line of travel before an angle variant
        # takes the last slot. Never pad the menu with losing continuations.
        for score, key, move, shot in shortlist:
            aim = shot.angle if shot else None
            if move.key in drives and aim in aims:
                continue
            if (
                len(self.menu) == 5
                and move.key in drives
                and len(drives) < 3
                and any(m.key not in drives for _, _, m, _ in shortlist)
            ):
                continue
            if len(drives) >= 4 and aim in aims and aims != {None}:
                continue
            self.menu[key] = move, shot
            drives.add(move.key)
            aims.add(aim)
            if len(self.menu) == 6:
                break

        # Two nearly identical aims can leave the model no way to dodge a
        # particular counter. Offer a competitive alternative only if it
        # survives a counter that beats the entire current menu.
        if self.counters and len(drives) == 1 and len(self.menu) < 6:
            best = next(iter(self.menu))
            threats = self.counters[best].exposed
            for key in self.menu:
                threats &= self.counters[key].exposed
            if not threats:
                return
            for _, key, move, shot in ranked:
                space = self.space.get(key)
                counter = self.counters[key]
                race = self.races[key]
                if (
                    move.key not in drives
                    and not move.hit
                    and space
                    and not space.trapped
                    and space.exits >= 2
                    and threats & ~counter.exposed
                    and counter.losses + counter.trades
                    <= self.counters[best].losses + self.counters[best].trades
                    and counter.wins >= self.counters[best].wins - 1
                    and race.wins > race.losses
                    and race.wins >= self.races[best].wins - 1
                    and race.losses <= self.races[best].losses + 1
                ):
                    self.menu[key] = move, shot
                    break

    def vary_approach(self, offset):
        """Break mirror approaches before contact without dropping any choices."""
        self.mirrored = True
        first = next(iter(self.menu))
        best, attack = self.menu[first]
        exits = self.space.get(first)
        if best.hit or (exits and exits.trapped):
            return
        # Before a mirrored exchange, allow a slightly longer approach
        # with the same shot if it opens another escape route.
        routes = []
        for key, (move, shot) in self.menu.items():
            if shot is not attack or move.hit:
                continue
            space = self.space.get(key)
            cost = best.score - move.score
            if (space == exits and cost <= 0.32) or (
                exits
                and space
                and not space.trapped
                and space.exits > exits.exits
                and cost <= 1
            ):
                routes.append(key)
        if len(routes) > 1:
            key = routes[offset % len(routes)]
            self.menu = {key: self.menu[key], **self.menu}

    def pairs(self):
        """Public row numbers. Internal move/shot IDs never cross the wire."""
        return {str(i): pair for i, pair in enumerate(self.menu.values(), 1)}

    def parse(self, text):
        """Accept exactly one offered row. Never infer a choice from prose or angles."""
        if not isinstance(text, str) or len(text) > 512:
            return None
        line = unicodedata.normalize("NFKC", text).strip()
        fenced = re.fullmatch(
            r"```(?:json|text)?\s*(.*?)\s*```", line, re.DOTALL | re.IGNORECASE
        )
        if fenced:
            line = fenced[1]
        if line.startswith("{"):
            obj = load_object(line)
            if obj is None:
                return None
            # Luna sometimes echoes the response schema name next to choice.
            if obj.get("type") == "submit_turn":
                del obj["type"]
            face = expressions.public(obj)
            if set(obj) - {"choice", "radio", "expression", "intensity"} or "choice" not in obj:
                return None
            if not isinstance(obj["choice"], (int, str)):
                return None
            head, radio = str(obj["choice"]), obj.get("radio", "")
            if not isinstance(radio, str):
                return None
        else:
            line, face = expressions.split(line)
            head, _, radio = line.partition("|")
            # Some models put the optional radio separator on its own line.
            # Strip only around the separator, never merge multiple commands.
            head = head.strip()
            radio = radio.removesuffix("|-")
        radio = radio.strip()
        if "|" in radio or len(head.splitlines()) > 1 or len(radio.splitlines()) > 1:
            return None
        match = re.fullmatch(
            r"(?:我选|选择|选|答案)?\s*(?:方案|选项|编号|行号|行)?\s*:?\s*"
            r"第?\s*[\[(]?([1-6一二三四五六])[\])]?\s*(?:号|个|项|行|个方案)?[。.!]?",
            head.strip("*` "),
        )
        if not match:
            return None
        code = match[1].translate(str.maketrans("一二三四五六", "123456"))
        pair = self.pairs().get(code)
        if not pair or re.match(
            r"^(?:方案|选项|编号)?\s*[0-9一二三四五六]+\s*$", radio
        ):
            return None
        return {**_command(*pair, radio), **face}

    def choose(self):
        """For seats explicitly assigned to the local player only."""
        # Mirrored positions already have a reproducible approach order.
        move, shot = next(iter(self.menu.values()))
        if not self.races and not self.mirrored:
            candidates = [
                (m, s)
                for m, s in self.menu.values()
                if m.score >= move.score - 0.32 and bool(s) == bool(shot)
            ]
            move, shot = random.Random(self.seed).choice(candidates)
        return _command(move, shot)


def _unique_fields(pairs):
    fields = dict(pairs)
    if len(fields) != len(pairs):
        raise ValueError("重复字段")
    return fields


def load_object(text):
    """Reject duplicate fields before decoding any turn or tool envelope."""
    try:
        obj = json.loads(text, object_pairs_hook=_unique_fields)
    except (ValueError, RecursionError):
        return None
    return obj if isinstance(obj, dict) else None


def _radio(text, shot):
    if (
        not text
        or text in ("开火", "停火", "无", "-")
        or re.match(r"^\d+\s*[°上下左右]", text)
    ):
        return ""
    if re.search(
        "停火|别开炮|不开火" if shot else "开火|开炮|发射|吃我一炮|火力全开", text
    ):
        return ""
    return text[:40]


def _command(move, shot, radio=""):
    return {
        "fire": shot is not None,
        "aim": shot.angle if shot else None,
        "move": move.angle,
        "plan": _plan(move, shot),
        "radio": _radio(radio, shot),
    }


def _heading(angle):
    return (
        "原地"
        if angle is None
        else ("右", "右下", "下", "左下", "左", "左上", "上", "右上")[
            int((angle + 22.5) // 45) % 8
        ]
    )


def _plan(move, shot):
    drive = (
        "原地" if move.angle is None else f"向{_heading(move.angle)}移动 {move.angle}°"
    )
    if shot is None:
        return drive + " · 停火"
    kind = "反弹" if shot.bounces else "直射"
    return f"{drive} · {'预判' if shot.lead else ''}{kind} {shot.angle}°"


def turn_options(st, shell_tracks=None):
    tracks = simulate_shells(st) if shell_tracks is None else shell_tracks
    alive = {s: t for s, t in st["tanks"].items() if t["alive"]}
    blocked = obstacles(st["walls"], TANK_R)
    enemies = {s: [t for other, t in alive.items() if other != s] for s in alive}
    near = {
        s: [
            (tr["pts"], tr["owner"] == s)
            for tr in tracks.values()
            if math.dist(tr["pts"][0][:2], (tank["x"], tank["y"])) <= reach(st, 2)
        ]
        for s, tank in alive.items()
    }
    routes = {s: _moves(st, s, enemies[s], near[s], blocked) for s in alive}
    choices = {
        s: Options(
            routes[s],
            _shots(st, s, enemies[s], near[s], blocked, routes),
            f"{st['seed']}/{s}/{st['turn']}",
        )
        for s in alive
    }
    exchange.evaluate(st, choices, tracks)
    for seat in choices:
        escape.evaluate(st, seat, choices, tracks, blocked)
    density = (len(st["shells"]) + 2 * max(0, len(alive) - 2)) / (
        st["width"] * st["height"]
    )
    crowding = min(1.5, max(0, (density - 0.125) * 6))
    for option in choices.values():
        option.shortlist(crowding, duel=len(alive) == 2)
    if len(alive) == 2 and not any(o.races for o in choices.values()):
        a, b = alive.values()
        # The maze is rotationally symmetric. Near opposite positions, use
        # different first rows for comparable routes. A retry gets the same
        # row numbers regardless of which player has already answered.
        mirror = (st["width"] - b["x"], st["height"] - b["y"])
        if math.dist((a["x"], a["y"]), mirror) <= HIT_R:
            offset = random.Random(f"{st['seed']}/{st['turn']}").getrandbits(32)
            for index, seat in enumerate(sorted(choices)):
                choices[seat].vary_approach(offset + index)
    return choices


def options(st, seat, shell_tracks=None):
    return turn_options(st, shell_tracks)[seat]


def direct_action(args):
    """Translate a validated order without predicting, ranking or correcting it."""
    move = None if args["move"] == -1 else args["move"]
    aim, fire = args["aim"], args["fire"]
    drive = "原地" if move is None else f"向{_heading(move)}移动 {move}°"
    shot = f"开火 {aim}°" if fire else f"停火，炮口 {aim}°"
    return {
        "move": move, "aim": aim, "fire": fire,
        "plan": f"{drive} · {shot}",
        "radio": _radio(args.get("radio", "").strip(), fire),
        **expressions.public(args),
    }


def _wall_map(walls):
    """Group collinear segments without closing gaps or dropping outer walls."""
    horizontal, vertical = {}, {}
    for x, y, u, v in walls:
        if y == v:
            horizontal.setdefault(y, []).append((min(x, u), max(x, u)))
        else:
            vertical.setdefault(x, []).append((min(y, v), max(y, v)))

    def spans(groups):
        return " ".join(
            f"{axis}[" + ",".join(f"{lo}-{hi}" for lo, hi in sorted(parts)) + "]"
            for axis, parts in sorted(groups.items())
        ) or "无"

    return f"横墙段 y[x范围] {spans(horizontal)}\n竖墙段 x[y范围] {spans(vertical)}"


def _screened(a, b, walls):
    """Whether a wall touches the line between the two current tank centres."""
    x, y = a["x"], a["y"]
    dx, dy = b["x"] - x, b["y"] - y
    left, right = sorted((x, b["x"]))
    top, bottom = sorted((y, b["y"]))
    for x1, y1, x2, y2 in walls:
        # For an axis-aligned wall, overlapping bounds plus endpoints on
        # opposite sides of the sight line also covers collinear contact.
        if max(x1, x2) < left or min(x1, x2) > right:
            continue
        if max(y1, y2) < top or min(y1, y2) > bottom:
            continue
        if (dx * (y1 - y) - dy * (x1 - x)) * (dx * (y2 - y) - dy * (x2 - x)) <= 0:
            return True
    return False


def build_prompts(st, seat, *, protocol="tool", quick=False):
    """Only measured public state. Do not expose plans or predicted actions."""
    me = st["tanks"][seat]
    limit = st.get("max_bounces")
    bounce_rule = "反弹次数不限" if limit is None else f"最多反弹{limit}次"
    lines = [
        f"【对局程序·第{st['turn'] + 1}回合】上限{st['max_turns']}回合，我方{seat}，场地{st['width']}×{st['height']}，"
        f"每回合移动{MOVE_DIST}，新弹速度{shell_speed(st):g}，{bounce_rule}",
        f"车体半径{TANK_R}，炮弹半径{SHELL_R}，命中距离小于{HIT_R}",
        _wall_map(st["walls"]),
        "坦克(位置 上回合位移 炮口方位)",
    ]
    for s, t in st["tanks"].items():
        if not t["alive"]:
            continue
        row = (f"{s} {t['x']:.2f},{t['y']:.2f} {t.get('vx', 0):.2f},{t.get('vy', 0):.2f} "
               f"{t['angle']}°")
        if s != seat:
            dx, dy = t["x"] - me["x"], t["y"] - me["y"]
            row += f" 相距{math.hypot(dx, dy):.2f} 方位{_bearing(dx, dy)}°"
            row += " 车心连线有墙" if _screened(me, t, st["walls"]) else " 车心连线无墙"
        lines.append(row)
    if st["shells"]:
        def distance(b):
            return math.hypot(b["x"] - me["x"], b["y"] - me["y"])

        lines.append("在途弹(发射方 距我 位置 每回合速度向量 已反弹次数)")
        for b in sorted(st["shells"], key=distance):
            lines.append(f"{b['owner']} {distance(b):.2f} {b['x']:.2f},{b['y']:.2f} "
                         f"{b['vx']:.2f},{b['vy']:.2f} {b['bounces']}")
    else:
        lines.append("无在途弹")
    system = QUICK_SYSTEM_PROMPT if quick else SYSTEM_PROMPT
    return JSON_SYSTEM_PROMPT if protocol == "json" else system, "\n".join(lines)
