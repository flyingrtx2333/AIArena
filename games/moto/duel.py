"""Short-lived human races. Only completed, stored programs enter the sandbox."""
import json
import math
import secrets
import threading
import time
from contextlib import ExitStack
from copy import deepcopy

from aiarena.matches.strategy_sandbox import BadStrategy, DuelSeat
from aiarena.models.model_names import model_id, route_key
from games.moto import engine, handling, policies, rig, series


def best_programs(db):
    # Fetch scores only, not hundreds of frames or the private strategy text.
    rows = db.execute("""
            SELECT m.id, json_extract(m.config,'$.models'), json_extract(f.state,'$.scores'),
                   s.seat
            FROM matches m JOIN frames f ON f.match_id=m.id AND f.turn=m.latest
            JOIN moto_scripts s ON s.match_id=m.id
            WHERE m.latest>0 AND m.latest=json_extract(m.config,'$.max_turns')
              AND m.result NOT IN ('','null') AND NOT coalesce(json_extract(m.config,'$.demo'),0)
              AND length(trim(s.code))>0
        """).fetchall()
    best = {}
    for mid, models, scores, author in rows:
        models = json.loads(models)
        model = route_key(models.get(author, "local"))
        if model == "local" or not scores:
            continue
        seats = {k for k, v in models.items() if route_key(v) == model}
        runs = [r for stage in json.loads(scores) for r in stage if r["seat"] in seats]
        if not runs or any(r.get("fault") for r in runs):
            continue
        points = sum(r["points"] - r.get("bonus", 0) for r in runs)
        wins = sum(r["place"] == 1 and bool(r["time"]) for r in runs)
        finished = sum(bool(r["time"]) for r in runs)
        n = len(runs)
        rank = (points / n, wins / n, finished / n, n, mid)
        if model not in best or rank > best[model][0]:
            best[model] = rank, dict(model=model, source=mid, author=author, average=round(points / n, 2),
                                     wins=wins, runs=n, finished=finished)
    return [item for _, item in sorted(best.values(), key=lambda pair: pair[0], reverse=True)]


def opponent_id(row):
    # Source and author distinguish two saved programs with the same visible model.
    return f"cast-{row['source']}-{row['author']}|{model_id(row['model'])}"


