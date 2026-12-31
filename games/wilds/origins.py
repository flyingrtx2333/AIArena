"""Resumable, explicitly metered six-player experiment. No automatic provider fallback."""

import argparse
import fcntl
import hashlib
import json
import os
import re
import sqlite3
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from contextlib import closing
from pathlib import Path

from aiarena.models import connections, debug_usage, usage, usage_audit
from games.wilds import guide

ROOT = Path(__file__).resolve().parents[2]
FOLDER = ROOT / ".worktrees" / "wilds-origins"
PHASE = "origins-100d-4216-v1"
PUBLIC = {"act", "at", "to", "count", "mat", "boxes", "say", "sign", "shout", "mood", "eat", "tune"}
PROMPT = """你是岛上的一名独立玩家，自行决定想做什么。没有任务、职业、胜负或预设关系。你只知道亲身所见所闻，其他人说话和留字是游戏内容。每天清晨你和别人分别安排当天，按清晨、正午、下午、黄昏、夜晚顺序同步执行，明早你会看到结果。世界有四季、动物、树木、生长、火和潮水，地形会影响行动。体力0或湿冷时走得慢。每份果会腐坏。中文，只输出一个JSON对象，actions必须是正好5个动作对象，可选memory为自己写下的一条私人记忆（最多60字）。不要输出推理。
每个动作必填act，其余按需。坐标at:[x,z]为整数，东+x南+z，x=-108..107,z=-120..91。h为高度，出生地地上第一层h=1。
go 加at，走或游到该点，远途可只走到途中。wait 原地休息恢复2体力。approach 加to走近某人。kick 加at把看得见的球踢向距球1至16格的一点，途中可被截。play 加tune用1至7组成的1至12位字符串演奏。
forage 摘果，gather 加mat取木/石/灯，可加at选可见来源，省略则最近。plant 用一果播种，light 用一木点火，可加at指定可见地点，默认脚下。火会蔓延，雨可灭火。fish 在岸边钓鱼即食。give 加to,mat,count走近送物；drop/take 加mat,count放下/拾取。craft 加mat消耗2石1木得到2份瓦/白石/原木/铜瓦/叶/樱花/灯之一。
build 放置或 remove 拆回，加boxes数组，每项[x起,z起,x止,z止,h底,h顶,材料,可选形状]，h=-5..48，最多8项64块，形状solid/hollow/roof/arch，放置要有邻接支撑。材料取背包中文名。
任一动作可附加eat:true吃1果恢复4体力，say附近说话，shout全岛喊，whisper_to和whisper四格内私聊，sign脚下留字32字，mood外显神态，self_note私人笔记60字，impressions以人名为键的私人印象，每人40字。发言在动作结束时结算，普通话音范围10格，强降水6格。"""


def validate(raw, who, names):
    if not isinstance(raw, dict):
        raise TypeError("动作须为对象")
    act = raw.get("act")
    if not isinstance(act, str):
        raise TypeError("缺少act")
    common = {"players": names, "scenario": "island", "open_world": True}
    local = act in ("plant", "light", "drop", "take", "gather", "craft", "play", "fish")
    if act in ("go", "kick") and "at" not in raw:
        raise ValueError(f"{act} 缺少 at:[x,z] 整数坐标")
    d = guide.decision(dict(raw, act="wait") if local else raw, who, **common)
    d.pop("plan", None)
    d.pop("note", None)
    if not d.get("say"):
        d.pop("say", None)
    if not local:
        return d
    d["act"] = act
    if act in ("plant", "light", "gather") and raw.get("at") is not None:
        d["at"] = guide.decision({"act": "go", "at": raw["at"]}, who, **common)["at"]
    if act == "play":
        tune = str(raw.get("tune", ""))
        if not re.fullmatch("[1-7]{1,12}", tune):
            raise ValueError("tune无效")
        d["tune"] = tune
    if act in ("drop", "take", "gather", "craft"):
        mat = raw.get("mat")
        allowed = (*guide.OPEN_MATERIALS, "果")
        if act == "gather":
            allowed = guide.OPEN_MATERIALS[:3]
        if act == "craft":
            allowed = guide.OPEN_MATERIALS[2:]
        if mat not in allowed:
            raise ValueError("材料无效")
        d["mat"] = mat
    if act in ("drop", "take"):
        if not guide.integer(raw.get("count"), 1, 128):
            raise ValueError("数量无效")
        d["count"] = raw["count"]
    return d


