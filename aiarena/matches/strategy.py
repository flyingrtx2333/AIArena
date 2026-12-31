"""One private program per team. Only round boundaries may start a model request."""

import json
import time
from functools import lru_cache

from aiarena.matches.strategy_sandbox import MAX_CODE, BadStrategy, DuelSeat, ScriptError, evaluate_json, parse_code
from aiarena.models import connections, program_traces, router_pricing, usage_audit
from aiarena.models.model_names import route_key

PROTOCOL = """
只返回完整的 JavaScript 函数 function decide(g){...}，代码不超过 32000 字节。QuickJS 无网络、文件、模块或浏览器。
每步从空环境执行一次，仅通过 g.memory 读写本队的跨步记忆（初始 {}，限 2048 字节的 JSON 对象，每轮重置）。
Math.random 由步数确定，Date 不可用。g.round 是本场轮号，g.seat 是本队字母。要兼容换位、不同地图和不同对手。提交后本轮不能改代码。
"""


@lru_cache(maxsize=1)
def check_runtime():
    if evaluate_json('JSON.stringify(["ready"])') != ["ready"]:
        raise BadStrategy("编程沙盒不可用")


def execute(engine, sandbox, code, view):
    if not code or len(code.encode()) > MAX_CODE:
        raise ScriptError("策略为空或过长")
    data = json.dumps(view, separators=(",", ":"), allow_nan=False)
    # Give both revisions the same random stream at the same step. Never expose
    # the map seed through the PRNG, as a team could reconstruct hidden positions.
    source = ('"use strict";\nconst observation=JSON.parse(' + json.dumps(data) + ');\n'
              + 'globalThis.Date=undefined; Math.random=((s)=>()=>((s=Math.imul(s,1664525)'
                '+1013904223)>>>0)/4294967296)(observation.turn+1);\n'
              + code + '\nJSON.stringify([decide(observation),observation.memory]);')
    value = evaluate_json(source, 3, sandbox)
    if not isinstance(value, list) or len(value) != 2 or not engine.validate(value[0]):
        raise ScriptError("指令格式与规则不符")
    action, memory = value
    try:
        encoded = json.dumps(memory, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        if not isinstance(memory, dict) or len(encoded.encode()) > 2048:
            raise ValueError
    except (ValueError, RecursionError) as exc:
        raise ScriptError("g.memory 必须为不超过 2048 字节的 JSON 对象") from exc
    return action, encoded


def messages(engine, board, seat, number, scoring, prior, feedback):
    prompt = (engine.PROMPT + PROTOCOL + scoring +
              f"\n第 {number} 轮，最多 {board['max_turns']} 步。你是 {seat} 队。"
              f"\n开局观测（不含 memory 和 round）\n"
              + json.dumps(engine.view(board, seat), ensure_ascii=False, separators=(",", ":")))
    result = [{"role": "user", "content": prompt}]
    if prior:
        result.extend([
            {"role": "assistant", "content": prior},
            {"role": "user", "content": feedback + "\n根据上一场实战修订代码。可保留有效的行为。只输出完整函数。"},
        ])
    return result


def common_budget(game, models):
    """A single event ceiling may tighten, never raise, an entrant's configured limit."""
    limits = []
    for key in set(models.values()) - {"local"}:
        provider, _, name = route_key(key).partition("|")
        limit = connections.game_settings(provider, name, ceiling=None, game=game)["budget"]
        if limit:
            limits.append(limit)
    return min(limits, default=0)


def generate(game, model, number, context, run, save, review, budget):
    """Exactly one request. Save a receipt even on transport, parsing or first-step errors."""
    provider, _, name = route_key(model).partition("|")
    try:
        prefs = connections.game_settings(provider, name, ceiling=None, game=game)
        token = connections.token_for(provider, "")
    except (ValueError, KeyError):
        raise BadStrategy("请检查模型配置和凭据") from None
    limit = min(filter(None, (budget, prefs["budget"])), default=0)
    prefs = dict(prefs, budget=limit)
    receipt = dict(round=number, revision=len(context) > 1, limit=limit,
                   requested=connections.reasoning_level(provider, name, prefs))
    usage, code, problem = {}, None, ""
    start = time.monotonic()
    elapsed = None
    with program_traces.capture() as sends:
        try:
            text, usage = connections.chat(
                provider, token, name, context[0]["content"], limit, preference=prefs,
                messages=context, publish=lambda *_: None, single_attempt=True, lan_limit=limit,
            )
            elapsed = time.monotonic() - start
            if usage.get("_finish") in ("length", "max_tokens"):
                raise BadStrategy("策略被截断，请检查输出上限")
            if usage.get("_finish") == "content_filter" or text.strip() == usage.get("_thought"):
                raise BadStrategy("未返回策略正文")
            code = parse_code(text, token)
            decision = run(code)
            if receipt["revision"]:
                receipt["validation"] = review(code)
                if not receipt["validation"]["adopted"]:
                    code = context[1]["content"]
                    decision = run(code)
        except connections.EmptyReply as exc:
            usage = exc.usage
            problem = "策略被截断，请检查输出上限" if exc.finish in ("length", "max_tokens") else "未返回策略正文"
        except BadStrategy as exc:
            problem = str(exc)
        except Exception as exc:
            usage = usage or getattr(exc, "usage", None) or {}
            status = getattr(exc, "status", None)
            problem = f"模型请求失败 · HTTP {status}" if type(status) is int else "策略生成失败或响应不完整"
    receipt["program"] = not problem
    row = dict(model=model, failed=problem, thought="", response=json.dumps(receipt),
               seconds=round(elapsed if elapsed is not None else time.monotonic() - start, 2),
               **{k + "_tokens": v for k, v in usage_audit.token_counts(usage).items()},
               **router_pricing.metering(usage))
    save(row, None if problem else code, program_traces.encode(sends, token) if sends else None)
    if problem:
        raise BadStrategy(problem)
    return decision


def compare(series, state, seat, incumbent, candidate):
    """Pair both versions on unseen maps against identical local opposition, never other entrants."""
    engine, board = series.engine, state["board"]
    # The entire official schedule uses offsets 0..7. Never use its boards in selection.
    seeds = series.holdouts(state)
    lineups = [board["seats"], board["seats"][::-1]]

    def trial(code):
        worker = DuelSeat()
        score = 0
        try:
            for seed, lineup in zip(seeds, lineups, strict=True):
                game = engine.create(seed, lineup, board["max_turns"])
                memory = {}
                while not game["result"]:
                    others = {s: engine.bot(game, s) for s in lineup
                              if s != seat and game["players"][s]["alive"]}
                    if game["players"][seat]["alive"]:
                        view = dict(engine.view(game, seat), seat=seat, round=state["round"], memory=memory)
                        others[seat], data = execute(engine, worker, code, view)
                        memory = json.loads(data)
                    game, _ = engine.step(game, others)
                score += series.points(game)[seat]
            return score
        except ScriptError:
            return None
        finally:
            worker.close()

    old, new = trial(incumbent), trial(candidate)
    return dict(previous=old, candidate=new, trials=len(lineups),
                adopted=new is not None and (old is None or new >= old))
