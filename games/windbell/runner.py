"""Private, resumable Windbell matches on the arena's standard match ledger."""

import json
import random
import subprocess
import time
from pathlib import Path

from aiarena.matches.arcade import ArcadeManager, TurnPaused
from aiarena.models import connections
from aiarena.models.catalog import MODELS
from aiarena.paths import PUBLIC, database_path
from games.windbell import guide

CAST = {
    name: place
    for name, _, place in json.loads((PUBLIC / "games/windbell/cast.json").read_text())
}
CAMPUS = {
    name: place
    for name, _, place in json.loads(
        (PUBLIC / "games/windbell/campus-cast.json").read_text()
    )
}
SIM = Path(__file__).with_name("sim.mjs")


def observations(state):
    proc = subprocess.run(
        ["node", str(SIM)],
        input=json.dumps(state, ensure_ascii=False),
        text=True,
        capture_output=True,
        timeout=15,
        check=True,
    )
    return json.loads(proc.stdout)


def local_move(state, seat):
    # A navigation-only baseline, never simulate speech or count a model call.
    turn = state["turn"]
    rng = random.Random(f"{state['seed']}:{turn}:{seat}")
    return {
        "place": rng.choice(guide.places(state.get("scene"))),
        "say": "",
        "plan": "本地散步",
        "reflection": "",
        "importance": 1,
    }


