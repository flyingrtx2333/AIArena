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

from aiarena.models.model_names import route_key
from aiarena.models import connections
from aiarena.models.catalog import MODELS, REMOTE
from aiarena.models.router_pricing import metering
from aiarena.paths import MODEL_PATH, ROOT


def phase_options(opts, style, phase):
    # Legacy styles used to override both mode and effort. The model's
    # preference now applies to every phase, including repairs and quick moves.
    if style == "eco":
        return dict(opts, budget=connections.capped(opts["budget"], 64 if phase == "confirm" else 256))
    return opts


def _valid_policy(reply):
    from games.starorbit.ai.sovereign import decision

    return bool(decision(reply.get("text", "")))


def _cached_tokens(usage):
    usage = usage or {}
    details = usage.get("prompt_tokens_details") or {}
    if type(details.get("cached_tokens")) is int:
        return details["cached_tokens"]
    if type(usage.get("prompt_cache_hit_tokens")) is int:
        return usage["prompt_cache_hit_tokens"]
    return None


INCOMPLETE = {"length", "max_tokens", "content_filter"}
TRUNCATED = "上次回复被截断，未执行。"


def _reasoning_tokens(usage):
    details = usage.get("completion_tokens_details") or {}
    for value in (details.get("reasoning_tokens"), usage.get("reasoning_tokens")):
        if type(value) is int and value >= 0:
            return value
    return None


def _messages(prompt):
    messages = list(prompt.get("messages") or [])
    if prompt.get("dispatch"):
        from games.starorbit.ai import agent

        system = agent.PLAN_SYSTEM if "recipients" in prompt else agent.DISPATCH_SYSTEM
        messages.insert(0, {"role": "system", "content": system})
    return messages


def remote(key, prompt, limit, preference=None, publish=None):
    if "|" in key:
        from games.starorbit.ai import agent, brain

        platform, model = key.split("|", 1)
        if preference is None:
            preference = connections.game_settings(platform, model, ceiling=None, game="starorbit")
        start = time.monotonic()
        token = connections.token_for(platform, "")
        packet = prompt if isinstance(prompt, dict) else {}
        messages = _messages(packet)
        base_tools = packet.get("tools")
        query_fn = packet.get("query")
        thought_parts = []
        requests = []

        def remember(usage):
            requests.append({
                "input": usage.get("prompt_tokens"), "output": usage.get("completion_tokens"),
                "cached": _cached_tokens(usage),
                "reasoning": _reasoning_tokens(usage),
                **metering(usage),
            })

        def total(field):
            values = [r[field] for r in requests if type(r[field]) is int]
            # A missing counter is unknown, never a zero-reasoning completion.
            if not values or (field == "reasoning" and len(values) != len(requests)):
                return None
            return sum(values)

        def receipts():
            if platform == "openrouter" and len(requests) > 1:
                return {"billing": {"parts": requests}}
            if len(requests) == 1 and "billing" in requests[0]:
                return {"billing": requests[0]["billing"]}
            return {}

        def usage_totals():
            return {
                "prompt_tokens": total("input"),
                "completion_tokens": total("output"),
                "prompt_cache_hit_tokens": total("cached"),
                "reasoning_tokens": total("reasoning"),
                "_thought": "\n\n".join(thought_parts),
                "_finish": last_finish,
            }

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
                if packet:
                    text, usage = connections.chat(
                        platform, token, model, "", limit, preference, step_publish,
                        messages=messages, tools=base_tools,
                    )
                else:
                    text, usage = connections.chat(
                        platform, token, model, prompt, limit, preference, step_publish
                    )
                if usage.get("_finish") in INCOMPLETE:
                    # Even syntactically valid tools/lines may be just a prefix.
                    raise connections.EmptyReply({"finish_reason": usage["_finish"]}, usage, limit)
            except Exception as exc:
                if requests:
                    # Charge completed query rounds even if the final request failed.
                    failed_usage = getattr(exc, "usage", None) or {}
                    remember(failed_usage)
                    last_finish = failed_usage.get("_finish", "unknown")
                    if failed_usage.get("_thought"):
                        thought_parts.append(failed_usage["_thought"])
                    exc.usage = usage_totals()
                    exc.receipts = receipts()
                raise
            remember(usage)
            if usage.get("_thought"):
                thought_parts.append(usage["_thought"])
            last_finish = usage.get("_finish") or last_finish
            tool_calls = usage.get("_tool_calls")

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

        if packet.get("offer_ids"):
            text = brain.confirmed_offers(text, packet["offer_ids"])
        elif packet.get("dispatch"):
            text = (
                agent.select_plan(packet, text)
                if packet.get("plans")
                else agent.dispatch_orders(packet["dispatch"], text)
            )
        elif packet:
            text = agent.tool_calls_to_dsl(tool_calls, text, packet.get("phase", "action"))
        if not text.strip():
            error = connections.PlatformError("response", "未收到可识别的决策", usage=usage_totals())
            error.receipts = receipts()
            raise error
        return {
            **receipts(),
            "text": text,
            "finish": last_finish,
            "thought": "\n\n".join(thought_parts),
            "input": total("input"),
            "output": total("output"),
            "cached": total("cached"),
            "reasoning_tokens": total("reasoning"),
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
    if finish in INCOMPLETE or not isinstance(text, str) or not text.strip():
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
        "reasoning_tokens": _reasoning_tokens(usage),
        "seconds": round(time.monotonic() - start, 2),
    }


