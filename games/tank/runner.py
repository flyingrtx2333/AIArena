"""SQLite-backed supervisor and live stream manager for AI Tank Arena."""

import json
import time

from aiarena.matches.arcade import ArcadeManager, TurnPaused
from aiarena.models.catalog import MODELS
from aiarena.paths import database_path
from games.tank import prompts, ricochet
from games.tank.ai import decide_turn
from games.tank.cups import Cups

REPORT_TURNS = 4


def _default_models(count=4):
    cloud = [k for k in MODELS if "|" in k]
    chosen = (
        [cloud[i % len(cloud)] for i in range(count)] if cloud else ["local"] * count
    )
    return dict(zip(ricochet.LINEUPS[-1], chosen))


def _parse_call_record(row):
    """Legacy rejected proposals and adjusted orders must never run on resume."""
    _, model, failed, response, thought, seconds, reasoning = row
    if failed:
        return None
    record = json.loads(response) if response else {}
    if not record or record.get("rejected") or record.pop("adjusted", False):
        return None
    record.pop("raw", None)
    return {
        "model": model, "action": record, "failed": "", "thought": thought,
        "seconds": seconds, "reasoning_tokens": reasoning,
    }


class TankManager(ArcadeManager):
    title = "坦克"
    player_key = "tanks"
    summary_keys = ("score", "kills", "hp", "max_hp", "alive", "ko_turn")
    default_seed = 8842
    default_models = staticmethod(_default_models)

    seat_ids = ricochet.LINEUPS[-1]

    def validate_models(self, models):
        if not isinstance(models, dict) or list(models) not in [list(ids) for ids in ricochet.LINEUPS]:
            raise ValueError("坦克须为 2、4 或 8 名玩家")
        if any(not isinstance(key, str) or not self.available(key) for key in models.values()):
            raise ValueError("存在不可用的模型")

    @staticmethod
    def new_state(seed, seats, max_turns, *, decision_mode="realtime", team_mode=False):
        if decision_mode not in ("realtime", "program"):
            raise ValueError("未知坦克测试模式")
        if decision_mode == "program":
            from games.tank import program
            try:
                program.check_sandbox()
            except (program.BadStrategy, ImportError):
                raise ValueError("编程沙盒不可用") from None
        return ricochet.create(seed, seats, max_turns, team_mode=team_mode)

    def new_options(self, body):
        # Only new matches default to programming. Legacy configs stay real-time.
        options = {"decision_mode": body.get("decision_mode", "program")}
        if "team_mode" in body:
            options["team_mode"] = body["team_mode"]
        return options

    simulate = staticmethod(ricochet.step)
    decide_turn = staticmethod(decide_turn)

    def __init__(self):
        super().__init__(database_path("tank"), game="tank")
        columns = {r[1] for r in self.db.execute("PRAGMA table_info(calls)")}
        if "trace" not in columns:
            self.db.execute("ALTER TABLE calls ADD COLUMN trace BLOB")
        if "program" not in columns:
            self.db.execute("ALTER TABLE calls ADD COLUMN program TEXT")
        self.db.execute("""CREATE TABLE IF NOT EXISTS tank_memory (
            match_id INTEGER NOT NULL, turn INTEGER NOT NULL, seat TEXT NOT NULL,
            receipt INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(match_id,turn,seat))""")
        self.db.execute("""CREATE TRIGGER IF NOT EXISTS clear_tank_memory AFTER DELETE ON matches
            BEGIN DELETE FROM tank_memory WHERE match_id=old.id; END""")

        self.cups = Cups(self)

    def start(self):
        super().start()
        self.cups.start()

    def close(self):
        self.cups.close()
        super().close()

    def _loop(self):
        # Warm the worker on the existing game thread, outside HTTP and DB locks.
        from games.tank import program
        try:
            program.check_sandbox()
        except (program.BadStrategy, ImportError, OSError):
            # Real-time play stays available. New programming matches retry the check.
            pass
        super()._loop()

    def status_payload(self, include_models=True):
        data = super().status_payload(include_models)
        data["new_match_rules"] = ricochet.NEW_RULES.copy()
        streams = data["streams"]
        match = next((m for m in data["matches"] if m["id"] == data["id"]), None)
        if not match or match["config"].get("decision_mode") != "program":
            return data
        from games.tank import program
        if not match["result"]:
            # The public listing contains portrait aliases, never provider keys.
            with self.lock:
                models = self.match_info(match["id"])["config"]["models"]
            data["program_policy"] = {
                "match": match["id"],
                "seats": {s: program.policy(k) for s, k in models.items() if k != "local"},
            }
        if (not data["running"] and not data["busy"] and not data["error"]
                and not match["result"] and match["usage"]["failed"]):
            if failure := program.pending_failure(self, match):
                data.update(error=str(failure), public_error=failure.public_error)
        if streams:
            # Spectators may see progress, never the private streams or code.
            now = time.monotonic()
            progress = {}
            for seat, row in streams.items():
                start = row.get("writing_since")
                if row.get("done"):
                    phase = "failed" if row.get("failed") else "ready"
                    progress[seat] = dict(phase=phase, seconds=row.get("seconds"))
                elif start is not None:
                    phase = "repairing" if row.get("repairing") else "writing"
                    progress[seat] = dict(phase=phase, seconds=round(now - start, 2))
                elif not match["latest"]:
                    progress[seat] = dict(phase="preparing")
            if not match["latest"] or any("writing_since" in r for r in streams.values()):
                data["program_progress"] = progress
        return data

    def _resume_calls(self, mid, turn, models):
        # A replacement must not inherit another model's accepted order or truncation.
        with self.lock:
            rows = self.db.execute(
                "SELECT seat,COALESCE(cast_model,model),failed,response,thought,seconds,reasoning_tokens "
                "FROM calls WHERE match_id=? AND turn=? ORDER BY seq", (mid, turn),
            ).fetchall()
        pending, interrupted = {}, set()
        for row in rows:
            seat, model, failed = row[:3]
            if models.get(seat) != model:
                continue
            if decision := _parse_call_record(row):
                pending[seat] = decision
            elif "截断" in (failed or ""):
                interrupted.add(seat)
        return pending, interrupted - pending.keys()

    def _recent_report(self, mid, state):
        # The last settled frame is already in memory. Never consult pending calls.
        last = state["turn"]
        with self.lock:
            rows = self.db.execute(
                "SELECT state FROM frames WHERE match_id=? AND turn BETWEEN ? AND ? ORDER BY turn",
                (mid, max(1, last - REPORT_TURNS + 1), last - 1),
            ).fetchall()
        lines = [prompts.turn_report(json.loads(raw)) for raw, in rows]
        lines.append(prompts.turn_report(state))
        return "\n".join(filter(None, lines))

    def _collect_turn(self, mid, state, config):
        turn = state["turn"] + 1
        models = config["models"]

        def save(seat, row, code=None):
            # Account for every attempt, including invalid replies. A player
            # who already answered must not be charged again on resume.
            with self.lock, self.db:
                seq = self._record_call(mid, turn, seat, row)
                if row.get("trace"):
                    self.db.execute("UPDATE calls SET trace=? WHERE seq=?", (row["trace"], seq))
                if code is not None:
                    self.db.execute("UPDATE calls SET program=? WHERE seq=?", (code, seq))

        if config.get("decision_mode") == "program":
            from games.tank import program
            return program.collect(self, mid, state, models, save)

        pending, interrupted = self._resume_calls(mid, turn, models)
        if state["turn"] and any(s not in pending and models.get(s) != "local" for s in self.acting_seats(state)):
            # A decision-only view. The engine and saved frames retain their original schema.
            state = dict(state, recent_report=self._recent_report(mid, state))
        decisions = self.decide_turn(
            state,
            config,
            publish=self._publish,
            on_done=self._on_done,
            on_attempt=save,
            pending=pending,
            interrupted=interrupted,
        )
        actions, errors = {}, []
        for seat, tank in state["tanks"].items():
            if not tank["alive"]:
                continue
            result = decisions.get(seat) or {}
            if (
                result.get("failed")
                or not result.get("action")
                or not models.get(seat)
                or result.get("model") != models[seat]
            ):
                errors.append(f"{seat} {result.get('failed') or '缺少指令'}")
            else:
                actions[seat] = result["action"]
        if errors:
            raise TurnPaused(f"第 {turn} 回合未结算 · {'、'.join(errors)} · 点播放重试")
        return actions, {}

    def control(self, body):
        # Reject archived rules before switching the active match or scheduling calls.
        with self.lock:
            action = body.get("action")
            if action in ("play", "step", "resume"):
                mid = int(body["target"]) if action == "resume" else self.active_id()
                match = self.match_info(mid)
                ricochet.require_playable(self.frame(mid, match["latest"])["state"])
            return super().control(body)


def create_manager():
    return TankManager()
