"""One private JS strategy per match and model route. Only the generator calls the LLM."""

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
from aiarena.models.model_names import character, portrait_models, roster, route_key
from games.tank import ai, prompts, traces

HERE = Path(__file__).resolve().parent
MAX_CODE = 32000
PROGRAM_BUDGET = 16384


class BadStrategy(Exception):
    """Only fixed, safe messages are displayed by the control API."""

    seat = None


def _incomplete(finish, usage):
    if finish == "content_filter":
        return "策略内容被过滤"
    if finish in ("length", "max_tokens"):
        _, output, reasoning, _ = ai._extract_usage_tokens(usage)
        if output and reasoning == output:
            return f"推理用完全部 {output} Token，未返回策略"
        return "达到输出上限，策略被截断"
    return "未返回策略正文"


def _generation_error(exc):
    # Never forward provider messages or source text to the public status.
    status = getattr(exc, "status", None)
    if type(status) is int:
        return f"策略生成失败 · HTTP {status}"
    if isinstance(exc, TimeoutError):
        return "策略生成超时"
    return {
        "network": "策略生成请求连接失败",
        "stream_incomplete": "策略传输中断",
    }.get(getattr(exc, "category", None), "策略生成失败或响应不完整")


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


def _generate(manager, state, seats, model, run, save):
    seat = seats[0]
    route = ai._resolve_model_route(model)
    task = (HERE / "program_task.md").read_text()
    mode = {2: "1v1", 4: "四人混战", 8: "八人混战"}[len(state["seats"])]
    if state.get("teams"):
        mode = "4v4"
        task += "\n" + prompts.TEAM_RULES
    task = task.replace("{players}", mode).replace("{limit}", str(state["max_turns"]))
    with manager.lock:
        start = time.monotonic()
        streams = manager.status["streams"]
        for s in seats:
            if s in streams:
                streams[s] = dict(streams[s], writing_since=start, thought="正在编写策略")
    usage, code, actions, problem = {}, None, None, None
    with traces.capture() as sends:
        try:
            text, usage = ai.connections.chat(
                route.platform,
                route.token,
                route.model,
                task,
                PROGRAM_BUDGET,
                preference={"budget": PROGRAM_BUDGET, "mode": "on", "effort": "low"},
                lan_limit=PROGRAM_BUDGET,
                publish=lambda *_: None,
                single_attempt=True,
            )
            if usage.get("_finish") in ("length", "max_tokens", "content_filter"):
                raise BadStrategy(_incomplete(usage["_finish"], usage))
            elapsed = round(time.monotonic() - start, 2)
            code = _code(text, route.token)
            actions = run(code)
        except BadStrategy as exc:
            problem = exc
        except ai.connections.EmptyReply as exc:
            usage = exc.usage
            problem = BadStrategy(_incomplete(exc.finish, usage))
        except Exception as exc:
            usage = usage or getattr(exc, "usage", None) or {}
            problem = BadStrategy(_generation_error(exc))
    row = ai._result(
        seat,
        model,
        start,
        usage=usage,
        error=str(problem) if problem else "",
        thought="" if problem else "策略已生成",
        response=json.dumps({"program": not problem}),
    )
    if not problem:
        row["seconds"] = elapsed
    if sends:
        row["trace"] = traces.encode(sends, route.token)
    save(seat, row, code if not problem else None)
    if problem:
        raise problem
    return actions, elapsed


def _saved(manager, mid):
    with manager.lock:
        rows = manager.db.execute(
            "SELECT seq,model,program,seconds FROM calls "
            "WHERE match_id=? AND program IS NOT NULL ORDER BY seq",
            (mid,),
        ).fetchall()
    return {model: (seq, code, seconds) for seq, model, code, seconds in rows}


def _failure(turn, seats, models, errors):
    portraits = portrait_models(seats, models)
    names = roster(portraits)
    # roster's fallback for an unknown family can contain part of a model ID.
    labels = {s: f"{s} {names[s]}" if character(key) else f"{s} 号坦克"
              for s, key in portraits.items()}
    details = "；".join(
        f"{'、'.join(labels[s] for s in group)} · {reason}"
        for group, reason in sorted(errors)
    )
    message = f"第 {turn} 回合未结算 · {details}"
    return TurnPaused(message + " · 点播放重试失败席位", public_error=message)