class RetryDecision(ValueError):
    """A failed, already accounted attempt that can be repeated on the same seat."""

    def __init__(self, reason, feedback="", *, unavailable=False):
        super().__init__(reason)
        self.feedback = feedback
        self.unavailable = unavailable


def _correction(prompt, feedback):
    note = "【对局程序】" + feedback
    if not isinstance(prompt, dict):
        if prompt.startswith("【星海内阁】") and ("\n仅逐行指令" in prompt or "\n只回JSON" in prompt):
            from games.starorbit.ai.sovereign import repair_brief
            return repair_brief(prompt, feedback)
        return prompt + "\n" + note + "请按原格式直接提交。"
    if prompt.get("dispatch"):
        note += "方案已预检。立即选最有利的一项，只提交编号，可省略说明。"
    elif prompt.get("offer_ids"):
        note += "只确认报价，无需推演军令。可选编号 " + "、".join(prompt["offer_ids"]) + "。接受写收和编号，拒绝全部写待。"
    elif prompt.get("phase") == "command":
        note += "选定今日首要目标，核对库存后只调用一次 submit_turn。只需关键军令，不必用满配额。"
    else:
        note += "请直接调用本阶段的决策工具。"
    return dict(prompt, truncated=feedback == TRUNCATED,
                messages=[*prompt["messages"], {"role": "user", "content": note}])


