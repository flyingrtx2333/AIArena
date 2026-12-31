"""Six independent residents sharing one lockstep world. Only --run can call a provider."""

import argparse
import fcntl
import json
import os
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict
from pathlib import Path

from aiarena.agents import Rejected
from aiarena.models import connections, debug_usage
from games.wilds import guide, origins
from games.wilds.resident import Resident

ROOT = origins.ROOT
PHASE = "wilds-agents-4216-v1"
FOLDER = ROOT / ".worktrees" / "wilds-agents"


digest = origins.digest


def transport(path, turn, phase):
    provider, model = guide.FREE.split("|")
    if not model.endswith(":free"):
        raise ValueError("只允许免费模型")

    def send(*, messages):
        token = connections.request_deadline.set(time.monotonic() + 65)
        try:
            return debug_usage.chat(
                provider,
                connections.token_for(provider, ""),
                model,
                "",
                1024,
                {"mode": "off", "budget": 1024},
                messages=messages,
                single_attempt=True,
                response_format={"type": "json_object"},
                path=path,
                source="wilds",
                phase=phase,
                turn=turn,
            )
        finally:
            connections.request_deadline.reset(token)

    return send


def choose(player, turn, view, file, send):
    triggers = player.triggers(view)
    fingerprint = digest([PHASE, turn, asdict(player), view])
    if file.exists():
        data = json.loads(file.read_text())
        if data["before"] != fingerprint or data["name"] != player.name:
            raise RuntimeError("存档与个人经历不符")
        decision = data["decision"]
        if bool(triggers) != (decision is not None):
            raise ValueError("存档的决策时机与个人记录不符")
        if decision is not None:
            actions = decision["actions"]
            if not 1 <= len(actions) <= 5 or any(
                origins.validate(a, player.name, player.names) != a for a in actions
            ):
                raise ValueError("个人行动存档无效")
        return decision
    decision = None
    if triggers:
        decision = player.think(turn, view, triggers, send)
    origins.atomic(file, {"name": player.name, "before": fingerprint, "decision": decision})
    return decision


exchange = origins.exchange


def restore(proc, folder):
    state = exchange(proc)
    names = tuple(state["names"])
    players = [Resident(name, names) for name in names]
    if folder is not None:
        source = json.loads((folder / "public.json").read_text())
        saved = json.loads((folder / "progress.json").read_text())
        if (source["days"], source["seed"], source["names"]) != (100, state["seed"], state["names"]):
            raise ValueError("百日存档不匹配")
        history = [
            [
                origins.parse((folder / f"{day:03}-{i}.json").read_text(), name, names)
                for i, name in enumerate(names)
            ]
            for day in range(1, 101)
        ]
        public = [[visible(plan["actions"][k]) for plan in plans] for plans in history for k in range(5)]
        if public != source["turns"]:
            raise ValueError("历史动作与公开回放不一致")
        state = exchange(proc, {"restore": history})
        if state["turn"] != 500 or state["summary"] != saved["summary"]:
            raise ValueError("世界未正确恢复")
        for p, past, v in zip(players, state.pop("past"), state["observations"], strict=True):
            if v["玩家"] != p.name:
                raise ValueError("存档身份不符")
            p.restore(past, v["私人笔记"])
    return players, state


def visible(action):
    return {k: v for k, v in action.items() if k in origins.PUBLIC}


