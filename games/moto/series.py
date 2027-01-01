"""Opt-in rules for road tours. Never mutate an older race or infer teams from names."""
import math
import random

from aiarena.models.model_names import route_key
from games.moto import cargo, wild

MODES = ("race", "team", "knockout", "endurance", "bounty", "wild")
WORLDS = ("coast", "city", "forest", "pass", "snow", "dunes")
# mass with rider (kg), engine acceleration, speed ceiling, steering rate
BIKES = {"sport": (285, 12., 78., 1.1), "light": (250, 13., 74., 1.23),
         "power": (325, 11.4, 82., .97)}
# lateral reach, longitudinal reach, stamina, cooldown ticks, damage, speed loss, shove
MOVES = {"kick": (2.25, 2.8, 15, 6, 15, 3.5, .90), "jab": (1.55, 1.8, 10, 3, 8, 1.6, .35),
         "ram": (1.76, 2.1, 26, 9, 14, 2., 1.24), "grab": (1.45, 1.5, 24, 8, 7, 6., .25),
         "feint": (2.45, 3., 7, 3, 0, 0, 0), "counter": (2.55, 3., 12, 6, 18, 4., .95),
         "bat": (2.65, 2.8, 25, 9, 23, 4., .8), "chain": (3.2, 3., 32, 12, 17, 5., .68)}
# The first two Wild weapons also exist in saved championships without arsenal=1.
WILD = {"bat", "chain"}
ARSENAL = {
    "pan": ("平底锅", (1.85, 1.65, 19, 6, 19, 2., .6)),
    "mallet": ("充气锤", (2.1, 2., 23, 8, 6, 2., 1.55)),
    "chair": ("折叠椅", (1.9, 1.8, 34, 12, 30, 4.5, 1.05)),
    "wrench": ("扳手", (1.65, 1.45, 18, 6, 10, 1.5, .4)),
    "cone": ("路锥", (2., 2.4, 16, 5, 9, 3., .56)),
    "fish": ("咸鱼", (1.95, 1.9, 17, 6, 8, 2., .38)),
    "glove": ("弹簧拳套", (3.5, 2., 29, 10, 12, 2.5, 1.1)),
    "plunger": ("皮搋子", (2.45, 2.1, 21, 8, 8, 4.5, -.72)),
    "broom": ("扫帚", (2.85, 2.6, 24, 9, 13, 5.5, .47)),
    "fan": ("折扇", (2.1, 1.65, 13, 5, 5, 1., .94)),
    "elbow": ("肘击", (1.15, 1., 9, 3, 11, 1., .44)),
    "heel": ("后蹬", (1.55, 2.25, 16, 6, 14, 4.5, .65)),
}
MOVES.update({key: stats for key, (_, stats) in ARSENAL.items()})


def allowed(move, view):
    if move in wild.EXTRA:
        return view.get("mode") == "wild" and view.get("arsenal") == 2
    if move in ARSENAL:
        return view.get("mode") == "wild" and view.get("arsenal") in (1, 2)
    return move in MOVES and (move not in WILD or view.get("mode") == "wild")


SIGNALS = ("draft", "pass", "cover", "attack", "danger", "pit", "hold")


def options(raw, models):
    if raw is None:
        return None
    if not isinstance(raw, dict) or set(raw) - {"mode", "world", "bikes"}:
        raise ValueError("赛事设置无效")
    mode, world = raw.get("mode", "race"), raw.get("world", "tour")
    bikes = raw.get("bikes", {})
    if (mode not in MODES or world not in (*WORLDS, "tour") or not isinstance(bikes, dict)
            or not bikes.keys() <= models.keys() or any(type(v) is not str or v not in BIKES for v in bikes.values())):
        raise ValueError("请选择有效的玩法、路线和车型")
    rules = dict(mode=mode, world=world, bikes={k: bikes.get(k, "sport") for k in models})
    if mode == "wild":
        rules["arsenal"] = 2
        rules["freight"] = 1
    if mode == "team":
        seats = list(models)
        if len(seats) not in (4, 6, 8):
            raise ValueError("车队赛需要 2 至 4 支双人车队")
        teams = {}
        routes = set()
        for a, b in zip(seats[::2], seats[1::2]):
            if models[a] != models[b]:
                raise ValueError("同队车手须共享同一个模型的策略")
            if models[a] != "local":
                route = route_key(models[a])
                if route in routes:
                    raise ValueError("每个模型只能组建一支车队")
                routes.add(route)
            teams[a] = teams[b] = a
        rules["teams"] = teams
    return rules


def subset(rules, seats):
    if not rules:
        return None
    return {**rules, **{key: {k: rules[key][k] for k in seats} for key in ("bikes", "teams") if key in rules}}


def decorate(track, rules, stage, seed):
    world = rules["world"]
    if world == "tour":
        world = WORLDS[(stage - 1) % len(WORLDS)]
    rng = random.Random(seed * 997 + stage)
    weather = {"coast": "wind", "city": "rain", "forest": "fog", "pass": "storm",
               "snow": "snow", "dunes": "dust"}[world]
    track.update(world=world, weather=weather, mode=rules["mode"], phase=round(rng.uniform(0, 6.28), 4))
    if rules.get("arsenal"):
        track["arsenal"] = rules["arsenal"]
        if rules["arsenal"] == 2:
            track["wildSeed"] = seed * 997 + stage
            if rules.get("freight"):
                track["freight"] = 1
    if rules["mode"] == "endurance":
        track["pits"] = [round(track["length"] * f) for f in (.33, .66)]
    # Local traffic starts ahead of the grid. Space vehicles so their overtakes
    # never overlap. Lane change times and braking use the same replay clock.
    for i, s in enumerate(range(460, track["length"], 610)):
        vehicle = ("bus", "coupe", "truck", "tanker")[i % 4]
        car = dict(s=s, v=24, x=5., model=2 if vehicle != "coupe" else 0,
                   paint=rng.randrange(8), vehicle=vehicle, half=2.35 if vehicle=="coupe" else 4.1)
        if track.get("freight") and i % 3 == 0:
            car.update(vehicle="truck", cargo="fruit", half=4.1)
        elif i % 2:
            car["change"] = round((s - 120) / 35, 1)
        track["traffic"].append(car)


