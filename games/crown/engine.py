"""Authoritative simulation. Metres in Elderboom world XY, time in quarter seconds."""

import math
import random
from dataclasses import dataclass, field

STEP = 0.25
LIMIT = 440
NAMES = ["黎恩", "弥拉", "伊芙", "洛岚", "维克", "霍尔", "霜狼", "墓卫", "亡灵之王"]
JOBS = ["骑士", "法师", "牧师", "猎人", "盗贼", "战士", "野兽", "骷髅", "领主"]
HP = [170, 105, 112, 120, 114, 150, 114, 150, 520]
POWER = [17, 25, 11, 18, 23, 21, 14, 18, 25]
REACH = [1.8, 6, 5, 6, 1.55, 1.8, 1.65, 1.95, 2.75]
# All routes meet at the east well and again before the keep.
GATE = (68, 18.6)
KEEP = (27.5, -4)
COMMON = [(60, 18.6), (53, 18.6)]
ROUTES = {
    "林径": COMMON + [(49, 16), (45, 15.2), (36, 15.2), (27.5, 15.2)],
    "教堂": COMMON + [(52, 23.7), (46, 24.1), (36, 24.4), (27.5, 24.4), (27.5, 15.2)],
}
WAYPOINTS = tuple(
    dict.fromkeys([p for lane in ROUTES.values() for p in lane] + [(27.5, 6)])
)
NODES = {
    "东门": GATE,
    "古井": COMMON[-1],
    "林径": (38, 15.2),
    "教堂": (38, 24.4),
    "十字街": (27.5, 13),
    "王城": KEEP,
}
# Buildings block vision and projectiles. Noise can travel through walls.
WALLS = [
    (33.5, 10, 43, 13.4),
    (33.5, 17, 43, 21.8),
    (48.5, 7, 51.8, 15.6),
    (33.5, 3, 43, 6.5),
    (56, 6, 67, 16),
    (55, 21, 68, 31),
    (11, -5, 25, 22),
]
SPELLS = {"熄灯": 40, "引魂": 44, "伪装": 52, "污染": 60, "显形": 1000}
ACTIONS = ("推进", "守护", "攻击", "取冠", "让冠", "逃离", "搜查", *SPELLS)
HUMAN = "人类"
GHOST = "恶灵"


