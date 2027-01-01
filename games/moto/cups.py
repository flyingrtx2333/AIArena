"""Championship preparation runs on the arcade worker, without advancing race turns."""

import io
import json
import time
import zipfile

from aiarena.matches import strategy
from aiarena.matches.arcade import TurnPaused
from aiarena.matches.strategy_sandbox import BadStrategy
from aiarena.models.model_names import route_key
from games.moto import engine, policies, series


def stage_archive(cup, frame, turn=None):
    """One standalone replay per stage, retaining the original turn and standings."""
    if not cup["latest"] or (turn is not None and not 1 <= turn <= cup["latest"]):
        raise ValueError("没有可导出的分站")
    turns = [turn] if turn is not None else range(1, cup["latest"] + 1)
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for n in turns:
            data = dict(format="aiarena-moto-championship-v1", championship=cup, stages=[frame(cup["id"], n)])
            archive.writestr(f"moto-championship-{cup['id']}-stage-{n}.json",
                             json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    return buffer.getvalue()


class Championships:
    def __init__(self, manager):
        self.manager = manager
        self.job = None
        self.revising = None
        # None requests all missing drafts on the first pass. Later passes
        # carry only the author seats explicitly selected by the owner.
        self.pending = None
        self.writing = {}
        with manager.db as db:
            db.execute("""CREATE TABLE IF NOT EXISTS moto_cups (
                match_id INTEGER PRIMARY KEY, name TEXT NOT NULL,
                started INTEGER NOT NULL DEFAULT 0, trial TEXT, skipped TEXT)""")
            if "skipped" not in {r[1] for r in db.execute("PRAGMA table_info(moto_cups)")}:
                db.execute("ALTER TABLE moto_cups ADD COLUMN skipped TEXT")
            # Older championships kept their title only in the private cup table.
            db.execute("""UPDATE matches SET config=json_set(config, '$.cup_name', c.name)
                          FROM moto_cups c WHERE matches.id=c.match_id AND c.name!=''
                          AND json_extract(config, '$.cup_name') IS NULL""")
            db.execute("""CREATE TRIGGER IF NOT EXISTS clear_moto_cups AFTER DELETE ON matches
                BEGIN DELETE FROM moto_cups WHERE match_id=old.id; END""")

    def _entry(self, mid):
        return self.manager.db.execute(
            "SELECT name, started, trial, skipped FROM moto_cups WHERE match_id=?", (mid,)
        ).fetchone()

    def _skip_and_start(self, info, failed):
        """Freeze the reduced grid. Keep receipts and original seat IDs for replay and audit."""
        m = self.manager
        mid = info["id"]
        config = info["config"]
        codes = m.strategies(mid)
        missing = [k for k in config["seats"] if not codes[k]]
        if not missing or failed != missing or info["latest"]:
            raise ValueError("参赛状态已变化，请刷新后重新确认")
        models = {k: v for k, v in config["models"].items() if k not in missing}
        if len(models) < 2:
            raise ValueError("至少需要 2 名已就绪车手才能开赛")
        rules = series.subset(config.get("series"), models)
        if rules:
            if rules.get("teams") and len(models) < 4:
                raise ValueError("至少需要两支完整车队才能开赛")
            config["series"] = rules
        skipped = {k: config["models"][k] for k in missing}
        config = dict(config, seats=list(models), models=models)
        start = m.new_state(info["seed"], config["seats"], config["max_turns"],
                            duels=config.get("duels"), collisions=config.get("collisions"),
                            ragdoll=config.get("ragdoll"), reactions=config.get("reactions"),
                            soft=config.get("soft"), extended=config.get("extended"),
                            handling=config.get("handling"), impact=config.get("impact"), series=rules)
        with m.db:
            m.db.execute("UPDATE moto_cups SET skipped=?, started=1 WHERE match_id=?", (json.dumps(skipped), mid))
            m.db.execute("UPDATE matches SET config=? WHERE id=?", (json.dumps(config), mid))
            m.db.execute("UPDATE frames SET state=? WHERE match_id=? AND turn=0", (json.dumps(start), mid))

    def _retry(self, mid, body):
        detail = self.detail(mid)
        eligible = {p["seat"]: p["attempts"] for p in detail["players"] if p["can_retry"]}
        if "seat" in body:
            seat = body["seat"]
            if not isinstance(seat, str) or seat not in eligible:
                raise ValueError("该车手当前无法重写")
            eligible = {seat: eligible[seat]}
        # A confirmation must not pick up newly failed riders or charge a
        # second time if another tab has already retried the same draft.
        if not eligible or body.get("attempts", eligible) != eligible:
            raise ValueError("策略状态已变化，请刷新后重试")
        limit = body.get("limit", 0)
        if type(limit) is not int or limit not in (0, 8192, 16384, 32768):
            raise ValueError("重写输出上限无效")
        budget = detail["config"].get("budget", 0)
        if budget and limit > budget:
            raise ValueError("不能超过赛事输出上限")
        queued = {p["seat"]: p["retry_limit"] or limit for p in detail["players"] if p["seat"] in eligible}
        if detail["busy"]:
            # The same cup's active writer pool owns this queue under m.lock.
            self.pending.update(queued)
            self.manager.lock.notify_all()
            return None
        self.job = "prepare"
        self.pending = queued
        return {"action": "resume", "target": mid}

    def command(self, body):
        """Called under manager.lock. All writes go through the existing worker."""
        m = self.manager
        action = body["action"]
        if action == "cup_pause":
            if body.get("target") != m.active_id() or self.job != "race":
                raise ValueError("赛事状态已变化，请刷新")
            return {"action": "pause"}
        mid = body.get("target")
        if action != "cup_new" and (type(mid) is not int or not 0 < mid < 2**63):
            raise ValueError("赛事编号无效")
        if action == "cup_retry":
            return self._retry(mid, body)
        if m.status["running"] or m.status["busy"]:
            raise ValueError("已有赛事进行中，请等当前任务结束")
        if action == "cup_new":
            name = body.get("name", "")
            if not isinstance(name, str) or len(name.strip()) > 60:
                raise ValueError("赛事名称最多 60 个字符")
            if body.get("stages") not in (3, 6):
                raise ValueError("锦标赛请选择三站或六站")
            self.job = "prepare"
            self.pending = None
            return dict(body, action="new", cup_name=name.strip())
        info = m.match_info(mid)
        if action == "cup_rematch":
            return self._rematch(info)
        if info["result"] or info["config"]["max_turns"] < 2:
            raise ValueError("该赛事不可操作")
        entry = self._entry(mid)
        if entry and not entry[1]:
            missing = not all(m.strategies(mid).values())
            if action == "cup_skip" and missing and not entry[2]:
                self._skip_and_start(info, body.get("failed"))
                self.job = "race"
            elif action == "cup_trial" and not missing and not entry[2]:
                self.job = "trial"
            elif action == "cup_revise" and not missing and entry[2]:
                seat = body.get("seat")
                if not any(p["seat"] == seat and p["can_revise"] for p in self.detail(mid)["players"]):
                    raise ValueError("请选择尚未修改过策略的模型")
                self.job = "revise"
                self.revising = seat
            elif action == "cup_start" and not missing:
                with m.db:
                    m.db.execute("UPDATE moto_cups SET started=1 WHERE match_id=?", (mid,))
                self.job = "race"
            else:
                raise ValueError("请检查策略提交状态")
        elif action == "cup_resume":
            self.job = "race"
        else:
            raise ValueError("请检查赛事状态")
        return {"action": "resume", "target": mid}

    def _rematch(self, info):
        """Copy signed-off scripts and rivalry counters, never scores or usage receipts."""
        m, old, config = self.manager, info["id"], info["config"]
        if not info["result"] or config["max_turns"] < 2:
            raise ValueError("请在锦标赛结束后发起复仇赛")
        last = m.frame(old, info["latest"])["state"]
        codes = m.strategies(old)
        if not last.get("rivals") or not all(codes.values()):
            raise ValueError("原赛事缺少交手记录或策略")
        seats = config["seats"]
        keys = dict(zip(seats, engine.SEATS))
        models = {keys[k]: config["models"][k] for k in seats}
        rules = config.get("series", {})
        tour = dict(mode=rules.get("mode", "race"), world=rules.get("world", "tour"),
                    bikes={keys[k]: v for k, v in rules.get("bikes", {}).items()})
        mid = m.create(info["seed"] ^ 0x3D5, models, stages=config["max_turns"],
                       cup_name=f"复仇赛 · #{old}", tour=tour)
        state = m.frame(mid, 0)["state"]
        state["rivals"] = {keys[k]: {keys[o]: row for o, row in last["rivals"][k].items()
                                     if o in keys} for k in seats}
        with m.db:
            m.db.execute("UPDATE frames SET state=? WHERE match_id=? AND turn=0", (json.dumps(state), mid))
            m.db.executemany("INSERT INTO moto_scripts VALUES(?,?,?)",
                             [(mid, keys[k], codes[k]) for k in seats if models[k] == "local" or
                              not any(route_key(models[keys[i]]) == route_key(models[keys[k]]) for i in seats if i < k)])
            m.db.execute("UPDATE matches SET config=json_set(config,'$.rematch',?) WHERE id=?", (old, mid))
        self.job, self.pending = "prepare", None
        return {"action": "resume", "target": mid}

    def _practice(self, state, codes):
        practice = engine.initial(state["seed"] ^ 0x51E77A, state["seats"], 1, duels="rivals" in state,
                                  collisions=bool(state.get("collisions")), ragdoll=bool(state.get("ragdoll")),
                                  reactions=bool(state.get("reactions")), soft=bool(state.get("soft")),
                                  extended=bool(state.get("extended")), rules=state.get("series"),
                                  handling=bool(state.get("handling")), impact=bool(state.get("impact")))
        if state.get("series") and state.get("rivals"):
            practice["rivals"] = state["rivals"]
        result, _ = self.manager.simulate(practice, codes)
        return result["scores"][0]

    def _revise(self, mid, state, codes, config, trial):
        seat = self.revising
        models = config["models"]
        group = [k for k, v in models.items() if v != "local" and route_key(v) == route_key(models[seat])]
        view = engine.opening_view(state, seat)
        retest = None

        def review(code):
            nonlocal retest
            result = self._practice(state, {**codes, **dict.fromkeys(group, code)})
            if not any(r["fault"] for r in result if r["seat"] in group):
                retest = result
            return {"adopted": retest is not None}

        def save(row, code, trace):
            self.manager.save_submission(mid, seat, row, code, trace, retest)

        try:
            policies.generate(models[seat], view, config["max_turns"], save, config["budget"],
                              draft=codes[seat], trial=trial, review=review)
        except BadStrategy as exc:
            raise TurnPaused(str(exc), public_error="修改失败，保留初稿") from exc

    def before_grid(self, mid, state, codes, config):
        """Only an explicit start may write official scores. Trials use a different course."""
        m = self.manager
        with m.lock:
            entry = self._entry(mid)
            if not entry or entry[1]:
                return
        if self.job == "trial":
            scores = self._practice(state, codes)
            with m.lock, m.db:
                m.db.execute("UPDATE moto_cups SET trial=? WHERE match_id=?", (json.dumps(scores), mid))
        elif self.job == "revise":
            self._revise(mid, state, codes, config, json.loads(entry[2]))
        # Stop at the operator checkpoint. A clean pause has no error message.
        raise TurnPaused("")

    def _phase(self, match, started, ready):
        m = self.manager
        if match["result"]:
            return "finished"
        if match["id"] == m.active_id() and (m.status["running"] or m.status["busy"]):
            if started:
                return "racing" if m.status["running"] else "pausing"
            return {"trial": "testing", "revise": "revising"}.get(self.job, "writing")
        if started:
            return "paused"
        return "ready" if ready else "failed"

    def listing(self):
        m = self.manager
        with m.lock:
            # Include championships from before the preparation desk was added.
            rows = m.db.execute("""
                SELECT m.id,m.created,m.latest,m.result,m.winner,m.config,c.name,c.started,
                    (SELECT count(*) FROM moto_scripts s WHERE s.match_id=m.id)
                FROM matches m LEFT JOIN moto_cups c ON c.match_id=m.id
                WHERE json_extract(m.config,'$.max_turns')>1 ORDER BY m.id DESC""")
            cups = []
            for mid, created, latest, result, winner, raw, name, started, saved in rows:
                config = json.loads(raw)
                models = config["models"]
                writers = {route_key(v) for v in models.values() if v != "local"}
                needed = len(writers) + list(models.values()).count("local")
                cup = dict(id=mid, name=name, created=created, latest=latest, result=result,
                           winner=winner, config=config)
                cup["phase"] = self._phase(cup, started is None or started, saved >= needed or not writers)
                cups.append(cup)
            return {"cups": cups, "busy": m.status["running"] or m.status["busy"]}

    def detail(self, mid):
        m = self.manager
        with m.lock:
            info = m.match_info(mid)
            if info["config"]["max_turns"] < 2:
                raise ValueError("不是锦标赛")
            name, started, trial, raw_skipped = self._entry(mid) or ("", True, None, None)
            skipped = json.loads(raw_skipped) if raw_skipped else {}
            active = m.active_id() == mid
            codes = m.strategies(mid)
            phase = self._phase(info, started, all(codes.values()))
            busy = bool(m.status["busy"] or m.status["running"])
            preparing = phase == "writing" and self.job == "prepare" and bool(self.pending or self.writing)
            accepting = not started and not info["result"] and (not busy or preparing)
            writers, players = {}, []
            for seat, key in sorted({**info["config"]["models"], **skipped}.items()):
                local = key == "local"
                author = seat if local else writers.setdefault(route_key(key), seat)
                attempts, seconds, tokens, error = 0, 0, None, ""
                revision = ""
                for duration, inp, out, failed, response in m.db.execute("""
                        SELECT seconds,input_tokens,output_tokens,failed,response FROM calls
                        WHERE match_id=? AND seat=? ORDER BY seq""", (mid, author)):
                    attempts += 1
                    seconds += duration or 0
                    if inp is not None or out is not None:
                        tokens = (tokens or 0) + (inp or 0) + (out or 0)
                    error = failed
                    receipt = json.loads(response)
                    if receipt.get("revision"):
                        revision = "adopted" if not failed and receipt.get("validation", {}).get("adopted") else "kept"
                if seat in skipped:
                    status = "skipped"
                elif phase == "revising" and author == self.revising:
                    status = "revising"
                elif codes[seat]:
                    status = "local" if local else "ready"
                elif phase == "writing" and (self.pending is None or author in self.pending):
                    status = "pending"
                elif phase == "writing" and author in self.writing:
                    status = "writing"
                    attempts += 1
                    seconds += time.monotonic() - self.writing[author]
                else:
                    status = "failed"
                can_retry = accepting and status == "failed" and seat == author and not local
                retry_limit = 0
                if can_retry:
                    # Model settings may have changed since this cup was created.
                    configured = strategy.common_budget("moto", {seat: key})
                    retry_limit = min(filter(None, (configured, info["config"].get("budget"))), default=0)
                players.append(dict(seat=seat, author=author, phase="archived" if info["config"].get("archive_only") else status, attempts=attempts,
                                    seconds=round(seconds, 2), tokens=tokens,
                                    can_retry=can_retry, retry_limit=retry_limit,
                                    revision=revision, can_revise=bool(trial and phase == "ready"
                                        and not local and author == seat and not revision),
                                    error=error if status == "failed" else ""))
            frame = m.frame(mid, info["latest"])["state"]
            error = m.status["error"] if active else ""
            if phase == "failed" and all(p["error"] for p in players if p["phase"] == "failed"):
                error = ""  # The rows already contain the failure details.
            return dict(info, name=name, phase=phase, players=players, skipped=skipped, scores=frame["scores"],
                        standings=frame["standings"], riders=frame["riders"],
                        teams=frame.get("teamStandings", []),
                        trial=json.loads(trial) if trial else None,
                        error=error, busy=busy)