class Duel:
    def __init__(self, code, seed, world, *, substeps=False):
        self.code = code
        self.substeps = bool(substeps)
        self.dt = handling.STEP if self.substeps else engine.DT
        self.steer = 0.0
        self.kick = 0
        self.brake = self.boost = self.guard = self.assist = False
        self.worker = DuelSeat()
        self.resources = ExitStack()
        self.resources.callback(self.worker.close)
        self.solver = self.resources.enter_context(rig.Solver(soft=True))
        self.last = time.monotonic()
        self.tick = 0
        rules = series.options(dict(mode="race", world=world), dict.fromkeys("AB"))
        state = engine.initial(seed, ["A", "B"], 1, rules=rules)
        self.steps = engine.stage_steps(
            state, self.decide, self.solver,
            substeps=self.substeps, on_substep=self.update_human if self.substeps else None,
        )
        track, self.bikes, samples, self.events = next(self.steps)
        self.track = track
        self.cars = deepcopy(track["traffic"])
        self.opening = dict(live=True, course=deepcopy(track), seats=state["seats"], series=rules,
                            dt=self.dt, samples=deepcopy(samples), ragdoll=True, handling=1,
                            scores=[[dict(seat=k, time=None) for k in state["seats"]]])

    def close(self):
        self.steps.close()
        self.resources.close()

    def _bend_gas(self, bike, track, grip):
        if self.brake:
            return -1.0
        if not self.assist or self.boost:
            return 1.0
        for bend in track["bends"]:
            if bend["end"] <= bike.s:
                continue
            delta = bend["start"] - bike.s
            if delta >= 65:
                break
            u = max(0.0, (bike.s - bend["start"]) / (bend["end"] - bend["start"]))
            target = bend["safe"] * grip + 12.0 * (1.0 - math.sin(math.pi * u)) + max(0.0, delta * 0.14)
            if bike.v > target:
                return engine.clamp((target - bike.v) * 0.35 + 0.45, -0.85, 1.0)
            break
        return 1.0

    def update_human(self, track, bikes, moving, road, tick, step):
        c = moving.get("A")
        if not c:
            return
        b = c.bike
        c.steer = self.steer
        c.target = engine.clamp(b.x + 2.5 * self.steer, -6, 6)
        gas = self._bend_gas(b, track, c.grip)
        _, torque, _, _ = series.BIKES[b.spec]
        boost = bool(self.boost and not self.brake and not (b.flags & engine.BLOCK) and not b.kick and b.nitro >= 4)
        if boost:
            b.flags |= engine.BOOST
        else:
            b.flags &= ~engine.BOOST
        accel = gas * (torque if gas >= 0 else 23 * c.grip) - 10 * (b.v / 60) ** 2
        draft = bool(b.flags & engine.DRAFT)
        other = bikes.get("B")
        gap = other.s - b.s if other and not other.fall and other.s > b.s and abs(other.x - b.x) < .78 else math.inf
        clearance = engine.clamp((gap - 2.25) / 1.5, 0., 1.)
        tow = draft * clearance * min(7., 6. * (b.v / 60) ** 2)
        if not boost and gap < 2.25:
            accel -= min(3., 10 * (2.25 - gap))
        accel += 11 * boost + tow - 5 * bool(b.flags & engine.BLOCK) - 2.2 * abs(b.vx * engine.DT)
        c.accel = accel

    def decide(self, seat, view):
        if seat == "B":
            return policies.execute(self.worker, self.code, view)
        me = view["me"]
        grip = view.get("road", {}).get("grip", 1.0) * (1 - .00065 * (100 - me["hp"]))
        gas = self._bend_gas(self.bikes["A"], self.track, grip)
        target = me["x"] + 2.5 * self.steer
        return dict(x=engine.clamp(target, -6, 6), steer=self.steer, gas=gas,
                    kick=self.kick, guard=self.guard, boost=self.boost and not self.brake)

    def step(self, body):
        if type(body.get("tick")) is not int or body["tick"] != self.tick:
            raise ValueError("对战进度已变化，请重试")
        steer = body.get("steer")
        kick = body.get("kick")
        assist = body.get("assist", False)
        if (type(steer) not in (int, float) or not math.isfinite(steer) or abs(steer) > 1
                or type(kick) is not int or abs(kick) > 1
                or type(assist) is not bool
                or any(type(body.get(k)) is not bool for k in ("brake", "boost", "guard"))):
            raise ValueError("无效的驾驶指令")
        self.steer, self.kick, self.assist = float(steer), kick, assist
        self.brake, self.boost, self.guard = body["brake"], body["boost"], body["guard"]
        start, contact = len(self.events), len(self.track["contacts"])
        # A secondary strike may replace an earlier fall's rig trajectory.
        falls = [(i, e["frames"]) for i, e in enumerate(self.events) if e["kind"] == "fall"]
        _, bikes, samples, events = next(self.steps)
        self.tick += 1
        self.last = time.monotonic()
        if bikes["B"].fault:
            raise ValueError("该历史策略运行失败，本局已停止，未重新生成策略")
        cars = {}
        for i, car in enumerate(self.track["traffic"]):
            if self.cars[i] != car:
                cars[i] = self.cars[i] = deepcopy(car)
        changes = {i: events[i] for i, old in falls if old is not events[i]["frames"]}
        changes.update(enumerate(events[start:], start))
        # Soft-body patches are private solver inputs. Replay uses contact damage.
        updates = {i: {k: v for k, v in e.items() if k != "impacts"} for i, e in changes.items()}
        times = {k: b.finish for k, b in bikes.items() if b.finish is not None}
        done = bool(times) or self.tick * self.dt >= self.track["timeLimit"]
        return dict(tick=self.tick, sample=samples[-1], cars=cars, events=deepcopy(updates),
                    contacts=self.track["contacts"][contact:], done=done, times=times,
                    cooldown=round(bikes["A"].cooldown * engine.DT, 1))


