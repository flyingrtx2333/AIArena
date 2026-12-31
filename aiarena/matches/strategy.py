"""One private program per team. Only round boundaries may start a model request."""

import json
import time
from functools import lru_cache

from aiarena.matches.strategy_sandbox import MAX_CODE, BadStrategy, DuelSeat, ScriptError, evaluate_json, parse_code
from aiarena.models import connections, program_traces, router_pricing, usage_audit
from aiarena.models.model_names import route_key

@lru_cache(maxsize=1)
def check_runtime():
    if evaluate_json('JSON.stringify(["ready"])') != ["ready"]:
        raise BadStrategy("编程沙盒不可用")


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
