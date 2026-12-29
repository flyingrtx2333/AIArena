"""Ricochet search for explicitly local seats only."""

import math
import random
import re
import unicodedata
from collections import deque
from dataclasses import dataclass, field

from aiarena.cast import expressions
from games.tank.bots import escape, exchange
from games.tank.bots.weights import WEIGHTS
from games.tank.engine import order_radio
from games.tank.physics import (
    HIT_R,
    MOVE_DIST,
    SHELL_R,
    STEPS,
    arena_obstacles,
    bearing,
    drive,
    heading,
    reach,
    shell_speed,
    track,
    vector,
)
from games.tank.turn_tool import load_object


def simulate_shells(st, horizon=None, *, arena=None):
    if horizon is None:
        horizon = (st["max_turns"] - st["turn"]) * STEPS
    blocked = (arena or arena_obstacles(st)).shell_blocked
    return {
        b["id"]: {
            "id": b["id"],
            "owner": b["owner"],
            "pts": track(b, blocked, horizon, st.get("max_bounces")),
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
                return None, WEIGHTS.must_dodge
        return None, math.inf
    return None, 0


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


def _moves(st, seat, enemies, tracks, arena):
    blocked = arena.tank_blocked
    me = st["tanks"][seat]
    start = me["x"], me["y"]
    last = start[0] - me.get("vx", 0), start[1] - me.get("vy", 0)
    routes = _routes(enemies, blocked, st["width"], st["height"])
    enemy = min(enemies, key=lambda e: math.hypot(e["x"] - start[0], e["y"] - start[1]))
    ex, ey = enemy["x"] - start[0], enemy["y"] - start[1]
    dist = math.hypot(ex, ey)
    # A nearby tank behind a partition is still a navigation problem.
    wall = arena.shell_blocked
    # Keep the same reaction time when shells get faster. Start traversing
    # a clear firing lane sooner, without backing away from a solid wall.
    speed = shell_speed(st)
    exposed = dist <= WEIGHTS.exposure * speed and not any(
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
            score = -_route_distance(x, y, routes, blocked) - WEIGHTS.approach * near
        else:
            lateral = abs(ex * (y - start[1]) - ey * (x - start[0])) / max(0.01, dist)
            # Faster late volleys shouldn't make both tanks retreat in lockstep.
            score = WEIGHTS.lateral * lateral - abs(near - WEIGHTS.standoff * st.get("shell_speed", 2.0))
        score += WEIGHTS.progress * moved - risk
        if moved < WEIGHTS.stalled_distance:
            score -= WEIGHTS.idle if angle is None else WEIGHTS.blocked
        if moved > WEIGHTS.reversal_distance and math.dist(last, (x, y)) < WEIGHTS.reversal_radius:
            score -= WEIGHTS.reversal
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
        if not close and move.score < pool[0].score - WEIGHTS.route_margin:
            break
        if not math.isfinite(move.score) and math.isfinite(pool[0].score):
            break
        if all(math.dist(m.path[-1], move.path[-1]) > WEIGHTS.exit_spacing for m in choices):
            choices.append(move)
            if len(choices) == (9 if close else 5):
                break
    # A short slide can stay behind a wall tip while a slightly longer
    # one clears it. Keep fine alternatives in a constrained gunfight.
    target = 6 if dist <= reach(st) and len(choices) <= 3 else 3
    if len(choices) < target and any(m.hit for m in candidates):
        for move in pool:
            if math.isfinite(move.score) and all(
                math.dist(m.path[-1], move.path[-1]) > WEIGHTS.fine_spacing for m in choices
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
                if math.dist(route.path[-1], end) < WEIGHTS.exit_spacing and all(
                    math.dist(m.path[-1], end) > SHELL_R for m in choices
                ):
                    choices.append(move)
                    break
    return choices


def _angles(start, goal, walls):
    """Direct bearing and single-bank mirror solutions, verified by simulation below."""
    x, y = start
    u, v = goal
    yield bearing(u - x, v - y)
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
            yield bearing(mirror - x, v - y)
        if not vertical and min(a, c) <= x + f * (u - x) <= max(a, c):
            yield bearing(u - x, mirror - y)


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


def _shots(st, seat, enemies, tracks, arena, routes):
    blocked = arena.tank_blocked
    moves = routes[seat]
    speed = shell_speed(st)
    me = st["tanks"][seat]
    start = me["x"], me["y"]
    shell_blocked = arena.shell_blocked
    paths = {}
    remaining = (st["max_turns"] - st["turn"]) * STEPS
    probe = min(remaining, 6 * STEPS)
    initial = min(probe, 2 * STEPS)

    def trajectory(angle, horizon):
        vx, vy = vector(angle, speed)
        shell = {"x": start[0], "y": start[1], "vx": vx, "vy": vy, "bounces": 0}
        return track(shell, shell_blocked, horizon, st.get("max_bounces"))

    def first_hit(angle, goal, prediction):
        # Most close shots reach the target in the two turns needed for
        # self-safety. Only a miss requires looking for a later bank.
        if angle not in paths:
            paths[angle] = trajectory(angle, initial)
        first = 1
        while True:
            pts = paths[angle]
            for tick in range(first, len(pts)):
                x, y, bounces = pts[tick]
                target = prediction[min(STEPS, tick)] if prediction else goal
                if math.hypot(x - target[0], y - target[1]) < HIT_R:
                    return tick, bounces
            if initial == probe or len(pts) != initial + 1 or first > 1:
                return None
            first = len(pts)
            paths[angle] = trajectory(angle, probe)

    found = []
    for enemy in enemies:
        pos = enemy["x"], enemy["y"]
        vx, vy = enemy.get("vx", 0), enemy.get("vy", 0)
        goals = [(pos, None, st["walls"])]
        if math.hypot(vx, vy) > WEIGHTS.lead_speed:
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
                hit = first_hit(angle, goal, prediction)
                if hit:
                    tick, bounces = hit
                    found.append((tick + bounces * WEIGHTS.bank_ticks, angle, enemy["seat"],
                                  bool(prediction), bounces, tick))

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
            if remaining >= len(pts) and len(pts) > initial:
                pts = trajectory(angle, remaining)
            shots.append(Shot(angle, target, lead, bounces, tick, forbidden, pts))
        if len(shots) == 5:
            break
    return shots


def _shot_score(shot, crowding, *, winning, score=0):
    score += WEIGHTS.shot - WEIGHTS.flight * shot.tick / STEPS - WEIGHTS.bank * shot.bounces
    score += WEIGHTS.cut * min(shot.cuts, WEIGHTS.max_cuts)
    # Speculative fire adds returning hazards without closing enemy exits.
    if not winning:
        speculative = 1 - min(shot.cuts, WEIGHTS.max_cuts) / WEIGHTS.max_cuts
        score -= crowding * speculative * min(
            WEIGHTS.speculative_cap, WEIGHTS.speculative_base + WEIGHTS.speculative_flight * shot.tick / STEPS
        )
    return score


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
                score = WEIGHTS.race * race.value if race else 0
                if counter:
                    score += WEIGHTS.counter * (counter.value - race.value)
                threat = counter or race
                if threat:
                    score -= threat.trade_penalty
                    # A slightly less favoured reply can still trade on the
                    # same tick. Don't lose that risk in the best-reply filter.
                    if counter and race.trades and not counter.trades:
                        score -= WEIGHTS.trade * race.trades / race.trials
                score += (
                    WEIGHTS.movement * max(-WEIGHTS.route_loss_cap, move.score - self.moves[0].score)
                    if math.isfinite(move.score)
                    else 0
                )
                if shot:
                    score = _shot_score(shot, crowding, winning=bool(race and race.wins), score=score)
                space = self.space.get(key)
                if space:
                    # Only the final kill ends play. In a melee even a sure
                    # kill leaves other opponents and their shells in play.
                    unresolved = 1 - race.wins / race.trials if duel and race else 1
                    if counter:
                        unresolved = max(unresolved, 1 - counter.wins / counter.trials)
                    if space.trapped:
                        penalty = WEIGHTS.duel_trap + WEIGHTS.duel_risk * space.trapped / space.trials
                        if not duel:
                            penalty = (
                                WEIGHTS.melee_trap
                                + WEIGHTS.melee_risk * space.trapped / space.trials
                                + WEIGHTS.strong_risk * space.strong_risk
                            )
                        score -= unresolved * penalty
                    else:
                        score -= unresolved * WEIGHTS.missing_exit * (3 - space.exits)
                    if space.return_turn:
                        score -= unresolved * WEIGHTS.late_return / (space.return_turn - 1)
                ranked.append((score, key, move, shot))
        ranked.sort(key=lambda item: -item[0])
        # Retain distinct manoeuvres, alternate targets, and the choice to
        # hold fire when a long shot has no immediate tactical advantage.
        drives, aims = set(), set()
        shortlist = [item for item in ranked if item[0] >= ranked[0][0] - WEIGHTS.shortlist_margin]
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

        # Two nearly identical aims can leave the bot no way to dodge a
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
            if (space == exits and cost <= WEIGHTS.equivalent_route) or (
                exits
                and space
                and not space.trapped
                and space.exits > exits.exits
                and cost <= WEIGHTS.extra_exit_margin
            ):
                routes.append(key)
        if len(routes) > 1:
            key = routes[offset % len(routes)]
            self.menu = {key: self.menu[key], **self.menu}

    def pairs(self):
        """Deprecated row numbering for historical replay analysis."""
        return {str(i): pair for i, pair in enumerate(self.menu.values(), 1)}

    def parse(self, text):
        """Deprecated replay adapter. Live model orders never enter the solver."""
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
                if m.score >= move.score - WEIGHTS.equivalent_route and bool(s) == bool(shot)
            ]
            move, shot = random.Random(self.seed).choice(candidates)
        return _command(move, shot)


def _command(move, shot, radio=""):
    return {
        "fire": shot is not None,
        "aim": shot.angle if shot else None,
        "move": move.angle,
        "plan": _plan(move, shot),
        "radio": order_radio(radio, shot),
    }


def _plan(move, shot):
    drive = (
        "原地" if move.angle is None else f"向{heading(move.angle)}移动 {move.angle}°"
    )
    if shot is None:
        return drive + " · 停火"
    kind = "反弹" if shot.bounces else "直射"
    return f"{drive} · {'预判' if shot.lead else ''}{kind} {shot.angle}°"


def turn_options(st, shell_tracks=None, *, arena=None):
    arena = arena or arena_obstacles(st)
    tracks = simulate_shells(st, arena=arena) if shell_tracks is None else shell_tracks
    alive = {s: t for s, t in st["tanks"].items() if t["alive"]}
    enemies = {s: [t for other, t in alive.items() if other != s] for s in alive}
    near = {
        s: [
            (tr["pts"], tr["owner"] == s)
            for tr in tracks.values()
            if math.dist(tr["pts"][0][:2], (tank["x"], tank["y"])) <= reach(st, 2)
        ]
        for s, tank in alive.items()
    }
    routes = {s: _moves(st, s, enemies[s], near[s], arena) for s in alive}
    choices = {
        s: Options(
            routes[s],
            _shots(st, s, enemies[s], near[s], arena, routes),
            f"{st['seed']}/{s}/{st['turn']}",
        )
        for s in alive
    }
    exchange.evaluate(st, choices, tracks, arena=arena)
    for seat in choices:
        escape.evaluate(st, seat, choices, tracks, arena.tank_blocked)
    density = (len(st["shells"]) + WEIGHTS.rival_density * max(0, len(alive) - 2)) / (
        st["width"] * st["height"]
    )
    crowding = min(WEIGHTS.density_cap, max(0, (density - WEIGHTS.density_floor) * WEIGHTS.density_scale))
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