def local_race(opponents, seed, world):
    """Run 1-7 archived AIs once so the browser can simulate locally at 120 Hz."""
    seats = list(engine.SEATS[:1 + len(opponents)])
    ai_seats = seats[1:]
    rules = series.options(dict(mode="race", world=world), dict.fromkeys(seats))
    state = engine.initial(seed, seats, 1, rules=rules, ragdoll=False, soft=False)
    opening_course = deepcopy(state["course"])
    workers = {}
    code_by_seat = {}
    for seat, (model, code) in zip(ai_seats, opponents):
        code_by_seat[seat] = code
        workers[seat] = DuelSeat()
    steps = None
    try:
        def decide(seat, view):
            if seat in workers:
                return policies.execute(workers[seat], code_by_seat[seat], view)
            # Keep seat A out of the racing line on the left shoulder so AIs run cleanly.
            return dict(x=-6.0, gas=-1, kick=0, guard=False, boost=False)

        steps = engine.stage_steps(state, decide, None)
        track, bikes, samples, _ = next(steps)
        opening_course = deepcopy(track)
        for track, bikes, samples, _ in steps:
            if any(bikes[s].fault for s in ai_seats):
                raise ValueError("所选历史策略运行失败，本局已停止，未重新生成策略")
            if all(bikes[s].finish is not None for s in ai_seats):
                break
        ais = []
        for idx, _ in enumerate(ai_seats, start=1):
            ais.append([
                [
                    round(row[idx][0], 3),
                    round(row[idx][1], 3),
                    round(row[idx][2], 2),
                    row[idx][5],
                    row[idx][6],
                    round(row[idx][10] if len(row[idx]) > 10 else row[idx][7], 2),
                ]
                for row in samples
            ])
        opening_course["contacts"] = []
        finishes = {s: bikes[s].finish for s in ai_seats}
        return dict(
            live=True,
            course=opening_course,
            seats=seats,
            series=rules,
            dt=engine.DT,
            ai=ais[0],
            ais=ais,
            finish=finishes[ai_seats[0]],
            finishes=finishes,
            samples=[samples[0]],
            ragdoll=False,
            handling=1,
            scores=[[dict(seat=s, time=None) for s in seats]],
        )
    finally:
        if steps is not None:
            steps.close()
        for worker in workers.values():
            worker.close()