class Inference:
    def __init__(self):
        self.preflight = lambda costs: None
        self.reserve = lambda c, cost: None
        self.retry_wait = lambda attempt, delay: time.sleep(delay)
        self.publish = None
        self.style = "custom"
        self.budgeted_campaign = False
        self.resume_truncated = set()
        self.phase = "talk"
        self.structured = True
        self.quick = set()
        self.worker = None
        self.parallel = 8
        self.log = lambda *args: None

    def constrained_lan(self, key):
        """Honour a host's explicit GBNF setting on two-phase non-thinking turns."""
        key = route_key(key)
        platform = key.partition("|")[0]
        return bool(self.style == "quality" and self.publish
                    and connections.is_lan(platform)
                    and connections.profiles.get(platform, {}).get("gbnf")
                    and self.options(key)["mode"] == "off")

    def stop(self):
        if self.worker and self.worker.poll() is None:
            self.worker.terminate()
            self.worker.wait()
        self.worker = None

    @staticmethod
    def reservation(prompt, limit):
        raw = (
            json.dumps(
                [_messages(prompt), prompt.get("tools", [])],
                ensure_ascii=False,
                separators=(",", ":"),
            )
            if isinstance(prompt, dict)
            else str(prompt)
        )
        return len(raw.encode("utf-8")) + 128 + (limit or connections.UNCAPPED_RESERVE)

    def request_budget(self, key, prompt):
        opts = self.options(key)
        cap = opts["budget"]
        if opts.get("game_budget"):
            return cap
        if isinstance(prompt, str) and prompt.startswith("【星海内阁】"):
            return connections.capped(cap, 1024)
        if isinstance(prompt, dict) and prompt.get("dispatch"):
            return connections.capped(cap, 1024)
        if self.budgeted_campaign and not cap:
            # Never reserve an uncapped provider response and then send
            # a different limit. Explicit model limits stay intact.
            return {"command": 2048, "replan": 2048, "confirm": 1024, "retry": 1024}.get(self.phase, cap)
        return cap

    def batch(self, requests, models, limit, spec):
        models = {seat: route_key(key) for seat, key in models.items()}
        local = [c for c in requests if models[c] == "local"]
        cloud = [c for c in requests if models[c] != "local"]
        if not cloud:
            return self.run_local(local, requests, models, limit, spec)

        # Reserve enough for every concurrent seat before dispatching any request.
        originals = requests.copy()
        prompts = requests.copy()

        def correct(c, feedback):
            base = originals[c]
            if feedback == TRUNCATED and isinstance(base, dict) and base.get("retry_menu"):
                originals[c] = base["retry_menu"]() or base
            prompts[c] = _correction(originals[c], feedback)

        for c in cloud:
            if (self.phase, c) in self.resume_truncated:
                correct(c, TRUNCATED)

        def cost(c):
            return self.reservation(prompts[c], self.request_budget(models[c], prompts[c]))

        costs = {c: cost(c) for c in cloud}
        self.preflight(costs.copy())

        # MLX gets one serial lane. Submit only as many HTTP requests as
        # allowed, so failures leave no queue of additional billable work.
        out = {}
        slots = min(self.parallel, len(cloud))
        pending = iter(cloud)
        attempts = dict.fromkeys(cloud, 0)
        retry = {}
        unavailable = False
        failed = Event()
        with ThreadPoolExecutor(max_workers=slots + bool(local)) as pool:

            def submit(c):
                self.reserve(c, costs[c])
                attempts[c] += 1
                return pool.submit(
                    self.run_remote,
                    c,
                    models[c],
                    prompts[c],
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
                        unavailable |= exc.unavailable
                        if exc.feedback:
                            # Keep one correction on the same frame. A transport
                            # retry reuses the last request byte for byte.
                            correct(seat, exc.feedback)
                            costs[seat] = cost(seat)
                        retry[seat] = attempts[seat]
                if failed.is_set():
                    # Finish metering in-flight work before reserving another batch.
                    if jobs:
                        continue
                    attempt = max(retry.values())
                    delay = connections.DECISION_DELAYS[attempt - 1]
                    outstanding = [c for c in cloud if c not in out]
                    if unavailable:
                        # WorkBuddy can reject a whole burst at stream startup.
                        # Back off, then probe one seat at a time on that route.
                        delay = max(delay, 4 if attempt == 1 else 12)
                        if all(models[c].startswith("flyingrtx|workbuddy_") for c in outstanding):
                            slots = 1
                    self.retry_wait(attempt, delay)
                    self.preflight({c: costs[c] for c in outstanding})
                    failed.clear()
                    retry_seats = [c for c in cloud if c in retry]
                    if len(retry_seats) > slots:
                        pending = iter([*retry_seats[slots:], *pending])
                    jobs = {submit(c): c for c in retry_seats[:slots]}
                    retry.clear()
                    unavailable = False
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
            connections.game_settings(*key.split("|", 1), ceiling=None, game="starorbit")
            if "|" in key
            else connections.options()
        )
        if opts.get("game_budget"):
            return opts
        return phase_options(opts, self.style, self.phase)

    def _observe_resends(self, c, key, meta):
        """Account a rejected transport only if chat retries it internally.

        The normal success/error path already records the last attempt.
        A 503 resend or a tool compatibility fallback needs its own receipt.
        """
        outer = connections.request_observer.get()
        rejected = None

        def observe(send, payload):
            nonlocal rejected
            if rejected is not None:
                self.log(c, key, rejected, "平台拒绝请求 · 自动重发")
                rejected = None
            started = time.monotonic()
            try:
                return outer(send, payload) if outer else send(payload)
            except connections.PlatformError as exc:
                usage = exc.usage
                rejected = {
                    "seconds": round(time.monotonic() - started, 2),
                    "diagnostics": dict(meta, category=exc.category, status=exc.status),
                    "input": usage.get("prompt_tokens"),
                    "output": usage.get("completion_tokens"),
                    "cached": _cached_tokens(usage),
                    "reasoning_tokens": _reasoning_tokens(usage),
                    **metering(usage),
                }
                raise

        return connections.request_observer.set(observe)

    def run_remote(self, c, key, prompt, limit, failed, spec=None, attempt=1):
        from games.starorbit.ai import brain
        from games.starorbit.ai.grammar import lan_orders, lan_talk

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
            )
            meta.update(budget=budget, quick=quick)
            p_name = key.split("|", 1)[0] if "|" in key else ""
            if connections.is_lan(p_name):
                meta.update(
                    mode=opts["mode"],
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
                    and opts["mode"] == "off"
                    and connections.profiles.get(p_name, {}).get("gbnf")
                ):
                    preference["grammar"] = (
                        lan_talk(spec)
                        if spec["phase"] == "talk"
                        else lan_orders(spec, self.style == "quality")
                    )
                    meta["grammar"] = True
                observer = self._observe_resends(c, key, meta) if self.budgeted_campaign else None
                try:
                    reply = remote(
                        key,
                        prompt,
                        budget,
                        preference,
                        lambda thought: self.publish(c, thought),
                    )
                finally:
                    if observer is not None:
                        connections.request_observer.reset(observer)
            else:
                reply = remote(key, prompt, budget)
            finish = reply.get("finish")
            if spec and spec.get("sovereign"):
                valid = _valid_policy(reply)
                if not valid and finish not in INCOMPLETE:
                    meta["format"] = "invalid_policy" if "策" in reply.get("text", "") else "missing_policy"
            else:
                valid = brain.recognized_decision(self.phase, reply.get("text", ""), c)
            if finish in INCOMPLETE or not valid:
                usage = {"prompt_tokens": reply.get("input"),
                         "completion_tokens": reply.get("output"),
                         "prompt_cache_hit_tokens": reply.get("cached"),
                         "reasoning_tokens": reply.get("reasoning_tokens"), "_finish": finish}
                if finish in INCOMPLETE:
                    error = connections.EmptyReply({"finish_reason": finish}, usage, budget)
                else:
                    error = connections.PlatformError("response", "未收到可识别的决策", usage=usage)
                error.receipts = {"billing": reply["billing"]} if "billing" in reply else {}
                raise error
        except Exception as exc:  # noqa: BLE001 - account for every dispatched request
            failed.set()
            empty = isinstance(exc, connections.EmptyReply)
            usage = getattr(exc, "usage", None) or {}
            feedback = ""
            if usage.get("_finish"):
                meta["finish"] = usage["_finish"]
            if empty:
                meta.update(category="empty", finish=exc.finish)
                reason = str(exc)
                if exc.finish in ("length", "max_tokens"):
                    meta["category"] = "truncated"
                    feedback = TRUNCATED
                    cap = f"上限 {budget}" if budget else "供应商上限"
                    reason = f"回复截断 · {exc.finish} · {cap}"
                else:
                    feedback = "上次没有提交完整决策。"
            elif isinstance(exc, connections.PlatformError):
                meta.update(category=exc.category, status=exc.status)
                reason = str(exc)
                if exc.category == "response":
                    feedback = "上次决策格式无效，未执行。"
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
                    "reasoning_tokens": _reasoning_tokens(usage),
                    **(getattr(exc, "receipts", None) or metering(usage)),
                },
                reason,
            )
            message = f"{c} · {key} · {reason}"
            if connections.retryable(exc):
                unavailable = (key.startswith("flyingrtx|workbuddy_")
                               and meta["category"] == "stream_error"
                               and "model provider unavailable" in reason.lower())
                raise RetryDecision(message, feedback, unavailable=unavailable) from None
            raise ValueError(message) from None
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
                    [sys.executable, "-u", "-m", "games.starorbit.ai.worker"],
                    cwd=ROOT,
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
                invalid = []
                for c, reply in zip(group, results, strict=True):
                    if reply.get("cut") or reply.get("finish") in INCOMPLETE:
                        invalid.append(c)
                        self.log(c, models[c], reply, "本地回复未完成")
                    elif (spec.get(c) or {}).get("sovereign") and not _valid_policy(reply):
                        invalid.append(c)
                        self.log(c, models[c], reply, "未收到可识别的国策")
                    else:
                        out[c] = reply
                        self.log(c, models[c], reply, "")
                if invalid:
                    raise ValueError("、".join(invalid) + " 本地回复未完成，本日未结算")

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
