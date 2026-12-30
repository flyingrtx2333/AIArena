"""One private JS strategy per match and model route. Only the generator calls the LLM."""

import importlib.util
import json
import re
import socket
import struct
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from functools import lru_cache
from pathlib import Path

from aiarena.matches.arcade import TurnPaused
from aiarena.models import efforts
from aiarena.models.model_names import character, portrait_models, roster, route_key
from games.tank import ai, physics, prompts, traces

HERE = Path(__file__).resolve().parent
MAX_CODE = 32000


class BadStrategy(Exception):
    """Only fixed, safe messages are displayed by the control API."""

    seat = None


class TransportError(BadStrategy):
    """An interrupted request, independent of strategy validation."""

    def __init__(self, exc):
        super().__init__(_generation_error(exc))
        self.details = {"category": exc.category, **getattr(exc, "stream", {
            "end": "connection_error", "received_bytes": 0, "done": False, "finish_seen": False,
        })}


class ScriptError(BadStrategy):
    """An executed policy failed. Only the author receives the diagnostic."""

    def __init__(self, message, diagnostic=None):
        super().__init__(message)
        self.diagnostic = diagnostic or message


def _incomplete(finish, usage, limit):
    if finish == "content_filter":
        return "策略内容被过滤"
    if finish in ("length", "max_tokens"):
        _, output, reasoning, _ = ai._extract_usage_tokens(usage)
        if output and reasoning == output:
            return f"推理用完全部 {output} Token，未返回策略"
        if not limit:
            return "达到供应商输出上限，策略被截断"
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


def _action_value(value):
    # Only numeric values and type names are safe to relay from a script.
    if type(value) in (int, float):
        return str(value)[:32]
    if type(value) is bool:
        return "true" if value else "false"
    return {str: "string", type(None): "null", list: "array"}.get(type(value), "object")


class DuelSeat:
    """One private sandbox per side of one duel. Never retry a failed action."""

    def __init__(self):
        self.process = None

    def close(self):
        if self.process is not None:
            self.channel.close()
            self.process.kill()
            self.process.wait()
            self.process = None

    def _receive(self, count, deadline):
        data = bytearray()
        while len(data) < count:
            self.channel.settimeout(max(0, deadline - time.monotonic()))
            chunk = self.channel.recv(count - len(data))
            if not chunk:
                raise EOFError
            data.extend(chunk)
        return bytes(data)

    def run(self, source, prelude):
        deadline = time.monotonic() + 5
        if self.process is None:
            parent, child = socket.socketpair()
            try:
                with child:
                    self.process = subprocess.Popen(
                        (*_worker(), "duel"), stdin=child, stdout=child,
                        stderr=subprocess.DEVNULL, env={}, cwd="/")
            except BaseException:
                parent.close()
                raise
            self.channel = parent
        try:
            self.channel.settimeout(max(0, deadline - time.monotonic()))
            self.channel.sendall(struct.pack("!II", len(source), prelude) + source)
            ok, retire, size = struct.unpack("!??I", self._receive(6, deadline))
            if size > 16384:
                raise EOFError
            payload = self._receive(size, deadline)
        except TimeoutError:
            self.close()
            raise BadStrategy("策略执行超时") from None
        except (EOFError, OSError):
            self.close()
            raise BadStrategy("策略执行失败") from None
        if retire:
            self.close()
        return subprocess.CompletedProcess((), 0 if ok else 2, payload if ok else b"", b"" if ok else payload)


