"""SQLite-backed supervisor and live stream manager for AI Tank Arena."""

import json

from aiarena.matches.arcade import ArcadeManager, TurnPaused
from aiarena.models.catalog import MODELS
from aiarena.paths import database_path
from games.tank import ricochet
from games.tank.ai import TurnResume, decide_turn
from games.tank.engine import ACTIONS, SEAT_IDS, step_turn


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
    decide_turn = staticmethod(decide_turn)

    def __init__(self):
        super().__init__(database_path("tank"))
        if "trace" not in {r[1] for r in self.db.execute("PRAGMA table_info(calls)")}:
            self.db.execute("ALTER TABLE calls ADD COLUMN trace BLOB")
        self._upgrade_unplayed_legacy()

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

    @staticmethod
    def simulate(state, actions):
        if state.get("mode") == "ricochet":
            return ricochet.step(state, actions)
        for seat, tank in state["tanks"].items():
            if tank["alive"] and (actions.get(seat) or {}).get("action") not in ACTIONS:
                raise ValueError(f"{seat} 缺少合法指令")
        return step_turn(state, actions)

    def _upgrade_unplayed_legacy(self):
        mid = self.active_id()
        if not mid:
            return
        row = self.db.execute(
            "SELECT seed, config, latest FROM matches WHERE id=?",
            (mid,),
        ).fetchone()
        if not row or row[2] != 0:
            return
        seed, config_raw, _ = row
        call_count = self.db.execute(
            "SELECT COUNT(*) FROM calls WHERE match_id=?",
            (mid,),
        ).fetchone()[0]
        if call_count > 0:
            return
        frame_row = self.db.execute(
            "SELECT state FROM frames WHERE match_id=? AND turn=0",
            (mid,),
        ).fetchone()
        if not frame_row:
            return
        state = json.loads(frame_row[0])
        if state.get("mode") == "ricochet":
            return
        cfg = json.loads(config_raw)
        seats = (
            cfg.get("seats") or list((cfg.get("models") or {}).keys()) or list(SEAT_IDS)
        )
        max_turns = int(cfg.get("max_turns") or 80)
        new_state = ricochet.create(seed, seats=seats, max_turns=max_turns)
        self.db.execute(
            "UPDATE frames SET state=?, events='[]' WHERE match_id=? AND turn=0",
            (json.dumps(new_state, ensure_ascii=False), mid),
        )
        self.db.commit()


def create_manager():
    return TankManager()
