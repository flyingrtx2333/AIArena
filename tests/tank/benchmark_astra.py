"""Local 1v1 sparring, using the same QuickJS workers, observations and rules as cups.

Run from the repo root with .venv/bin/python -m tests.tank.benchmark_astra.
Pass --seeds 1974268 1231482 1572061 --top 3 for the separate map challenge.
Pass --practice to play the six drills in cups 7 and 8 from both seats.
Pass --strategy path/to/file.js to replay another version under identical rules.
Pass --barrage for constant speed 8 and 99 bounces, --highlights for verified dodges.
Only reads finished tournaments. Does not generate scripts or save results to the DB.
"""

import argparse
import json
import sqlite3
import zlib
from collections import Counter
from concurrent.futures import FIRST_COMPLETED, wait
from contextlib import closing
from pathlib import Path

from games.tank import cup_drills, cup_pool, cup_practice, cup_rules, cups, ricochet

STRATEGY = Path(ricochet.__file__).parent / "bots" / "astra.js"
DENSE_SHELLS = 12


def fixtures(db, cid, seeds=(), top=None):
    entrants = {i: (model, source) for i, model, source in db.execute("""
        SELECT p.player,p.model,c.program FROM cup_players p
        JOIN tank_cups t ON t.id=p.cup JOIN calls c ON c.seq=p.receipt
        WHERE p.cup=? AND p.phase='ready' AND t.status='finished' ORDER BY p.player
    """, (cid,))}
    if not entrants or not all(source for _, source in entrants.values()):
        raise ValueError(f"Cup {cid} is unfinished or missing official strategies")
    games = [dict(A=a, B=b, turn=turn, winner=w, result=r, fault=f, stats=json.loads(stats))
             for a, b, turn, w, r, f, stats in db.execute(
                 "SELECT a,b,turn,winner,result,fault,stats FROM cup_games WHERE cup=?", (cid,))]
    ranks = cup_rules.standings(max(entrants) + 1, games, entrants)
    boards = dict(db.execute("SELECT seed,opening FROM cup_maps WHERE cup=? ORDER BY seed", (cid,)))
    if seeds:
        initial = json.loads(zlib.decompress(next(iter(boards.values()))))
        rules = {key: initial[key] for key in ricochet.NEW_RULES}
        boards = {s: cups._pack({**ricochet.create(s, "AB", initial["max_turns"]), **rules}) for s in seeds}
    for seed, frame in boards.items():
        for row in ranks[:top]:
            player = row["id"]
            model, code = entrants[player]
            for side in "AB":
                info = dict(cup=cid, rank=row["rank"], player=player, model=model, seed=seed, seat=side)
                yield info, frame, code


def drills(db, cid):
    row = db.execute("""
        SELECT openings FROM cup_preparation p JOIN tank_cups t ON t.id=p.cup
        WHERE p.cup=? AND t.status='finished'
    """, (cid,)).fetchone()
    if row is None:
        raise ValueError(f"Cup {cid} has no finished practice schedule")
    for opening, assigned, style in cup_practice.schedule(row[0]):
        if opening.get("partnerVersion") not in (2, 3) or not style:
            raise ValueError(f"Cup {cid} predates the current drills")
        for seat in "AB":
            info = dict(cup=cid, model=style, drill=opening["drill"], seed=opening["seed"],
                        seat=seat, swapped=seat != assigned)
            yield info, cups._pack(opening), cup_drills.partner(opening, style)


class Highlights:
    """Keep the actual shot orders. Test a stationary car in a separate physics step."""

    def __init__(self, seat):
        self.seat = seat
        self.peak = self.chain = self.streak = self.dense_turns = 0
        self.bank_loss = False
        self.evades = []
        self.launched = {}
        self.finish = None

    def record(self, before, actions, after):
        seat, turn = self.seat, after["turn"]
        count = len(after["motion"][0][2])
        self.peak = max(self.peak, count)
        self.dense_turns += count >= DENSE_SHELLS
        for serial in range(before["serial"] + 1, after["serial"] + 1):
            self.launched[serial] = turn
        for hit in after["events"]:
            if hit["seat"] == seat and hit["bounces"] and after["winner"]:
                self.bank_loss = True
            if hit["owner"] == seat and hit["seat"] != seat:
                self.finish = dict(fired=self.launched.get(hit["shell_id"], 0), turn=turn, **hit)

        me = after["tanks"][seat]
        if me["alive"] and (me["vx"] or me["vy"]):
            hold = dict(actions[seat], move=None)
            _, hits = ricochet.step(before, {**actions, seat: hold})
            for hit in hits:
                if hit["owner"] == seat or hit["seat"] != seat:
                    continue
                if after["events"] and hit["tick"] >= after["motion"][-1][0]:
                    continue  # Never credit a dodge after or tied with the actual finish.
                self.evades.append(dict(turn=turn, shells=count, **hit))
                break
        evaded = bool(self.evades) and self.evades[-1]["turn"] == turn
        self.streak = self.streak + 1 if evaded else 0
        self.chain = max(self.chain, self.streak)

    def summary(self, won):
        # A counter must be launched after the escape. A lucky old shell,
        # an opponent's own goal or a fault does not qualify.
        dodges = {e["turn"] for e in self.evades}
        replies = set()
        if won and self.finish:
            replies = {t for t in dodges if 1 <= self.finish["fired"] - t <= 2
                       and self.finish["turn"] - t <= 3}
        return dict(peak=self.peak, dense_turns=self.dense_turns, chain=self.chain, evades=self.evades,
                    finish=self.finish, counter=bool(replies), bank_loss=self.bank_loss,
                    dense_counter=any(e["turn"] in replies and e["shells"] >= DENSE_SHELLS for e in self.evades),
                    consecutive_counter=any(t - 1 in dodges for t in replies))


