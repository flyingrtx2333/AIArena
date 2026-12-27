"""Archived AI games. Human games never enter the scheduler."""

import os
import time
from pathlib import Path

from games.arcade import ArcadeManager, TurnPaused
from games.junqi import ai, deployment, engine, memory
from games.junqi.banter import closing_line
from games.junqi.dialogue import dialogue
from provider import ROOT


def _db_path():
    if os.getenv("ORBIT_JUNQI_DB"):
        return Path(os.environ["ORBIT_JUNQI_DB"])
    main = os.getenv("ORBIT_DB")
    if main == ":memory:":
        return Path(main)
    return (Path(main).parent if main else ROOT / "runs") / "junqi.db"


class JunqiManager(ArcadeManager):
    title = "四国军棋"
    player_key = "players"
    summary_keys = ("score", "count", "flags", "revealed", "alive", "ko_turn")
    default_seed = 4
    default_turns = turn_limit = engine.MAX_TURNS

    @staticmethod
    def new_state(seed, seats, max_turns):
        return engine.create(seed, seats, max_turns, deploying=True)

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
                "AND seat=? AND model=? ORDER BY seq DESC LIMIT 1",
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
            if body.get("action") == "skip_briefing":
                if self._briefing and body.get("id") == self.active_id():
                    self._briefing = None
                    self.lock.notify_all()
                return
            super().control(body)
            if body.get("action") in ("pause", "select", "new", "resume", "delete"):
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

    def _retry(self, seat, row, turn=0):
        # The scheduler saves the final answer with the frame. Meter a rejected
        # attempt separately only if the seat is about to make another call.
        with self.lock, self.db:
            if not self.status["running"]:
                return False
            self._record_call(self.active_id(), turn, seat, row)
            return True

    def decide_turn(self, state, config, **callbacks):
        if state.get("phase") == "deploy":
            started = time.monotonic()
            decisions = deployment.decide(
                state, config, on_retry=self._retry, **callbacks
            )
            # Give even instantaneous local openings one visible deployment beat.
            with self.lock:
                duration = 1.45 / max(1, self.status["speed"])
            time.sleep(max(0, duration - (time.monotonic() - started)))
            return decisions
        if not state["turn"] and self._briefing and not self._explain_opening():
            return {}
        # Pass only the explicitly public commentary to the archived board.
        # Provider streams, responses and diagnostics stay in the owner ledger.
        seat = state["active"]
        done = callbacks.pop("on_done", None)
        decisions = ai.decide_turn(state, config, banter=True, **callbacks)
        row = decisions[seat]
        if row.get("failure_kind") in ("empty", "invalid") and self._retry(
            seat, row, state["turn"] + 1
        ):
            decisions = ai.decide_turn(state, config, correction=True, **callbacks)
            row = decisions[seat]
        if done:
            done(seat, dict(row, thought=row["broadcast"]["text"]))
        row["action"] = (row["action"], row.pop("broadcast"), memory.order(row))
        return decisions

    def _collect_turn(self, mid, state, config):
        actions, decisions = super()._collect_turn(mid, state, config)
        # Unlike practice, never substitute the local policy in a model match.
        if state.get("phase") != "deploy" and decisions:
            seat = state["active"]
            row = decisions[seat]
            if row.get("failed"):
                with self.lock, self.db:
                    row["failed"] = "未能取得合法决策"
                    self._record_call(mid, state["turn"] + 1, seat, row)
                raise TurnPaused(f"{engine.NAMES[seat]}军决策失败，棋局已保留，请重试")
        return actions, decisions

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
            else:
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
        if nxt["result"] and report.get("model") == "local":
            report = dict(report, quip=closing_line(nxt, seat))
            report.pop("to", None)
            report.pop("reply_to", None)
        report = memory.settle(nxt, seat, plan, report)
        nxt["players"][seat]["report"] = report
        nxt["log"][0]["report"] = report
        return nxt, events

    def status_payload(self, include_models=True):
        with self.lock:
            data = super().status_payload(include_models)
            match = self.match_info(data["id"])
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
                    data["deployment"] = {"ready": ready, "failed": failed}
            data["efforts"] = {s: ai.effort_for(m) for s, m in models.items()}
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
        return self.db.execute(
            """SELECT turn, json_extract(events, '$[0].seat'),
                      json_extract(events, '$[0].report.model'),
                      json_extract(events, '$[0].report.quip'),
                      json_extract(events, '$[0].report.to'),
                      json_extract(events, '$[0].report.reply_to')
               FROM frames WHERE match_id=? AND turn BETWEEN 1 AND ?
               AND json_type(events, '$[0].report.quip')='text' ORDER BY turn""",
            (mid, turn),
        ).fetchall()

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
            frame["state"] = st = engine.public_state(st)
            chat = self._chat(mid, turn)
        for seat, player in st["players"].items():
            if report := player.get("report"):
                models[seat] = report["model"]
        speak = dialogue(models)
        frame["chat"] = [
            {
                "turn": t,
                "seat": s,
                "model": model,
                "quip": speak(line),
                "to": target,
                "reply_to": parent,
            }
            for t, s, model, line, target, parent in chat
            if line
        ]
        for plan in st.get("plans", {}).values():
            for topic, text in plan.items():
                plan[topic] = speak(text)
        for row in [*st["players"].values(), *st["log"], *frame["events"]]:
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
            models = self.match_info(mid)["config"]["models"]
            # A seat may change models while paused. Resolve references at the
            # recorded turn, including when the client requests incremental rows.
            history = self.db.execute(
                "SELECT seq,seat,model FROM calls WHERE match_id=? ORDER BY seq", (mid,)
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
                row["thought"] = speak(row["thought"])
        return rows

    def __init__(self):
        self._briefing = None
        super().__init__(_db_path())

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


manager = JunqiManager()
