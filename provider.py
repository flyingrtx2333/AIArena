"""Model adapters with a single recyclable local worker."""

import json
import os
import subprocess
import sys
import time
import urllib.request
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from itertools import islice
from pathlib import Path
from threading import Event

import agent
import brain
import connections
from games.router_pricing import metering
from grammar import lan_orders, lan_talk

ROOT = Path(__file__).resolve().parent
MODEL_PATH = Path(os.environ.get("ORBIT_MODEL_PATH", ROOT / "model"))
MODELS = {"local": "Qwen3 1.7B · MLX"} if (MODEL_PATH / "config.json").is_file() else {}
REMOTE = {}
for key, env, url in [
    ("GPT", "OPENAI", "https://api.openai.com/v1/chat/completions"),
    ("Claude", "ANTHROPIC", "https://api.anthropic.com/v1/messages"),
    ("API", "ORBIT", ""),
]:
    url = os.getenv(env + "_URL", url)
    if os.getenv(env + "_API_KEY") and os.getenv(env + "_MODEL") and url:
        MODELS[key] = os.environ[env + "_MODEL"]
        REMOTE[key] = (url, env)


MODELS.update(connections.labels())


def phase_options(opts, style, phase):
    if style == "eco":
        return dict(
            opts,
            mode="off",
            budget=min(opts["budget"], 64 if phase == "confirm" else 256),
        )
    if style in ("quality", "custom"):
        return opts
    level = {
        "fast": ("off", "off"),
        "balanced": ("off", "low"),
        "deep": ("low", "high"),
    }[style][phase != "talk"]
    return dict(
        opts,
        mode="off" if level == "off" else "on",
        effort="low" if level == "off" else level,
    )


def _cached_tokens(usage):
    usage = usage or {}
    details = usage.get("prompt_tokens_details") or {}
    if type(details.get("cached_tokens")) is int:
        return details["cached_tokens"]
    if type(usage.get("prompt_cache_hit_tokens")) is int:
        return usage["prompt_cache_hit_tokens"]
    return None


