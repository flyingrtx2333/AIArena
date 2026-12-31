"""Six independent residents, deciding daily or once per sensory step."""

import argparse
import fcntl
import json
import os
import sqlite3
import subprocess
import threading
import time
from collections import Counter
from concurrent.futures import Future, ThreadPoolExecutor
from contextlib import closing
from functools import partial

from aiarena.models import connections, usage_audit
from games.wilds import continuity, free_models, freedom, origins, senses, workbuddy

PHASE = "wilds-genesis-4216-v1"
FOLDER = free_models.FOLDER / "hundred"
MODELS = free_models.MODELS
PUBLIC = origins.PUBLIC | {"lift"}


def audit(path, phase=PHASE, models=MODELS, *, decisions=None):
    phases = (
        workbuddy.seat_phases(phase)
        if phase in (workbuddy.PHASE, continuity.PHASE)
        else (phase,) * len(models)
    )
    rows = []
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        cursor = ""
        while True:
            page = usage_audit.batch({"extra": (db, threading.Lock())}, cursor)
            for record in page["rows"]:
                row = dict(zip(page["fields"], record, strict=True))
                if row["game"] == "wilds" and row["phase"] in phases:
                    rows.append(row)
            cursor = page["next"]
            if not cursor:
                break
    if len({r["seq"] for r in rows}) != len(rows) or any(
        not r["debug"]
        or r["model"] not in models
        or (r["billing"] or {}).get("usd")
        or (r["billing"] or {}).get("write")
        or r["match"] is not None
        for r in rows
    ):
        raise RuntimeError("审计异常")
    receipts = {(r["turn"], r["model"], r["phase"]) for r in rows if not r["failed"]}
    if decisions is not None:
        expected = {
            (turn, model, label)
            for turn, flags in enumerate(decisions, 1)
            for model, label, decided in zip(models, phases, flags, strict=True)
            if decided
        }
        if expected != receipts or any((r["turn"], r["model"], r["phase"]) not in expected for r in rows):
            raise RuntimeError("决策时段、模型与站长审计不符")
    return {
        "calls": len(rows),
        "missing": sum(r["reported_total"] is None for r in rows),
        **{k: sum(r[k] or 0 for r in rows) for k in ("input", "output", "reported_total", "failed")},
        "models": dict(Counter(r["model"] for r in rows)),
        "decisions_with_receipt": len(receipts),
    }


def choose(file, p, route, turn, view, send, *, delay=0):
    messages = p.messages(turn, view)
    immediate = isinstance(p, senses.Witness)
    phase = workbuddy.PHASE if route in workbuddy.MODELS else senses.PHASE
    if isinstance(p, continuity.Resident):
        phase = continuity.PHASE
    fingerprint = origins.digest(
        [phase, route, turn, messages, view["pose"]] if immediate else [PHASE, route, turn, messages]
    )
    if file.is_file():
        data = json.loads(file.read_text())
        if (
            data["before"] != fingerprint
            or data["name"] != p.name
            or data["model"] != route
            or origins.digest(data["plan"]) != data["checksum"]
        ):
            raise RuntimeError("个人存档与经历不符")
        return data["plan"]
    if send is None:
        raise RuntimeError("回放缺少个人记录")
    if delay:
        time.sleep(delay)
    for attempt in range(5):
        try:
            text = send(turn, route, p, messages)
            plan = p.parse(text, view) if immediate else freedom.parse(text, p.name, p.names)
        except (
            connections.PlatformError,
            connections.EmptyReply,
            TimeoutError,
            OSError,
            ValueError,
            TypeError,
        ) as e:
            status = getattr(e, "status", 0)
            print("重试", turn, p.name, attempt + 1, type(e).__name__, status, flush=True)
            if attempt == 4 or status in (400, 401, 402, 403, 404):
                raise RuntimeError("该席未能提交，已保留其他席位") from None
            if status or isinstance(e, OSError):
                time.sleep((30 if status == 429 else 2) * 2**attempt)
            elif not immediate:
                messages = messages[:2] + [
                    {
                        "role": "user",
                        "content": "上次格式未通过。请用JSON，记是短字符串，行动是0到5个指令字符串的数组，指令和参数用空格隔开。",
                    }
                ]
        else:
            origins.atomic(
                file,
                {
                    "before": fingerprint,
                    "name": p.name,
                    "model": route,
                    "plan": plan,
                    "checksum": origins.digest(plan),
                },
            )
            return plan


