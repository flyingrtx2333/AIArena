"""One arcade match represents one sprint or an entire multi-stage championship."""

import gzip
import json
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack

from aiarena.matches import strategy
from aiarena.matches.arcade import ArcadeManager, TurnPaused
from aiarena.matches.strategy_sandbox import BadStrategy, DuelSeat
from aiarena.models.model_names import route_key
from aiarena.paths import database_path
from games.moto import engine, policies, rig, series
from games.moto.cups import Championships
from games.moto.duel import Duels


class MotoManager(ArcadeManager):
    title = "暴力摩托"
    player_key = "riders"
    summary_keys = ("points", "wins", "time", "hits")
    default_seed = 6727
    default_turns = 1

    def __init__(self, path=None):
        super().__init__(path or database_path("moto"), game="moto")
        self.cups = Championships(self)
        self.duels = Duels(self)
        # Only the built-in exhibition follows engine updates. Never resimulate
        # or rewrite a player's completed race or an unfinished championship.
        for (mid,) in self.db.execute("""SELECT id FROM matches
                WHERE json_extract(config,'$.demo')=1 AND (json_extract(config,'$.traffic') IS NULL
                    OR json_extract(config,'$.duels') IS NULL OR json_extract(config,'$.collisions') IS NULL
                    OR json_extract(config,'$.ragdoll') IS NULL
                    OR json_extract(config,'$.reactions') IS NULL
                    OR json_extract(config,'$.soft') IS NULL
                    OR json_extract(config,'$.extended') IS NULL
                    OR json_extract(config,'$.handling') IS NULL OR json_extract(config,'$.impact') IS NULL)""").fetchall():
            self._load_exhibition(mid)
        with self.db:
            if "trace" not in {r[1] for r in self.db.execute("PRAGMA table_info(calls)")}:
                self.db.execute("ALTER TABLE calls ADD COLUMN trace BLOB")
            self.db.execute("""CREATE TABLE IF NOT EXISTS moto_scripts (
                match_id INTEGER NOT NULL, seat TEXT NOT NULL, code TEXT NOT NULL,
                PRIMARY KEY(match_id,seat))""")
            self.db.execute("""CREATE TRIGGER IF NOT EXISTS clear_moto_scripts AFTER DELETE ON matches
                BEGIN DELETE FROM moto_scripts WHERE match_id=old.id; END""")

    def close(self):
        self.duels.close()
        super().close()

    @staticmethod
    def default_models(count=4):
        return dict.fromkeys(engine.SEATS[:count], "local")

    def initial_match(self):
        # Frozen offline race. Opening the lobby never starts a sandbox or a model.
        mid = self.create(self.default_seed, self.default_models(), demo=True)
        self._load_exhibition(mid)

    def _load_exhibition(self, mid):
        state, events = json.loads(gzip.decompress((policies.HERE / "exhibition.json.gz").read_bytes()))
        start = engine.initial(state["seed"], state["seats"], state["max_turns"])
        with self.db:
            self.db.execute("UPDATE frames SET state=? WHERE match_id=? AND turn=0", (json.dumps(start), mid))
            self.db.execute("""UPDATE matches SET config=json_set(config,'$.traffic',1,'$.duels',1,
                             '$.collisions',1,'$.ragdoll',1,'$.reactions',1,'$.soft',1,'$.extended',1,'$.handling',1,'$.impact',1) WHERE id=?""", (mid,))
            self.db.execute("INSERT OR REPLACE INTO frames(match_id,turn,state,events) VALUES(?,1,?,?)",
                            (mid, json.dumps(state), json.dumps(events)))
            self.db.execute("UPDATE matches SET latest=1,winner=?,result=?,seed=? WHERE id=?",
                            (state["winner"], state["result"], state["seed"], mid))

    def validate_models(self, models):
        if (not isinstance(models, dict) or not 2 <= len(models) <= 8
                or list(models) != list(engine.SEATS[:len(models)])):
            raise ValueError("需要 2 至 8 名连续席位的车手")
        for key in models.values():
            if not isinstance(key, str) or (key != "local" and ("|" not in key or not self.available(key))):
                raise ValueError("所选模型不可用")

    def new_options(self, body):
        return {"stages": body.get("stages", 1), "cup_name": body.get("cup_name"),
                "tour": body.get("series")}

    def create(self, seed, models, max_turns=None, *, stages=1, demo=False, cup_name=None, tour=None):
        # Arcade's turn limits are designed for step games. Here each turn is a full race.
        self.validate_models(models)
        rules = series.options(tour, models)
        if type(stages) is not int or stages not in (1, 3, 6):
            raise ValueError("请选择单站、三站或六站赛")
        if not demo:
            try:
                strategy.check_runtime()
            except BadStrategy as exc:
                raise ValueError("编程沙盒不可用，请检查 QuickJS 环境") from exc
        mid = super().create(seed, models, max_turns=stages, demo=demo, decision_mode="program",
                             rounds=stages, cup_name=cup_name or "", traffic=True, duels=True, collisions=True, ragdoll=True, reactions=True, soft=True,
                             extended=True, handling=True, impact=True, budget=strategy.common_budget("moto", models),
                             **({"series": rules} if rules else {}))
        if cup_name is not None:
            with self.db:
                self.db.execute("INSERT INTO moto_cups(match_id,name) VALUES(?,?)", (mid, cup_name))
        return mid

    @staticmethod
    def new_state(seed, seats, max_turns, **kwargs):
        return engine.initial(seed, seats, max_turns, duels=bool(kwargs.get("duels")),
                              collisions=bool(kwargs.get("collisions")), ragdoll=bool(kwargs.get("ragdoll")),
                              reactions=bool(kwargs.get("reactions")), soft=bool(kwargs.get("soft")),
                              extended=bool(kwargs.get("extended")), rules=kwargs.get("series"),
                              handling=bool(kwargs.get("handling")), impact=bool(kwargs.get("impact")))

    def control(self, body):
        with self.lock:
            action = body.get("action")
            cup = isinstance(action, str) and action.startswith("cup_")
            if cup:
                body = self.cups.command(body)
                if body is None:  # A retry joined the existing preparation pass.
                    return self.active_id()
            elif action == "new":
                body = dict(body, cup_name=None)
            elif action in ("play", "step", "resume"):
                mid = int(body["target"]) if action == "resume" else self.active_id()
                entry = self.cups._entry(mid)
                if entry and not entry[1]:
                    raise ValueError("请从锦标赛大厅正式开赛")
            if body.get("action") == "seat_model":
                raise ValueError("整届比赛使用固定阵容")
            if body.get("action") in ("new", "select", "resume") and self.status["running"]:
                raise ValueError("请先暂停当前赛事")
            if body.get("action") == "new" and "models" in body:
                self.validate_models(body["models"])
            super().control(body)
            if cup:
                return self.active_id()
            if body.get("action") in ("new", "play", "step", "resume"):
                self.cups.job = "race"
                self.cups.pending = None

    def strategies(self, mid):
        """Private owner view. Never include source in match headers, frames or audit rows."""
        with self.lock:
            config = self.match_info(mid)["config"]
            models = config["models"]
            teams = config.get("series", {}).get("teams", {})
            saved = dict(self.db.execute("SELECT seat,code FROM moto_scripts WHERE match_id=?", (mid,)))
            routes = {route_key(models[k]): script for k, script in saved.items()}
            return {k: (saved.get(k) or policies.local_code(teams.get(k, k))) if v == "local" else routes.get(route_key(v))
                    for k, v in models.items()}

    def save_submission(self, mid, seat, row, code, trace, trial=None):
        """Persist one metered receipt. A failed revision must leave its draft intact."""
        with self.lock, self.db:
            seq = self._record_call(mid, 1, seat, row)
            if trace:
                self.db.execute("UPDATE calls SET trace=? WHERE seq=?", (trace, seq))
            if code:
                self.db.execute("INSERT OR REPLACE INTO moto_scripts VALUES(?,?,?)", (mid, seat, code))
                if trial is not None:
                    self.db.execute("UPDATE moto_cups SET trial=? WHERE match_id=?", (json.dumps(trial), mid))

    def _collect_turn(self, mid, state, config):
        models = config["models"]
        codes = self.strategies(mid)
        if not state["turn"]:
            with self.lock, self.db:
                self.db.executemany("INSERT OR IGNORE INTO moto_scripts VALUES(?,?,?)",
                                    [(mid, k, codes[k]) for k, v in models.items() if v == "local"])
        writers = {}
        for seat, key in models.items():
            if not codes[seat]:
                writers.setdefault(route_key(key), seat)
        # All riders receive the same rule text and one sample from their own grid position.
        if writers:
            errors = {}

            def submit(seat, limit):
                def save(row, code, trace):
                    self.save_submission(mid, seat, row, code, trace)

                try:
                    view = engine.opening_view(state, seat)
                    policies.generate(models[seat], view, config["max_turns"], save, limit)
                except BadStrategy as exc:
                    with self.lock:
                        errors[seat] = str(exc)
                finally:
                    with self.lock:
                        del self.cups.writing[seat]
                        self.lock.notify_all()

            # Register pending and running seats atomically with the retry
            # endpoint. Wait releases the manager lock during provider I/O.
            parallel = 4
            with ThreadPoolExecutor(max_workers=parallel) as pool, self.lock:
                if self.cups.job != "prepare" or self.cups.pending is None:
                    self.cups.pending = dict.fromkeys(writers.values(), config.get("budget", 0))
                jobs = []
                while self.cups.pending or self.cups.writing:
                    while self.cups.pending and len(self.cups.writing) < parallel:
                        seat = next(iter(self.cups.pending))
                        limit = self.cups.pending.pop(seat)
                        errors.pop(seat, None)
                        self.cups.writing[seat] = time.monotonic()
                        jobs.append(pool.submit(submit, seat, limit))
                    self.lock.wait()
                for job in jobs:
                    job.result()
            codes = self.strategies(mid)
            if not all(codes.values()):
                message = " / ".join(f"{k} · {v}" for k, v in errors.items())
                raise TurnPaused(message or "仍有车手未交卷", public_error="有车手未交卷，等待重试")
        if not state["turn"]:
            self.cups.before_grid(mid, state, codes, config)
        return codes, {}

    @staticmethod
    def simulate(state, codes):
        with ExitStack() as stack:
            workers = {k: DuelSeat() for k in codes}
            for worker in workers.values():
                stack.callback(worker.close)

            def decide(k, view):
                return policies.execute(workers[k], codes[k], view)

            try:
                result, events = engine.run(state, decide)
                if state.get("series"):
                    policies.press(result, events, workers, codes)
                return result, events
            except rig.SimulationError as exc:
                raise TurnPaused(str(exc), public_error="碰撞模拟中断，请重试本站") from exc
            except BadStrategy as exc:
                # A host or worker failure is not a lost race. Leave the last committed stage intact.
                raise TurnPaused(str(exc), public_error="编程沙盒不可用") from exc


def create_manager():
    return MotoManager()