def remote(key, prompt, limit, preference=None, publish=None):
    if "|" in key:
        platform, model = key.split("|", 1)
        start = time.monotonic()
        token = connections.token_for(platform, "")
        is_struct = isinstance(prompt, dict)
        if is_struct and prompt.get("dispatch"):
            text, usage = connections.chat(
                platform,
                token,
                model,
                prompt["messages"][0]["content"],
                limit,
                preference,
                publish,
            )
            orders = (
                agent.select_plan(prompt, text)
                if prompt.get("plans")
                else agent.dispatch_orders(prompt["dispatch"], text)
            )
            if not orders:
                raise connections.EmptyReply(
                    {"finish_reason": usage.get("_finish")}, usage, limit
                )
            return {
                "text": orders,
                "finish": usage.get("_finish"),
                "input": usage.get("prompt_tokens"),
                "output": usage.get("completion_tokens"),
                "cached": _cached_tokens(usage),
                **metering(usage),
                "seconds": round(time.monotonic() - start, 2),
            }
        if not is_struct:
            text, usage = connections.chat(
                platform, token, model, prompt, limit, preference, publish
            )
            return {
                "text": text,
                "finish": usage.get("_finish"),
                "thought": usage.get("_thought", ""),
                "input": usage.get("prompt_tokens"),
                "output": usage.get("completion_tokens"),
                "cached": _cached_tokens(usage),
                **metering(usage),
                "seconds": round(time.monotonic() - start, 2),
            }

        messages = list(prompt.get("messages") or [])
        base_tools = list(prompt.get("tools") or [])
        query_fn = prompt.get("query")
        total_in, total_out, total_cached = 0, 0, 0
        has_in = has_out = has_cached = False
        thought_parts = []
        requests = []

        def remember(usage):
            if platform != "openrouter":
                return
            requests.append({
                "input": usage.get("prompt_tokens"), "output": usage.get("completion_tokens"),
                "cached": _cached_tokens(usage),
                "reasoning": (usage.get("completion_tokens_details") or {}).get("reasoning_tokens"),
                **metering(usage),
            })

        def receipts():
            if len(requests) > 1:
                return {"billing": {"parts": requests}}
            if requests and "billing" in requests[0]:
                return {"billing": requests[0]["billing"]}
            return {}

        last_finish = "stop"
        text, tool_calls = "", None

        max_rounds = agent.MAX_QUERY_ROUNDS + 1 if query_fn else 1
        for step in range(max_rounds):
            prefix = "\n\n".join(thought_parts)
            step_publish = (
                (
                    lambda chunk, p=prefix: publish(
                        f"{p}\n\n{chunk}" if p else chunk
                    )
                )
                if publish
                else None
            )
            # Keep tools list identical across every round so provider prefix caches stay warm.
            try:
                text, usage = connections.chat(
                    platform, token, model, "", limit, preference, step_publish,
                    messages=messages, tools=base_tools or None,
                )
            except Exception as exc:
                if requests:
                    remember(getattr(exc, "usage", None) or {})
                    exc.receipts = receipts()
                raise
            remember(usage)
            if type(usage.get("prompt_tokens")) is int:
                total_in += usage["prompt_tokens"]
                has_in = True
            if type(usage.get("completion_tokens")) is int:
                total_out += usage["completion_tokens"]
                has_out = True
            c_tok = _cached_tokens(usage)
            if c_tok is not None:
                total_cached += c_tok
                has_cached = True
            if usage.get("_thought"):
                thought_parts.append(usage["_thought"])
            last_finish = usage.get("_finish") or last_finish
            tool_calls = usage.pop("_tool_calls", None)

            if (
                query_fn
                and step < agent.MAX_QUERY_ROUNDS
                and agent.is_query_only(tool_calls)
            ):
                messages.append(
                    {
                        "role": "assistant",
                        "content": text or None,
                        "tool_calls": tool_calls,
                    }
                )
                trace_lines = []
                for idx, tc in enumerate(tool_calls):
                    tc_id = tc.get("id") or f"call_{step}_{idx}"
                    fn = tc.get("function") or {}
                    fname = fn.get("name") or ""
                    fargs = fn.get("arguments") or "{}"
                    result = query_fn(fname, fargs)
                    res_json = json.dumps(result, ensure_ascii=False)
                    if (
                        step == agent.MAX_QUERY_ROUNDS - 1
                        and idx == len(tool_calls) - 1
                    ):
                        res_json += "\n[系统提示] 本地查询次数已用完，下一轮请直接调用最终行动工具提交决策。"
                    messages.append(
                        {
                            "role": "tool",
                            "tool_call_id": tc_id,
                            "content": res_json,
                        }
                    )
                    trace_lines.append(
                        f"[工具] {fname}({fargs}) → {res_json[:180]}"
                    )
                if trace_lines:
                    thought_parts.append("\n".join(trace_lines))
                    if publish:
                        publish("\n\n".join(thought_parts))
                continue
            break

        text = agent.tool_calls_to_dsl(
            tool_calls, text, prompt.get("phase", "action")
        )
        if not text.strip():
            err_usage = {
                "_thought": "\n\n".join(thought_parts),
                "prompt_tokens": total_in if has_in else None,
                "completion_tokens": total_out if has_out else None,
            }
            if has_cached:
                err_usage["prompt_tokens_details"] = {"cached_tokens": total_cached}
            error = connections.EmptyReply({"finish_reason": last_finish}, err_usage, limit)
            error.receipts = receipts()
            raise error
        return {
            **receipts(),
            "text": text,
            "finish": last_finish,
            "thought": "\n\n".join(thought_parts),
            "input": total_in if has_in else None,
            "output": total_out if has_out else None,
            "cached": total_cached if has_cached else None,
            "seconds": round(time.monotonic() - start, 2),
        }

    url, env = REMOTE[key]
    hdr = {"Content-Type": "application/json"}
    body = {"model": MODELS[key], "messages": [{"role": "user", "content": prompt}]}
    token = os.environ[env + "_API_KEY"]
    if key == "Claude":
        hdr.update({"x-api-key": token, "anthropic-version": "2023-06-01"})
        body["max_tokens"] = limit
    else:
        hdr["Authorization"] = "Bearer " + token
        body["max_completion_tokens"] = limit
    start = time.monotonic()
    with urllib.request.urlopen(
        urllib.request.Request(url, json.dumps(body).encode(), hdr), timeout=180
    ) as r:
        out = json.load(r)
    text = (
        next((b["text"] for b in out["content"] if b["type"] == "text"), "")
        if key == "Claude"
        else out["choices"][0]["message"]["content"]
    )
    usage = out.get("usage") or {}
    finish = (
        out.get("stop_reason")
        if key == "Claude"
        else out["choices"][0].get("finish_reason")
    )
    if finish not in (
        "stop",
        "end_turn",
        "length",
        "max_tokens",
        "content_filter",
        "tool_calls",
    ):
        finish = "unknown"
    if isinstance(text, str) and finish in ("length", "max_tokens"):
        text = text.rpartition("\n")[0]
    if not isinstance(text, str) or not text.strip():
        raise connections.EmptyReply(
            {"finish_reason": finish},
            dict(
                usage,
                prompt_tokens=usage.get("prompt_tokens", usage.get("input_tokens")),
                completion_tokens=usage.get(
                    "completion_tokens", usage.get("output_tokens")
                ),
            ),
            limit,
        )
    return {
        "text": text.strip().replace(token, "[已隐藏]"),
        "finish": finish,
        "thought": (
            "\n".join(
                b["thinking"] for b in out["content"] if b["type"] == "thinking"
            ).replace(token, "[已隐藏]")
            if key == "Claude"
            else connections.reasoning(out["choices"][0]["message"], token)
        ),
        "input": usage.get("prompt_tokens", usage.get("input_tokens")),
        "output": usage.get("completion_tokens", usage.get("output_tokens")),
        "seconds": round(time.monotonic() - start, 2),
    }


