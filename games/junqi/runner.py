"""Archived AI games. Human games never enter the scheduler."""

import os
from pathlib import Path

from games.arcade import ArcadeManager
from games.junqi import ai, engine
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
    new_state = staticmethod(engine.create)

    @staticmethod
    def decide_turn(state, config, **callbacks):
        # Pass only the explicitly public commentary to the archived board.
        # Provider streams, responses and diagnostics stay in the owner ledger.
        decisions = ai.decide_turn(state, config, **callbacks)
        for row in decisions.values():
            row["action"] = (row["action"], row.pop("broadcast"))
        return decisions

    @staticmethod
    def simulate(state, actions):
        seat = state["active"]
        move, report = actions[seat]
        nxt, events = engine.step(state, {seat: move})
        nxt["players"][seat]["report"] = report
        nxt["log"][0]["report"] = report
        return nxt, events

    def status_payload(self, include_models=True):
        with self.lock:
            data = super().status_payload(include_models)
            models = self.match_info(data["id"])["config"]["models"]
            data["efforts"] = {s: ai.effort_for(m) for s, m in models.items()}
        if data["streams"]:
            speak = dialogue(models)
            for seat, stream in data["streams"].items():
                data["streams"][seat] = dict(stream, thought=speak(stream["thought"], streaming=True))
        return data

    def frame(self, mid, turn):
        # Apply the same names to old replays without rewriting stored frames.
        with self.lock:
            frame = super().frame(mid, turn)
            models = self.match_info(mid)["config"]["models"]
        st = frame["state"]
        for seat, player in st["players"].items():
            if report := player.get("report"):
                models[seat] = report["model"]
        speak = dialogue(models)
        for row in [*st["players"].values(), *st["log"], *frame["events"]]:
            if report := row.get("report"):
                report["text"] = speak(report["text"])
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
                "SELECT turn,seat,model FROM calls WHERE match_id=? ORDER BY turn", (mid,)
            ).fetchall()
        for _, seat, model in reversed(history):
            models[seat] = model
        speak = dialogue(models)
        by_turn = {row["turn"]: row for row in rows}
        for turn, seat, model in history:
            if models[seat] != model:
                models[seat] = model
                speak = dialogue(models)
            if row := by_turn.get(turn):
                row["thought"] = speak(row["thought"])
        return rows

    def __init__(self):
        super().__init__(_db_path())

    def initial_match(self):
        self.create(self.default_seed, self.default_models(4), max_turns=200)

    def validate_models(self, models):
        if not isinstance(models, dict) or list(models) != list(engine.SEATS):
            raise ValueError("四国军棋需要四席")
        super().validate_models(models)

    def acting_seats(self, state):
        return [state["active"]]

    @staticmethod
    def default_models(count):
        return dict.fromkeys("ABCD"[:count], "local")

    def available(self, key):
        return isinstance(key, str) and (
            key == "local" or "|" in key and super().available(key)
        )


manager = JunqiManager()
