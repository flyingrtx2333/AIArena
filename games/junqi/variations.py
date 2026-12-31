"""Referee queries over a masked position, without any real hidden pieces.

Ranks are local domains, not samples or probabilities. They travel with each
survivor and narrow on movement and combat. Joint army counts are not searched.
"""

from collections import defaultdict, deque
from dataclasses import dataclass, field
from functools import cached_property

from aiarena.agents import Rejected
from games.junqi import engine as g
from games.junqi import facts
from games.junqi.effects import square
from games.junqi.tactics import possible

STILL = {"旗", "地雷"}
RESULTS = {1: "攻留守亡", -1: "攻亡守留", 0: "同灭"}


@dataclass(frozen=True)
class Piece:
    side: str
    ranks: tuple
    tag: str = ""

    @property
    def label(self):
        return (
            g.NAMES[self.side]
            + (self.ranks[0] if len(self.ranks) == 1 else "暗子")
            + self.tag
        )

    def condition(self, mobile):
        if mobile == self.ranks:
            return ""
        return "若为工兵" if mobile == ("工兵",) else "若能动"


def _combat(ranks, target):
    groups = defaultdict(set)
    for a in ranks:
        for b in target.ranks:
            result = g.duel(a, b)
            groups[result, b == "旗"].add(a if result > 0 else b)
    return groups


def _outcome(result, flag):
    return RESULTS[result] + ("且夺旗" if flag else "")