def _evaluate(source, prelude_lines=0, view=None, sandbox=None):
    try:
        run = sandbox.run(source.encode(), prelude_lines) if sandbox else subprocess.run(
            (*_worker(), str(prelude_lines)),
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
            raise ScriptError("策略执行超时", "QuickJS 执行超过 1 秒")
        if run.stderr == b"invalid":
            raise ScriptError("策略未返回指令")
        if run.stderr == b"script":
            raise ScriptError("策略执行失败", "QuickJS 运行异常")
        match = re.fullmatch(
            rb"(ReferenceError|SyntaxError|TypeError|RangeError):([a-zA-Z0-9_$]{0,48}):(\d{0,6})"
            rb"(?::(mobility|selfHit|shotMobility|field|score):([a-z]{1,8}):([a-zA-Z0-9_$-]{1,48}))?", run.stderr)
        if match:
            kind, name, line, tool, arg, value = match.groups()
            detail = kind.decode()
            if name:
                detail += f": {name.decode()} is not defined"
            if tool == b"field":
                detail += f" · {arg.decode()} 没有字段 {value.decode()}，请核对 SDK 字段名"
                # For proxy traps QuickJS can point to the next statement.
                # Only cite a location when it names the offending property.
                lines = source.splitlines()
                at = int(line) if line else 0
                line = next((i for i in (at, at - 1) if prelude_lines < i <= len(lines)
                             and value.decode() in lines[i - 1]), None)
            elif tool == b"score":
                detail += " · g.best 评分必须为数字，不能为 NaN"
            elif tool:
                low = -1 if arg == b"move" else 0
                detail += f" · g.{tool.decode()} 的 {arg.decode()}={value.decode()}，应为 {low}..359 的整数"
            if line and int(line) > prelude_lines:
                detail += f"（第 {int(line) - prelude_lines} 行）"
            raise ScriptError(f"策略执行失败 · {kind.decode()}", detail)
        raise BadStrategy("策略执行失败")
    try:
        a = json.loads(run.stdout)
    except (ValueError, RecursionError):
        raise ScriptError("策略未返回指令") from None
    if view is not None:
        if not isinstance(a, list) or len(a) != 2:
            raise ScriptError("策略未返回指令")
        a, memory = a
        try:
            size = len(json.dumps(memory, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode())
        except (ValueError, RecursionError):
            raise ScriptError("策略记忆不是有效 JSON") from None
        if not isinstance(memory, dict) or size > 2048:
            raise ScriptError("g.memory 必须为不超过 2048 字节的 JSON 对象")
    fields = {"move", "aim", "fire"}
    if not isinstance(a, dict) or set(a) != fields:
        missing = sorted(fields - set(a)) if isinstance(a, dict) else []
        issue = "缺少 " + ", ".join(missing) if missing else "字段多余或格式错误"
        raise ScriptError("策略返回了无效指令", f"{issue}，返回值必须仅含整数 move (-1..359)、整数 aim (0..359) 和布尔值 fire")
    for field, low in (("move", -1), ("aim", 0)):
        if type(a[field]) is not int or not low <= a[field] <= 359:
            raise ScriptError("策略返回了无效指令", f"返回值 {field} 必须是 {low}..359 的整数，实际为 {_action_value(a[field])}")
    if type(a["fire"]) is not bool:
        raise ScriptError("策略返回了无效指令", f"返回值 fire 必须是布尔值，实际为 {_action_value(a['fire'])}")
    if view is not None:
        view["memory"] = memory
    return prompts.direct_action(a)


@lru_cache(maxsize=1)
def check_sandbox():
    from games.tank import program_view

    _evaluate("JSON.stringify({move:-1, aim:0, fire:false})")
    return program_view.features


@lru_cache(maxsize=1)
def _sdk():
    return (HERE / "program_sdk.js").read_text()


def execute(code, view, *, checking=False, sandbox=None):
    if not code or len(code.encode()) > MAX_CODE:
        raise BadStrategy("策略为空或过长")
    sdk = _sdk()
    data = json.dumps(view, separators=(",", ":"), allow_nan=False)
    source = (
        '"use strict";\n'
        + sdk
        + "\nconst observation=prepare(JSON.parse("
        + json.dumps(data)
        + "), " + json.dumps(checking) + ");\n"
        + code
        + "\nJSON.stringify([decide(observation),observation.memory]);"
    )
    return _evaluate(source, sdk.count("\n") + 3, view, sandbox)


def _code(text, token):
    text = text.strip()
    fenced = re.fullmatch(r"`{3}(?:javascript|js)?\s*(.*?)\s*`{3}", text, re.S | re.I)
    if fenced:
        text = fenced[1]
    if (token and token in text) or not re.search(r"\bdecide\b", text):
        raise BadStrategy("未返回 decide 函数")
    return text


def policy(model, saved=None):
    """Display the request separately from the provider's declared capabilities."""
    key = route_key(model)
    platform, _, name = key.partition("|")
    if saved is None:
        saved = ai.connections.game_settings(platform, name, ceiling=None, game="tank-program")
    return {
        "limit": saved["budget"],
        "requested": ai.connections.reasoning_level(platform, name, saved),
        "supported": efforts.supported(key),
    }


def _task(state):
    task = (HERE / "program_task.md").read_text()
    mode = {2: "1v1", 4: "四人混战", 8: "八人混战"}[len(state["seats"])]
    if state.get("teams"):
        mode = "4v4"
        task += "\n" + prompts.TEAM_RULES
    return (task.replace("{players}", mode).replace("{limit}", str(state["max_turns"]))
            .replace("{bounces}", str(state.get("max_bounces", physics.MAX_BOUNCES)))
            .replace("{speed}", f'{state.get("shell_speed", physics.SHELL_SPEED):g}')
            .replace("{cap}", f'{state.get("speed_cap", physics.MAX_SHELL_SPEED):g}'))


def _attempt(route, task, run, repair, revision=None):
    limit = route.saved["budget"]
    messages = [{"role": "user", "content": task}]
    if revision:
        source, feedback = revision
        messages.extend([
            {"role": "assistant", "content": source},
            {"role": "user", "content": (
                feedback
                + "\n目标是跨地图比赛积分（胜3平1负0）。开火率、移动率仅供诊断。"
                  "区分主动击杀和对手自伤，检查是否存在反复出现的失误。仅此一次修改机会。"
                  "证据不足可以保留原稿，修改时尽量保留已验证有效的行为，勿针对练习图硬编码。"
                  "只返回完整的 function decide(g) {...}，保留原策略时原样返回。"
            )},
        ])
    elif repair:
        source, error = repair
        messages.extend([
            {"role": "assistant", "content": source},
            {"role": "user", "content": (
                f"QuickJS 校验失败：{error.diagnostic}。仅有一次修复机会。"
                "只修复技术错误，保留原战术。仅输出修复后的完整 function decide(g) {...}。"
            )},
        ])
    usage, code, actions, problem = {}, None, None, None
    start = time.monotonic()
    elapsed = None
    try:
        text, usage = ai.connections.chat(
            route.platform, route.token, route.model, task, limit,
            messages=messages,
            preference=route.saved,
            lan_limit=limit,
            publish=lambda *_: None,
            single_attempt=True,
        )
        elapsed = round(time.monotonic() - start, 2)
        if usage.get("_finish") in ("length", "max_tokens", "content_filter"):
            raise BadStrategy(_incomplete(usage["_finish"], usage, limit))
        if text.strip() == usage.get("_thought"):
            raise BadStrategy("未返回策略正文")
        code = _code(text, route.token)
        actions = run(code)
    except BadStrategy as exc:
        problem = exc
    except ai.connections.EmptyReply as exc:
        usage = exc.usage
        problem = BadStrategy(_incomplete(exc.finish, usage, limit))
    except ai.connections.PlatformError as exc:
        usage = usage or exc.usage
        if elapsed is None and exc.category in ("stream_incomplete", "network") and not exc.status:
            problem = TransportError(exc)
        else:
            problem = BadStrategy(_generation_error(exc))
    except Exception as exc:
        usage = usage or getattr(exc, "usage", None) or {}
        problem = BadStrategy(_generation_error(exc))
    return start, elapsed, usage, code, actions, problem


def generate(state, seat, model, run, save, progress, *, can_repair=True, revision=None):
    """Use the same validation and ledger for initial scripts and requested revisions."""
    route = ai._resolve_model_route(model, game="tank-program")
    task = _task(state)
    settings = policy(model, route.saved)
    started = time.monotonic()
    repair = None
    retried = False
    retrying = False
    while True:
        progress(started, bool(repair))
        with traces.capture() as sends:
            start, elapsed, usage, code, actions, problem = _attempt(route, task, run, repair, revision)
        # One receipt and one private trace per transport attempt, before any retry.
        receipt = {"program": not problem, "repair": bool(repair), **settings}
        if revision:
            receipt["revision"] = True
        if retrying:
            receipt["transport_retry"] = True
        if isinstance(problem, TransportError):
            receipt["transport"] = problem.details
        row = ai._result(
            seat, model, start, usage=usage, error=str(problem) if problem else "",
            thought="" if problem else "赛前修改完成" if revision else "策略修复成功" if repair else "策略已生成",
            response=json.dumps(receipt),
        )
        if elapsed is not None:
            row["seconds"] = elapsed
        if sends:
            row["trace"] = traces.encode(sends, route.token)
        save(seat, row, code if not problem else None)
        if not problem:
            return actions, round(time.monotonic() - started, 2)
        if revision:
            # Exactly one authorized send, even on disconnect or a bad submission.
            raise problem
        # One extra send for the entire generation, including a possible repair.
        # Reuse the same prompt, settings and (if present) QuickJS diagnostic.
        if isinstance(problem, TransportError) and not retried:
            retried = retrying = True
            continue
        if not can_repair or repair or not code or not isinstance(problem, ScriptError):
            raise problem
        repair = (code, problem)
        retrying = False


def _generate(manager, state, seats, model, run, save, *, can_repair=True):
    def progress(started, repairing):
        with manager.lock:
            streams = manager.status["streams"]
            for s in seats:
                if s in streams:
                    streams[s] = dict(
                        streams[s], writing_since=started, repairing=repairing,
                        thought="正在修复策略" if repairing else "正在编写策略",
                    )

    return generate(state, seats[0], model, run, save, progress, can_repair=can_repair)


def _saved(manager, mid):
    # Persist the single repair allowance per route across manual retries and restarts.
    with manager.lock:
        rows = manager.db.execute(
            "SELECT seq,model,program,seconds,CASE WHEN json_valid(response) "
            "THEN json_extract(response,'$.repair') END FROM calls "
            "WHERE match_id=? ORDER BY seq", (mid,),
        ).fetchall()
    saved = {key: (seq, code, seconds) for seq, key, code, seconds, _ in rows if code}
    return saved, {key for _, key, _, _, repaired in rows if repaired}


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


def _memory(manager, mid, turn):
    # Bind to the accepted script receipt, seat and settled turn. A retry of
    # the same turn cannot consume a speculative write from a failed step.
    with manager.lock:
        rows = manager.db.execute(
            "SELECT receipt,seat,data FROM tank_memory WHERE match_id=? AND turn=?", (mid, turn)
        ).fetchall()
    return {(seq, seat): json.loads(raw) for seq, seat, raw in rows}


def _checkpoint(manager, mid, turn, models, views, saved):
    active = {s: v["memory"] for s, v in views.items() if v.get("memory")}
    if active and any(route_key(models[s]) not in saved for s in active):
        saved, _ = _saved(manager, mid)
    with manager.lock, manager.db:
        manager.db.execute("DELETE FROM tank_memory WHERE match_id=? AND turn!=?", (mid, turn))
        manager.db.executemany(
            "INSERT INTO tank_memory(match_id,turn,seat,receipt,data) VALUES(?,?,?,?,?)",
            [(mid, turn+1, s, saved[route_key(models[s])][0], json.dumps(data))
             for s, data in active.items()],
        )


def collect(manager, mid, state, models, save):
    seats = manager.acting_seats(state)
    saved, repaired = _saved(manager, mid)
    memory = _memory(manager, mid, state["turn"])
    observations = {}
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
            receipt = saved[key][0] if key in saved else None
            jobs = {}
            for s, view in views.items():
                observations[s] = dict(view.result(), memory=memory.get((receipt, s), {}))
                jobs[s] = workers.submit(execute, code, observations[s], checking=receipt is None)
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
            return _generate(manager, state, members, models[members[0]], run, save,
                             can_repair=key not in repaired)
        seq, code, seconds = saved[key]
        try:
            return run(code), seconds
        except BadStrategy:
            # Never rewrite an accepted policy mid-match or revive an older copy.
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
    _checkpoint(manager, mid, state["turn"], models, observations, saved)
    return {s: actions[s] for s in seats}, {}
