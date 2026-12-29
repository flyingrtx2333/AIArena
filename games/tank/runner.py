"""SQLite-backed supervisor and live stream manager for AI Tank Arena."""

import json

from aiarena.matches.arcade import ArcadeManager, TurnPaused
from aiarena.models.catalog import MODELS
from aiarena.paths import database_path
from games.tank import prompts, ricochet
from games.tank.ai import TurnResume, decide_turn
from games.tank.engine import SEAT_IDS

REPORT_TURNS = 4


def _default_models(count=4):
    cloud = [k for k in MODELS if "|" in k]
    chosen = (
        [cloud[i % len(cloud)] for i in range(count)] if cloud else ["local"] * count
    )
    return {SEAT_IDS[i]: chosen[i] for i in range(count)}


def _parse_call_record(row):
    """Return either an accepted decision or a notice, never execute a proposal."""
    _, model, failed, response, thought, seconds, reasoning = row
    if failed:
        notice = TurnResume(interruption="上次回复被截断。") if "截断" in failed else None
        return None, notice
    record = json.loads(response) if response else {}
    if record.get("rejected"):
        warning = record.get("action_warning") or record.get("self_hit_warning")
        if warning:
            return None, TurnResume(warning=warning, reviews=1,
                                    previous=tuple(record.get("reviewed_order") or ()))
        return None, None
    if record.pop("adjusted", False):
        return None, None
    record.pop("raw", None)
    return {
        "model": model, "action": record, "failed": "", "thought": thought,
        "seconds": seconds, "reasoning_tokens": reasoning,
    }, None


class TankManager(ArcadeManager):
    title = "坦克"
    player_key = "tanks"
    summary_keys = ("score", "kills", "hp", "max_hp", "alive", "ko_turn")
    default_seed = 8842
    default_models = staticmethod(_default_models)
    new_state = staticmethod(ricochet.create)
    simulate = staticmethod(ricochet.step)
    decide_turn = staticmethod(decide_turn)

    def __init__(self):
        super().__init__(database_path("tank"))
        if "trace" not in {r[1] for r in self.db.execute("PRAGMA table_info(calls)")}:
            self.db.execute("ALTER TABLE calls ADD COLUMN trace BLOB")

    def status_payload(self, include_models=True):
        data = super().status_payload(include_models)
        data["new_match_rules"] = ricochet.NEW_RULES.copy()
        return data

    def _resume_calls(self, mid, turn, models):
        # Bind both the accepted order and any review budget to this exact
        # model and turn. A replacement must not inherit another player's call.
        with self.lock:
            rows = self.db.execute(
                "SELECT seat,COALESCE(cast_model,model),failed,response,thought,seconds,reasoning_tokens "
                "FROM calls WHERE match_id=? AND turn=? ORDER BY seq", (mid, turn),
            ).fetchall()
        pending, notices = {}, {}
        for row in rows:
            seat, model = row[:2]
            if models.get(seat) != model:
                continue
            decision, notice = _parse_call_record(row)
            if decision:
                pending[seat] = decision
            if notice:
                prior = notices.get(seat, TurnResume())
                if notice.interruption:
                    notices[seat] = prior._replace(interruption=notice.interruption)
                else:
                    notices[seat] = notice._replace(reviews=prior.reviews + 1)
        return pending, notices

    def _pending(self, mid, turn, models):
        return self._resume_calls(mid, turn, models)[0]

    def _interrupted(self, mid, turn, models):
        return self._resume_calls(mid, turn, models)[1]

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

        def save(seat, row):
            # Account for every attempt, including invalid replies. A player
            # who already answered must not be charged again on resume.
            with self.lock, self.db:
                seq = self._record_call(mid, turn, seat, row)
                if row.get("trace"):
                    self.db.execute("UPDATE calls SET trace=? WHERE seq=?", (row["trace"], seq))

        pending, resumed = self._resume_calls(mid, turn, models)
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
            resumed=resumed,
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