def run(folder, days, make_send, base=origins.FOLDER):
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    with (
        (folder / "lock").open("a") as lock,
        subprocess.Popen(
            ["node", str(Path(origins.__file__).with_suffix(".mjs")), "--events"],
            text=True,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
        ) as proc,
        ThreadPoolExecutor(max_workers=6) as pool,
    ):
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        players, state = restore(proc, base)
        start = state["turn"]
        archive = {
            "names": state["names"],
            "seed": state["seed"],
            "start": start,
            "turns": [],
            "decisions": [],
        }
        progress = folder / "progress.json"
        completed = json.loads(progress.read_text())["turn"] if progress.exists() else 0
        for t in range(start + 1, start + days * 5 + 1):
            # Only an incomplete turn can have missing decisions. Never spend a
            # new request to replace part of a settled player's history.
            if t <= completed and any(
                not (folder / f"{t:04}-{i}.json").is_file() for i in range(len(players))
            ):
                raise RuntimeError("已结算轮次缺少个人存档")
            views = state["observations"]
            for attempt in range(3):
                tasks = [
                    pool.submit(choose, p, t, views[i], folder / f"{t:04}-{i}.json", make_send(t, i))
                    for i, p in enumerate(players)
                ]
                # Let successful seats finish saving before retrying failed seats.
                errors = [error for job in tasks if (error := job.exception()) is not None]
                if not errors:
                    break
                for exc in errors:
                    if (
                        not isinstance(exc, (Rejected, connections.PlatformError, TimeoutError, OSError))
                        or getattr(exc, "status", 0) in (401, 402, 403, 404)
                        or attempt == 2
                    ):
                        raise exc
                print("重试轮次", t, "席位数", len(errors), [type(e).__name__ for e in errors], flush=True)
                time.sleep(40 if any(getattr(e, "status", 0) == 429 for e in errors) else 2)
            decisions = [job.result() for job in tasks]
            row = [p.commit(t, v, d) for p, v, d in zip(players, views, decisions, strict=True)]
            state = exchange(proc, {"turn": t, "row": row})
            if state["turn"] != t:
                raise RuntimeError("结算时间不符")
            for p, v, a in zip(players, state["observations"], row, strict=True):
                p.experience(v, a)
            flags = [d is not None for d in decisions]
            archive["turns"].append([visible(a) for a in row])
            archive["decisions"].append(flags)
            if t >= completed:
                origins.atomic(progress, {"turn": t, "summary": state["summary"]})
                if t % 5 == 0:
                    origins.atomic(folder / "public.json", archive)
                print("轮次", t, "自主决策", sum(flags), flush=True)
        proc.stdin.close()
        return archive, players


def export(folder, destination):
    data = json.loads((folder / "public.json").read_text())
    names = data["names"]
    if (
        set(data) != {"turns", "start", "names", "seed", "decisions"}
        or data["start"] not in (0, 500)
        or data["seed"] != 4216
        or names != ["小栎", "阿澈", "南星", "岚舟", "初禾", "石青"]
    ):
        raise ValueError("回放信息无效")
    if not data["turns"] or len(data["turns"]) % 5:
        raise ValueError("缺少时段")
    for row, flags in zip(data["turns"], data["decisions"], strict=True):
        for name, d, flag in zip(names, row, flags, strict=True):
            if type(flag) is not bool or set(d) - origins.PUBLIC or origins.validate(d, name, names) != d:
                raise ValueError("回放包含隐私字段或无效操作")
    tmp = destination.with_suffix(".tmp")
    tmp.write_text(
        "// Public actions only. Generated by games.wilds.agents --export.\nexport default "
        + json.dumps(data, ensure_ascii=False, separators=(",", ":"))
        + "\n"
    )
    tmp.chmod(0o644)
    tmp.replace(destination)


def main():
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--run", action="store_true")
    mode.add_argument("--export", action="store_true")
    parser.add_argument("--days", type=int, default=3, choices=range(1, 101))
    parser.add_argument("--fresh", action="store_true")
    args = parser.parse_args()
    os.umask(0o077)
    folder = FOLDER.with_name("wilds-agents-fresh") if args.fresh else FOLDER
    phase = PHASE + ("-fresh" if args.fresh else "")
    if args.export:
        return export(folder, ROOT / "public/games/wilds/agents-record.js")
    path = origins.ledger()
    try:
        if args.run:
            if guide.FREE not in connections.labels():
                raise RuntimeError("免费模型未启用")
            run(
                folder,
                args.days,
                lambda turn, i: transport(path, turn, phase),
                None if args.fresh else origins.FOLDER,
            )
    finally:
        print(origins.audit(path, phase))


if __name__ == "__main__":
    main()