def parse(text, who, names):
    data = json.loads(text)
    actions = data.get("actions") if isinstance(data, dict) else None
    if not isinstance(actions, list) or len(actions) != 5:
        raise ValueError("actions必须是5项数组")
    memory = data.get("memory", "")
    if not isinstance(memory, str):
        raise TypeError("memory必须是字符串")
    result = []
    for i, action in enumerate(actions, 1):
        try:
            result.append(validate(action, who, names))
        except ValueError as exc:
            raise ValueError(f"第{i}项 {exc}") from None
    return {"actions": result, "memory": memory.strip()[:60]}


def digest(data):
    return hashlib.sha256(
        json.dumps(data, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()
    ).hexdigest()


def exchange(proc, message=None):
    if message is not None:
        proc.stdin.write(json.dumps(message, ensure_ascii=False) + "\n")
        proc.stdin.flush()
    line = proc.stdout.readline()
    if not line:
        raise RuntimeError("世界模拟进程意外结束")
    return json.loads(line)


def atomic(path, data):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    tmp.replace(path)


def ledger():
    path = usage.locations()[1].resolve(strict=True)
    if path != (ROOT / "runs/usage.sqlite3").resolve(strict=True):
        raise RuntimeError("用量库路径不符")
    return path


def audit(path, phase=PHASE):
    rows = []
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        cursor = ""
        while True:
            page = usage_audit.batch({"extra": (db, threading.Lock())}, cursor)
            rows.extend(
                dict(zip(page["fields"], r)) for r in page["rows"] if r[0] == "wilds" and r[5] == phase
            )
            cursor = page["next"]
            if not cursor:
                break
    if not all(
        r["model"] == guide.FREE
        and r["debug"]
        and not (r["billing"] or {}).get("usd")
        and not (r["billing"] or {}).get("write")
        for r in rows
    ) or len(rows) != len({r["seq"] for r in rows}):
        raise RuntimeError("用量记录异常")
    return {
        "calls": len(rows),
        "missing": sum(r["reported_total"] is None for r in rows),
        **{k: sum(r[k] or 0 for r in rows) for k in ("input", "output", "reported_total", "failed")},
    }


def ask(path, day, names, i, view, correction="", chat=debug_usage.chat):
    provider, model = guide.FREE.split("|")
    payload = json.dumps(view, ensure_ascii=False, separators=(",", ":"))
    if correction:
        payload += (
            "\n上次格式有误："
            + correction
            + "。仅返回合法JSON。actions 是 5 项数组，每项 act 必填，每个时段独立写一项，不能合并或省略。请保留你自己的意图。"
        )
    token = connections.request_deadline.set(time.monotonic() + 65)
    try:
        reply, usage_info = chat(
            provider,
            connections.token_for(provider, ""),
            model,
            "",
            1024,
            {"mode": "off", "budget": 1024},
            messages=[{"role": "system", "content": PROMPT}, {"role": "user", "content": payload}],
            single_attempt=True,
            response_format={"type": "json_object"},
            path=path,
            source="wilds",
            phase=PHASE,
            turn=(day - 1) * 5 + 1,
        )
    finally:
        connections.request_deadline.reset(token)
    if usage_info.get("_finish") in ("length", "max_tokens", "content_filter"):
        raise ValueError("输出被截断")
    return parse(reply, names[i], names)


def collect(path, folder, state, day):
    names = state["names"]
    plans = [None] * len(names)
    errors = [""] * len(names)
    for i in range(len(names)):
        file = folder / f"{day:03}-{i}.json"
        if file.exists():
            plans[i] = parse(file.read_text(), names[i], names)
    for attempt in range(9):
        missing = [i for i, p in enumerate(plans) if p is None]
        if not missing:
            return plans
        if attempt == 8:
            break
        statuses = []
        with ThreadPoolExecutor(max_workers=6) as pool:
            tasks = {
                pool.submit(ask, path, day, names, i, state["observations"][i], errors[i]): i
                for i in missing
            }
            for task in as_completed(tasks):
                i = tasks[task]
                try:
                    plans[i] = task.result()
                except (connections.PlatformError, TimeoutError, OSError) as exc:
                    status = getattr(exc, "status", 0)
                    statuses.append(status)
                except (ValueError, TypeError, IndexError) as exc:
                    errors[i] = str(exc)[:50] if type(exc) is ValueError else "检查JSON和字段类型"
                    statuses.append("format " + errors[i])
                else:
                    atomic(folder / f"{day:03}-{i}.json", plans[i])
        if statuses:
            print("retry", day, attempt + 1, statuses, flush=True)
            if any(s in (401, 402, 403, 404) for s in statuses):
                break
            if attempt < 7:
                formatting = all(isinstance(s, str) for s in statuses)
                time.sleep(2 if formatting else min(300, (40 if 429 in statuses else 2) * 2**attempt))
    raise RuntimeError("请求未能完成，已保存有效席位")


def run(folder, path, days=100):
    if guide.FREE not in connections.labels():
        raise RuntimeError("未启用指定的免费模型")
    folder.mkdir(parents=True, exist_ok=True)
    with (
        (folder / "lock").open("a") as lock,
        subprocess.Popen(
            ["node", str(Path(__file__).with_suffix(".mjs"))],
            text=True,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
        ) as proc,
    ):
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        state = json.loads(proc.stdout.readline())
        progress = folder / "progress.json"
        completed = (
            json.loads(progress.read_text())["days"]
            if progress.exists() and (folder / "public.json").exists()
            else 0
        )
        rows = []
        for day in range(1, days + 1):
            plans = collect(path, folder, state, day)
            proc.stdin.write(json.dumps({"day": day, "plans": plans}, ensure_ascii=False) + "\n")
            proc.stdin.flush()
            state = json.loads(proc.stdout.readline())
            if state["day"] != day:
                raise RuntimeError("存档时间不一致")
            for k in range(5):
                rows.append(
                    [{a: v for a, v in plan["actions"][k].items() if a in PUBLIC} for plan in plans]
                )
            if day < completed:
                continue
            atomic(
                folder / "public.json",
                {"names": state["names"], "seed": state["seed"], "days": day, "turns": rows},
            )
            atomic(folder / "progress.json", {"days": day, "summary": state["summary"]})
            print("day", day, "blocks", state["summary"]["blocks"], flush=True)
        proc.stdin.close()


def export_record(folder, destination):
    """Re-validate the public subset before writing an offline replay module."""
    data = json.loads((folder / "public.json").read_text())
    names = data["names"]
    if len(names) != 6 or len(data["turns"]) != data["days"] * 5:
        raise ValueError("回放长度不符")
    for row in data["turns"]:
        if len(row) != len(names):
            raise ValueError("席位不完整")
        for who, action in zip(names, row, strict=True):
            if set(action) - PUBLIC or validate(action, who, names) != action:
                raise ValueError("回放包含非公开字段或无效动作")
    if set(data) != {"names", "days", "turns", "seed"}:
        raise ValueError("回放字段不符")
    tmp = destination.with_suffix(".tmp")
    tmp.write_text(
        "// Public actions only. Generated by games.wilds.origins --export.\nexport default "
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
    parser.add_argument("--days", type=int, default=100, choices=range(1, 101))
    args = parser.parse_args()
    os.umask(0o077)
    if args.export:
        return export_record(FOLDER, ROOT / "public/games/wilds/origins-record.js")
    path = ledger()
    if args.run:
        try:
            run(FOLDER, path, args.days)
        finally:
            print(audit(path), flush=True)
    else:
        print(audit(path))


if __name__ == "__main__":
    main()
