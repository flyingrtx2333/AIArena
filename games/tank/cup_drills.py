"""Local practice opponents and observations. Never invoked during ranked play."""

import math
from collections import deque

from games.tank import physics, ricochet

# Pair each map with a single style, then swap seats. Keep the original
# sparring script for old events and as the aggressive baseline.
STYLES = (("强攻", 932142), ("防守", 636631), ("反弹", 468516))
PARTNERS = {
    "强攻": """
function decide(g) {
    const m = g.best(g.moves, p => (p.oldHit ? -1000 : 0) + Math.min(p.gap,1)
        + Math.min(p.nextGap,1) + p.travel - g.pathDistance(p,g.enemy));
    const s = g.best(g.shots.filter(s => !g.selfHit(m.move,s.aim)), s =>
        Math.max(s.hit ? 400-s.hit : -s.miss, s.leadHit ? 400-s.leadHit : -s.leadMiss));
    return {move:m.move, aim:s ? s.aim : g.bearing, fire:!!s};
}
""",
    "防守": """
function decide(g) {
    const m = g.best(g.moves, p => (p.oldHit ? -1000 : 0) + 3*Math.min(p.gap,1)
        + 2*Math.min(p.nextGap,1.5) - Math.abs(p.dist-5) + .5*p.travel
        + (g.lineOfSight(p,g.enemy) ? 0 : 1.5));
    const s = g.best(g.shots.filter(s => (s.hit || s.leadHit) && !g.selfHit(m.move,s.aim)),
        s => Math.max(s.hit ? 400-s.hit-20*s.bounces : 0,
                      s.leadHit ? 420-s.leadHit-20*s.leadBounces : 0));
    return {move:m.move, aim:s ? s.aim : g.bearing, fire:!!s};
}
""",
    "反弹": """
function decide(g) {
    const m = g.best(g.moves, p => (p.oldHit ? -1000 : 0) + Math.min(p.gap,1)
        + Math.min(p.nextGap,1) + p.travel - Math.abs(p.dist-4)
        + (g.lineOfSight(p,g.enemy) ? 0 : .8));
    function score(t,b,miss) {
        if (!t) return -miss;
        return 500-t + (b>0 ? 220-30*b : 0);
    }
    const s = g.best(g.shots.filter(s => !g.selfHit(m.move,s.aim)), s =>
        Math.max(score(s.hit,s.bounces,s.miss), score(s.leadHit,s.leadBounces,s.leadMiss)));
    return {move:m.move, aim:s ? s.aim : g.bearing, fire:!!s};
}
""",
}


def _distance(a, b):
    return math.hypot(a["x"] - b["x"], a["y"] - b["y"])


def _evaded(before, actions, seat):
    # Change only this car's movement. The shot orders, interception and
    # early end of the duel still follow the normal simultaneous resolution.
    if not before["shells"]:
        return False
    hold = dict(actions[seat], move=None)
    _, hits = ricochet.step(before, {**actions, seat: hold})
    return any(h["seat"] == seat and h["shell_id"] <= before["serial"] for h in hits)


def _blocked(before, move, start, end, ticks):
    # Don't count a short final turn or stopping against another tank as a wall.
    expected = physics.MOVE_DIST * ticks / physics.STEPS
    if move is None or _distance(start, end) >= expected - 1e-8:
        return False
    point = start["x"], start["y"]
    wall = physics.arena_obstacles(before).tank_blocked
    path = physics.path(point, move, wall, (), steps=ticks)
    return math.dist(point, path[-1]) < expected - 1e-8