def save_local_replay(manager, body, player="玩家", *, public=False):
    """Persist a finished local human-vs-AI race (1-7 opponents) as an archive-only replay."""
    seed, world = body.get("seed"), body.get("world")
    raw_models = body.get("opponents")
    if raw_models is None and isinstance(body.get("model"), str):
        raw_models = [body["model"]]
    raw_samples = body.get("samples")
    times = body.get("times")
    if (
        type(seed) is not int or not 0 <= seed < 2**31
        or world not in series.WORLDS
        or not isinstance(raw_models, list) or not 1 <= len(raw_models) <= 7
        or any(not isinstance(m, str) or "|" not in m for m in raw_models)
        or not isinstance(raw_samples, list) or not 2 <= len(raw_samples) <= 700
        or not isinstance(times, dict)
    ):
        raise ValueError("无效的对局回放数据")
    seats = list(engine.SEATS[:1 + len(raw_models)])
    clean_samples = []
    for frame_row in raw_samples:
        if not isinstance(frame_row, list) or len(frame_row) != len(seats):
            raise ValueError("无效的采样帧")
        row_bikes = []
        for bike_row in frame_row:
            if not isinstance(bike_row, list) or len(bike_row) != 8:
                raise ValueError("无效的车辆采样")
            vals = []
            for idx, v in enumerate(bike_row):
                if type(v) not in (int, float) or not math.isfinite(v):
                    raise ValueError("无效的采样数值")
                vals.append(int(v) if idx in (3, 5, 6) else round(float(v), 3))
            row_bikes.append(vals)
        clean_samples.append(row_bikes)

    def valid_time(key):
        v = times.get(key)
        if v is None:
            return None
        if type(v) not in (int, float) or not math.isfinite(v) or not 0 < v <= 360:
            raise ValueError("无效的完赛时间")
        return round(float(v), 4)

    seat_times = {s: valid_time(s) for s in seats}
    clean_player = "".join(ch for ch in str(player or "玩家").strip() if ch >= " ")[:24] or "玩家"
    models = {"A": f"human|{clean_player}"}
    for seat, m in zip(seats[1:], raw_models):
        models[seat] = m
    rules = series.options(dict(mode="race", world=world), dict.fromkeys(seats))
    base = engine.initial(seed, seats, 1, rules=rules, ragdoll=False, soft=False)
    course = base["course"]
    course["contacts"] = []
    timeout = course.get("timeLimit", engine.TIMEOUT)

    def rank_key(seat, t_val, s_val):
        return (t_val is None, t_val or timeout, -s_val)

    last_row = clean_samples[-1]
    order = sorted([(s, seat_times[s], last_row[i][0]) for i, s in enumerate(seats)], key=lambda r: rank_key(*r))
    scores = []
    riders = {}
    for idx, (seat, t_val, _) in enumerate(order):
        place = idx + 1
        pts = engine.POINTS[place - 1] if t_val is not None else 0
        scores.append(dict(seat=seat, place=place, points=pts, time=t_val, hits=0, fault=""))
        riders[seat] = dict(points=pts, wins=int(place == 1 and t_val is not None),
                            time=round(t_val or timeout, 4), hits=0, alive=True)
    standings = [r["seat"] for r in scores]
    t0, t1 = seat_times[standings[0]], seat_times[standings[1]]
    if t0 is None or t0 == t1:
        winner, result = "", "draw"
    else:
        winner = standings[0]
        result = f"{winner} win"

    state = dict(
        turn=1, max_turns=1, seed=seed, seats=seats,
        course=course, series=rules, dt=engine.DT, samples=clean_samples,
        handling=1, impact=1, collisions=True, duels=True, extended=True,
        scores=[scores], riders=riders, standings=standings,
        winner=winner, result=result,
    )
    cfg = dict(
        models=models, max_turns=1, rounds=1, seats=seats,
        archive_only=True, human_duel=True,
        traffic=True, duels=True, collisions=True, handling=True, impact=True,
        extended=True, series=rules,
    )
    now = int(time.time())
    with manager.lock, manager.db:
        choices = {(opponent_id(r) if public else r["model"]): r for r in best_programs(manager.db)}
        for seat, key in zip(seats[1:], raw_models):
            if key not in choices:
                raise ValueError("对手策略不存在")
            models[seat] = choices[key]["model"]
        cur = manager.db.execute(
            "INSERT INTO matches(seed,config,latest,winner,result,created) VALUES(?,?,1,?,?,?)",
            (seed, json.dumps(cfg, ensure_ascii=False), winner, result, now),
        )
        mid = cur.lastrowid
        manager.db.execute(
            "INSERT INTO frames(match_id,turn,state,events) VALUES(?,1,?,'[]')",
            (mid, json.dumps(state, ensure_ascii=False)),
        )
        if manager.db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='match_finishes'").fetchone():
            manager.db.execute("INSERT OR REPLACE INTO match_finishes VALUES(?,?)", (mid, now))
    return dict(id=mid)