def pending_failure(manager, match):
    """Rebuild a paused match's notice from counters, never archived error text."""
    turn = match["latest"] + 1
    with manager.lock:
        rows = manager.db.execute(
            "SELECT model, failed != '', output_tokens, reasoning_tokens FROM calls "
            "WHERE match_id=? AND turn=? ORDER BY seq", (match["id"], turn)
        ).fetchall()
        if not rows:
            return None
        # The spectator listing already has portrait aliases. Match saved routes
        # against the private configuration, then return only the portrait notice.
        config = manager.match_info(match["id"])["config"]
    # A successful retry supersedes all earlier failures on this route.
    latest = {key: (failed, output, reasoning) for key, failed, output, reasoning in rows}
    errors = []
    for key, (failed, output, reasoning) in latest.items():
        if not failed:
            continue
        members = [s for s, model in config["models"].items() if route_key(model) == key]
        if members:
            reason = "策略生成失败"
            if type(output) is int and output > 0 and output == reasoning:
                reason = f"推理用完全部 {output} Token，未返回策略"
            errors.append((members, reason))
    if errors:
        return _failure(turn, config["seats"], config["models"], errors)


def collect(manager, mid, state, models, save):
    seats = manager.acting_seats(state)
    saved = _saved(manager, mid)
    local = [s for s in seats if models.get(s) == "local"]
    actions, errors = {}, []
    if local:
        from games.tank import bots

        prepared = bots.prepare_turn(state)
        for s in local:
            actions[s], _ = bots.choose_local_action(state, s, prepared.get(s))
            manager._on_done(s, {"thought": "策略就绪"})

    groups = {}
    for s in seats:
        if s not in local:
            groups.setdefault(route_key(models[s]), []).append(s)

    def decide(key, members):
        # Geometry only depends on the settled frame. Prepare it while the model writes.
        features = check_sandbox()
        views = {s: workers.submit(features, state, s) for s in members}

        def run(code):
            # Share the source, never the observation or JS globals.
            jobs = {s: workers.submit(execute, code, view.result()) for s, view in views.items()}
            orders = {}
            for s, job in jobs.items():
                try:
                    orders[s] = job.result()
                except BadStrategy as exc:
                    exc.seat = s
                    raise
            return orders

        for s in members:
            manager._publish(s, "策略运行中" if key in saved else "准备中")
        if key not in saved:
            return _generate(manager, state, members, models[members[0]], run, save)
        seq, code, seconds = saved[key]
        try:
            return run(code), seconds
        except BadStrategy:
            # Do not silently fall back to an older copy on a legacy match.
            with manager.lock, manager.db:
                manager.db.execute(
                    "UPDATE calls SET program=NULL WHERE match_id=? AND model=? AND seq<=?",
                    (mid, key, seq),
                )
            raise

    # Provider waits never occupy a sandbox worker. Bound heavy geometry separately.
    with ThreadPoolExecutor(max_workers=4) as workers, ThreadPoolExecutor(max_workers=8) as writers:
        work = {writers.submit(decide, key, group): group for key, group in groups.items()}
        for fut in as_completed(work):
            members = work[fut]
            try:
                orders, seconds = fut.result()
            except (BadStrategy, ValueError) as exc:
                problem = str(exc) if isinstance(exc, BadStrategy) else "模型或沙盒配置无效"
                affected = [exc.seat] if isinstance(exc, BadStrategy) and exc.seat else members
                errors.append((affected, problem))
                for seat in members:
                    manager._on_done(seat, {"failed": problem})
            else:
                actions.update(orders)
                for seat in members:
                    manager._on_done(seat, {"thought": "策略就绪", "seconds": seconds})
    if errors:
        raise _failure(state["turn"] + 1, state["seats"], models, errors)
    return {s: actions[s] for s in seats}, {}
