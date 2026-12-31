"""StarOrbit campaign lifecycle, player controls and multi-phase inference."""

import threading
import time

from aiarena.models.model_names import route_key
from aiarena.matches.match_listing import MatchListing
from aiarena.models import connections
from aiarena.models.catalog import MODELS
from aiarena.supervisor import Supervisor
from games.starorbit.ai.inference import Inference
from games.starorbit import recovery
from games.starorbit.archive import Archive
from games.starorbit.simulation.founding import roster
from games.starorbit.simulation.world import IDS, RULESET


def style(value):
    if value not in ("quality", "custom", "eco", "fast", "balanced", "deep"):
        raise ValueError("无效推理模式")
    return value


BUDGETS = (100000, 150000, 200000)


def budget(value):
    if type(value) is not int or value not in BUDGETS:
        raise ValueError("整局预算仅支持 10、15 或 20 万 Token")
    return value


class StarOrbitManager(Supervisor):
    def __init__(self):
        self.lock = threading.Condition()
        self.ai = Inference()
        self.status = {"running": False, "busy": False, "phase": "", "error": "", "speed": 1}
        self.archive = Archive(defer_recovery=True)
        self._stop_recovery = threading.Event()
        self._recovery = None
        self._match_listing = MatchListing()
        default = {"models": {c: "local" for c in IDS}, "limit": 72}
        if not self.archive.active_id():
            self.archive.select(self.archive.create(7291, default))
        current = self.info(self.archive.active_id())
        last = self.archive.db.execute(
            "SELECT seat,failed,seconds FROM calls WHERE match_id=? AND turn=? AND failed!='' ORDER BY seq DESC LIMIT 1",
            (current["id"], current["latest"] + 1),
        ).fetchone()
        if last:
            reason = last[1]
            if reason == "ValueError":
                reason = "旧记录未保存具体错误"
            self.status["error"] = f"上次推理中断 · {last[0]} · {reason}"

    @property
    def db(self):
        return self.archive.db

    def calls(self, mid, after=0):
        return self.archive.calls(mid, after)

    def frame(self, mid, turn):
        return self.archive.frame(mid, turn)

    def timeline(self, mid, turn=None):
        return self.archive.timeline(mid)

    def variants(self, mid, day, seat, index, dest, tactic):
        with self.lock:
            if not self.info(mid)["result"]:
                raise ValueError("请在对局结束后推演")
            before = self.frame(mid, day - 1)["state"]
            frame = self.frame(mid, day)
        from games.starorbit.tools import counterplay

        return counterplay.variants(before, frame, seat, index, dest, tactic)

    def start(self):
        super().start()
        with self.lock:
            if self._recovery is None and not self._closing and str(self.archive.path) != ":memory:":
                self._recovery = threading.Thread(
                    target=recovery.run, name="orbit-history", daemon=True,
                    args=(self.archive.path, self.archive.restore_trace, self._stop_recovery),
                )
                self._recovery.start()

    def close(self):
        self._stop_recovery.set()
        super().close()
        if self._recovery is not None:
            self._recovery.join()
        self.ai.stop()

    def active_id(self):
        return self.archive.active_id()

    def match_info(self, mid):
        return self.info(mid)

    def info(self, mid):
        m = next((m for m in self.archive.listing() if m["id"] == mid), None)
        if not m:
            raise ValueError("找不到对局")
        return m

    def control(self, body):
        with self.lock:
            self._control(body)

    def _control(self, body):
        action = body["action"]
        mid = self.archive.active_id()
        if body.get("id") != mid:
            raise ValueError("另一窗口已切换对局，请刷新")
        if action == "pause":
            self.status["running"] = False
        elif action in ("branch","conclude"):
            if self.status["busy"] or self.status["running"]:raise ValueError("请先暂停当前战役")
            if action=="branch":
                source=body["source"]
                self.info(source)
                self.archive.select(self.archive.branch(source,body["turn"]))
            else:
                if body.get("turn")!=self.info(mid)["latest"]:raise ValueError("战役进度已更新")
                self.archive.conclude(mid,body["turn"])
            self.status.update(error="",streams={},single=False)
        elif action == "budget":
            if self.status["busy"] or self.status["running"]:
                raise ValueError("调整预算请先暂停")
            if not self.info(mid)["config"].get("targetTokens"):
                raise ValueError("此局未启用整局预算")
            with self.archive.db:
                value=body.get("targetTokens")
                cfg=self.info(mid)["config"]
                if not (cfg.get("mode") in ("long","eternal","conquest") and type(value) is int and value==cfg["targetTokens"]+100000):
                    value=budget(value)
                self.archive.update_config(mid,targetTokens=value)
            self.status["error"] = ""
        elif action == "style":
            with self.archive.db:
                self.archive.update_config(mid, style=style(body["style"]))
        elif action == "seat_model":
            if self.status["busy"] or self.status["running"]:
                raise ValueError("请先暂停并等待在途请求完成")
            match = self.info(mid)
            if match["result"]:
                raise ValueError("对局已结束")
            if match["config"].get("demo"):
                raise ValueError("快速观战使用固定电脑对手")
            seat = body.get("seat")
            key = body.get("model")
            models = dict(match["config"]["models"])
            if seat not in models:
                raise ValueError("未知帝国")
            if key not in MODELS:
                raise ValueError("所选模型不可用，请先在模型设置中启用")
            models[seat] = key
            versions = dict(match["config"].get("versions") or {})
            versions[seat] = MODELS[key]
            with self.archive.db:
                self.archive.update_config(mid, models=models, versions=versions)
            self.status["error"] = ""
        elif action == "speed":
            if body["speed"] not in [0.5, 1, 2, 4]:
                raise ValueError("无效速度")
            self.status["speed"] = body["speed"]
        elif action in ["new", "resume", "play", "step"]:
            if self.status["busy"]:
                raise ValueError("请等待当日结算")
            if action == "new" and body["config"].get("demo") is True:
                from games.starorbit.tools import skirmish

                mid = skirmish.create(self.archive, int(body["seed"]), civilizations=body["config"].get("civilizations") is True)
            elif action == "new":
                data = body["config"]
                conf = {
                    "models": data["models"],
                    "civilizations": data.get("civilizations", True) is True,
                    "style": style(data.get("style", "quality")),
                    "width": data.get("width", 6),
                    "parallel": data.get("parallel", 8),
                    "limit": data["limit"],
                }
                if conf["civilizations"]:
                    if data.get("pauseAt") is not None:
                        day = data["pauseAt"]
                        if type(day) is not int or day < 1:
                            raise ValueError("暂停日期必须为正整数")
                        conf["pauseAt"] = day
                    for key in ("mode","shape","size"):
                        if key in data:
                            conf[key]=data[key]
                if set(conf["models"]) != set(roster(len(conf["models"]))) or any(
                    v not in MODELS for v in conf["models"].values()
                ):
                    raise ValueError("模型配置不可用")
                if type(conf["parallel"]) is not int or not 1 <= conf["parallel"] <= 8:
                    raise ValueError("云端并发上限须为 1 至 8")
                if conf["limit"] not in [48, 64, 72, 96, 128, 192, 256]:
                    raise ValueError("不支持的预算")
                if not 0 < int(body["seed"]) < 2**31:
                    raise ValueError("种子范围为 1 至 2147483647")
                if data.get("targetTokens") is not None and any(
                    "|" in key and not connections.is_lan(route_key(key).partition("|")[0])
                    for key in conf["models"].values()
                ):
                    conf["targetTokens"] = budget(data["targetTokens"])
                if conf.get("mode") in ("eternal","long","conquest") and any(k!="local" for k in conf["models"].values()):
                    conf.setdefault("targetTokens",100000)
                conf["versions"] = {k: MODELS[v] for k, v in conf["models"].items()}
                mid = self.archive.create(int(body["seed"]), conf)
            if action == "resume":
                mid = int(body["target"])
            match = self.info(mid)
            if match["result"]:
                raise ValueError("对局已结束")
            for c, key in match["config"]["models"].items():
                if match["config"].get("demo"):
                    break
                if (
                    key not in MODELS
                    or match["config"].get("versions", {}).get(c, MODELS[key]) != MODELS[key]
                ):
                    raise ValueError("模型不可用，请在模型设置中添加提供商并新建对局，或安装本地模型")
            self.status["streams"] = {}
            self.archive.select(mid)
            self.status.update(running=True, single=action == "step", error="")
        else:
            raise ValueError("未知操作")
        self.lock.notify_all()

    def report(self, stage):
        from games.starorbit.ai.brain import PHASES

        with self.lock:
            self.status["phase"] = stage
            self.ai.phase = PHASES.get(stage, "talk")

    def configure_inference(self, mid, match, s):
        from games.starorbit.ai import cabinet

        active = {}

        def publish(c, thought):
            now = int(time.time() * 1000)
            with self.lock:
                row = active.setdefault(
                    c,
                    {
                        "seat": c,
                        "phase": self.ai.phase,
                        "turn": s["turn"] + 1,
                        "timing": [],
                    },
                )
                row["thought"] = thought
                ticks = row["timing"]
                if not ticks or now - ticks[-1][0] >= 200:
                    ticks.append([now, len(thought)])
                if mid == self.archive.active_id():
                    self.status.setdefault("streams", {})[c] = {
                        k: v for k, v in row.items() if k != "timing"
                    }

        def ensure_active():
            if not self.status["running"] or self.archive.active_id() != mid:
                raise ValueError("已停止派发新请求，继续时复用已完成的云端决策")

        def preflight(costs):
            with self.lock:
                ensure_active()
                target = match["config"].get("targetTokens")
                if not target:
                    return
                # Account completed phases and resumed partial days before parallel dispatch.
                used = self.info(mid)["usage"]
                reserve = sum(costs.values())
                if used["tokens"] + reserve > target:
                    raise ValueError(
                        f"整局预算保护 · 已用 {used['tokens']:,} / {target:,} Token，"
                        f"下一批预留 {reserve:,}。可在用量中调整预算后继续"
                    )

        def reserve(c, cost):
            with self.lock:
                ensure_active()

        def retry_wait(attempt, delay):
            with self.lock:
                ensure_active()
                self.status["phase"] = f"重试 {attempt}/{len(connections.DECISION_DELAYS)}"
                self.lock.wait_for(
                    lambda: not self.status["running"] or self.archive.active_id() != mid, timeout=delay
                )
                ensure_active()

        self.ai.remaining = None
        self.ai.pace = 2000
        # Scope the default reply allowance to budgeted campaigns. An explicit
        # per-game setting, including provider default, still takes precedence.
        self.ai.budgeted_campaign = bool(
            match["config"].get("targetTokens") and s.get("ruleset", 1) >= 21
            and ("age" in s or cabinet.eligible(s, match["config"]))
        )
        if match["config"].get("targetTokens") and (s.get("deadline") or "age" in s):
            seats = sum(not n["dead"] for n in s["nations"].values())
            remaining = match["config"]["targetTokens"] - match["usage"]["tokens"]
            self.ai.pace = remaining // max(1, ((s["deadline"] - s["turn"]) if s["deadline"] else 120) * seats)
            if "age" in s:
                self.ai.remaining = remaining
        self.ai.preflight = preflight
        self.ai.reserve = reserve
        self.ai.retry_wait = retry_wait
        self.ai.publish = publish
        self.ai.style = match["config"].get("style", "custom")
        with self.lock:
            self.ai.resume_truncated = self.archive.truncated_seats(mid, s, match["config"])

        def log_call(c, model, response, error):
            with self.lock, self.archive.db:
                phase = self.ai.phase
                row = active.pop(c, None)
                if row:
                    self.status.get("streams", {}).pop(c, None)
                    response = dict(
                        response,
                        thought=response.get("thought") or row["thought"],
                        timing=row["timing"],
                    )
                    response["timing"].append([int(time.time() * 1000), len(response["thought"])])
                self.archive.record(
                    mid,
                    s["turn"] + 1,
                    c,
                    phase,
                    model,
                    response,
                    error,
                    int(time.time()),
                )

        self.ai.parallel = match["config"].get("parallel", 8)
        self.ai.log = log_call

    def _loop(self):
        while True:
            with self.lock:
                if self._closing:
                    return
                if not self.status["running"]:
                    if not self.lock.wait(timeout=60) and not self.status["running"]:
                        self.ai.stop()
                    continue
                # Starting the idle supervisor must not load the decision engine.
                from games.starorbit.ai import strategy

                mid = self.archive.active_id()
                match = self.info(mid)
                s = self.archive.frame(mid, match["latest"])["state"]
                saved_talk = self.archive.pending_phase(mid, s, match["config"], "talk")
                saved = {
                    p: self.archive.pending_phase(mid, s, match["config"], p)
                    for p in ("joint", "command", "replan", "confirm", "retry")
                }
                if (
                    not saved["command"]
                    and not saved["joint"]
                    and all(
                        n["dead"]
                        or c in saved_talk
                        or (
                            match["config"].get("style") == "quality"
                            and match["config"]["models"][c] != "local"
                            and n.get("standing")
                            and not strategy.wake(s, c)
                        )
                        for c, n in s["nations"].items()
                    )
                ):
                    # Preserve any paid confirmations or retries from a day
                    # on standing orders, even when no main request was sent.
                    saved["action"] = self.archive.pending_phase(mid, s, match["config"], "action")
                self.status.update(busy=True, phase="准备情报")
            try:
                begin = time.monotonic()

                if match["config"].get("demo"):
                    from games.starorbit.tools import skirmish

                    state, trace = skirmish.step(s)
                else:
                    from games.starorbit.ai.brain import turn

                    self.configure_inference(mid, match, s)
                    state, trace = turn(s, match["config"], self.ai, self.report, saved_talk, saved)
                elapsed = time.monotonic() - begin
                with self.lock:
                    self.archive.save(mid, state, trace, elapsed)
                    if mid == self.archive.active_id() and (
                        state["result"] or self.status.get("single")
                        or state["turn"] == match["config"].get("pauseAt")
                    ):
                        self.status["running"] = False
                    self.status.update(busy=False, phase="")
                    print(mid, state["turn"], round(elapsed, 1), state["result"], flush=True)
                    if self.status["running"]:
                        self.lock.wait(
                            timeout=max(
                                0.1,
                                (1.5 if match["config"].get("demo") else 4) / self.status["speed"]
                                - elapsed,
                            )
                        )
            except Exception as exc:  # noqa: BLE001 - keep the local supervisor available after a failed provider call
                with self.lock:
                    if mid != self.archive.active_id():
                        self.status.update(busy=False, phase="")
                        self.ai.stop()
                        continue
                    self.status.update(
                        running=False,
                        busy=False,
                        phase="",
                        error="推理暂停 · " + (str(exc) if type(exc) is ValueError else type(exc).__name__),
                    )
                print("Inference error", type(exc).__name__, flush=True)
                self.ai.stop()

    def status_payload(self, reader=None):
        db = reader.db if reader else self.archive.db
        cache = reader.listing if reader else self._match_listing
        with reader.snapshot() if reader else self.lock:
            active, matches = cache.read(
                db, lambda: (self.archive.active_id(reader=db), self.archive.listing(reader=db))
            )
            data = dict(
                self.status,
                ruleset=RULESET,
                decisionRetries=len(connections.DECISION_DELAYS),
                id=active,
                matches=matches,
                models=MODELS.copy(),
            )
            current = next(m for m in data["matches"] if m["id"] == data["id"])
            if not current["latest"] and current["usage"]["count"]:
                initial = self.archive.frame(current["id"], 0, reader=db)["state"]
                saved = self.archive.pending_talk(current["id"], initial, current["config"], reader=db)
                if saved:
                    from games.starorbit.ai.brain import open_round

                    preview = open_round(initial, saved)[0]
                    data["opening"] = {
                        c: {
                            k: n[k]
                            for k in (
                                "name",
                                "nick",
                                "logo",
                                "paint",
                                "color",
                                "plan",
                                "defaults",
                            )
                            if k in n
                        }
                        for c, n in preview["nations"].items()
                    }
        return data


def create_manager():
    return StarOrbitManager()