# Per completion, for automatic cloud command turns only. Leave more room
# for the full order set than for repairs or accepting a treaty.
CAMPAIGN_LIMITS = {"command": 1024, "replan": 1024, "retry": 192, "confirm": 128}
CAMPAIGN_MODELS = {
    "openai|gpt-6-luna",
    "gemini|models/gemini-3.5-flash-lite",
    "gemini|gemini-3.5-flash-lite",
}


class RetryDecision(ValueError):
    """A failed, already accounted attempt that can be repeated on the same seat."""


class Inference:
    def __init__(self):
        self.preflight = lambda costs: None
        self.reserve = lambda c, cost: None
        self.retry_wait = lambda attempt, delay: time.sleep(delay)
        self.publish = None
        self.style = "custom"
        self.compact_campaign = False
        self.phase = "talk"
        self.structured = True
        self.quick = set()
        self.worker = None
        self.parallel = 8
        self.log = lambda *args: None

    def constrained_lan(self, key):
        """Honour a host's explicit GBNF setting on two-phase non-thinking turns."""
        platform = key.partition("|")[0]
        return bool(self.style == "quality" and self.publish
                    and connections.is_lan(platform)
                    and connections.profiles.get(platform, {}).get("gbnf")
                    and self.options(key)["mode"] != "on")

    def stop(self):
        if self.worker and self.worker.poll() is None:
            self.worker.terminate()
            self.worker.wait()
        self.worker = None

    @staticmethod
    def reservation(prompt, limit):
        raw = (
            json.dumps(
                [prompt.get("messages", []), prompt.get("tools", [])],
                ensure_ascii=False,
                separators=(",", ":"),
            )
            if isinstance(prompt, dict)
            else str(prompt)
        )
        return len(raw.encode("utf-8")) + 128 + limit

    def request_budget(self, key, prompt):
        cap = self.options(key)["budget"]
        return (
            min(cap, 160)
            if isinstance(prompt, dict) and prompt.get("dispatch")
            else cap
        )

    def batch(self, requests, models, limit, spec):
        local = [c for c in requests if models[c] == "local"]
        cloud = [c for c in requests if models[c] != "local"]
        if not cloud:
            return self.run_local(local, requests, models, limit, spec)

        # Reserve enough for every concurrent seat before dispatching any request.
        costs = {
            c: self.reservation(requests[c], self.request_budget(models[c], requests[c]))
            for c in cloud
        }
        self.preflight(costs)

        # MLX gets one serial lane. Submit only as many HTTP requests as
        # allowed, so failures leave no queue of additional billable work.
        out = {}
        slots = min(self.parallel, len(cloud))
        pending = iter(cloud)
        attempts = dict.fromkeys(cloud, 0)
        retry = {}
        failed = Event()
        with ThreadPoolExecutor(max_workers=slots + bool(local)) as pool:

            def submit(c):
                self.reserve(c, costs[c])
                attempts[c] += 1
                return pool.submit(
                    self.run_remote,
                    c,
                    models[c],
                    requests[c],
                    limit,
                    failed,
                    spec.get(c),
                    attempts[c],
                )

            jobs = {submit(c): c for c in islice(pending, slots)}
            if local:
                local_job = pool.submit(
                    self.run_local, local, requests, models, limit, spec
                )
                jobs[local_job] = None
            while jobs:
                done, _ = wait(jobs, return_when=FIRST_COMPLETED)
                # Propagate failures before refilling. Exiting the pool waits
                # for all in-flight requests and their accounting callbacks.
                for job in done:
                    seat = jobs.pop(job)
                    try:
                        out.update(job.result())
                    except RetryDecision as exc:
                        if attempts[seat] > len(connections.DECISION_DELAYS):
                            raise ValueError(f"{exc} · 已尝试 {attempts[seat]} 次，本日未结算") from None
                        retry[seat] = attempts[seat]
                if failed.is_set():
                    # Finish metering in-flight work before reserving another batch.
                    if jobs:
                        continue
                    attempt = max(retry.values())
                    self.retry_wait(attempt, connections.DECISION_DELAYS[attempt - 1])
                    self.preflight({c: costs[c] for c in cloud if c not in out})
                    failed.clear()
                    jobs = {submit(c): c for c in cloud if c in retry}
                    retry.clear()
                    continue
                while sum(c is not None for c in jobs.values()) < slots:
                    c = next(pending, None)
                    if c is None:
                        break
                    jobs[submit(c)] = c
        # Network timing must never decide diplomatic message order.
        return {c: out[c] for c in requests}

    def options(self, key):
        opts = (
            connections.settings(*key.split("|", 1))
            if "|" in key
            else connections.options()
        )
        opts = phase_options(opts, self.style, self.phase)
        if (
            self.compact_campaign
            and self.style == "quality"
            and self.phase in CAMPAIGN_LIMITS
            and key in CAMPAIGN_MODELS
            and opts["mode"] == "auto"
        ):
            return dict(opts, budget=min(opts["budget"], CAMPAIGN_LIMITS[self.phase]))
        return opts

    def run_remote(self, c, key, prompt, limit, failed, spec=None, attempt=1):
        start = time.monotonic()
        meta = {"style": self.style, "attempt": attempt}
        try:
            opts = self.options(key)
            budget = self.request_budget(key, prompt)
            if isinstance(prompt, dict) and prompt.get("dispatch"):
                meta["dispatch"] = True
            quick = (
                self.style == "quality"
                and self.phase == "action"
                and c in self.quick
                and opts["mode"] == "auto"
            )
            if (
                self.style == "quality"
                and self.phase in ("command", "replan", "retry")
                and (isinstance(prompt, str) or self.phase != "retry")
                and opts["mode"] == "auto"
                and "|" in key
                and not connections.is_lan(key.partition("|")[0])
            ):
                budget = min(budget, 512 if self.phase == "retry" else 1536)
                if self.phase == "retry" or key == "openai|gpt-6-luna":
                    opts = dict(opts, mode="off")
            elif quick:
                opts = dict(opts, mode="off")
            elif (
                self.phase in ("talk", "confirm")
                and opts["mode"] == "auto"
                and self.style == "quality"
            ):
                opts = dict(opts, mode="off")
                budget = min(budget, 512 if self.phase == "confirm" else 1024)
            meta.update(budget=budget, quick=quick)
            p_name = key.split("|", 1)[0] if "|" in key else ""
            if connections.is_lan(p_name):
                meta.update(
                    mode="on" if opts["mode"] == "on" else "off",
                    budget=min(budget, 4096),
                )
            elif "|" in key:
                meta.update(mode=opts["mode"], effort=opts["effort"])
            if self.publish and "|" in key:
                preference = {"mode": opts["mode"], "effort": opts["effort"]}
                if (
                    connections.is_lan(p_name)
                    and not isinstance(prompt, dict)
                    and spec
                    and spec["parties"]
                    and opts["mode"] != "on"
                    and connections.profiles.get(p_name, {}).get("gbnf")
                ):
                    preference["grammar"] = (
                        lan_talk(spec)
                        if spec["phase"] == "talk"
                        else lan_orders(spec, self.style == "quality")
                    )
                    meta["grammar"] = True
                reply = remote(
                    key,
                    prompt,
                    budget,
                    preference,
                    lambda thought: self.publish(c, thought),
                )
            else:
                reply = remote(key, prompt, budget)
            if not brain.recognized_decision(self.phase, reply.get("text", ""), c):
                error = connections.PlatformError(
                    "response", "未收到可识别的决策",
                    usage={"prompt_tokens": reply.get("input"),
                           "completion_tokens": reply.get("output"),
                           "prompt_cache_hit_tokens": reply.get("cached")},
                )
                error.receipts = {"billing": reply["billing"]} if "billing" in reply else {}
                raise error
        except Exception as exc:  # noqa: BLE001 - account for every dispatched request
            failed.set()
            empty = isinstance(exc, connections.EmptyReply)
            usage = {}
            if empty:
                usage = exc.usage
                meta.update(category="empty", finish=exc.finish)
                reason = str(exc)
            elif isinstance(exc, connections.PlatformError):
                usage = exc.usage
                meta.update(category=exc.category, status=exc.status)
                reason = str(exc)
            elif isinstance(exc, urllib.error.HTTPError):
                meta.update(category="http", status=exc.code)
                reason = f"HTTP {exc.code} · 平台拒绝请求"
            elif isinstance(exc, TimeoutError) or isinstance(
                getattr(exc, "reason", None), TimeoutError
            ):
                meta.update(category="timeout")
                reason = "平台响应超时，继续可补齐未完成的决策"
            elif isinstance(exc, OSError):
                meta.update(category="network")
                reason = "无法连接平台"
            elif isinstance(
                exc,
                (json.JSONDecodeError, KeyError, IndexError, TypeError, AttributeError),
            ):
                meta.update(category="response")
                reason = "平台响应格式错误"
            else:
                meta.update(category="configuration")
                reason = type(exc).__name__
            if empty and self.style == "eco":
                reason = "省量上限内无完整指令，建议换用支持关闭思考的模型"
            self.log(
                c,
                key,
                {
                    "seconds": round(time.monotonic() - start, 2),
                    "diagnostics": meta,
                    "thought": usage.get("_thought", "") if empty else "",
                    "input": usage.get("prompt_tokens"),
                    "output": usage.get("completion_tokens"),
                    "cached": _cached_tokens(usage),
                    **(getattr(exc, "receipts", None) or metering(usage)),
                },
                reason,
            )
            error = RetryDecision if connections.retryable(exc) else ValueError
            raise error(f"{c} · {key} · {reason}") from None
        reply = dict(reply, diagnostics=dict(meta, finish=reply.get("finish")))
        if quick and self.publish:
            reply["quick"] = True
        self.log(c, key, reply, "")
        # The call ledger owns the transcript. Keep replay frames compact.
        return {c: {k: v for k, v in reply.items() if k not in ("thought", "billing")}}

    def run_local(self, local, requests, models, limit, spec):
        out = {}
        if local:
            if not self.worker or self.worker.poll() is not None:
                self.worker = subprocess.Popen(
                    [sys.executable, "-u", str(ROOT / "worker.py")],
                    text=True,
                    stdin=-1,
                    stdout=-1,
                    env={
                        "PATH": os.environ["PATH"],
                        "HOME": str(Path.home()),
                        "ORBIT_MODEL_PATH": str(MODEL_PATH),
                        "HF_HUB_OFFLINE": "1",
                        "TOKENIZERS_PARALLELISM": "false",
                    },
                )
            for index in range(0, len(local), 4):
                group = local[index : index + 4]
                start = time.monotonic()
                try:
                    results = self.local_batch(group, requests, limit, spec)
                except Exception:
                    for c in group:
                        self.log(
                            c,
                            models[c],
                            {"seconds": round(time.monotonic() - start, 2)},
                            "本地推理失败",
                        )
                    raise
                for c, reply in zip(group, results, strict=True):
                    out[c] = reply
                    self.log(c, models[c], reply, "")

        return out

    def local_batch(self, group, requests, limit, spec):
        self.worker.stdin.write(
            json.dumps([[requests[c] for c in group], limit, [spec[c] for c in group]])
            + "\n"
        )
        self.worker.stdin.flush()
        line = self.worker.stdout.readline()
        if not line:
            raise RuntimeError("本地推理进程退出")
        return json.loads(line)
