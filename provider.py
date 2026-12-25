"""Model adapters with a single recyclable local worker."""

import json
import os
import subprocess
import sys
import time
import urllib.request
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from pathlib import Path
from threading import Event

import connections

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


def remote(key, prompt, limit, preference=None, publish=None):
    if "|" in key:
        platform, model = key.split("|", 1)
        start = time.monotonic()
        text, usage = connections.chat(
            platform,
            connections.token_for(platform, ""),
            model,
            prompt,
            limit,
            preference,
            publish,
        )
        return {
            "text": text,
            "thought": usage.get("_thought", ""),
            "input": usage.get("prompt_tokens"),
            "output": usage.get("completion_tokens"),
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
        next(b["text"] for b in out["content"] if b["type"] == "text")
        if key == "Claude"
        else out["choices"][0]["message"]["content"]
    )
    usage = out.get("usage", {})
    return {
        "text": text.strip(),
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


class Inference:
    def __init__(self):
        self.preflight = lambda costs: None
        self.reserve = lambda c, cost: None
        self.publish = None
        self.style = "custom"
        self.phase = "talk"
        self.worker = None
        self.parallel = 8
        self.log = lambda *args: None

    def stop(self):
        if self.worker and self.worker.poll() is None:
            self.worker.terminate()
            self.worker.wait()
        self.worker = None

    @staticmethod
    def reservation(prompt, limit):
        return len(prompt.encode("utf-8")) + 128 + limit

    def batch(self, requests, models, limit, spec):
        local = [c for c in requests if models[c] == "local"]
        cloud = [c for c in requests if models[c] != "local"]
        if not cloud:
            return self.run_local(local, requests, models, limit, spec)

        # Reserve enough for every concurrent seat before dispatching any request.
        costs = {
            c: self.reservation(requests[c], self.options(models[c])["budget"])
            for c in cloud
        }
        self.preflight(costs)

        # MLX gets one serial lane. Submit only as many HTTP requests as
        # allowed, so failures leave no queue of additional billable work.
        out = {}
        slots = min(self.parallel, len(cloud))
        pending = iter(cloud)
        failed = Event()
        with ThreadPoolExecutor(max_workers=slots + bool(local)) as pool:

            def submit(c):
                self.reserve(c, costs[c])
                return pool.submit(
                    self.run_remote, c, models[c], requests[c], limit, failed
                )

            jobs = {submit(next(pending)) for _ in range(slots)}
            local_job = None
            if local:
                local_job = pool.submit(
                    self.run_local, local, requests, models, limit, spec
                )
                jobs.add(local_job)
            while jobs:
                done, jobs = wait(jobs, return_when=FIRST_COMPLETED)
                # Propagate failures before refilling. Exiting the pool waits
                # for all in-flight requests and their accounting callbacks.
                for job in done:
                    out.update(job.result())
                for job in done:
                    if job is not local_job and not failed.is_set():
                        c = next(pending, None)
                        if c is not None:
                            jobs.add(submit(c))
        # Network timing must never decide diplomatic message order.
        return {c: out[c] for c in requests}

    def options(self, key):
        opts = (
            connections.settings(*key.split("|", 1))
            if "|" in key
            else connections.options()
        )
        return phase_options(opts, self.style, self.phase)

    def run_remote(self, c, key, prompt, limit, failed):
        start = time.monotonic()
        try:
            opts = self.options(key)
            budget = opts["budget"]
            if self.publish and "|" in key:
                reply = remote(
                    key,
                    prompt,
                    budget,
                    {"mode": opts["mode"], "effort": opts["effort"]},
                    lambda thought: self.publish(c, thought),
                )
            else:
                reply = remote(key, prompt, budget)
        except Exception as exc:
            failed.set()
            empty = isinstance(exc, connections.EmptyReply)
            usage = exc.usage if empty else {}
            timeout = isinstance(exc, TimeoutError)
            reason = (
                "平台响应超过 180 秒，继续可补齐未完成的决策"
                if timeout
                else str(exc)
                if empty
                else type(exc).__name__
            )
            if empty and self.style == "eco":
                reason = "省量上限内无完整指令，建议换用支持关闭思考的模型"
            self.log(
                c,
                key,
                {
                    "seconds": round(time.monotonic() - start, 2),
                    "thought": usage.get("_thought", ""),
                    "input": usage.get("prompt_tokens"),
                    "output": usage.get("completion_tokens"),
                },
                reason,
            )
            if empty or timeout:
                raise ValueError(f"{c} · {key} · {reason}") from None
            raise
        self.log(c, key, reply, "")
        # The call ledger owns the transcript. Keep replay frames compact.
        return {c: {k: v for k, v in reply.items() if k != "thought"}}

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