class WindbellManager(ArcadeManager):
    title = "风铃镇"
    player_key = "players"
    summary_keys = ("place", "spoken", "alive")
    default_turns = turn_limit = 28

    def __init__(self, db_path=None, *, preview=False):
        self.preview = preview
        super().__init__(db_path or database_path("windbell"), game="windbell")
        # Checkpoints are game actions, separate from the metadata-only call ledger.
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS call_experiments(
                seq INTEGER PRIMARY KEY, phase TEXT NOT NULL, total INTEGER);
            CREATE TABLE IF NOT EXISTS pending(
                match_id INTEGER, turn INTEGER, seat TEXT, action TEXT,
                PRIMARY KEY(match_id,turn,seat));
            CREATE TRIGGER IF NOT EXISTS windbell_ready AFTER INSERT ON frames BEGIN
                DELETE FROM pending WHERE match_id=NEW.match_id AND turn<=NEW.turn;
            END;
            CREATE TRIGGER IF NOT EXISTS windbell_remove AFTER DELETE ON matches BEGIN
                DELETE FROM pending WHERE match_id=OLD.id;
            END;
        """)

    def initial_match(self):
        default = (
            guide.DEFAULT
            if not self.preview
            and guide.DEFAULT in MODELS
            and guide.DEFAULT in connections.labels()
            else "local"
        )
        self.create(4216, dict.fromkeys(CAST, default), scene="campus")

    def new_options(self, body):
        scene = body.get("scene", "harbor")
        if scene not in ("harbor", "campus"):
            raise ValueError("未知场景")
        return {"scene": scene}

    def available(self, key):
        return key == "local" or isinstance(key, str) and key in connections.labels()

    def validate_models(self, models):
        if (
            not isinstance(models, dict)
            or not 2 <= len(models) <= len(CAST)
            or not models.keys() <= CAST.keys()
        ):
            raise ValueError("请选择 2 至 25 位不同的居民")
        if not all(self.available(key) for key in models.values()):
            raise ValueError("模型已停用，请重新选择")

    def status_payload(self, include_models=True):
        with self.lock:
            status = super().status_payload(False)
            status["pending"] = [
                s
                for (s,) in self.db.execute(
                    "SELECT seat FROM pending WHERE match_id=?", (status["id"],)
                )
            ]
            if include_models:
                status["models"] = connections.labels()
            return status

    def new_state(self, seed, seats, **options):
        scene = options.get("scene", "harbor")
        cast = CAMPUS if scene == "campus" else CAST
        players = {s: {"place": cast[s], "alive": True, "spoken": 0} for s in seats}
        return {
            "turn": 0,
            "scene": scene,
            "seed": seed,
            "seats": seats,
            "history": [],
            "players": players,
        }

    def control(self, body):
        action = body.get("action")
        with self.lock:
            mid = self.active_id()
            if body.get("id", mid) != mid:
                raise ValueError("当前对局已切换，请刷新")
            if action not in ("pause", "speed") and (
                self.status["running"] or self.status["busy"]
            ):
                raise ValueError("请先暂停并等待当前决定完成")
            if action == "new":
                self.validate_models(body.get("models"))
                super().control(dict(body, max_turns=self.default_turns))
                self.status["running"] = False
                return
            if action == "finish":
                with self.db:
                    self.db.execute(
                        "UPDATE matches SET result='手动结束' WHERE id=? AND result=''",
                        (mid,),
                    )
                    self.db.execute("DELETE FROM pending WHERE match_id=?", (mid,))
                self.status.update(error="", streams={})
                return
            if action == "seat_model":
                if not isinstance(body.get("seat"), str):
                    raise ValueError("请选择居民")
                if (
                    self.match_info(mid)["result"]
                    or self.db.execute(
                        "SELECT 1 FROM pending WHERE match_id=? AND seat=?",
                        (mid, body.get("seat")),
                    ).fetchone()
                ):
                    raise ValueError("本时段已决定或对局已结束")
            if action in ("play", "step", "resume"):
                target = int(body["target"]) if action == "resume" else mid
                match = self.match_info(target)
                if match["result"]:
                    raise ValueError("对局已结束")
                models = match["config"]["models"]
                if (
                    body.get("models", models) != models
                    or body.get("latest", match["latest"]) != match["latest"]
                ):
                    raise ValueError("模型或进度已变化，请刷新后再启动")
                if self.preview and any(key != "local" for key in models.values()):
                    raise ValueError("本机预览仅运行本地散步，请在站长大厅启动模型")
                self.validate_models(models)
            super().control(body)

    def _collect_turn(self, mid, state, config):
        turn = state["turn"] + 1
        with self.lock:
            moves = {
                s: json.loads(a)
                for s, a in self.db.execute(
                    "SELECT seat,action FROM pending WHERE match_id=? AND turn=?",
                    (mid, turn),
                )
            }
        views = None
        for seat, key in config["models"].items():
            if seat in moves:
                continue
            if key == "local":
                moves[seat] = local_move(state, seat)
                continue
            if views is None:
                views = observations(state)
            with self.lock:
                if not self.status["running"]:
                    raise TurnPaused("")
                self.status["streams"] = {
                    seat: {
                        "seat": seat,
                        "turn": turn,
                        "started": time.time(),
                        "done": False,
                    }
                }
            action, receipt = guide.decide(key, views[seat], state.get("scene"))
            with self.lock, self.db:
                if receipt is not None:
                    seq = self._record_call(mid, turn, seat, receipt)
                    self.db.execute(
                        "INSERT INTO call_experiments VALUES(?,?,?)",
                        (
                            seq,
                            "windbell-campus-v1"
                            if state.get("scene") == "campus"
                            else "windbell-party-v2",
                            receipt["reported_total"],
                        ),
                    )
                if action:
                    self.db.execute(
                        "INSERT INTO pending VALUES(?,?,?,?)",
                        (mid, turn, seat, json.dumps(action, ensure_ascii=False)),
                    )
            if not action:
                reason = receipt["failed"] if receipt else "线路不可用"
                raise TurnPaused(f"{seat} · {reason}，已保留其他居民的决定")
            moves[seat] = action
        # Receipts are committed once, before moving on to another paid decision.
        return moves, {}

    def simulate(self, state, moves):
        row = []
        for s in state["seats"]:
            action = moves[s]
            state["players"][s]["place"] = action["place"]
            state["players"][s]["spoken"] += int(bool(action["say"]))
            row.append(dict(action, model=action.get("model", "local")))
        state["history"].append(row)
        state["turn"] += 1
        if state["turn"] == self.default_turns:
            state["result"] = "两日结束"
        return state, []


def create_manager():
    return WindbellManager()
