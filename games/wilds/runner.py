"""Live backend runtime for Cloudcape (wilds). Manual end only."""

import json
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from aiarena.matches.arcade import ArcadeManager, TurnPaused
from aiarena.models import connections
from aiarena.paths import database_path
from games.wilds import guide, snapshot

SIM_PATH = Path(__file__).with_name("sim.mjs")


def _run_sim(payload):
    proc = subprocess.run(
        ["node", str(SIM_PATH)],
        input=json.dumps(payload, ensure_ascii=False),
        text=True,
        capture_output=True,
        timeout=30,
        check=False,
    )
    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout or f"exit {proc.returncode}").strip()
        raise RuntimeError(f"云岬原野模拟失败: {err[:240]}")
    return json.loads(proc.stdout)


def _finish_summary(latest, site):
    blocks = site.get("blocks", 0)
    highest = site.get("highest", 0)
    covered = site.get("covered", 0)
    text = f"手动结束 · {latest} 轮 · {blocks} 块 · 最高 {highest} 层"
    if covered:
        text += f" · 城门 {covered} 格"
    return text


class WildsManager(ArcadeManager):
    title = "云岬原野"
    player_key = "players"
    summary_keys = ("built", "alive")
    default_seed = 906
    default_turns = 0

    def __init__(self, db_path=None):
        self._finish_after = False
        self._seat_history = {}
        self._vision_disabled = set()
        super().__init__(db_path or database_path("wilds"), game="wilds")

    @staticmethod
    def default_models(count=3):
        labels = connections.labels()
        if guide.FREE in labels:
            key = guide.FREE
        elif guide.KIMI in labels:
            key = guide.KIMI
        elif labels:
            key = next(iter(labels))
        else:
            key = guide.KIMI
        return dict.fromkeys(guide.PLAYERS[:count], key)

    def available(self, key):
        return isinstance(key, str) and key in connections.labels()

    def validate_models(self, models):
        if not isinstance(models, dict) or list(models) != list(guide.PLAYERS):
            raise ValueError("云岬原野须为小栎、阿澈、南星三人")
        if any(not self.available(key) for key in models.values()):
            raise ValueError("存在不可用的模型")

    def initial_match(self):
        self.create(self.default_seed, self.default_models(3), max_turns=0, scenario="island")

    def new_options(self, body):
        scenario = body.get("scenario", "island")
        if not isinstance(scenario, str) or scenario not in guide.LIVE_RULES:
            raise ValueError("无效初始条件")
        return {"scenario": scenario, "vision": bool(body.get("vision", True))}

    def new_state(self, seed, seats, max_turns=0, scenario="joint", **_options):
        return _run_sim(
            {
                "seed": seed,
                "scenario": scenario,
                "history_turns": [],
                "next_decisions": None,
            }
        )

    def acting_seats(self, state):
        return list(guide.PLAYERS)

    def simulate(self, cur, actions):
        next_decisions = [actions[name] for name in guide.PLAYERS]
        nxt = _run_sim(
            {
                "seed": cur.get("seed", self.default_seed),
                "scenario": cur.get("scenario", "joint"),
                "history_turns": cur.get("all_turns", []),
                "next_decisions": next_decisions,
            }
        )
        events = nxt.pop("events", [])
        with self.lock:
            if self._finish_after:
                self._finish_after = False
                nxt["result"] = _finish_summary(nxt["turn"], nxt.get("site") or {})
                self.status["running"] = False
            elif (
                cur.get("scenario") != "island"
                and len(nxt.get("all_turns", [])) >= 3
                and all(all((d or {}).get("act") == "wait" for d in turn) for turn in nxt["all_turns"][-3:])
            ):
                self.status["running"] = False
                self.status["error"] = "连续 3 轮全员停留，已自动暂停"
        return nxt, events

    def _turn_image(self, mid, state, config):
        if state.get("scenario") == "island" or not config.get("vision", True):
            return None
        voxels = state.get("voxels") or []
        if not voxels:
            return None
        players = {}
        for name, obs in (state.get("observations") or {}).items():
            here = obs.get("here") or {}
            at = here.get("at") or [0, 0]
            players[name] = [at[0], at[1], here.get("h", 1)]
        try:
            return snapshot.render_isometric_b64(voxels, players, size=384)
        except Exception:  # noqa: BLE001
            return None

    def _collect_turn(self, mid, state, config):
        """Record failed attempts too, attach vision snapshot, and keep prefix-stable history."""
        scenario = config.get("scenario", state.get("scenario", "joint"))
        models = config["models"]
        next_turn = state["turn"] + 1
        observations = state.get("observations") or {}
        shared_image = self._turn_image(mid, state, config)

        def run_seat(seat):
            key = models[seat]
            obs = observations[seat]
            hist_key = (mid, seat)
            hist = self._seat_history.get(hist_key, [])
            if len(hist) >= 24:
                hist = []
            use_image = shared_image if key not in self._vision_disabled else None
            attempts = []
            last_error = ""
            for attempt in range(2):

                def _pub(text, seat=seat):
                    self._publish(seat, text)

                decision = guide.choose_seat(
                    key,
                    scenario,
                    next_turn,
                    obs,
                    publish=_pub,
                    retry=attempt > 0,
                    last_error=last_error,
                    history_messages=hist,
                    image_b64=use_image,
                )
                if decision.get("vision_unsupported"):
                    self._vision_disabled.add(key)
                    use_image = None
                attempts.append(decision)
                if not decision["failed"]:
                    break
                last_error = decision["failed"]
            if (
                not attempts[-1]["failed"]
                and attempts[-1].get("user_text")
                and attempts[-1].get("response")
            ):
                self._seat_history[hist_key] = [
                    *hist,
                    {"role": "user", "content": attempts[-1]["user_text"]},
                    {"role": "assistant", "content": attempts[-1]["response"]},
                ]
            self._on_done(seat, attempts[-1])
            return seat, attempts

        results = {}
        with ThreadPoolExecutor(max_workers=3) as pool:
            for seat, attempts in pool.map(run_seat, guide.PLAYERS):
                results[seat] = attempts
        failed = [(s, attempts[-1]["failed"]) for s, attempts in results.items() if attempts[-1]["failed"]]
        if failed:
            with self.lock, self.db:
                for seat, attempts in results.items():
                    for d in attempts:
                        self._record_call(mid, next_turn, seat, d)
                self.db.commit()
            summary = "；".join(f"{s}（{reason}）" for s, reason in failed)
            raise TurnPaused(
                f"{summary}，请点击继续重试",
                public_error="本轮决策中断，请等待重试",
            )
        # Save extra failed first attempts immediately so usage stays accurate.
        extras = [(s, d) for s, attempts in results.items() for d in attempts[:-1]]
        if extras:
            with self.lock, self.db:
                for seat, d in extras:
                    self._record_call(mid, next_turn, seat, d)
                self.db.commit()
        decisions = {s: attempts[-1] for s, attempts in results.items()}
        return {s: d["action"] for s, d in decisions.items()}, decisions

    def decide_turn(self, state, config, publish=None, on_done=None):
        scenario = config.get("scenario", state.get("scenario", "joint"))
        models = config["models"]
        next_turn = state["turn"] + 1
        observations = state.get("observations") or {}

        def run_seat(seat):
            key = models[seat]
            obs = observations[seat]
            last_decision = None
            last_error = ""
            for attempt in range(2):

                def _pub(text, seat=seat):
                    if publish:
                        publish(seat, text)

                decision = guide.choose_seat(
                    key,
                    scenario,
                    next_turn,
                    obs,
                    publish=_pub if publish else None,
                    retry=attempt > 0,
                    last_error=last_error,
                )
                last_decision = decision
                if not decision["failed"]:
                    break
                last_error = decision["failed"]
            if on_done:
                on_done(seat, last_decision)
            return seat, last_decision

        decisions = {}
        with ThreadPoolExecutor(max_workers=3) as pool:
            for seat, decision in pool.map(run_seat, guide.PLAYERS):
                decisions[seat] = decision
        failed = [(s, d["failed"]) for s, d in decisions.items() if d["failed"]]
        if failed:
            summary = "；".join(f"{s}（{reason}）" for s, reason in failed)
            raise TurnPaused(
                f"{summary}，请点击继续重试",
                public_error="本轮决策中断，请等待重试",
            )
        return decisions

    def _apply_finish(self, mid):
        m = self.match_info(mid)
        if m["result"]:
            raise ValueError("对局已结束")
        row = self.db.execute(
            "SELECT state FROM frames WHERE match_id=? AND turn=?",
            (mid, m["latest"]),
        ).fetchone()
        state = json.loads(row[0]) if row else {}
        result = _finish_summary(m["latest"], state.get("site") or {})
        state["result"] = result
        with self.db:
            if row:
                self.db.execute(
                    "UPDATE frames SET state=? WHERE match_id=? AND turn=?",
                    (json.dumps(state, ensure_ascii=False), mid, m["latest"]),
                )
            self.db.execute(
                "UPDATE matches SET winner='', result=? WHERE id=?",
                (result, mid),
            )
        self.status.update(running=False, single=False, error="", streams={})
        self._finish_after = False
        self.lock.notify_all()

    def control(self, body):
        action = body.get("action")
        if action == "new":
            with self.lock:
                if self.status["busy"]:
                    raise ValueError("正在结算当前回合，请稍候")
                raw_models = body.get("models") or self.default_models(3)
                self.validate_models(raw_models)
                seed = int(body.get("seed", int(time.time()) % 1000000))
                if not -(2**63) <= seed < 2**63:
                    raise ValueError("种子超出范围")
                self._finish_after = False
                self.create(seed, raw_models, max_turns=0, **self.new_options(body))
                self.status.update(running=True, single=False, error="", streams={})
                self.lock.notify_all()
                return
        if action == "finish":
            with self.lock:
                if self.status["busy"]:
                    self.status["running"] = False
                    self._finish_after = True
                    self.lock.notify_all()
                    return
                self._apply_finish(self.active_id())
                return
        super().control(body)


def create_manager():
    return WildsManager()
