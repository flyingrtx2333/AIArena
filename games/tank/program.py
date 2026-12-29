"""One private JS strategy per match, seat and model. Only the generator calls the LLM."""

import importlib.util
import json
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from functools import lru_cache
from pathlib import Path

from aiarena.matches.arcade import TurnPaused
from games.tank import ai, prompts, traces

HERE = Path(__file__).resolve().parent
MAX_CODE = 32000


class BadStrategy(Exception):
    """Only fixed, safe messages are displayed by the control API."""


@lru_cache(maxsize=1)
def _worker():
    package = importlib.util.find_spec("quickjs")
    if sys.platform != "darwin" or not package or not importlib.util.find_spec("numpy"):
        raise BadStrategy("编程沙盒不可用")
    return (
        sys.executable,
        "-I",
        "-S",
        "-B",
        str(HERE / "program_worker.py"),
        str(Path(package.origin).resolve().parent.parent),
    )


def _evaluate(source):
    try:
        run = subprocess.run(
            _worker(),
            input=source.encode(),
            capture_output=True,
            env={},
            cwd="/",
            timeout=5,
        )
    except subprocess.TimeoutExpired:
        raise BadStrategy("策略执行超时") from None
    except OSError:
        raise BadStrategy("编程沙盒未启动") from None
    if run.returncode:
        if run.stderr == b"time":
            raise BadStrategy("策略执行超时")
        raise BadStrategy("策略执行失败")
    try:
        a = json.loads(run.stdout)
    except (ValueError, RecursionError):
        raise BadStrategy("策略未返回指令") from None
    if not (
        isinstance(a, dict)
        and set(a) == {"move", "aim", "fire"}
        and type(a["move"]) is int
        and -1 <= a["move"] <= 359
        and type(a["aim"]) is int
        and 0 <= a["aim"] <= 359
        and type(a["fire"]) is bool
    ):
        raise BadStrategy("策略返回了无效指令")
    return prompts.direct_action(a)


@lru_cache(maxsize=1)
def check_sandbox():
    from games.tank import program_view

    _evaluate("JSON.stringify({move:-1, aim:0, fire:false})")
    return program_view.features


def execute(code, view):
    if not code or len(code.encode()) > MAX_CODE:
        raise BadStrategy("策略为空或过长")
    sdk = (HERE / "program_sdk.js").read_text()
    data = json.dumps(view, separators=(",", ":"), allow_nan=False)
    source = (
        '"use strict";\n'
        + sdk
        + "\nconst observation=prepare("
        + data
        + ");\n"
        + code
        + "\nJSON.stringify(decide(observation));"
    )
    return _evaluate(source)


def _code(text, token):
    text = text.strip()
    fenced = re.fullmatch(r"`{3}(?:javascript|js)?\s*(.*?)\s*`{3}", text, re.S | re.I)
    if fenced:
        text = fenced[1]
    if (token and token in text) or not re.search(r"\bdecide\b", text):
        raise BadStrategy("未返回 decide 函数")
    return text


def _generate(manager, state, seat, model, view, save):
    route = ai._resolve_model_route(model)
    task = (HERE / "program_task.md").read_text()
    task = task.replace(
        "{players}", "1v1" if len(state["seats"]) == 2 else "四人混战"
    ).replace("{limit}", str(state["max_turns"]))
    with manager.lock:
        start = time.monotonic()
        streams = manager.status["streams"]
        if seat in streams:
            streams[seat] = dict(streams[seat], writing_since=start, thought="正在编写策略")
    usage, code, action, problem = {}, None, None, ""
    with traces.capture() as sends:
        try:
            text, usage = ai.connections.chat(
                route.platform,
                route.token,
                route.model,
                task,
                route.saved["budget"],
                preference=route.saved,
                publish=lambda *_: None,
                single_attempt=True,
            )
            if usage.get("_finish") in ("length", "max_tokens", "content_filter"):
                raise BadStrategy("策略生成未完成")
            elapsed = round(time.monotonic() - start, 2)
            code = _code(text, route.token)
            action = execute(code, view)
        except BadStrategy as exc:
            problem = str(exc)
        except Exception as exc:
            usage = usage or getattr(exc, "usage", None) or {}
            status = getattr(exc, "status", None)
            problem = (
                f"策略生成失败 · HTTP {status}"
                if type(status) is int
                else "策略生成失败或响应不完整"
            )
    row = ai._result(
        seat,
        model,
        start,
        usage=usage,
        error=problem,
        thought="" if problem else "策略已生成",
        response=json.dumps({"program": not problem}),
    )
    if not problem:
        row["seconds"] = elapsed
    if sends:
        row["trace"] = traces.encode(sends, route.token)
    save(seat, row, code if not problem else None)
    if problem:
        raise BadStrategy(problem)
    return action, elapsed


def _saved(manager, mid, models):
    with manager.lock:
        rows = manager.db.execute(
            "SELECT seq,seat,COALESCE(cast_model,model),program,seconds FROM calls "
            "WHERE match_id=? AND program IS NOT NULL ORDER BY seq",
            (mid,),
        ).fetchall()
    return {s: (seq, code, seconds) for seq, s, m, code, seconds in rows if models.get(s) == m}


def collect(manager, mid, state, models, save):
    seats = manager.acting_seats(state)
    saved = _saved(manager, mid, models)
    local = [s for s in seats if models.get(s) == "local"]
    actions, errors = {}, []
    if local:
        from games.tank import bots

        prepared = bots.prepare_turn(state)
        for s in local:
            actions[s], _ = bots.choose_local_action(state, s, prepared.get(s))
            manager._on_done(s, {"thought": "策略就绪"})

    def decide(s):
        manager._publish(s, "策略运行中" if s in saved else "准备中")
        view = check_sandbox()(state, s)
        if s not in saved:
            return _generate(manager, state, s, models[s], view, save)
        seq, code, seconds = saved[s]
        try:
            return execute(code, view), seconds
        except BadStrategy:
            # A later state exposed a broken policy. Retry only on explicit resume.
            with manager.lock, manager.db:
                manager.db.execute("UPDATE calls SET program=NULL WHERE seq=?", (seq,))
            raise

    with ThreadPoolExecutor(max_workers=4) as pool:
        work = {pool.submit(decide, s): s for s in seats if s not in local}
        for fut in as_completed(work):
            seat = work[fut]
            try:
                action, seconds = fut.result()
            except (BadStrategy, ValueError) as exc:
                problem = (
                    str(exc) if isinstance(exc, BadStrategy) else "模型或沙盒配置无效"
                )
                errors.append(f"{seat} {problem}")
                manager._on_done(seat, {"failed": problem})
            else:
                actions[seat] = action
                manager._on_done(seat, {"thought": "策略就绪", "seconds": seconds})
    if errors:
        raise TurnPaused(
            f"第 {state['turn'] + 1} 回合未结算 · {'、'.join(errors)} · 点播放重试失败席位"
        )
    return {s: actions[s] for s in seats}, {}
