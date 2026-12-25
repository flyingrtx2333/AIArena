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


def remote(key, prompt, limit):
    if "|" in key:
        platform, model = key.split("|", 1)
        start = time.monotonic()
        text, usage = connections.chat(
            platform, connections.token_for(platform, ""), model, prompt, limit
        )
        return {
            "text": text,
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
        urllib.request.Request(url, json.dumps(body).encode(), hdr), timeout=60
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
        "input": usage.get("prompt_tokens", usage.get("input_tokens")),
        "output": usage.get("completion_tokens", usage.get("output_tokens")),
        "seconds": round(time.monotonic() - start, 2),
    }


class Inference:
    def __init__(self):
        self.worker = None
        self.parallel = 8
        self.log = lambda *args: None

    def stop(self):
        if self.worker and self.worker.poll() is None:
            self.worker.terminate()
            self.worker.wait()
        self.worker = None

    def batch(self, requests, models, limit, spec):
        local = [c for c in requests if models[c] == "local"]
        cloud = [c for c in requests if models[c] != "local"]
        if not cloud:
            return self.run_local(local, requests, models, limit, spec)

        # MLX gets one serial lane. Submit only as many HTTP requests as
        # allowed, so failures leave no queue of additional billable work.
        out = {}
        slots = min(self.parallel, len(cloud))
        pending = iter(cloud)
        failed = Event()
        with ThreadPoolExecutor(max_workers=slots + bool(local)) as pool:

            def submit(c):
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

    def run_remote(self, c, key, prompt, limit, failed):
        start = time.monotonic()
        try:
            budget = (
                connections.settings(*key.split("|", 1))["budget"]
                if "|" in key
                else 2048
            )
            reply = remote(key, prompt, budget)
        except Exception as exc:
            failed.set()
            empty = isinstance(exc, connections.EmptyReply)
            usage = exc.usage if empty else {}
            self.log(
                c,
                key,
                {
                    "seconds": round(time.monotonic() - start, 2),
                    "input": usage.get("prompt_tokens"),
                    "output": usage.get("completion_tokens"),
                },
                str(exc) if empty else type(exc).__name__,
            )
            if empty:
                raise ValueError(f"{c} · {key} · {exc}") from None
            raise
        self.log(c, key, reply, "")
        return {c: reply}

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
