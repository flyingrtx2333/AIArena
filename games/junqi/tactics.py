"""One masked position, shared by the model briefing and offline opponent."""

from collections import Counter, defaultdict
from functools import lru_cache

from games.junqi import engine as g

VALUE = dict(zip(g.RANKS, (10, 3, 4, 5, 7, 10, 15, 22, 32)))
VALUE.update(炸弹=16, 地雷=9, 旗=100)


def distance(a, b):
    x, y = g.POINTS[a]
    u, v = g.POINTS[b]
    return abs(x - u) + abs(y - v)


def home(i):
    return g.SEATS[i // 30] if i < 120 else ""


@lru_cache(maxsize=512)
def can_displace(attackers, defender):
    """Could a mobile attacker remove this piece, including a mutual loss?"""
    return any(r not in ("旗", "地雷") and g.duel(r, defender) >= 0 for r in attackers)


def possible(view, i):
    """Only eliminate ranks contradicted by this player's observations."""
    owner, rank = view["board"][i][0], view["board"][i][1:]
    if rank != "?":
        return (rank,)
    if i in view.get("ranks", {}):
        return view["ranks"][i]
    record = view.get("tracks", {}).get(i, {})
    if record.get("engineer"):
        return ("工兵",)
    ranks = list(g.RANKS)
    if view.get("campaign", {}).get(owner, {}).get("engineers", 0) >= g.ARMY["工兵"]:
        ranks.remove("工兵")
    if view["players"][owner]["revealed"]:
        ranks.remove("司令")
    # Games saved before the tracking ledger was added may be mid-game.
    complete = not view["turn"] or bool(view.get("tracked_from_start"))
    origin = record.get("origin", i)
    frontline = complete and home(origin) == owner and origin % 30 < 5
    # A defending engineer loses to every mobile rank except another engineer,
    # which would remove both. An engineer may win as the attacker by clearing a mine.
    if record.get("wins") and not record.get("moved") and "工兵" in ranks:
        ranks.remove("工兵")
    if not record.get("wins") and not frontline:
        ranks.append("炸弹")
    if home(i) == owner and not record.get("moved"):
        if i % 30 >= 20:
            ranks.append("地雷")
        if (
            i in g.HQ
            and not record.get("wins")
            and not view["players"][owner]["revealed"]
        ):
            ranks.append("旗")
    for loss in record.get("defeated", ()):
        # A surviving mine defended. A defeated mine identifies an engineer.
        ranks = [
            r
            for r in ranks
            if r != "旗"
            and (g.duel(loss, r) < 0 if r == "地雷" else g.duel(r, loss) > 0)
        ]
    return tuple(ranks)


@lru_cache(maxsize=2048)
def combat(rank, candidates, gate=False):
    # Three mines share only nine legal slots after reserving a flag.
    # More conservative near HQ. These are priors, never hard exclusions.
    total = gain = success = 0
    for enemy in candidates:
        outcome = g.duel(rank, enemy)
        n = (15 if gate else 8) if enemy == "地雷" else g.ARMY[enemy]
        total += n
        gain += n * (VALUE[enemy] * (outcome >= 0) - VALUE[rank] * (outcome <= 0))
        success += n * (outcome >= 0)
    return (gain / total, success / total) if total else (0, 0)


class Board:
    """Common observations and menu. No local policy is evaluated here."""

    def __init__(self, view):
        self.view = view
        self.board = board = view["board"]
        self.seat = seat = view["active"]
        # home() returns "" for the nine neutral railway squares; an
        # empty string is a substring of both "AC" and "BD".
        self.friends = tuple(g.team(seat))
        self.flag = board.index(seat + "旗")
        # An officer temporarily boxed in can still be freed. One that took
        # an HQ (including a captured flag) is permanently out of action.
        self.field = Counter(
            p[1:]
            for i, p in enumerate(board)
            if i not in g.HQ and p.startswith(seat) and p[1:] != "地雷"
        )
        self.enemy = {
            i: possible(view, i)
            for i, p in enumerate(board)
            if p and p[0] not in self.friends
        }
        self.targets = [i for i in sorted(g.HQ) if "旗" in self.enemy.get(i, ())]
        self.confirmed = {
            i
            for i in self.targets
            if board[i].endswith("旗") or 54 + (i // 30) * 60 - i not in self.targets
        }
        self.legal = g.moves(view)
        self.notes = {}

    def menu(self):
        # Geographical order is independent of the local policy. Old letter
        # replies refer to the first ten indices only.
        moves = sorted((a, b) for a, paths in self.legal.items() for b in paths)
        return {
            chr(65 + n) if n < 10 else str(n + 1): (a, b, self.notes.get((a, b), ""))
            for n, (a, b) in enumerate(moves)
        }


class Position(Board):
    """Offline policy and optional legacy advisor."""

    def __init__(self, view):
        super().__init__(view)
        board, seat = self.board, self.seat
        self.danger = defaultdict(list)
        self.support = defaultdict(list)
        for i, p in enumerate(board):
            if not p or i in g.HQ:
                continue
            ally = p[0] in self.friends
            positions = self.support if ally else self.danger
            if not ally and self.enemy[i] == ("地雷",):
                continue
            if not ally and self.enemy[i] == ("工兵",):
                scout = board.copy()
                scout[i] = p[0] + "工兵"
            else:
                scout = board
            for j in g.destinations(scout, i):
                if (
                    not ally
                    and board[j].startswith(seat)
                    and not can_displace(tuple(self.enemy[i]), board[j][1:])
                ):
                    continue
                positions[j].append(i)
        history = view.get("campaign", {}).get(seat, {}).get("moves", [])
        self.recent = [(a, b) for _, a, b, _ in reversed(history)] or [
            (e["path"][0], e["path"][-1]) for e in view["log"] if e["seat"] == seat
        ]
        # Trace surviving individuals across intervening turns by other pieces.
        # Two officers of the same rank do not inherit one another's route.
        self.trails = {}
        for _, side, a, b, other, result, *_ in view.get("journal", ())[-36:]:
            if other == seat and result != "失利":
                self.trails.pop(b, None)
            if side == seat:
                trace = self.trails.pop(a, ())
                if result in ("行军", "攻克"):
                    self.trails[b] = (*trace[-5:], a) if result == "行军" else ()
        self.counters = {}
        self.loops = set()
        self.withdrawals = set()
        self.scouts = {
            i for i, ranks in self.enemy.items() if ranks == ("工兵",) and i not in g.HQ
        }
        partner = next(side for side in self.friends if side != seat)
        self.pressure = {
            side: sum(p.startswith(partner) for p in board[k * 30 : k * 30 + 30])
            for k, side in enumerate(g.SEATS)
            if side not in self.friends
        }
        self.ally_gates = {
            i
            for hq in g.HQ
            if home(hq) == partner
            and board[hq].startswith(partner)
            and "旗" in possible(view, hq)
            for i in g.ROAD[hq]
            if i in self.enemy
        }
        self.intruders = set(self.danger.get(self.flag, ()))
        self.ally_intruders = {
            src
            for flag in g.HQ
            if board[flag]
            and board[flag][0] in self.friends
            and flag != self.flag
            and board[flag].endswith("旗")
            for src in self.danger.get(flag, ())
        }
        # A legal strike which necessarily leaves the intruder standing
        # cannot rescue a teammate, even when it is the only legal strike.
        self.ally_intercepts = {
            (src, dst)
            for src, paths in self.legal.items()
            for dst in paths
            if (dst in self.ally_gates or dst in self.ally_intruders)
            and any(g.duel(board[src][1:], r) >= 0 for r in self.enemy[dst])
        }
        self.gate = self.flag - 5
        self.raiders = self.uncovered_rail(board)
        self.direct_raiders = set(self.raiders).intersection(
            self.scouts if board[self.gate] else self.danger.get(self.gate, ())
        )
        self.watch = g.CAMPS.intersection(g.ROAD[self.gate])
        self.sentries = {i for i in self.watch if board[i].startswith(seat)}
        self.gates = {j for i in self.targets for j in g.ROAD[i]}
        self.routes = {}
        self.backup = {}
        self.unsupported = {}
        self.retake = set()
        for e in view["log"][:4]:
            if e["seat"] == seat:
                break
            if e["enemy"] and e["enemy"] in self.friends and e["outcome"] == "攻克":
                dst = e["path"][-1]
                if dst in self.gates and board[dst].startswith(e["seat"]):
                    self.retake.add(dst)
        self.guards = set()
        self.guard_risks = {}
        self.opens_rail = set()
        self.scores = {}
        for src, paths in self.legal.items():
            for dst in paths:
                score, note = self.evaluate(src, dst)
                self.scores[src, dst] = score
                self.notes[src, dst] = note
        self.reserves = {
            i: n
            for i, n in view.get("inactive", {}).items()
            if n >= 5 and i in self.legal
        }
        self.redeploy = {}
        for src, idle in self.reserves.items():
            self.develop(src, idle)
        # Two officers each have a safe move that frees the other. Distinguish
        # an actual mutual obstruction from two useful sentries on one rail.
        clears = {src: freed for (src, _), (_, _, freed) in self.redeploy.items()}
        self.blocked_pairs = [
            (a, b)
            for a, freed in clears.items()
            for b in freed
            if a < b and a in clears.get(b, ())
        ]

    def can_redeploy(self):
        return bool(self.redeploy) and not (
            self.raiders
            or self.intruders
            or self.ally_intruders
            or self.retake
            or any(dst in self.targets for _, dst in self.scores)
        )

    def uncovered_rail(self, board):
        """Reverse each route on the projected board. Ordinary pieces can also
        rush an open entrance. Only an engineer can turn or survive our mine.
        """
        gate = self.gate
        if board[gate] not in ("", self.seat + "地雷"):
            return ()
        shadow = board.copy()
        # Occupied camps cannot be entered, but a raider can leave one.
        direct = set()
        if not board[gate]:
            shadow[gate] = self.seat + "连长"
            direct.update(g.destinations(shadow, gate))
            direct.update(g.ROAD[gate])
        shadow[gate] = self.seat + "工兵"
        approaches = set(g.destinations(shadow, gate)).union(g.ROAD[gate])
        raiders = tuple(
            i
            for i in sorted(approaches)
            if i not in g.HQ
            and i in self.enemy
            and (i in direct or "工兵" in self.enemy[i])
            and self.enemy[i] != ("地雷",)
        )
        return tuple(i for i in raiders if not self.gate_replies(board, i))

    def gate_replies(self, board, src):
        # Leaving the approach square can itself open the counterattack.
        after = board.copy()
        after[self.gate], after[src] = board[src], ""
        return [
            piece[1:]
            for i, piece in enumerate(after)
            if piece.startswith(self.seat) and self.gate in g.destinations(after, i)
        ]

    def guard_failures(self, shadow):
        """Which visible possibilities survive the rush AND our best reply?

        A blocker can cut a straight line but not an engineer detour.
        """
        gate = self.gate
        risks = set()
        for src in self.direct_raiders:
            board = shadow.copy()
            replies = self.gate_replies(shadow, src)
            for engineer in (False, True):
                ranks = [
                    r
                    for r in self.enemy[src]
                    if (r == "工兵") == engineer and r != "地雷"
                ]
                if not ranks:
                    continue
                board[src] = shadow[src][0] + ranks[0]
                if gate not in g.destinations(board, src):
                    continue
                risks.update(
                    r
                    for r in ranks
                    if (not shadow[gate] or g.duel(r, shadow[gate][1:]) > 0)
                    and all(g.duel(reply, r) < 0 for reply in replies)
                )
        return risks

    def develop(self, src, idle):
        """Look for useful work, not a quota of officer moves. Keep sentries in place."""
        if (
            src in self.gates
            or src in g.ROAD[self.flag]
            or (src in self.sentries and len(self.sentries) == 1)
        ):
            return
        board = self.board.copy()
        rank = board[src][1:]
        board[src] = ""
        # Count real friendly rail paths crossing this square, not just the
        # number of nearby pieces. A new destination may obstruct them again.
        through = {}
        if g.RAIL[src]:
            for i, unit in enumerate(board):
                if not unit or unit[0] not in self.friends or not g.RAIL[i]:
                    continue
                if unit[0] != self.seat and "地雷" in possible(self.view, i):
                    continue
                old = (
                    self.legal[i] if i in self.legal else g.destinations(self.board, i)
                )
                for end, path in g.destinations(board, i).items():
                    if src in path[1:-1] and end not in old:
                        through.setdefault(i, []).append(path)
        options = []
        for dst in self.legal[src]:
            move = src, dst
            if (
                board[dst]
                or dst in g.HQ
                or self.counters[move]
                or move in self.loops
                or move in self.opens_rail
            ):
                continue
            board[dst] = self.board[src]
            onward = g.destinations(board, dst)
            board[dst] = ""
            fronts = [
                i
                for i in onward
                if i in self.enemy
                and i not in self.legal[src]
                and "地雷" not in self.enemy[i]
                and i not in g.HQ
            ]
            freed = [
                i for i, paths in through.items() if any(dst not in p for p in paths)
            ]
            gain = len(onward) - len(self.legal[src])
            if not fronts and not freed and gain < 3:
                continue
            # A quiet mobility gain can break a tie. Only pay a substantial
            # tempo for a new attack or for clearing a teammate's line.
            bonus = min(5, max(0, gain)) + min(10, idle - 5)
            if fronts:
                bonus += 6 if rank == "司令" else 4
            if freed:
                bonus += 6
            options.append((bonus, dst, len(onward), fronts, freed))
        if options:
            bonus, dst, reach, fronts, freed = max(options, key=lambda o: (o[0], o[2]))
            move = src, dst
            self.redeploy[move] = (reach, fronts, freed)
            self.scores[move] += bonus

    def replies(self, src, dst, vacated=None):
        """Reverse the attack after vacating src, including newly open rail lines."""
        if dst in g.CAMPS or dst in g.HQ:
            return ()
        candidates = set(g.ROAD[dst])
        for ray in g.RAYS[dst]:
            for i in ray:
                if self.board[i] and i != src and i != vacated:
                    candidates.add(i)
                    break
        if self.scouts and g.RAIL[dst]:
            shadow = self.board.copy()
            shadow[src], shadow[dst] = "", self.seat + "工兵"
            if vacated is not None:
                shadow[vacated] = ""
            candidates.update(self.scouts.intersection(g.destinations(shadow, dst)))
        return tuple(
            sorted(
                i
                for i in candidates
                if i in self.enemy
                and i != dst
                and i != src
                and i != vacated
                and i not in g.HQ
                and self.enemy[i] != ("地雷",)
            )
        )

    def approach(self, src, dst, rank):
        """Find an actual second move to a flag entrance on the projected board."""
        if not self.gates or src in self.gates or dst in self.gates:
            return 0
        if (
            rank != "工兵"
            and not g.RAIL[dst]
            and not self.gates.intersection(g.ROAD[dst])
        ):
            return 0
        shadow = self.board.copy()
        shadow[src], shadow[dst] = "", shadow[src]
        value = 0
        for gate in sorted(self.gates.intersection(g.destinations(shadow, dst))):
            ranks = self.enemy.get(gate, ())
            if ranks and not any(g.duel(rank, r) > 0 for r in ranks):
                continue
            if not ranks:
                weight = 30
            elif "地雷" in ranks:
                if rank == "工兵":
                    weight = 32
                elif (
                    rank in ("师长", "军长", "司令")
                    or ranks == ("地雷",)
                    and rank != "炸弹"
                ):
                    continue
                else:
                    weight = 14
            elif rank == "工兵":
                continue
            else:
                weight = 24
            if self.replies(dst, gate, src):
                weight *= 0.25
            elif not ranks or all(g.duel(rank, r) > 0 for r in ranks):
                weight += 35
            if weight > value:
                self.routes[src, dst] = gate
                value = weight
        return value

    def backup_at(self, src, dst, counters):
        """Can a second piece hit back if an enemy retakes this entrance?"""
        shadow = self.board.copy()
        shadow[src] = ""
        if len(counters) == 1:
            shadow[counters[0]] = ""
        shadow[dst] = self.board[counters[0]][0] + "?"
        return tuple(
            i
            for i, piece in enumerate(shadow)
            if piece.startswith(self.seat) and dst in g.destinations(shadow, i)
        )

    def bomb_replies(self, src, dst):
        """A recapture by a bomb leaves nothing for our support to take."""
        return tuple(i for i in self.counters[src, dst] if "炸弹" in self.enemy[i])

    def surviving_replies(self, src, dst):
        """Only a stronger mobile rank can remain on the square for a trade."""
        rank = self.board[src][1:]
        return tuple(
            i
            for i in self.counters[src, dst]
            if any(r in g.RANKS and g.duel(r, rank) > 0 for r in self.enemy[i])
        )

    def unsupported_replies(self, src, dst, counters):
        """Can a stronger survivor take this officer without an equal trade?

        A bomb or equal rank removes both pieces. For a surviving counter,
        vacate its origin before testing the line and strength of our support.
        """
        rank = self.board[src][1:]
        exposed = []
        for i in counters:
            stronger = [
                r for r in self.enemy[i] if r in g.RANKS and g.duel(r, rank) > 0
            ]
            if not stronger:
                continue
            backup = self.backup_at(src, dst, [i])
            if any(
                all(g.duel(self.board[j][1:], r) < 0 for j in backup) for r in stronger
            ):
                exposed.append(i)
        return exposed

    def evaluate(self, src, dst):
        rank = self.board[src][1:]
        target = self.board[dst]
        counters = self.counters[src, dst] = tuple(
            i
            for i in self.replies(src, dst)
            if can_displace(tuple(self.enemy[i]), rank)
        )
        repeated = not target and (
            dst in self.trails.get(src, ())
            or (dst, src) in self.recent[:2]
            or (src, dst) in self.recent
            or sum(dst == b for _, b in self.recent) >= 2
        )
        if repeated:
            self.loops.add((src, dst))
            if src in self.danger and not counters:
                self.withdrawals.add((src, dst))
        # Terminal objectives outweigh material. A bomb can also take a flag.
        if dst in self.confirmed:
            return 10000, "争夺军旗"
        if (
            target
            and self.enemy[dst]
            and all(g.duel(rank, x) < 0 for x in self.enemy[dst])
        ):
            return -1000, "交战必败"
        if dst in self.intruders:
            gain, success = combat(rank, self.enemy[dst])
            return 5000 + 1000 * success + gain, "回防军旗"
        if dst in self.ally_intruders:
            gain, success = combat(rank, self.enemy[dst])
            return 3000 + 1000 * success + gain, "救援队友"
        if dst in self.ally_gates:
            gain, success = combat(rank, self.enemy[dst])
            if success >= 0.6:
                return 120 + 60 * success + gain, "掩护队友本部"
        if dst in self.targets:
            return 2000 - VALUE[rank], "争夺军旗"
        if dst in g.HQ:
            return -500, "驻守本部"
        goal = min(
            self.targets,
            key=lambda i: (
                distance(dst, i)
                - 4 * (i in self.confirmed)
                - min(2, self.pressure[home(i)])
            ),
            default=self.flag,
        )
        dist = distance(dst, goal)
        advance = distance(src, goal) - dist
        score = min(5, advance) * 2.6 - 1.35 * dist
        note = (
            "逼近大本营"
            if advance > 0 and home(dst) not in self.friends
            else "调整阵位"
        )
        doorway = dst in self.gates
        if doorway:
            score += 60 if not counters else 33
            note = "威胁本部"
            # Only reward a genuine path through the gate. A trade by itself
            # does not let the attacking piece capture the flag next turn.
            if not counters and (
                not target or all(g.duel(rank, r) > 0 for r in self.enemy[dst])
            ):
                score += 120 if any(h in self.confirmed for h in g.ROAD[dst]) else 65
            if counters:
                backup = self.backup_at(src, dst, counters)
                if backup:
                    self.backup[src, dst] = backup
                    score += 15
        if target:
            candidates = self.enemy[dst]
            gain, success = combat(rank, candidates, doorway)
            score += gain * 3 + success * 16 + 4
            if self.enemy[dst] == ("工兵",) and success == 1 and rank != "炸弹":
                score += 18
            if doorway and (rank == "炸弹" or success < 0.35):
                score -= 26
            if rank != "炸弹" and success > 0.8 and not counters:
                score += 12
            note = "试探敌阵"
            if dst in self.retake and success >= 0.8 and rank != "炸弹":
                score += 35
                note = "接力抢回旗口"
            if "地雷" in candidates:
                if rank == "工兵":
                    # Keep scouts for a real breach. Blindly probing a guarded
                    # siding can strand the whole army behind intact mines.
                    score += 28 if doorway or len(candidates) == 1 else -28
                    if counters:
                        score -= 30
                    note = (
                        "工兵排雷" if len(candidates) == 1 else "工兵试疑雷，非雷必损"
                    )
                elif rank in ("旅长", "师长", "军长", "司令"):
                    score -= 55
                    note = "大子冒险探雷"
                elif doorway and rank != "炸弹":
                    score += 18
                elif rank == "炸弹" and doorway and (src, dst) in self.backup:
                    score += 30
            record = self.view.get("tracks", {}).get(dst, {})
            if (
                record.get("wins")
                and "地雷" in candidates
                and rank not in ("工兵", "炸弹")
            ):
                score -= 50
            if record.get("wins") and rank == "炸弹" and "地雷" not in candidates:
                score += 42
                note = "截击强子"
            if candidates and success == 0:
                score -= 100
            if success < 0.35 and rank not in ("排长", "连长"):
                score -= 16
            if distance(dst, self.flag) <= 3:
                score += success * 48
                note = "回防军旗"
            elif home(dst) in self.friends:
                score += 8 * success
            if rank == "炸弹" and "工兵" in candidates and not record and dist > 2:
                score -= 18
            if counters and rank != "炸弹":
                # Discount an exchange when the surviving attacker can be taken.
                score -= VALUE[rank] * success * (0.9 if len(counters) > 1 else 0.55)
                if (
                    rank in ("师长", "军长")
                    and any(g.duel(rank, r) > 0 for r in candidates)
                    and (exposed := self.unsupported_replies(src, dst, counters))
                ):
                    self.unsupported[src, dst] = exposed
                    if not doorway and home(dst) not in self.friends:
                        score -= VALUE[rank] * success
            if rank == "工兵" and "地雷" not in candidates and success < 0.5:
                score -= 24
                if self.field["工兵"] == 1:
                    score -= 70
        else:
            if (
                rank in ("军长", "师长")
                and counters
                and (exposed := self.unsupported_replies(src, dst, counters))
            ):
                self.unsupported[src, dst] = exposed
            if self.raiders or src in g.ROAD[self.gate] or g.RAIL[src]:
                shadow = self.board.copy()
                shadow[dst], shadow[src] = shadow[src], ""
                exposed = self.uncovered_rail(shadow)
                if self.raiders and not exposed:
                    self.guards.add((src, dst))
                    if self.direct_raiders:
                        risks = self.guard_failures(shadow)
                        self.guard_risks[src, dst] = risks
                        score += 130 - 5 * len(risks)
                    else:
                        score += 30
                elif not self.raiders and exposed:
                    self.opens_rail.add((src, dst))
                    score -= (
                        50
                        if set(exposed).intersection(self.danger.get(self.gate, ()))
                        else 18
                    )
            if dst in g.CAMPS:
                score += 6
                note = "进入行营"
                if (
                    home(dst) == self.seat
                    and src not in self.danger
                    and (src, dst) not in self.guards
                    and len(self.recent) >= 2
                    and all(
                        y in g.CAMPS and home(y) == self.seat
                        for _, y in self.recent[:2]
                    )
                ):
                    score -= 16
            if src in self.danger and not counters:
                score += min(12, VALUE[rank] * 0.55)
            if counters:
                score -= 5 + VALUE[rank] * 0.55
                if len(self.support[dst]) > 1:
                    score += 4
            if distance(src, self.flag) == 1 and any(
                distance(i, self.flag) < 5 for i in self.enemy
            ):
                score -= 45
            if (src, dst) not in self.guards:
                if repeated:
                    score -= 50
                score -= 15 * sum(dst == a for a, _ in self.recent)
            if rank == "工兵" and dist > 3 and counters:
                score -= 10
            if g.RAIL[dst] and not counters and not doorway:
                score += 4
            if home(dst) in self.pressure and not counters:
                score += min(6, self.pressure[home(dst)] * 3)
            if rank == "炸弹" and dist > 3:
                score -= 10
            # Bring officers out of camp and onto clear rails. Keep engineers
            # mobile until a rear approach is open or a mine is identified.
            if rank in ("师长", "军长", "司令") and not counters:
                score += 7 if g.RAIL[dst] else 3
            if rank == "工兵" and not counters and g.RAIL[dst]:
                score += 6
            if not counters and dst in g.CAMPS and home(dst) in self.pressure:
                score += 12
            if src in g.CAMPS and dst in g.CAMPS and not doorway and advance <= 0:
                score -= 6
        if (
            rank in ("军长", "司令")
            and self.bomb_replies(src, dst)
            and not doorway
            and (not target or "炸弹" in self.enemy[dst])
        ):
            # A genuine trade can be worth the sacrifice. Don't yield the
            # initiative just because a mystery reply could be a bomb.
            score -= 14 if rank == "军长" else 24
        if (
            not counters
            and not repeated
            and (not target or any(g.duel(rank, r) > 0 for r in self.enemy[dst]))
        ):
            score += self.approach(src, dst, rank)
        if not self.sentries and dst in self.watch:
            score += 18 if self.board[self.gate] else 28
        elif src in self.sentries and len(self.sentries) == 1 and dst != self.gate:
            score -= 20
        return score, note

    def best(self):
        return max(self.scores, key=self.scores.get)