def conditions(track, t):
    phase = track["phase"] + t * .108
    strength = .55 + .35 * math.sin(phase) + .1 * math.cos(phase * 2)
    weather = track["weather"]
    wet = {"snow": .2, "rain": .12, "storm": .18, "dust": .066}.get(weather, .02)
    wind = {"wind": 1.1, "storm": .66, "dust": .92}.get(weather, .1)
    return dict(weather=weather, intensity=round(strength, 3), grip=round(1 - wet * strength, 3),
                wind=round(strength * wind * math.sin(phase * 2.25), 3))


class Stage:
    def __init__(self, state, track, bikes):
        self.rules = state["series"]
        self.mode = self.rules["mode"]
        self.teams = self.rules.get("teams", {})
        self.track = track
        self.signals = {}
        self.target = self.leader = None
        self.since = 0
        self.cut = 1
        self.count = len(bikes)
        self.splits = [round(track["length"] * j / self.count) for j in range(1, self.count-1)]
        self.points = {r["seat"]: r["points"] for r in state.get("teamStandings", [])}
        for k, b in bikes.items():
            b.spec = self.rules["bikes"][k]
            b.mass = BIKES[b.spec][0]
            b.team = self.teams.get(k, "")

    def snapshot(self, views, bikes, t):
        road = conditions(self.track, t)
        for k, v in views.items():
            b = bikes[k]
            v.update(bike=b.spec, stamina=round(b.stamina, 1), counter=round(max(0., b.counter-t), 2),
                     wear=round(b.wear, 2), heat=round(b.heat, 1), repair=round(max(0, b.service-t), 2))
            if self.rules.get("arsenal") == 2:
                v.update(wild.observe(b, t))
            if b.team:
                v.update(team=b.team, role=1 if k == b.team else 2)
        self.road = road

    def inform(self, g, k):
        g.update(mode=self.mode, world=self.track["world"], road=self.road)
        if self.rules.get("arsenal"):
            g["arsenal"] = self.rules["arsenal"]
        if self.rules.get("arsenal") == 2:
            g["traps"] = [dict(move=e["move"], seat=e["seat"], s=e["s"], x=e["x"],
                               radius=e["radius"], end=e["end"]) for e in self.track.get("traps", ())
                          if e["end"] > g["t"] and g["me"]["s"]-2 <= e["s"] <= g["me"]["s"]+120]
        if self.track.get("freight"):
            g["loads"] = list(cargo.hazards(self.track, g["t"], g["me"]["s"]))
        if self.teams:
            team = self.teams[k]
            mate = next(i for i in self.teams if i != k and self.teams[i] == team)
            g.update(teammate=mate, radio=self.signals.get(mate), teamPoints=self.points)
        if self.mode == "bounty":
            g["target"] = self.target
        if self.mode == "knockout":
            g["cuts"] = self.splits[self.cut-1:]
        if self.mode == "endurance":
            g["pits"] = self.track["pits"]
        return g

    def update(self, t, bikes, actions, events, start):
        def emit(kind, seat, **args):
            events.append(dict(kind=kind, t=t, seat=seat, **args))

        for k, a in actions.items():
            value = a.get("radio")
            if self.teams and value and (k not in self.signals or t - self.signals[k]["t"] >= 2):
                self.signals[k] = dict(t=t, signal=value)
                emit("radio", k, signal=value)
        if self.mode == "bounty" and self.target:
            for e in events[start:]:
                if e["kind"] == "kick" and e["other"] == self.target:
                    bikes[e["seat"]].bonus += 2
                    emit("claim", e["seat"], other=self.target)
                    self.target, self.since = None, t
                    break
        order = sorted((b for b in bikes.values() if not b.out and not b.fault),
                       key=lambda b: (b.finish is None, b.finish or 0, -b.s, b.seat))
        if not order:
            return
        first = order[0]
        if self.mode == "knockout" and self.cut <= len(self.splits) and first.s >= self.splits[self.cut-1]:
            self.cut += 1
            if len(order) > 2 and order[-1].finish is None:
                last = order[-1]
                last.out = t
                last.v = 0
                emit("out", last.seat)
        if self.mode == "bounty":
            if first.seat != self.leader or first.finish:
                self.leader, self.since, self.target = first.seat, t, None
            elif t - self.since >= 5 and not self.target:
                self.target = first.seat
                emit("bounty", self.target)


def standings(rules, riders):
    groups = {}
    for k, team in rules.get("teams", {}).items():
        row = groups.setdefault(team, dict(seat=team, seats=[], points=0, wins=0, time=0))
        row["seats"].append(k)
        for key in ("points", "wins", "time"):
            row[key] = round(row[key] + riders[k][key], 4)
    table = sorted(groups.values(), key=lambda r: (-r["points"], -r["wins"], r["time"]))
    for i, row in enumerate(table):
        tied = i and all(table[i-1][k] == row[k] for k in ("points", "wins", "time"))
        row["place"] = table[i-1]["place"] if tied else i + 1
    return table