def run(folder, days, send=None, *, immediate=False, kimi=False, living=False, publish=None):
    kimi = kimi or living
    immediate = immediate or kimi
    models = workbuddy.MODELS if kimi else free_models.LOCAL_MODELS if immediate else MODELS
    if len(models) != 6 or (not kimi and len(set(models)) != 6) or not 1 <= days <= 100:
        raise ValueError("实验配置异常")
    delays = connections.dispatch_delays(dict(enumerate(models))) if kimi else {}
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    with (
        (folder / "lock").open("a") as lock,
        subprocess.Popen(
            [
                "node",
                str(origins.ROOT / "games/wilds/origins.mjs"),
                "--events",
                "--senses" if immediate else "--genesis",
                *(["--living"] if living else []),
            ],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
        ) as proc,
        ThreadPoolExecutor(max_workers=6 if kimi else 1) as online,
    ):
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        state = origins.exchange(proc)
        names = tuple(state["names"])
        factory = continuity.Resident if living else senses.Witness if immediate else freedom.Person
        players = [factory(n, names) for n in names]
        archive = {
            "names": list(names),
            "seed": state["seed"],
            "start": 0,
            "models": list(models),
            "turns": [],
            "decisions": [],
        }
        progress = folder / "progress.json"
        saved = json.loads(progress.read_text()) if progress.exists() else None
        completed = saved["day"] if saved else 0
        if days < completed:
            raise ValueError("累计天数不能小于已有存档")
        for day in range(1, days + 1):
            wake = [p.wake for p in players]
            start = time.monotonic()
            for k in range(1, 6):
                t = (day - 1) * 5 + k
                flags = [immediate or k == w for w in wake]
                work = {}
                for i, p in enumerate(players):
                    if not flags[i]:
                        continue
                    file = folder / (f"{t:04}-{i}.json" if immediate else f"{day:03}-{i}.json")
                    if day <= completed and not file.is_file():
                        raise RuntimeError("已结算日缺少存档")
                    args = (file, p, models[i], t, state["observations"][i], send)
                    # MLX stays on a single thread. Nobody sees newly submitted
                    # actions until all six bodies advance together.
                    if send is not None and (kimi or (i == 0 and not immediate)):
                        work[i] = online.submit(choose, *args, delay=delays.get(i, 0))
                    else:
                        work[i] = choose(*args)
                for i, job in work.items():
                    players[i].decide(t, job.result() if isinstance(job, Future) else job)
                row = [
                    p.move(state["observations"][i]) if immediate else p.move()
                    for i, p in enumerate(players)
                ]
                state = origins.exchange(proc, {"turn": t, "row": row})
                for p, v, d in zip(players, state["observations"], row, strict=True):
                    p.observe(t, v, d)
                archive["turns"].append([{k: v for k, v in d.items() if k in PUBLIC} for d in row])
                archive["decisions"].append(flags)
                if publish and day > completed:
                    publish(archive, continuity.rejected_turns(players) if living else [])
            if day >= completed:
                checkpoint = {"day": day, "summary": state["summary"], "digest": origins.digest(archive)}
                if day == completed and checkpoint != saved:
                    raise RuntimeError("世界重建不一致")
                if send:
                    origins.atomic(progress, checkpoint)
                    origins.atomic(folder / "public.json", archive)
                    print("完成", day, "天", round(time.monotonic() - start, 1), "秒", flush=True)
        proc.stdin.close()
    return archive, players, state["summary"]


def export(folder, dest, *, immediate=False, kimi=False):
    data = json.loads((folder / "public.json").read_text())
    models = workbuddy.MODELS if kimi else free_models.LOCAL_MODELS if immediate else MODELS
    if (
        set(data) != {"models", "turns", "decisions", "names", "start", "seed"}
        or data["models"] != list(models)
        or data["names"] != ["小栎", "阿澈", "南星", "岚舟", "初禾", "石青"]
        or data["seed"] != 4216
        or data["start"] != 0
        or not 0 < len(data["turns"]) <= 500
        or len(data["turns"]) % 5
    ):
        raise ValueError("回放信息无效")
    for row, flags in zip(data["turns"], data["decisions"], strict=True):
        for name, d, flag in zip(data["names"], row, flags, strict=True):
            if (
                type(flag) is not bool
                or ((immediate or kimi) and not flag)
                or set(d) - PUBLIC
                or not freedom.valid_action(d, name, data["names"])
            ):
                raise ValueError("含私人信息或无效动作")
    tmp = dest.with_suffix(".tmp")
    tmp.write_text(
        "// Public actions only. Generated by games.wilds.genesis --export.\nexport default "
        + freedom.compact(data)
        + "\n"
    )
    tmp.chmod(0o644)
    tmp.replace(dest)


def main():
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--run", action="store_true")
    mode.add_argument("--verify", action="store_true")
    mode.add_argument("--export", action="store_true")
    parser.add_argument("--days", type=int)
    parser.add_argument("--senses", action="store_true")
    parser.add_argument("--workbuddy", action="store_true", help="初见原野，六席独立使用 WorkBuddy Kimi")
    args = parser.parse_args()
    os.umask(0o077)
    if args.workbuddy:
        folder, phase, models, slug = workbuddy.FOLDER, workbuddy.PHASE, workbuddy.MODELS, "senses-kimi"
    elif args.senses:
        folder, phase, models, slug = senses.FOLDER, senses.PHASE, free_models.LOCAL_MODELS, "senses"
    else:
        folder, phase, models, slug = FOLDER, PHASE, MODELS, "genesis"
    if args.days is None:
        args.days = 5 if args.workbuddy else 100
    options = {"immediate": args.senses, "kimi": args.workbuddy}
    if args.export:
        return export(folder, origins.ROOT / f"public/games/wilds/{slug}-record.js", **options)
    path = origins.ledger()
    decisions = None
    try:
        if args.run:
            send = (
                partial(workbuddy.send, path) if args.workbuddy else partial(free_models.send, path, phase)
            )
            archive, _, _ = run(folder, args.days, send, **options)
            decisions = archive["decisions"]
        elif args.verify:
            archive, players, summary = run(folder, args.days, **options)
            if archive != json.loads((folder / "public.json").read_text()):
                raise RuntimeError("公开记录不一致")
            decisions = archive["decisions"]
            print("通过复算", len(archive["turns"]), [len(p.episodes) for p in players], summary)
    finally:
        print(audit(path, phase, models, decisions=decisions))
        if phase == PHASE:
            print("调试", audit(path, "wilds-genesis-4216-probe-v1"))


if __name__ == "__main__":
    main()