class Duels:
    """Independent from the selected match and from the AI tournament scheduler."""
    MAX_GAMES = 16

    def __init__(self, manager):
        self.manager = manager
        self.lock = threading.Lock()
        self.games = {}
        self.timer = None

    def drop(self, key):
        game = self.games.pop(key, None)
        if game:
            game.close()

    def sweep(self):
        with self.lock:
            self.timer = None
            for key, game in list(self.games.items()):
                if time.monotonic() - game.last > 120:
                    self.drop(key)
            self.schedule()

    def schedule(self):
        if self.games and not self.timer:
            self.timer = threading.Timer(30, self.sweep)
            self.timer.daemon = True
            self.timer.start()

    def close(self):
        with self.lock:
            if self.timer:
                self.timer.cancel()
            for key in list(self.games):
                self.drop(key)

    def command(self, body, *, player="玩家", public=False):
        action = body["action"]
        if action == "duel_list":
            with self.manager.lock:
                rows = best_programs(self.manager.db)
            if public:
                rows = [dict(row, model=opponent_id(row)) for row in rows]
            return dict(opponents=rows)
        if action == "duel_save":
            return save_local_replay(self.manager, body, player=player, public=public)
        if action == "duel_local":
            seed, world = body.get("seed"), body.get("world")
            raw_opps = body.get("opponents")
            if raw_opps is None and body.get("model") is not None:
                raw_opps = [dict(model=body.get("model"), source=body.get("source"))]
            if (
                type(seed) is not int or not 0 <= seed < 2**31
                or world not in series.WORLDS
                or not isinstance(raw_opps, list) or not 1 <= len(raw_opps) <= 7
                or any(not isinstance(o, dict) for o in raw_opps)
            ):
                raise ValueError("请选择有效路线、种子和 1 至 7 位对手")
            selected = []
            with self.manager.lock:
                choices = {(opponent_id(r) if public else r["model"]): r for r in best_programs(self.manager.db)}
                for item in raw_opps:
                    best = choices.get(item.get("model"))
                    if not best or best["source"] != item.get("source"):
                        raise ValueError("历史策略不可用或已更新，请重新选择")
                    code, = self.manager.db.execute(
                        "SELECT code FROM moto_scripts WHERE match_id=? AND seat=?",
                        (best["source"], best["author"]),
                    ).fetchone()
                    selected.append((best["model"], code))
            try:
                return dict(frame=local_race(selected, seed, world))
            except (BadStrategy, rig.SimulationError) as exc:
                raise ValueError("对战模拟中断，请重新开赛") from exc
        with self.lock:
            if action == "duel_start":
                if len(self.games) >= self.MAX_GAMES:
                    now = time.monotonic()
                    for k, g in list(self.games.items()):
                        if now - g.last > 120:
                            self.drop(k)
                if len(self.games) >= self.MAX_GAMES:
                    raise ValueError("当前对战人数较多，请稍后再试")
                seed, world = body.get("seed"), body.get("world")
                hz = body.get("hz", 5)
                if type(seed) is not int or not 0 <= seed < 2**31 or world not in series.WORLDS or hz not in (5, 20):
                    raise ValueError("请选择有效路线和种子")
                with self.manager.lock:
                    choices = best_programs(self.manager.db)
                    best = next((r for r in choices if (opponent_id(r) if public else r["model"]) == body.get("model")), None)
                    if not best or best["source"] != body.get("source"):
                        raise ValueError("历史策略不可用或已更新，请重新选择")
                    code, = self.manager.db.execute("SELECT code FROM moto_scripts WHERE match_id=? AND seat=?",
                                                    (best["source"], best["author"])).fetchone()
                key = secrets.token_urlsafe(24)
                self.games[key] = game = Duel(code, seed, world, substeps=(hz == 20))
                self.schedule()
                return dict(session=key, frame=game.opening)
            key = body.get("session")
            if not isinstance(key, str):
                raise ValueError("缺少对战编号")
            if action == "duel_exit":
                self.drop(key)
                return dict(ok=True)
            if action != "duel_step" or key not in self.games:
                raise ValueError("对战已结束或已过期，请重新开赛")
            try:
                out = self.games[key].step(body)
            except (BadStrategy, rig.SimulationError, StopIteration) as exc:
                self.drop(key)
                raise ValueError("对战模拟中断，请重新开赛") from exc
            except ValueError:
                if self.games[key].bikes["B"].fault:
                    self.drop(key)
                raise
            if out["done"]:
                self.drop(key)
            return out