class Observation:
    def __init__(self, seat, style, seed):
        self.seat = seat
        self.other = "B" if seat == "A" else "A"
        self.style = style
        self.seed = seed
        self.closest = math.inf
        self.quiet = self.longest = self.approach = self.walls = self.evaded = 0
        self.last = deque(maxlen=4 if style else 3)
        self.fired = {}

    def record(self, before, actions, after):
        seat = self.seat
        start = before["tanks"][seat]
        target = before["tanks"][self.other]
        me, enemy = after["tanks"][seat], after["tanks"][self.other]
        turn = after["turn"]
        self.closest = min(self.closest, _distance(me, enemy))
        serial = before["serial"]
        for tank in after["tanks"].values():
            if tank["fired"]:
                serial += 1
                self.fired[serial] = (turn, tank["angle"])
        if not self.style:
            self.last.append(f'第{turn}回合 ({start["x"]:.2f},{start["y"]:.2f}) {me["plan"]}')
            return
        move = actions[seat]["move"]
        self.quiet = 0 if me["fired"] else self.quiet + 1
        self.longest = max(self.longest, self.quiet)
        # Use the opponent's starting point so its rush cannot earn us credit.
        self.approach += _distance(start, target) - _distance(me, target) > .08
        blocked = _blocked(before, move, start, me, after["motion"][-1][0])
        self.walls += blocked
        evaded = me["alive"] and move is not None and _distance(start, me) > 0 and _evaded(before, actions, seat)
        self.evaded += evaded
        flags = ("受墙阻" if blocked else "") + ("避旧弹" if evaded else "")
        miss = me.get("near_miss")
        if miss:
            flags += f'擦过{"己" if miss["owner"] == seat else "敌"}弹#{miss["shell_id"]}'
        action = f'移{move}°' if move is not None else "原地"
        shot = f'发{me["angle"]}°' if me["fired"] else "停火"
        self.last.append(f'{turn}({start["x"]:.2f},{start["y"]:.2f}){action}{shot}{flags}')

    def finish(self, turns, winner, fault, events, stats):
        seat = self.seat
        shots = stats.get(seat, {}).get("shots", 0)
        moved = stats.get("activity", {}).get(seat, {}).get("moved", 0)
        outcome = "胜" if winner == seat else "负" if winner else "平"
        details = []
        self_hit = ""
        if fault:
            outcome = "执行失败"
            details.append(f"第{turns+1}回合未能提交有效动作")
        for hit in events:
            born, aim = self.fired[hit["shell_id"]]
            own = hit["owner"] == hit["seat"]
            if hit["seat"] == seat:
                cause = ("新弹自伤" if born == turns else "旧弹自伤") if own else "被对手击毁"
                if own:
                    self_hit = cause
                outcome = cause if winner else "平局"
            else:
                cause = "对手自伤" if own else "击毁对手"
            origin = f'#{hit["shell_id"]}第{born}回合发{aim}°，' if self.style else ""
            details.append(f'第{hit["tick"]}步{cause}，{origin}反弹{hit["bounces"]}次')
        gap = f"最近回合末车距{self.closest:.2f}" if turns else ""
        if not self.style:
            header = f'{seat}位 {outcome}，{turns}回合，开火{shots}次，移动超过0.08的回合{moved}，{gap}'
            return dict(seat=seat, outcome=outcome, turns=turns, shots=shots,
                        report="；".join([header.rstrip("，"), *details, *self.last]))
        header = (f'{self.style} · 图#{self.seed} {seat}位 {outcome}，{turns}回合，开火{shots}次，'
                  f'最长停火{self.longest}回合，移动{moved}，主动接近{self.approach}，'
                  f'受墙阻{self.walls}，避旧弹{self.evaded}，{gap}')
        report = "；".join([header.rstrip("，"), *details, *self.last])
        return dict(seat=seat, style=self.style, seed=self.seed, outcome=outcome, turns=turns,
                    shots=shots, report=report, moved=moved, approach=self.approach, walls=self.walls,
                    evaded=self.evaded, longest=self.longest,
                    kill=bool(stats.get(seat, {}).get("kill")),
                    suicide=bool(stats.get(self.other, {}).get("self")),
                    selfHit=self_hit)


def feedback(reports):
    if "style" not in reports[0]:
        intro = "赛前试跑结果。两张练习图，对手是同一个本地陪练。"
    else:
        def total(key):
            return sum(r[key] for r in reports)

        def rate(key):
            return f'{total(key)/turns:.0%}' if turns else "无有效回合"

        turns = total("turns")
        wins = sum(r["outcome"] == "胜" for r in reports)
        draws = sum(r["outcome"] in ("平", "平局") for r in reports)
        failures = sum(r["outcome"] == "执行失败" for r in reports)
        losses = len(reports) - wins - draws - failures
        new_hits = sum(r["selfHit"] == "新弹自伤" for r in reports)
        old_hits = sum(r["selfHit"] == "旧弹自伤" for r in reports)
        intro = (f'赛前试跑结果。三种本地陪练，各一张图交换出生位。{len(reports)}局'
                 f'{wins}胜{draws}平{losses}负，执行失败{failures}。主动击杀{total("kill")}，'
                 f'对手自伤{total("suicide")}，新弹自伤{new_hits}，旧弹自伤{old_hits}。共{turns}回合，'
                 f'开火率{rate("shots")}，有效移动率{rate("moved")}，主动接近率{rate("approach")}。\n'
                 '移动指位移>0.08，主动接近指相对敌方起点缩短>0.08。受墙阻按实际步数和指令忽略他车估计，'
                 '避旧弹指移动存活且换成原地会中在途弹，均按回合计。末段记录为回合号、起点、动作和事件。')
    return intro + "每局独立，步数从每回合起点算。\n" + "\n".join(r["report"] for r in reports)
