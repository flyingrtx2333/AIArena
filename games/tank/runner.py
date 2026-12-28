"""SQLite-backed supervisor and live stream manager for AI Tank Arena."""

import json
import os
from pathlib import Path

from games.arcade import ArcadeManager, TurnPaused
from games.tank import ricochet
from games.tank.ai import TurnResume, decide_turn
from games.tank.engine import ACTIONS, SEAT_IDS, step_turn
from provider import MODELS, ROOT


def _db_path():
    if os.environ.get("ORBIT_TANK_DB"):
        return Path(os.environ["ORBIT_TANK_DB"])
    if os.environ.get("ORBIT_DB"):
        return Path(os.environ["ORBIT_DB"]).parent / "tank.db"
    return ROOT / "runs" / "tank.db"


def _default_models(count=4):
    cloud = [k for k in MODELS if "|" in k]
    chosen = (
        [cloud[i % len(cloud)] for i in range(count)] if cloud else ["local"] * count
    )
    return {SEAT_IDS[i]: chosen[i] for i in range(count)}


class TankManager(ArcadeManager):
    title = "坦克"
    player_key = "tanks"
    summary_keys = ("score", "kills", "hp", "max_hp", "alive", "ko_turn")
    default_seed = 8842
    default_models = staticmethod(_default_models)
    new_state = staticmethod(ricochet.create)
    decide_turn = staticmethod(decide_turn)

    def __init__(self):
        super().__init__(_db_path())
        self._upgrade_unplayed_legacy()

    def status_payload(self, include_models=True):
        data = super().status_payload(include_models)
        data["new_match_rules"] = ricochet.NEW_RULES.copy()
        return data

    def _pending(self, mid, turn, models):
        # A pending turn has calls but no frame yet. Bind an accepted move to
        # its original player, even across pause, restart or a model switch.
        with self.lock:
            rows = self.db.execute(
                "SELECT seat,model,response,thought,seconds,reasoning_tokens "
                "FROM calls WHERE match_id=? AND turn=? AND failed='' ORDER BY seq",
                (mid, turn),
            ).fetchall()
        pending = {}
        for seat, model, response, thought, seconds, reasoning in rows:
            if models.get(seat) != model:
                continue
            action = json.loads(response)
            if action.pop("adjusted", False) or action.get("rejected"):
                continue
            action.pop("raw", None)
            pending[seat] = {
                "model": model,
                "action": action,
                "failed": "",
                "thought": thought,
                "seconds": seconds,
                "reasoning_tokens": reasoning,
            }
        return pending

    def _interrupted(self, mid, turn, models):
        # Never reward a high output peak with a larger budget on later frames.
        # Only the same model resuming this exact decision inherits its notice.
        with self.lock:
            rows = self.db.execute(
                "SELECT seat,model,failed,response FROM calls "
                "WHERE match_id=? AND turn=? ORDER BY seq", (mid, turn),
            ).fetchall()
        notices = {}
        for seat, model, failed, response in rows:
            if model != models.get(seat):
                continue
            notice = notices.get(seat, TurnResume())
            if "截断" in failed:
                notices[seat] = notice._replace(interruption="上次回复被截断。")
            elif not failed and response:
                record = json.loads(response)
                if record.get("rejected"):
                    warning = record.get("action_warning") or record.get("self_hit_warning", "")
                    if warning:
                        notices[seat] = TurnResume(
                            warning=warning, reviews=notice.reviews + 1,
                            previous=tuple(record.get("reviewed_order", ())),
                        )
        return notices

    def _collect_turn(self, mid, state, config):
        turn = state["turn"] + 1
        models = config["models"]

        def save(seat, row):
            # Account for every attempt, including invalid replies. A player
            # who already answered must not be charged again on resume.
            with self.lock, self.db:
                self._record_call(mid, turn, seat, row)

        decisions = self.decide_turn(
            state,
            config,
            publish=self._publish,
            on_done=self._on_done,
            on_attempt=save,
            pending=self._pending(mid, turn, models),
            resumed=self._interrupted(mid, turn, models),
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


manager = TankManager()
