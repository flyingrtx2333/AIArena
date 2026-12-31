"""Replayable, resumable programming series. A round owns a fixed set of policies."""

import json
from concurrent.futures import ThreadPoolExecutor, as_completed

from aiarena.matches import strategy
from aiarena.matches.arcade import ArcadeManager, TurnPaused
from aiarena.matches.strategy_sandbox import BadStrategy, DuelSeat, ScriptError
from aiarena.paths import database_path


class StrategySeries(ArcadeManager):
    default_turns = 60
    turn_limit = 120
    player_key = "players"
    summary_keys = ("points", "stat", "alive", "score")

    def __init__(self):
        self.sandboxes = {}
        super().__init__(database_path(self.game), game=self.game)
        with self.db:
            columns = {r[1] for r in self.db.execute("PRAGMA table_info(calls)")}
            for name, data_type in (("program", "TEXT"), ("round_no", "INTEGER"), ("trace", "BLOB")):
                if name not in columns:
                    self.db.execute(f"ALTER TABLE calls ADD COLUMN {name} {data_type}")
            self.db.execute("""CREATE TABLE IF NOT EXISTS policy_memory(
                match_id INTEGER, turn INTEGER, seat TEXT, data TEXT,
                PRIMARY KEY(match_id,turn,seat))""")
            self.db.execute("""CREATE TRIGGER IF NOT EXISTS clear_policy_memory AFTER DELETE ON matches
                BEGIN DELETE FROM policy_memory WHERE match_id=old.id; END""")

    def close(self):
        super().close()
        self._reset_workers()

    def _reset_workers(self):
        for worker in self.sandboxes.values():
            worker.close()
        self.sandboxes.clear()

    def initial_match(self):
        # One reproducible local exhibition, excluded from official results and usage.
        mid = self.create(self.default_seed, self.default_models(), demo=True)
        state = self.frame(mid, 0)["state"]
        with self.db:
            while not state["result"]:
                moves = {s: self.engine.bot(state["board"], s) for s in self.acting_seats(state)}
                state, events = self.simulate(state, dict(moves=moves, faults=[]))
                self.db.execute("INSERT INTO frames(match_id,turn,state,events) VALUES(?,?,?,?)",
                                (mid, state["turn"], json.dumps(state, ensure_ascii=False),
                                 json.dumps(events, ensure_ascii=False)))
            self.db.execute("UPDATE matches SET latest=?,winner=?,result=? WHERE id=?",
                            (state["turn"], state["winner"], state["result"], mid))

    def default_models(self, count=None):
        return dict.fromkeys(self.lineups[0], "local")

    def validate_models(self, models):
        if not isinstance(models, dict) or list(models) not in self.lineups:
            raise ValueError("参赛队伍数量或席位有误")
        if any(not isinstance(m, str) or not self.available(m) or (m != "local" and "|" not in m)
               for m in models.values()):
            raise ValueError("存在不可用的模型")

    def control(self, body):
        action = body.get("action")
        if action == "seat_model":
            raise ValueError("比赛开始后不能更换参赛模型")
        if action in ("new", "select", "resume", "delete"):
            with self.lock:
                if self.status["busy"] or self.status["running"]:
                    raise ValueError("请先暂停当前比赛")
                if action == "new" and "models" in body:
                    self.validate_models(body["models"])
                self._reset_workers()
                return super().control(body)
        return super().control(body)

    def new_options(self, body):
        return dict(rounds=body.get("rounds", 1), evolve=body.get("evolve", False))

    def create(self, seed, models, max_turns=None, *, rounds=1, evolve=False, demo=False):
        self.validate_models(models)
        if type(rounds) is not int or not 1 <= rounds <= 16 or type(evolve) is not bool:
            raise ValueError("轮数或策略模式无效")
        plan = self.schedule(list(models), rounds)
        if any(m != "local" for m in models.values()):
            try:
                strategy.check_runtime()
            except BadStrategy:
                raise ValueError("编程沙盒不可用，请检查 QuickJS 环境") from None
        return super().create(seed, models, max_turns, rounds=len(plan), schedule=plan, demo=demo,
                              budget=strategy.common_budget(self.game, models),
                              evolve=evolve and len(plan) > 1, decision_mode="program")

    def new_state(self, seed, seats, max_turns, *, rounds, schedule, **options):
        state = dict(seed=seed, seats=seats, max_turns=max_turns, rounds=rounds,
                     turn=0, round=0, result="", winner="", results=[],
                     standings=dict.fromkeys(seats, 0), players={})
        return self._open(state, schedule[0])

    def _open(self, state, fixture):
        seed = state["seed"] + fixture["map"]
        board = self.engine.create(seed, fixture["seats"], state["max_turns"])
        state.update(round=state["round"] + 1, board=board, start=state["turn"], faults={}, reviews={})
        self._summary(state)
        return state

    @staticmethod
    def _summary(state):
        active = state["board"]["players"]
        for seat, points in state["standings"].items():
            p = active.get(seat)
            state["players"][seat] = dict(points=points, stat=p["stat"] if p else "候场",
                                          alive=not p or p["alive"], score=p["score"] if p else 0)

    def acting_seats(self, state):
        board = state["board"]
        if board["result"]:
            return []
        return [s for s in board["seats"] if board["players"][s]["alive"]]

    @staticmethod
    def holdouts(state):
        seed = abs(state["seed"]) + 1000003 * state["round"]
        return seed, seed + 1

    def _feedback(self, mid, state, seat):
        record = next(r for r in reversed(state["results"]) if seat in r["seats"])
        last = self.frame(mid, record["end"])["state"]
        with self.lock:
            rows = self.db.execute(
                "SELECT turn,events FROM frames WHERE match_id=? AND turn>? AND turn<=? "
                "AND events!='[]' ORDER BY turn",
                (mid, record["start"], record["end"]),
            ).fetchall()
        # Sample the entire previous appearance, including its opening and ending.
        if len(rows) > 16:
            rows = [rows[i * (len(rows) - 1) // 15] for i in range(16)]
        highlights = [f"{turn - record['start']}: " + "，".join(json.loads(raw))[:110] for turn, raw in rows]
        return (f"上次出赛（第 {last['round']} 轮）{record['result']}。本轮得分 {record['points'][seat]}。"
                f"当前总积分 {state['standings']}。本队指令错误 {last['faults'].get(seat, 0)} 次。\n"
                + self.engine.report(last["board"], seat) + "\n赛后公开事件摘录\n" + "\n".join(highlights))

    def _decision(self, mid, state, config, seat, memory, worker):
        board, number, turn = state["board"], state["round"], state["turn"] + 1
        model = config["models"][seat]
        with self.lock:
            saved = self.db.execute(
                "SELECT round_no,program FROM calls WHERE match_id=? AND seat=? "
                "AND program IS NOT NULL ORDER BY seq DESC LIMIT 1", (mid, seat),
            ).fetchone()
        view = dict(self.engine.view(board, seat), seat=seat, round=number, memory=memory)

        def run(code):
            return strategy.execute(self.engine, worker, code, view)

        if saved and (saved[0] == number or not config["evolve"]):
            # No model calls for an accepted program, including on resume.
            try:
                return run(saved[1])
            except ScriptError:
                return {}, None
        if board["turn"]:
            raise BadStrategy("缺少本轮策略，无法继续")

        def save(row, code, trace):
            with self.lock, self.db:
                seq = self._record_call(mid, turn, seat, row)
                self.db.execute("UPDATE calls SET program=?,round_no=?,trace=? WHERE seq=?",
                                (code, number, trace, seq))

        self._publish(seat, "修订策略" if saved else "编写策略")
        context = strategy.messages(self.engine, board, seat, number, self.scoring,
                                    saved[1] if saved else None, self._feedback(mid, state, seat) if saved else "")
        def review(code):
            self._publish(seat, "留出地图验证")
            return strategy.compare(self, state, seat, saved[1], code)

        return strategy.generate(self.game, model, number, context, run, save, review, config.get("budget", 0))

    def _collect_turn(self, mid, state, config):
        board = state["board"]
        if board["result"]:
            return {"next": config["schedule"][state["round"]]}, {}
        seats = self.acting_seats(state)
        moves, memory, faults, errors = {}, {}, [], []
        with self.lock:
            previous = {} if not board["turn"] else dict(self.db.execute(
                "SELECT seat,data FROM policy_memory WHERE match_id=? AND turn=?", (mid, state["turn"])))
        with ThreadPoolExecutor(max_workers=8) as pool:
            tasks = {}
            for seat in seats:
                if config["models"][seat] == "local":
                    moves[seat] = self.engine.bot(board, seat)
                else:
                    worker = self.sandboxes.setdefault((mid, seat), DuelSeat())
                    task = pool.submit(self._decision, mid, state, config, seat,
                                       json.loads(previous.get(seat, "{}")), worker)
                    tasks[task] = seat
            for task in as_completed(tasks):
                seat = tasks[task]
                try:
                    moves[seat], data = task.result()
                    if data is None:
                        faults.append(seat)
                    memory[seat] = data or previous.get(seat, "{}")
                    self._on_done(seat, {})
                except BadStrategy as exc:
                    errors.append(f"{seat} 队{exc}")
                    self._on_done(seat, {"failed": str(exc)})
        if errors:
            self._reset_workers()
            raise TurnPaused("、".join(sorted(errors)) + "，点继续重试失败队伍")
        # A private checkpoint is read only if its matching frame has committed.
        if memory:
            with self.lock, self.db:
                self.db.executemany("INSERT OR REPLACE INTO policy_memory VALUES(?,?,?,?)",
                                    [(mid, state["turn"] + 1, s, data) for s, data in memory.items()])
        if not board["turn"] and config["evolve"]:
            with self.lock:
                for seat, raw in self.db.execute(
                    "SELECT seat,response FROM calls WHERE match_id=? AND round_no=? AND program IS NOT NULL",
                    (mid, state["round"]),
                ):
                    if review := json.loads(raw).get("validation"):
                        state["reviews"][seat] = review
        return dict(moves=moves, faults=sorted(faults)), {}

    def simulate(self, state, actions):
        state["turn"] += 1
        if "next" in actions:
            return self._open(state, actions["next"]), [f"第 {state['round']} 轮开局"]
        board, events = self.engine.step(state["board"], actions["moves"])
        state["board"] = board
        if board["turn"] == 1:
            for seat, review in sorted(state["reviews"].items()):
                events.append(f"{seat} 队" + ("采用新策略" if review["adopted"] else "保留原策略"))
        for seat in actions["faults"]:
            state["faults"][seat] = state["faults"].get(seat, 0) + 1
            events.append(f"{seat} 队策略运行出错，本步待命")
        if board["result"]:
            self._reset_workers()
            points = self.points(board)
            for seat, earned in points.items():
                state["standings"][seat] += earned
            state["results"].append(dict(start=state["start"], end=state["turn"], seats=board["seats"],
                                         winner=board["winner"], result=board["result"], points=points,
                                         reviews=state["reviews"]))
            if state["round"] == state["rounds"]:
                totals = state["standings"]
                best = max(totals.values())
                leaders = [seat for seat, total in totals.items() if total == best]
                state["winner"] = leaders[0] if len(leaders) == 1 else ""
                state["result"] = board["result"] if state["rounds"] == 1 else (
                    f"{leaders[0]} 队以 {best} 分夺冠" if len(leaders) == 1 else
                    f"{'、'.join(leaders)} 队同积 {best} 分，并列第一")
        self._summary(state)
        return state, events

    @classmethod
    def rules(cls):
        return dict(rules=[*cls.engine.RULES, cls.scoring], prompt=cls.engine.PROMPT + strategy.PROTOCOL)