@dataclass(frozen=True)
class Variation:
    pieces: dict
    live: str
    active: str
    left: int
    quiet: int
    # Freeze visibility at the root. A singleton inferred rank or an assumed
    # future move must never turn an opponent's hidden flag into a public one.
    visible_flags: frozenset[int] = frozenset()

    # Only the root has a real play history. A trial never writes to it.
    previous: dict = field(default_factory=dict)

    @classmethod
    def start(cls, view):
        previous = {}
        for _, actor, src, dst, defender, outcome, *_ in view.get("journal", ()):
            if actor == view["active"]:
                previous.pop(src, None)
                if outcome in ("行军", "攻克"):
                    previous[dst] = src
            elif defender == view["active"] and outcome != "失利":
                previous.pop(dst, None)
        return cls(
            {
                i: Piece(p[0], possible(view, i), view.get("piece_tags", {}).get(i, ""))
                for i, p in enumerate(view["board"])
                if p
            },
            "".join(s for s in g.SEATS if view["players"][s]["alive"]),
            view["active"],
            view["max_turns"] - view["turn"],
            view["quiet"],
            frozenset(
                i for i in g.HQ
                if (piece := view["board"][i])[1:] == "旗"
                and (piece[0] == view["active"] or view["players"][piece[0]]["revealed"])
            ),
            previous,
        )

    def _routes(self, *, active):
        """Use both movement classes. A speculative engineer is never certain."""
        board = [""] * len(g.POINTS)
        for i, p in self.pieces.items():
            board[i] = p.side + "?"
        routes = {}
        for i, p in self.pieces.items():
            if (p.side == self.active) != active:
                continue
            for dst, route in self._paths(board, i, p).items():
                routes[i, dst] = route
        return routes

    @staticmethod
    def _paths(board, i, p):
        mobile = tuple(r for r in p.ranks if r not in STILL)
        if not mobile or i in g.HQ:
            return {}
        paths = {dst: (path, mobile) for dst, path in g.destinations(board, i).items()}
        if "工兵" in mobile:
            board[i] = p.side + "工兵"
            for dst, path in g.destinations(board, i).items():
                if dst not in paths or len(mobile) == 1:
                    paths[dst] = (path, ("工兵",))
            board[i] = p.side + "?"
        return paths

    @cached_property
    def active_routes(self):
        # A menu preview needs only the next army's replies. Compute other
        # armies lazily if the player actually queries the full variation.
        return self._routes(active=True)

    @cached_property
    def routes(self):
        return self.active_routes | self._routes(active=False)

    def _actor(self, src, dst):
        _, ranks = self.routes[src, dst]
        p = self.pieces[src]
        return p.label + p.condition(ranks)

    def line(self, src, dst):
        path, ranks = self.routes[src, dst]
        target = self.pieces.get(dst)
        result = ""
        if target:
            result = (
                target.label
                + " "
                + "/".join(_outcome(*k) for k in _combat(ranks, target))
            )
        return self._actor(src, dst) + "→".join(str(i + 1) for i in path) + result

    def _conditional(self, a, b):
        return self.routes[a, b][1] == ("工兵",) and self.pieces[a].ranks != ("工兵",)

    def exchanges(self, pairs):
        """Group equal conditions and results without dropping any endpoints."""
        groups = defaultdict(lambda: defaultdict(list))
        for a, b in sorted(pairs):
            target = self.pieces[b]
            outcomes = _combat(self.routes[a, b][1], target)
            conditional = self._conditional(a, b)
            actor = g.NAMES[self.pieces[a].side] if conditional else self._actor(a, b)
            result = "/".join(_outcome(*k) for k in outcomes)
            key = f"{actor}攻{target.label} {result}"
            groups[conditional, key][a + 1].append(b + 1)
        # Only combine sources with the EXACT same destinations. Combining
        # partially overlapping lists would invent attacks across a blockage.
        packed = {}
        speculative = {}
        for (conditional, condition), routes in groups.items():
            sources = defaultdict(list)
            for src, targets in routes.items():
                sources[tuple(targets)].append(src)
            bucket = speculative if conditional else packed
            bucket[condition] = [
                "、".join(map(str, starts)) + "→" + "、".join(map(str, ends))
                for ends, starts in sources.items()
            ]
        if speculative:
            packed["仅若为工兵"] = speculative
        return packed

    @cached_property
    def contacts(self):
        return {(a, b) for a, b in self.routes if b in self.pieces}

    def attacks(self, side, *, inferred_turns=True):
        """All attacks by one army, including lines unchanged by a trial move."""
        return self.exchanges(
            (a, b)
            for a, b in self.contacts
            if self.pieces[a].side == side
            and (inferred_turns or not self._conditional(a, b))
        )

    def choices(self, *, empty=True):
        """A legal-move union for constructing the next ply without guessing routes."""
        result = {"行动军": g.NAMES[self.active], "可攻": self.attacks(self.active)}
        if empty:
            vacant = defaultdict(list)
            for a, b in self.routes:
                if self.pieces[a].side == self.active and b not in self.pieces:
                    vacant[f"{self._actor(a, b)}{a + 1}"].append(b + 1)
            result["可走空格"] = dict(vacant)
        return result

    def route(self, source, target):
        """BFS over legal single moves. The target is a hypothetical vacancy."""
        src, dst = source - 1, target - 1
        info = {"起终": [facts.sector(src), facts.sector(dst)]}
        piece = self.pieces.get(src)
        ranks = piece.ranks if piece else ()
        # A masked or empty start never grants the engineer's turning ability.
        rank = ranks[0] if len(ranks) == 1 else "排长"
        board = ["A?" if i in self.pieces and i not in (src, dst) else ""
                 for i in range(len(g.POINTS))]
        seen = {src}
        queue = deque([[src]])
        while queue:
            path = queue.popleft()
            i = path[-1]
            if i == dst:
                return {**info, "步数": len(path) - 1, "路径": [j + 1 for j in path]}
            board[i] = "A" + rank
            for j in g.destinations(board, i):
                if j not in seen:
                    seen.add(j)
                    queue.append([*path, j])
            board[i] = ""
        return {**info, "步数": None, "路径": []}

    def inspect(self, square):
        i = square - 1
        p = self.pieces.get(i)
        empty = defaultdict(list)
        for a, b in self.routes:
            if a == i and b not in self.pieces:
                empty[self._actor(a, b)].append(b + 1)
            elif b == i and not p:
                empty[self._actor(a, b)].append(a + 1)
        contacts = sorted(pair for pair in self.contacts if i in pair)
        bends = [pair for pair in contacts if self._conditional(*pair)]
        return {
            "格": square,
            "方位": facts.sector(i),
            "占子": p.label if p else "空",
            "地形": "行营" if i in g.CAMPS else "本部" if i in g.HQ else "普通",
            "公路邻格": [j + 1 for j in g.ROAD[i]],
            "铁路邻格": [j + 1 for j in g.RAIL[i]],
            "候选": facts.symbols(p.ranks) if p else "",
            "从此可达空格" if p else "可来此的起格": dict(empty),
            "交战路径": [
                self.line(a, b) for a, b in contacts if not self._conditional(a, b)
            ],
            **(self.exchanges(bends) if bends else {}),
        }

    def _next(self, pieces, live, combat):
        quiet = 0 if combat else self.quiet + 1
        # An unobserved rank can still immobilise a seat. Only skip an army
        # when even the union of its possible moves is empty.
        for offset in range(1, 5):
            if len({g.team(s) for s in live}) == 1:
                return None, "、".join(g.NAMES[s] for s in live) + "所在联队胜"
            seat = g.SEATS[(g.SEATS.index(self.active) + offset) % 4]
            if seat not in live:
                continue
            nxt = Variation(pieces, live, seat, self.left - 1, quiet, self.visible_flags)
            if nxt.active_routes:
                if quiet >= 70 or self.left <= 1:
                    return None, "和棋"
                return nxt, "轮到" + g.NAMES[seat]
            pieces = {i: p for i, p in pieces.items() if p.side != seat}
            live = live.replace(seat, "")
        return None, "无棋可走"

    def step(self, src, dst):
        if (src, dst) not in self.routes or self.pieces[src].side != self.active:
            return
        _, ranks = self.routes[src, dst]
        defender = self.pieces.get(dst)
        groups = _combat(ranks, defender) if defender else {(1, False): ranks}
        for (result, flag), survivors in groups.items():
            pieces = self.pieces.copy()
            actor = pieces.pop(src)
            pieces.pop(dst, None)
            if result:
                owner = actor if result > 0 else defender
                pieces[dst] = Piece(
                    owner.side,
                    tuple(r for r in owner.ranks if r in survivors),
                    owner.tag,
                )
            live = self.live
            if flag:
                live = live.replace(defender.side, "")
                pieces = {i: p for i, p in pieces.items() if p.side != defender.side}
            nxt, status = self._next(pieces, live, bool(defender))
            event = {
                "走": self.line(src, dst).split(" ")[0],
                "结果": _outcome(result, flag) if defender else "行军",
                "后续": status,
            }
            if dst in pieces:
                event["落点存活候选"] = facts.symbols(pieces[dst].ranks)
            yield nxt, event

    def replies_at(self, src, dst):
        """Next player attacks on the surviving mover, under visible rank domains."""
        replies = set()
        if dst in g.CAMPS:
            return replies
        for nxt, _ in self.step(src, dst):
            if not nxt or dst not in nxt.pieces or nxt.pieces[dst].side != self.active:
                continue
            for (origin, target), (_, ranks) in nxt.active_routes.items():
                if target != dst:
                    continue
                if ranks != nxt.pieces[origin].ranks:
                    continue
                if any(outcome >= 0 for outcome, _ in _combat(ranks, nxt.pieces[dst])):
                    replies.add((g.NAMES[nxt.active], origin + 1))
        return replies

    @cached_property
    def risks(self):
        """Lines on which the defender could die, including mutual loss."""
        return {
            (a, b)
            for a, b in self.contacts
            if any(
                outcome >= 0
                for outcome, _ in _combat(self.routes[a, b][1], self.pieces[b])
            )
        }

    def _counters(self, sources, original, dst):
        """Classify threats to one survivor by timing, reach and combat outcome."""
        groups = defaultdict(list)
        for a in sorted(sources):
            ranks = self.routes[a, dst][1]
            outcomes = _combat(ranks, self.pieces[dst])
            losses = "/".join(
                text
                for result, text in ((1, "我单亡"), (0, "同灭"), (-1, "对方单亡"))
                if (result, False) in outcomes
            )
            timing = "先手" if self.pieces[a].side == self.active else "若盘面不变"
            reach = "能攻落点"
            if a in original:
                # A bend may have required an engineer before the move,
                # while the new route is open to every mobile rank.
                if set(ranks).issubset(original[a]):
                    reach = "仍能攻我"
                else:
                    reach += "（攻原地需工兵）"
            key = f"{self._actor(a, dst)}{timing}{reach}，交战{losses}"
            groups[key].append(a + 1)
        return {
            key: ["、".join(map(str, starts)) + f"→{dst + 1}"]
            for key, starts in groups.items()
        }

    def _ally_changes(self, nxt, result):
        """Track the same ally and enemy on both boards, including route conditions."""
        partner = next(s for s in g.team(self.active) if s != self.active)
        if partner not in nxt.live:
            return

        def lines(pos):
            return {pair: pos.routes[pair][1] for pair in pos.contacts if pos.pieces[pair[0]].side == partner}

        before, after = lines(self), lines(nxt)
        # A captured target disappearing isn't a blockage.
        lost = [k for k in before.keys() - after.keys() if self.pieces[k[1]] == nxt.pieces.get(k[1])]
        gained = after.keys() - before.keys()
        if lost:
            result["队友不再可攻"] = self.exchanges(lost)
        if gained:
            result["队友新增可攻"] = nxt.exchanges(gained)
        changed = [k for k in before.keys() & after.keys() if before[k] != after[k]]
        if changed:
            result["队友通行条件变化"] = {"原": self.exchanges(changed), "现": nxt.exchanges(changed)}

    @cached_property
    def flag_lines(self):
        """Visible captures, including unchanged lines beyond the next army."""
        if not self.visible_flags:
            return []
        start = self.live.index(self.active)
        order = self.live[start:] + self.live[:start]
        paths = sorted((a, b) for a, b in self.contacts if b in self.visible_flags)
        return [
            f"{g.NAMES[actor]}{a + 1}→{g.NAMES[self.pieces[b].side]}{b + 1}"
            for actor in order[:self.left]
            for a, b in paths
            if self.pieces[b].ranks == ("旗",) and self.pieces[a].side == actor
        ]

    def _flag_status(self, nxt, result):
        if self.flag_lines or nxt.flag_lines:
            result["走后仍可直接夺旗（按轮序，若局面不变）"] = nxt.flag_lines or "无"

    @cached_property
    def gate_guards(self):
        """Direct replies if an enemy occupied the front of a visible flag.

        Replace only the gate occupant. A friendly blocker at the gate cannot
        counter itself. Unknown defenders retain their movement conditions.
        """
        guards = {}
        for flag in sorted(self.visible_flags):
            if flag not in self.pieces or self.pieces[flag].ranks != ("旗",):
                continue
            side = self.pieces[flag].side
            gate = flag - 5
            board = [""] * len(g.POINTS)
            for i, p in self.pieces.items():
                board[i] = p.side + "?"
            board[gate] = next(s for s in g.SEATS if s not in g.team(side)) + "?"
            direct = defaultdict(list)
            for i, p in sorted(self.pieces.items()):
                if i == gate or p.side != side:
                    continue
                route = self._paths(board, i, p).get(gate)
                if route:
                    direct[p.label + p.condition(route[1])].append(str(i + 1))
            guards[gate + 1] = [key + "、".join(ids) for key, ids in direct.items()]
        return guards

    def _effects(self, nxt, src, dst, outcome):
        self._flag_status(nxt, outcome)
        self._ally_changes(nxt, outcome)
        changed = {
            str(gate): [before, nxt.gate_guards[gate]]
            for gate, before in self.gate_guards.items()
            if gate in nxt.gate_guards and before != nxt.gate_guards[gate]
        }
        if changed:
            outcome["旗前格若被敌占守军可回击（前后）"] = changed
        if dst not in nxt.pieces or nxt.pieces[dst].side != self.active:
            return
        before = sum(a == src for a, _ in self.active_routes)
        exits = sorted(b + 1 for a, b in nxt.routes if a == dst)
        outcome["可达格数"] = [before, len(exits)]
        if len(exits) <= 2:
            outcome["走后可达"] = exits
            if exits == [src + 1]:
                outcome["唯一出口"] = "原起点"

    def compare(self, number, src, dst):
        """One independent candidate. All branches start from the same view."""
        side = self.active
        friends = g.team(side)
        before = {(a, b) for a, b in self.risks if self.pieces[b].side in friends}
        original = {a: self.routes[a, b][1] for a, b in before if b == src}
        targets = {b for a, b in self.contacts if a == src}
        item = {
            "编号": number,
            "走": self.pieces[src].label + square(src) + "→" + square(dst),
            "分支": [],
        }
        if self.previous.get(src) == dst:
            item["同子返回上次起点"] = True
        if src in g.CAMPS:
            item["原地可能被吃或兑"] = "营内免攻"
        elif original:
            item["原地可能被吃或兑"] = self.exchanges((a, src) for a in original)
        for nxt, event in self.step(src, dst):
            outcome = {"结果": event["结果"], "后续": event["后续"]}
            item["分支"].append(outcome)
            if not nxt:
                continue
            self._effects(nxt, src, dst, outcome)
            after = {(a, b) for a, b in nxt.risks if nxt.pieces[b].side in friends}
            if dst in nxt.pieces and nxt.pieces[dst].side == side:
                counter = {a for a, b in after if b == dst}
                first = {a for a in counter if nxt.pieces[a].side == nxt.active}
                if first:
                    outcome["下家可吃或兑落子"] = nxt._counters(first, original, dst)
                if counter - first:
                    outcome["非下家对落子"] = nxt._counters(
                        counter - first, original, dst
                    )
                if dst in g.CAMPS:
                    outcome["落点"] = "营内免攻"
                attacks = {(a, b) for a, b in nxt.contacts if a == dst}
                gained = sorted(b + 1 for _, b in attacks if b not in targets)
                if attacks:
                    outcome["若局面不变该子再走可攻"] = nxt.exchanges(attacks)
                if gained:
                    outcome["比原地新增目标"] = gained
            # Show changes to stationary allied pieces. A piece lost in
            # combat must never be counted as one successfully protected.
            opened = {(a, b) for a, b in after - before if b != dst}
            removed = {
                (a, b) for a, b in before - after if b != src and b in nxt.pieces
            }
            if opened:
                outcome["我方其他子新增受攻"] = nxt.exchanges(opened)
            if removed:
                outcome["我方其他子解除受攻"] = self.exchanges(removed)
        branches = item["分支"]
        if len(branches) > 1:
            for field in ("我方其他子新增受攻", "我方其他子解除受攻"):
                if field in branches[0] and all(
                    r.get(field) == branches[0][field] for r in branches[1:]
                ):
                    item["各分支均有的" + field] = branches[0][field]
                    for r in branches:
                        del r[field]
        return item

    def simulate(self, move, src, dst):
        result = []
        for nxt, event in self.step(src, dst):
            if nxt:
                self._effects(nxt, src, dst, event)
                event["下家可攻含未变线路"] = nxt.attacks(nxt.active)
                event["其余军的落点交战线"] = nxt.exchanges(
                    (a, b)
                    for a, b in nxt.contacts
                    if dst in (a, b) and nxt.pieces[a].side != nxt.active
                )
                event["其余军的其他新增"] = nxt.exchanges(
                    pair
                    for pair in nxt.contacts - self.contacts
                    if dst not in pair and nxt.pieces[pair[0]].side != nxt.active
                )
                event["其他消失"] = self.exchanges(
                    pair
                    for pair in self.contacts - nxt.contacts
                    if dst not in pair and src not in pair
                )
            result.append(
                {k: v for k, v in event.items() if v or k in ("下家可攻含未变线路", "走后可达")}
            )
        item = {"编号": move, "分支": result}
        if self.previous.get(src) == dst:
            item["同子返回上次起点"] = True
        return item

    def analyze(self, moves, *, continuations=False, empty=True):
        branches = [(self, [])]
        for a, b in moves:
            expanded = []
            for pos, history in branches:
                if not pos:
                    expanded.append((None, history))
                    continue
                outcomes = list(pos.step(a - 1, b - 1))
                if not outcomes:
                    expanded.append(
                        (
                            None,
                            [
                                *history,
                                {"此分支不可走": [a, b], "轮到": g.NAMES[pos.active]},
                            ],
                        )
                    )
                expanded.extend((nxt, [*history, ev]) for nxt, ev in outcomes)
                if len(expanded) > 16:
                    raise Rejected("分支超过16，请缩短推演")
            branches = expanded
        if continuations:
            return [
                {
                    "推演": history,
                    **({"接下来": pos.choices(empty=empty)} if pos else {}),
                }
                for pos, history in branches
            ]
        return [history for _, history in branches]