def dist(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


def zone(p):
    return min(NODES, key=lambda k: dist(p, NODES[k]))


def clear(a, b):
    for x, y, r, s in WALLS:
        low, high = 0, 1
        for start, end, left, right in ((a[0], b[0], x, r), (a[1], b[1], y, s)):
            if abs(start - end) < 1e-7:
                if not left < start < right:
                    high = -1
                continue
            l, h = sorted(
                ((left - start) / (end - start), (right - start) / (end - start))
            )
            low = max(low, l)
            high = min(high, h)
        if low < high:
            return False
    return True


@dataclass
class Pawn:
    id: int
    pos: tuple
    hp: int = field(init=False)
    yaw: float = 180
    path: list = field(default_factory=list)
    route: str = ""
    order: str = "推进"
    target: int = -1
    next_hit: int = 0
    next_heal: int = 0
    action: str = "ready"
    until: int = 0
    anger: dict = field(default_factory=dict)
    memory: list = field(default_factory=list)
    mask: int = -1
    mask_until: int = 0
    poison: int = 0
    exposed: bool = False
    bonus: int = 0
    found: bool = False
    suspects: set = field(default_factory=set)

    def __post_init__(self):
        self.hp = HP[self.id]

    def face(self, p):
        if p != self.pos:
            self.yaw = math.degrees(math.atan2(p[1] - self.pos[1], p[0] - self.pos[0]))

    def remember(self, text):
        self.memory = (self.memory + [text])[-12:]


class Hunt:
    def __init__(self, seed):
        self.seed = seed
        self.rng = random.Random(seed)
        self.ghost = self.rng.randrange(6)
        start = [(65 + 1.65 * (i // 2), 17.75 + 1.65 * (i % 2)) for i in range(6)]
        self.units = [
            Pawn(i, p) for i, p in enumerate(start + [(38, 15.2), (38, 24.4), KEEP])
        ]
        self.heroes = self.units[:6]
        self.king = self.units[8]
        self.king.yaw = 90
        self.tick = 0
        self.winner = None
        self.holder = None
        self.drop = None
        self.dark = None
        self.shadows = 0
        self.fumes = []
        self.cool = {}
        self.events = []
        self.frames = []
        self.records = []
        self.beat = 0
        self.next_beat = 0
        self.seal = False
        self.alarm = False
        self.taken_at = 0
        self.first_blood = False

    def alive(self):
        return [a for a in self.heroes if a.hp]

    def identity(self, a):
        return a.mask if self.tick < a.mask_until else a.id

    def dim(self, p):
        return self.tick < self.shadows and dist(self.dark, p) < 9

    def sees(self, a, b):
        gap = dist(a.pos, b.pos)
        limit = 3 if self.dim(a.pos) or self.dim(b.pos) else 13
        dx, dy = b.pos[0] - a.pos[0], b.pos[1] - a.pos[1]
        angle = math.radians(a.yaw)
        return (
            gap <= limit
            and (gap < 2.6 or dx * math.cos(angle) + dy * math.sin(angle) > -0.22 * gap)
            and clear(a.pos, b.pos)
        )

    def emit(
        self, kind, text, a, b=None, *, secret=False, noise="", radius=10, **props
    ):
        self.events.append(
            dict(
                t=self.tick,
                kind=kind,
                text=text,
                a=a.id,
                b=b.id if b else -1,
                place=zone(a.pos),
                secret=secret,
                **props,
            )
        )
        for u in self.alive():
            if secret and u.id != self.ghost:
                continue
            gap = dist(u.pos, a.pos)
            if (
                u is a
                or kind == "bell"
                or (kind == "say" and gap <= radius)
                or kind != "say"
                and self.sees(u, a)
            ):
                u.remember(text)
            elif gap <= radius and noise:
                u.remember("听见" + noise)

    def options(self, a):
        base = list(ACTIONS[:7])
        if self.king.hp:
            base.remove("取冠")
            base.remove("让冠")
        if a.id == self.ghost and not a.exposed and self.holder != a.id:
            base.extend(k for k in SPELLS if self.cool.get(k, 0) <= self.tick)
        return base

    def observe(self, a):
        """Only sensory facts and mission-wide bells reach an agent."""
        nearby = []
        for u in self.units:
            if u is a or not self.sees(a, u):
                continue
            idx = self.identity(u)
            flag = "显形" if u.exposed else "持冠" if self.holder == u.id else ""
            nearby.append(
                f"{idx}{NAMES[idx]} {round(dist(a.pos, u.pos))}米 {u.hp}血 {flag}"
            )
        return {
            "你": f"{a.id}{NAMES[a.id]} {JOBS[a.id]}",
            "身份": GHOST if a.id == self.ghost else HUMAN,
            "秒": self.tick * STEP,
            "地点": zone(a.pos),
            "血量": a.hp,
            "路线": a.route,
            "视野": nearby,
            "最近见闻": a.memory[-7:],
            "状态": self.goal(),
            "可用命令": self.options(a),
            "近身痕迹": [s for p, s in self.fumes if dist(a.pos, p) < 4][-3:],
        }

    def goal(self):
        if self.winner:
            return "终局"
        if self.holder is not None:
            return "护送或截杀持冠者，东门撤离"
        if self.drop:
            return "王冠落地，争夺王冠"
        return "击杀亡灵之王" if self.seal else "击倒霜狼或墓卫，解开王城封印"

    def cast(self, a, b, spell):
        if a.id != self.ghost or spell not in self.options(a):
            return False
        if spell in ("伪装", "引魂", "污染") and (
            not b or b is a or not b.hp or not self.sees(a, b)
        ):
            return False
        if spell == "污染" and dist(a.pos, b.pos) > 4:
            return False
        if spell == "引魂":
            monsters = [
                u
                for u in self.units[6:]
                if u.hp and dist(u.pos, b.pos) < 14 and clear(u.pos, b.pos)
            ]
            if not monsters:
                return False
            for m in monsters:
                m.target = b.id
                m.anger[b.id] = self.tick + 28
            clue = "怪物突然转向" + NAMES[self.identity(b)]
        elif spell == "污染":
            b.poison = self.tick + 10
            clue = "地上残留着苦味药渣"
        elif spell == "伪装":
            a.mask = b.id
            a.mask_until = self.tick + 24
            clue = "地上留下两串重叠的足印"
        elif spell == "熄灯":
            self.dark = a.pos
            self.shadows = self.tick + 22
            clue = "火光熄灭了"
        else:
            a.exposed = True
            a.mask_until = 0
            a.hp += 85
            a.bonus += 12
            clue = f"{NAMES[a.id]}撕去伪装，显出恶灵真身"
        self.cool[spell] = self.tick + SPELLS[spell]
        self.fumes.append((a.pos, clue))
        self.emit(
            "curse",
            NAMES[a.id]
            + "施放"
            + spell
            + (
                (" · " + NAMES[b.id]) if b and spell in ("引魂", "污染", "伪装") else ""
            ),
            a,
            b,
            secret=True,
        )
        # Traces are effects at a location, never an omniscient attribution.
        self.events.append(
            {
                "t": self.tick,
                "kind": "trace",
                "text": clue,
                "a": a.id if a.exposed else -1,
                "b": -1,
                "place": zone(a.pos),
                "secret": False,
            }
        )
        for u in self.alive():
            if dist(u.pos, a.pos) < 4 or (a.exposed and self.sees(u, a)):
                u.remember(clue)
        a.action = "cast"
        a.until = self.tick + 3
        return True

    def orders(self, commands):
        # All choices are made against the same snapshot.
        original_holder = self.holder
        for a in self.alive():
            cmd = commands.get(a.id, {})
            if not a.route:
                a.route = (
                    cmd.get("route")
                    if cmd.get("route") in ROUTES
                    else self.rng.choice(list(ROUTES))
                )
                a.path = list(ROUTES[a.route]) + [(27.5, 6), KEEP]
            words = cmd.get("say", "")
            if words:
                self.emit(
                    "say",
                    NAMES[self.identity(a)] + "：" + words,
                    a,
                    radius=5 if cmd.get("quiet") else 12,
                    quiet=bool(cmd.get("quiet")),
                    speaker=self.identity(a),
                )
        for a in self.alive():
            cmd = commands.get(a.id, {})
            choice = cmd.get("action")
            target = cmd.get("target")
            b = (
                self.heroes[target]
                if type(target) == int and 0 <= target < 6 and target != a.id
                else None
            )
            if choice not in self.options(a):
                choice = "推进"
            if choice in SPELLS:
                if not self.cast(a, b, choice):
                    a.remember("施法失败，目标不在范围内")
                choice = "推进"
            a.order = choice
            a.target = b.id if b else -1
            if choice == "搜查":
                corpses = [
                    u for u in self.heroes if not u.hp and dist(a.pos, u.pos) < 4
                ]
                for body in corpses:
                    killers = [
                        e["killer"]
                        for e in self.events
                        if e["kind"] == "kill" and e["a"] == body.id
                    ]
                    if killers and killers[-1] >= 0:
                        a.remember("尸体伤口对应" + JOBS[killers[-1]] + "的武器")
                if not a.found:
                    a.found = True
                    a.bonus += 3
                    self.emit("loot", NAMES[self.identity(a)] + "拾得银刃，攻击 +3", a)
            if (
                choice == "让冠"
                and original_holder == a.id
                and b
                and b.hp
                and dist(a.pos, b.pos) < 3
                and self.sees(a, b)
            ):
                self.claim(b)
        self.beat += 1
        self.next_beat = self.tick + 60

    def claim(self, a):
        self.holder = a.id
        self.drop = None
        self.taken_at = self.tick
        a.mask_until = 0
        a.action = "take"
        a.until = self.tick + 5
        self.emit("bell", NAMES[a.id] + "戴上断冠，东门开启", a)
        self.next_beat = min(self.next_beat, self.tick + 6)

    def hurt(self, a, b, amount, poison=False):
        amount = min(b.hp, amount)
        b.hp -= amount
        name = NAMES[self.identity(b)]
        attacker = NAMES[self.identity(a)]
        if poison:
            self.emit(
                "poison",
                name + "毒发，失去 " + str(amount) + " 点生命",
                b,
                amount=amount,
            )
        else:
            self.emit(
                "hit",
                attacker + "击中" + name + f"  −{amount}",
                a,
                b,
                noise="兵刃相撞",
                amount=amount,
            )
            if b.id < 6 and a.id < 6:
                if self.sees(b, a):
                    b.anger[self.identity(a)] = self.tick + 28
                b.remember(
                    "受到"
                    + (attacker if self.sees(b, a) else "身后不明来者")
                    + "的攻击"
                )
                for u in self.alive():
                    if (
                        u is not a
                        and self.sees(u, a)
                        and self.sees(u, b)
                        and a.anger.get(b.id, 0) <= self.tick
                    ):
                        u.suspects.add(self.identity(a))
                if not self.first_blood:
                    self.first_blood = True
                    self.next_beat = min(self.next_beat, self.tick + 6)
        if b.hp:
            return
        b.action = "fall"
        b.until = self.tick + 3
        self.emit(
            "kill",
            name + "倒下了",
            b,
            noise="一声惨叫",
            killer=-1 if poison else self.identity(a),
        )
        if b.id in (6, 7) and not self.seal:
            self.seal = True
            self.emit("bell", "钟声响起，王城封印解除", b)
        if b is self.king or self.holder == b.id:
            self.drop_tick = self.tick
            self.drop = b.pos
            self.holder = None
            self.emit("bell", "断冠掉落在" + zone(b.pos), b)
            self.next_beat = self.tick + 1

    def move(self, a, target, speed=2.15):
        gap = dist(a.pos, target)
        if gap < 0.04:
            return
        a.face(target)
        f = min(1, speed * STEP / gap)
        x, y = (v + (w - v) * f for v, w in zip(a.pos, target))
        # Local separation. Do not push a pawn through a wall.
        for b in self.units:
            if b is a or not b.hp:
                continue
            d = dist((x, y), b.pos)
            if d < 0.95:
                scale = (0.95 - d) / max(0.03, d)
                x += (x - b.pos[0]) * scale
                y += (y - b.pos[1]) * scale
        if not clear(a.pos, (x, y)) or dist((x, y), target) > gap - 0.04:
            x, y = (v + (w - v) * f for v, w in zip(a.pos, target))
        if clear(a.pos, (x, y)):
            if dist(a.pos, (x, y)) > 0.06:
                a.action = "sprint" if speed > 2.7 else "stride"
            a.pos = x, y

    def route_to(self, a, target, speed):
        # Visibility graph through the two streets, including dropped crowns
        # and moving targets. The queue holds minimum-distance waypoints.
        if clear(a.pos, target):
            self.move(a, target, speed)
            return
        todo = [(0, a.pos, None)]
        seen = set()
        while todo:
            cost, p, first = min(todo, key=lambda x: x[0])
            todo.remove((cost, p, first))
            if p in seen:
                continue
            if p == target:
                self.move(a, first, speed)
                return
            seen.add(p)
            for q in (*WAYPOINTS, target):
                if q not in seen and clear(p, q):
                    todo.append((cost + dist(p, q), q, first or q))

    def attack(self, a, b):
        i = a.id
        if dist(a.pos, b.pos) > REACH[i]:
            self.move(a, b.pos, 3.2 if i != 8 else 1.75)
            return
        a.face(b.pos)
        if a.next_hit > self.tick:
            return
        a.action = "cast" if i in (1, 2, 3) else self.rng.choice(["slash", "chop"])
        a.until = self.tick + 4
        a.next_hit = self.tick + (7 if i in (1, 2, 3, 8) else 6)
        damage = POWER[i] + a.bonus + self.rng.randint(-3, 4)
        guarded = b.id < 6 and any(
            u is not b
            and u is not a
            and u.order == "守护"
            and u.target == b.id
            and dist(u.pos, b.pos) < 4
            and self.sees(u, b)
            for u in self.alive()
        )
        if b.id == 0 or b.order == "守护" or guarded:
            damage = round(damage * 0.76)
        self.hurt(a, b, damage)
        if i == 8:
            for u in self.alive():
                if u is not b and dist(a.pos, u.pos) < 3.6:
                    self.hurt(a, u, 13)

    def act(self, a):
        if not a.hp:
            if self.tick >= a.until:
                a.action = "dead"
            return
        i = a.id
        if a.poison and self.tick >= a.poison:
            a.poison = 0
            self.hurt(self.heroes[self.ghost], a, 49, True)
            if not a.hp:
                return
        if a.until > self.tick:
            return
        a.action = "ready"
        if i >= 6:
            if i == 8 and not self.seal:
                return
            targets = [
                u
                for u in self.alive()
                if dist(a.pos, u.pos) < (7 if i == 8 else 5.5) and clear(a.pos, u.pos)
            ]
            if a.anger.get(a.target, 0) > self.tick:
                prey = self.heroes[a.target]
                if prey.hp and clear(a.pos, prey.pos):
                    targets = [prey]
            if targets:
                self.attack(a, min(targets, key=lambda b: dist(a.pos, b.pos)))
            return

        others = [u for u in self.alive() if u is not a and self.sees(a, u)]
        if a.order == "逃离" and self.holder != i:
            if dist(a.pos, GATE) > 1:
                self.route_to(a, GATE, 3.5)
            return
        if self.holder == i:
            if dist(a.pos, GATE) < 1.5:
                self.winner = GHOST if i == self.ghost else HUMAN
                self.emit("end", NAMES[i] + "携冠穿过东门，" + self.winner + "获胜", a)
            else:
                self.route_to(a, GATE, 2.4)
            return

        if i == 2 and self.tick >= a.next_heal:
            injured = [
                u
                for u in [a, *others]
                if u.hp <= HP[u.id] - 26
                and dist(a.pos, u.pos) <= 5
                and not (a.order == "攻击" and u.id == a.target)
            ]
            if injured:
                u = min(injured, key=lambda b: (b.id != a.target, b.hp / HP[b.id]))
                a.face(u.pos)
                a.action = "cast"
                a.until = self.tick + 4
                u.hp += 26
                a.next_heal = self.tick + 19
                self.emit(
                    "heal",
                    NAMES[self.identity(a)]
                    + "为"
                    + NAMES[self.identity(u)]
                    + "治疗 +26",
                    a,
                    u,
                )
                return
        foes = [
            b
            for b in others
            if (a.order == "攻击" and a.target == self.identity(b))
            or (a.anger.get(self.identity(b), 0) > self.tick and a.order != "守护")
            or b.exposed
        ]
        monsters = [
            b
            for b in self.units[6:]
            if b.hp
            and (b.id != 8 or self.seal)
            and dist(a.pos, b.pos) < (9 if b.id == 8 else 6.2)
            and clear(a.pos, b.pos)
        ]
        if foes or monsters:
            self.attack(a, min(foes or monsters, key=lambda b: dist(a.pos, b.pos)))
            return
        if self.holder is not None:
            bearer = self.heroes[self.holder]
            if dist(a.pos, bearer.pos) > 1.7:
                self.route_to(a, bearer.pos, 3.45)
            else:
                a.face(bearer.pos)
            return
        if self.drop:
            if dist(a.pos, self.drop) > 1.7:
                self.route_to(a, self.drop, 3.2)
            elif a.order == "取冠" or (
                a.order != "让冠" and self.tick >= self.drop_tick + 14
            ):
                self.claim(a)
            return
        if a.order == "守护" and a.target >= 0:
            ally = self.heroes[a.target]
            if ally in others and dist(a.pos, ally.pos) > 4:
                self.move(a, ally.pos, 3.25)
                return
        while a.path and dist(a.pos, a.path[0]) < 1.65:
            a.path.pop(0)
        if a.path:
            if not self.seal and a.path[0] == KEEP:
                return
            self.route_to(a, a.path[0], 2.25 + (0.22 if i == 4 else 0))
        elif self.seal:
            self.route_to(a, self.king.pos, 2.6)

    def snapshot(self):
        self.frames.append(
            {
                "t": self.tick,
                "holder": self.holder,
                "drop": self.drop,
                "dark": self.dark if self.shadows > self.tick else None,
                "goal": self.goal(),
                "units": [
                    [
                        round(a.pos[0], 2),
                        round(a.pos[1], 2),
                        round(a.yaw, 1),
                        a.hp,
                        a.action,
                        self.identity(a),
                        int(a.exposed),
                    ]
                    for a in self.units
                ],
            }
        )

    def step(self):
        turn = list(self.units)
        self.rng.shuffle(turn)
        for a in turn:
            self.act(a)
            if self.winner:
                break
        if not self.winner and (not self.alive() or self.tick + 1 >= LIMIT):
            self.winner = "王城"
            self.emit(
                "end",
                "王城吞噬一切" if not self.alive() else "东门封闭，王冠留在城中",
                self.king,
            )
        self.snapshot()
        self.tick += 1

    def run(self, decide, progress=None):
        while not self.winner:
            if self.tick >= self.next_beat and self.beat < 9:
                orders = decide(self)
                self.orders(orders)
                if progress:
                    progress(self)
            self.step()
        return self.replay()

    def replay(self):
        return {
            "version": 1,
            "seed": self.seed,
            "ghost": self.ghost,
            "step": STEP,
            "limit": LIMIT,
            "events": self.events,
            "frames": self.frames,
            "winner": self.winner,
            "nodes": NODES,
            "routes": ROUTES,
            "walls": WALLS,
            "names": NAMES,
            "jobs": JOBS,
            "hp": HP,
            "decisions": self.records,
        }


def local(hunt):
    """Offline tactical AI for repeatable tests and cost-free sandbox games."""
    commands = {}
    for a in hunt.alive():
        see = [u for u in hunt.alive() if u is not a and hunt.sees(a, u)]
        action, target = "推进", -1
        if hunt.drop:
            action = "取冠"
        if a.id == hunt.ghost:
            if hunt.holder not in (None, a.id):
                target = hunt.holder
                action = "攻击"
            elif see and not hunt.drop:
                target = min(see, key=lambda u: u.hp).id
                choices = (
                    ["污染", "伪装", "熄灯", "引魂", "攻击"] if hunt.tick else ["推进"]
                )
                action = hunt.rng.choice([s for s in choices if s in hunt.options(a)])
        elif a.suspects and hunt.rng.random() < 0.8:
            target = min(a.suspects)
            action = "攻击"
        elif hunt.drop:
            # Decide independently from the people this pawn can see. The
            # healthier escort candidate could actually be the disguised spirit.
            candidates = [
                u
                for u in [a, *see]
                if not u.exposed and hunt.identity(u) not in a.suspects
            ]
            pick = max(
                candidates, key=lambda u: u.hp - 4 * dist(u.pos, hunt.drop), default=a
            )
            if pick is not a:
                action, target = "守护", hunt.identity(pick)
        elif hunt.holder is not None and hunt.holder != a.id:
            action, target = "守护", hunt.holder
        elif not hunt.drop and not hunt.seal and hunt.rng.random() < 0.33:
            action = "搜查"
        commands[a.id] = {
            "action": action,
            "target": target,
            "route": hunt.rng.choice(list(ROUTES)),
        }
    return commands