def duel(job, source, highlights=False):
    info, frame, opponent = job
    seat = info["seat"]
    other = "B" if seat == "A" else "A"
    scripts = {seat: source, other: opponent}
    stats = "{}"
    observer = Highlights(seat) if highlights else None
    while True:
        frame, turn, winner, result, fault, stats = cups._turn(frame, scripts, stats, observation=observer)
        if result or fault:
            own = json.loads(stats).get(seat, {})
            extra = observer.summary(not fault and winner == seat) if observer else {}
            return dict(**info, turns=turn, fault=fault, kill=bool(own.get("kill")),
                        self_hit=bool(own.get("self")), winner=winner, **extra)


def run(jobs, source, workers, highlights=False):
    with cup_pool.open_pool(workers) as free:
        active = {}
        while jobs or active:
            while free and jobs:
                lane = free.pop()
                active[lane.executor.submit(duel, jobs.pop(), source, highlights)] = lane
            for future in wait(active, return_when=FIRST_COMPLETED).done:
                free.append(active.pop(future))
                yield future.result()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, default=Path("runs/tank.db"))
    parser.add_argument("--strategy", type=Path, default=STRATEGY)
    parser.add_argument("--cups", type=int, nargs="+")
    parser.add_argument("--practice", action="store_true", help="face the built-in drill partners")
    parser.add_argument("--barrage", action="store_true", help="force shell speed 8 and 99 bounces")
    parser.add_argument("--highlights", action="store_true", help="measure dodges and counter-kills")
    parser.add_argument("--seeds", type=int, nargs="+", help="replace the original boards, keeping cup rules")
    parser.add_argument("--top", type=int, help="only play the top N official finishers per cup")
    parser.add_argument("--workers", type=int, choices=range(1, 5), default=4)
    parser.add_argument("--jsonl", action="store_true", help="print one line of metadata for each duel")
    args = parser.parse_args()
    if args.top is not None and args.top < 1:
        parser.error("--top must be positive")
    if args.practice and (args.seeds or args.top):
        parser.error("--practice uses the stored partners and maps")
    ids = dict.fromkeys(args.cups or ([7, 8] if args.practice else [1, 2, 3, 4, 6, 7, 8]))
    with closing(sqlite3.connect(args.db.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        jobs = []
        for cid in ids:
            jobs.extend(drills(db, cid) if args.practice else fixtures(db, cid, args.seeds, args.top))
    if args.barrage:
        for i, (info, frame, code) in enumerate(jobs):
            state = json.loads(zlib.decompress(frame))
            state.update(shell_speed=8.0, speed_cap=8.0, max_bounces=99)
            jobs[i] = dict(info, barrage=True), cups._pack(state), code
    totals, clips = Counter(), Counter()
    for row in run(jobs, args.strategy.read_text(encoding="utf-8"), args.workers, args.highlights):
        if args.jsonl:
            print(json.dumps(row), flush=True)
        if row["fault"]:
            key = "own_fault" if row["seat"] in row["fault"] else "opponent_fault"
        else:
            key = "draw" if not row["winner"] else "win" if row["winner"] == row["seat"] else "loss"
            if args.highlights:
                clips["peak"] = max(clips["peak"], row["peak"])
                clips["dense_turns"] += row["dense_turns"]
                clips["dodges"] += len(row["evades"])
                clips["bank_dodges"] += sum(e["bounces"] > 0 for e in row["evades"])
                clips["bank_losses"] += row["bank_loss"]
                clips["consecutive_games"] += row["chain"] >= 2
                clips["counter_kills"] += row["counter"]
                clips["dense_counters"] += row["dense_counter"]
                clips["consecutive_counters"] += row["consecutive_counter"]
        totals[key] += 1
    print(json.dumps(dict(total=totals.total(), **totals, **clips)))


if __name__ == "__main__":
    main()
