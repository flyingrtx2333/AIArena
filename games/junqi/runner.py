"""Archived AI games. Human games never enter the scheduler."""

import json
import logging
import time
from concurrent.futures import ThreadPoolExecutor
from collections import OrderedDict

from aiarena.cast import expressions
from aiarena.matches.arcade import ArcadeManager, TurnPaused
from aiarena.matches.replay_cache import revision
from aiarena.paths import database_path
from games.junqi import ai, deployment, engine, general, general_layout, marks, memory, protocol, social, table
from games.junqi.dialogue import dialogue


class JunqiManager(ArcadeManager):
    title = "四国军棋"
    player_key = "players"
    summary_keys = ("score", "count", "flags", "revealed", "alive", "ko_turn")
    default_seed = 4
    default_turns = turn_limit = engine.MAX_TURNS

    def _loop(self):
        # The scheduler has its own thread. Load and verify both graphs there,
        # before the four seats compete for the same cold session. No inference.
        if general.enabled():
            loaders = [(general_layout.LABEL, general_layout.assets), (general.LABEL, general.session)]
            if general.current() != general.LEGACY:
                loaders.append((general.current().label, general.general16.request))
            for label, load in loaders:
                start = time.monotonic()
                try:
                    load()
                except Exception:
                    # The normal decision path records failures and pauses safely.
                    logging.getLogger(__name__).exception("%s warmup failed", label)
                else:
                    print(f"Junqi {label} ready in {time.monotonic() - start:.3f}s", flush=True)
        with ThreadPoolExecutor(max_workers=1, thread_name_prefix="junqi-chat") as self._chat_pool:
            # Drain an already metered request before Supervisor closes the DB.
            super()._loop()

    def create(self, seed, models, max_turns=None, **options):
        if general.enabled():
            options.update(general.current().tags())
        return super().create(seed, models, max_turns, **options)

    @staticmethod
    def new_state(seed, seats, max_turns, *, decisionEngine=None, layoutEngine=None, decisionBuild=None):
        state = engine.create(seed, seats, max_turns, deploying=True)
        policy = general.bound({"decisionBuild": decisionBuild})
        if policy != general.LEGACY:
            state.update(policy.tags())
        return state

    def _opening(self, state, match):
        # Only unopened pre-deployment matches need migration. Never mask a replay.
        if not match["latest"] and "phase" not in state:
            state.update(
                self.new_state(match["seed"], state["seats"], state["max_turns"])
            )
        if state.get("phase") != "deploy":
            return False
        # Revalidate the last command of an old, still-sealed game. A labelled
        # number rejected by the old parser need not cost another model call.
        for seat, row in state.get("pending", {}).items():
            if row["pieces"] or row["model"] != match["config"]["models"][seat]:
                continue
            last = self.db.execute(
                "SELECT failed,response FROM calls WHERE match_id=? AND turn=0 "
                "AND seat=? AND COALESCE(cast_model,model)=? ORDER BY seq DESC LIMIT 1",
                (match["id"], seat, row["model"]),
            ).fetchone()
            if last and last[0] == "ValueError · 布阵未完成" and last[1]:
                try:
                    row.update(
                        pieces=deployment.parse(last[1]),
                        intent=deployment._intent(last[1]),
                    )
                except ValueError:
                    pass
        return True

    def control(self, body):
        with self.lock:
            action = body.get("action")
            if general.enabled():
                if action == "new":
                    # Old clients copy the last cast automatically. Only explicit
                    # chat selections may opt a new local match into cloud calls.
                    if body.get("chat") is not True:
                        seats = body.get("models") or self.default_models(4)
                        if not isinstance(seats, dict) or list(seats) != list(engine.SEATS):
                            raise ValueError("四国军棋需要四席")
                        body = dict(body, models=self.default_models(4))
                elif action == "seat_model":
                    config = self.match_info(self.active_id())["config"]
                    if not config.get("decisionEngine") or body.get("chat") is not True:
                        raise ValueError("请在本地引擎对局中选择聊天 AI")
            elif action in ("new", "seat_model") and body.get("chat") is True:
                raise ValueError("本地军棋引擎未启用，无法只分配聊天角色")
            elif action in ("resume", "play", "step", "seat_model"):
                mid = int(body["target"]) if action == "resume" else self.active_id()
                if self.match_info(mid)["config"].get("decisionEngine"):
                    raise ValueError("本地军棋引擎未启用，棋局已保留")
            if action == "delete" and self._speaking == int(body["target"]):
                raise ValueError("聊天用量结算中，请稍后再删除")
            if action == "skip_briefing":
                if self._briefing and body.get("id") == self.active_id():
                    self._briefing = None
                    self.lock.notify_all()
                return
            super().control(body)
            if action in ("pause", "select", "new", "resume", "delete", "seat_model"):
                self._generation += 1
                self._briefing = None

    def _explain_opening(self):
        # The board has been archived. Let spectators compare the four armies
        # before the first paid move. Waiting releases the scheduler lock.
        with self.lock:
            for topic, remaining in (("mines", 4.8), ("force", 4.8), ("start", 1.15)):
                if not self._briefing:
                    break
                self._briefing = topic
                while self._briefing and self.status["running"] and remaining > 0:
                    speed = max(1, self.status["speed"])
                    now = time.monotonic()
                    self.lock.wait(timeout=remaining / speed)
                    remaining -= (time.monotonic() - now) * speed
            self._briefing = None
            return self.status["running"]

    def _retry_deployment(self, seat, row):
        # The scheduler saves the final answer with the frame. Meter a rejected
        # attempt separately only if the seat is about to make another call.
        with self.lock, self.db:
            if not self.status["running"]:
                return False
            self._record_call(self.active_id(), 0, seat, row)
            streams = self.status["streams"]
            if seat in streams:
                streams[seat] = dict(streams[seat], retrying=True)
            return True

    def decide_turn(self, state, config, **callbacks):
        if state.get("phase") == "deploy":
            started = time.monotonic()
            decisions = deployment.decide(
                state, config, on_retry=self._retry_deployment, **callbacks
            )
            if general.enabled():
                return decisions
            # Legacy matches include a timed presentation before play.
            with self.lock:
                duration = 1.45 / max(1, self.status["speed"])
            time.sleep(max(0, duration - (time.monotonic() - started)))
            return decisions
        if not state["turn"] and self._briefing:
            if not self._explain_opening():
                return {}
            # The opening presentation precedes the first model request.
            with self.lock:
                streams = self.status["streams"]
                if state["active"] in streams:
                    streams[state["active"]] = dict(streams[state["active"]], started=time.time())
        # Pass only the explicitly public commentary to the archived board.
        # Provider streams, responses and diagnostics stay in the owner ledger.
        seat = state["active"]
        done = callbacks.pop("on_done", None)
        callbacks["on_effort"] = self._on_effort
        decisions = ai.decide_turn(state, config, **callbacks)
        row = decisions[seat]
        if row.get("failed"):
            # The agent has exhausted this event. Let _collect_turn archive
            # its receipts and pause without fabricating a move or a caption.
            row.update(action=None, thought="")
            return decisions
        if done:
            done(seat, ai.public_decision(row))
        order = memory.order(row)
        order["lineup"] = config["models"]
        report = row.pop("broadcast")
        row["action"] = (row["action"], report, order)
        return decisions

    def _on_effort(self, seat, effort):
        with self.lock:
            streams = self.status["streams"]
            if seat in streams:
                streams[seat] = dict(streams[seat], effort=effort)

    def _collect_turn(self, mid, state, config):
        actions, decisions = super()._collect_turn(mid, state, config)
        # Unlike practice, never substitute the local policy in a model match.
        if state.get("phase") != "deploy" and decisions:
            seat = state["active"]
            row = decisions[seat]
            if row.get("failed"):
                with self.lock, self.db:
                    if not row.get("backoff"):
                        row["failed"] = "未能取得合法决策"
                    self._record_call(mid, state["turn"] + 1, seat, row)
                detail = "模型通道暂不可用" if row.get("backoff") else "决策失败"
                raise TurnPaused(f"{engine.NAMES[seat]}军{detail}，棋局已保留，请重试")
            lineup = config["models"]
            if not general.enabled() and any("|" in m for m in lineup.values()):
                move, _, plan = actions[seat]
                settled, _ = engine.step(state, {seat: move})
                plan["scene"], costs = social.after_move(
                    settled,
                    lineup,
                    lambda: self.status["running"] and mid == self.active_id(),
                    None,
                )
                if costs:
                    row["social_calls"] = costs
                    if row.get("forced"):
                        row["only_social"] = row.pop("forced")
        return actions, decisions

    def _after_commit(self, mid, state, config):
        # One wave at a time, no backlog. The scheduler reads the next position
        # from SQLite, so the worker owns this already committed snapshot.
        models = config["models"]
        if (
            not state["turn"]
            or not config.get("decisionEngine")
            or not general.enabled()
            or self._speaking is not None
            or not any("|" in m for m in models.values())
            or self._closing
            or not self.status["running"]
        ):
            return
        self._speaking = mid
        try:
            self._chat_pool.submit(self._react, mid, state, models, self._generation)
        except RuntimeError:
            self._speaking = None
            logging.getLogger(__name__).exception("Junqi reaction not scheduled")

    def _react(self, mid, state, models, generation):
        turn = state["turn"]
        costs = []

        def current():
            return not self._closing and generation == self._generation

        try:
            try:
                scene, _ = social.after_move(state, models, current, None, receipts=costs)
            finally:
                # A pause/swap may cancel presentation but never accounting.
                if costs:
                    with self.lock, self.db:
                        for seat, row in costs:
                            super()._record_call(mid, turn, seat, row)
            if not scene["updates"] and not scene["lines"]:
                return
            with self.lock, self.db:
                # Only the worker waits. Never overwrite a newer move's journal
                # with a snapshot read while that move was being computed.
                while current() and self.status["busy"]:
                    self.lock.wait(timeout=0.05)
                if not current() or mid != self.active_id():
                    return
                latest = self.match_info(mid)["latest"]
                speak = dialogue(models)
                for line in scene["lines"]:
                    line["model"] = models[line["seat"]]
                    if line.get("to") in engine.NAMES:
                        line["addressee"] = speak(line["to"])
                for t in dict.fromkeys((turn, latest)):
                    frame = super().frame(mid, t)
                    board = frame["state"]
                    event = next((e for e in board["log"] if e["turn"] == turn), None)
                    if not event:
                        continue
                    memory.attach_scene(board, event, models, scene)
                    p = board["players"][event["seat"]]
                    if p.get("report", {}).get("turn") == turn:
                        p["report"] = event["report"]
                    if t == turn:
                        frame["events"][0] = event
                    self.db.execute(
                        "UPDATE frames SET state=?,events=? WHERE match_id=? AND turn=?",
                        (json.dumps(board, ensure_ascii=False), json.dumps(frame["events"], ensure_ascii=False), mid, t),
                    )
                if scene["lines"]:
                    self._spoken = mid, turn
        except Exception:
            logging.getLogger(__name__).exception("Junqi chat failed at #%d turn %d", mid, turn)
        finally:
            with self.lock:
                self._speaking = None

    def _record_call(self, mid, turn, s, d):
        if d.get("attempts"):
            for attempt in d["attempts"]:
                self._record_call(mid, turn, s, attempt)
            d = dict(d, requests=d["requests"][-1:])
        if not d.get("only_social"):
            if policy := d.get("decision_model"):
                seq = super()._record_call(mid, turn, s, dict(d, model=policy))
                self.db.execute("UPDATE calls SET cast_model=? WHERE seq=?", (d["model"], seq))
            else:
                super()._record_call(mid, turn, s, d)
            if d.get("requests"):
                # The parent writes a single calls row in this same transaction.
                self.db.execute(
                    "INSERT INTO junqi_requests(seq, attempts) SELECT max(seq), ? FROM calls",
                    (json.dumps(d["requests"], ensure_ascii=False),),
                )
        for speaker, call in d.get("social_calls", ()):
            super()._record_call(mid, turn, speaker, call)

    def simulate(self, state, actions):
        if state.get("phase") == "deploy":
            nxt, events = deployment.settle(state, actions)
            if nxt["phase"] == "deploy":
                missing = "、".join(
                    engine.NAMES[s] + "军"
                    for s, row in actions.items()
                    if not row["pieces"]
                )
                with self.lock:
                    self.status.update(
                        running=False, error=f"{missing}布阵失败，请重试布阵"
                    )
            elif not general.enabled():
                # The viewer can still open 布阵解读 without blocking the match.
                with self.lock:
                    if self.status["running"] and not self.status.get("single"):
                        self._briefing = "mines"
            return nxt, events
        if not actions and not state["turn"]:
            # Pausing the tour does not consume a turn or invoke a model.
            return state, []
        seat = state["active"]
        move, report, plan = actions[seat]
        nxt, events = engine.step(state, {seat: move})
        lineup = plan.get("lineup") if isinstance(plan, dict) else None
        report = memory.settle(nxt, seat, plan, report, lineup)
        for reply in events[0].get("replies", ()):
            if lineup:
                reply["model"] = lineup[reply["seat"]]
        # Freeze the recipient's public nickname before a paused game can
        # replace them. Historical rows without a nickname use the UI roster.
        if lineup:
            speak = dialogue(lineup)
            for line in (report, *events[0].get("replies", ())):
                if line.get("quip") and line.get("to") in engine.NAMES:
                    line["addressee"] = speak(line["to"])
        nxt["players"][seat]["report"] = report
        nxt["log"][0]["report"] = report
        return nxt, events

    def status_payload(self, include_models=True):
        with self.lock:
            data = super().status_payload(include_models)
            match = next(row for row in data["matches"] if row["id"] == data["id"])
            models = match["config"]["models"]
            if not match["latest"]:
                state = super().frame(data["id"], 0)["state"]
                if self._briefing and state.get("phase") == "play":
                    data["briefing"] = self._briefing
                    data["streams"] = {}
                if self._opening(state, match):
                    ready = list(deployment.saved(state, models))
                    failed = []
                    for seat, row in state.get("pending", {}).items():
                        if (
                            not row["pieces"]
                            and row["model"] == models[seat]
                            and not data["busy"]
                        ):
                            failed.append(seat)
                    for seat, stream in data["streams"].items():
                        data["streams"][seat] = dict(stream, turn=0)
                        if stream["done"]:
                            (failed if stream.get("failed") else ready).append(seat)
                    data["deployment"] = deployment.progress(
                        ready, failed, data["streams"]
                    )
            if self._spoken[0] == data["id"]:
                data["chatTurn"] = self._spoken[1]
            if general.enabled():
                data.update(general.current().tags())
                data["efforts"] = dict.fromkeys(models, general.bound(match["config"]).label)
            else:
                data["efforts"] = {s: ai.idle_effort(m) for s, m in models.items()}
            for seat, stream in data["streams"].items():
                if stream.get("effort"):
                    data["efforts"][seat] = stream["effort"]
        if data["streams"]:
            speak = dialogue(models)
            for seat, stream in data["streams"].items():
                data["streams"][seat] = dict(
                    stream, thought=speak(stream["thought"], streaming=True)
                )
        return data

    def _chat(self, mid, turn):
        # The board keeps only 16 moves. Read landed speech from this replay
        # prefix alone, never from provider calls or the players' private plans.
        rows = self.db.execute(
            """SELECT turn,events FROM frames WHERE match_id=? AND turn BETWEEN 1 AND ?
               AND (json_type(events, '$[0].report.quip')='text'
                 OR json_type(events, '$[0].replies')='array') ORDER BY turn""",
            (mid, turn),
        )
        return [
            (t, line["seat"], r)
            for t, data in rows
            for line in reversed(list(table.voices(json.loads(data)[0])))
            if (r := line.get("report", {})).get("quip")
        ]

    def _legacy_marks(self, mid, turn):
        # Use only verified earlier boards in this public match. The tracker
        # reads the previous board and ledgers without modifying either.
        version = revision(self.db)
        if self._mark_version != version:
            self._mark_version = version
            self._checkpoints.clear()
        points = self._checkpoints
        start = max((t for m, t in points if m == mid and t <= turn), default=-1)
        previous = points.get((mid, start))

        def remember(state):
            t = state["turn"]
            if t == turn or t % 16 == 0:
                points[mid, t] = state
                if len(points) > 64:
                    points.popitem(last=False)

        rows = self.db.execute(
            "SELECT state FROM frames WHERE match_id=? AND turn>? AND turn<=? ORDER BY turn",
            (mid, start, turn),
        )
        return marks.from_history(
            (json.loads(data) for (data,) in rows), previous=previous, remember=remember
        )

    def frame(self, mid, turn):
        # Apply the same names to old replays without rewriting stored frames.
        with self.lock:
            frame = super().frame(mid, turn)
            match = self.match_info(mid)
            models = match["config"]["models"]
            st = frame["state"]
            if self._opening(st, match):
                st.pop("pending", None)
                st.pop("seed", None)
            if turn and "_tracks" not in st and "_marks" not in st:
                # Imported public matches retained only boards and public moves.
                frame["marks"] = self._legacy_marks(mid, turn)
            else:
                frame["marks"] = marks.replay(st)
            frame["state"] = st = engine.public_state(st)
            engine.replay_hq(st)
            chat = self._chat(mid, turn)
        for seat, player in st["players"].items():
            if report := player.get("report"):
                models[seat] = report["model"]
        speak = dialogue(models)
        frame["chat"] = [
            {
                "turn": t,
                "seat": s,
                "model": r.get("model", models.get(s)),
                "quip": speak(r["quip"]),
                "to": r.get("to"),
                **({"addressee": r["addressee"]} if r.get("addressee") else {}),
                "reply_to": r.get("reply_to"),
                **expressions.public(r),
            }
            for t, s, r in chat
        ]
        for plan in st.get("plans", {}).values():
            for topic, text in plan.items():
                plan[topic] = speak(text)
        for row in [*st["players"].values(), *st["log"], *frame["events"]]:
            for reply in row.get("replies", ()):
                if reply.get("quip"):
                    reply["quip"] = speak(reply["quip"])
            if report := row.get("report"):
                report["text"] = speak(report["text"])
                if report.get("quip"):
                    report["quip"] = speak(report["quip"])
        return frame

    def calls(self, mid, after=0):
        with self.lock:
            rows = super().calls(mid, after)
            if not rows:
                return rows
            match = self.match_info(mid)
            models = match["config"]["models"]
            # A seat may change models while paused. Resolve references at the
            # recorded turn, including when the client requests incremental rows.
            history = self.db.execute(
                "SELECT seq,seat,COALESCE(cast_model,model) FROM calls WHERE match_id=? ORDER BY seq", (mid,)
            ).fetchall()
        for _, seat, model in reversed(history):
            models[seat] = model
        speak = dialogue(models)
        by_seq = {row["seq"]: row for row in rows}
        for seq, seat, model in history:
            if models[seat] != model:
                models[seat] = model
                speak = dialogue(models)
            if row := by_seq.get(seq):
                if row["thought"] == social.CALL:
                    row["purpose"] = "reaction"
                elif row["turn"]:
                    public, reason = protocol.live_response(row["response"])
                    if not match["result"]:
                        row["response"] = public
                        if reason and row["thought"] == reason:
                            row["thought"] = ""
                    elif reason and not row["failed"]:
                        row["reason"] = speak(reason)
                row["thought"] = speak(row["thought"])
        return rows

    def __init__(self):
        self._speaking = None
        self._spoken = (None, 0)
        self._generation = 0
        self._mark_version = None
        self._checkpoints = OrderedDict()
        self._briefing = None
        super().__init__(database_path("junqi"), game="junqi")
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS junqi_requests (seq INTEGER PRIMARY KEY, attempts TEXT NOT NULL);
            CREATE TRIGGER IF NOT EXISTS junqi_requests_delete AFTER DELETE ON calls
            BEGIN DELETE FROM junqi_requests WHERE seq=OLD.seq; END;
        """)

    def validate_models(self, models):
        if not isinstance(models, dict) or list(models) != list(engine.SEATS):
            raise ValueError("四国军棋需要四席")
        super().validate_models(models)

    def acting_seats(self, state):
        if not state["turn"]:
            match = self.match_info(self.active_id())
            if self._opening(state, match):
                ready = deployment.saved(state, match["config"]["models"])
                return [s for s in engine.SEATS if s not in ready]
        return [state["active"]]

    @staticmethod
    def default_models(count):
        return dict.fromkeys("ABCD"[:count], "local")

    def available(self, key):
        return isinstance(key, str) and (
            key == "local" or "|" in key and super().available(key)
        )


def create_manager():
    return JunqiManager()


def public_rules():
    return engine.MAP
