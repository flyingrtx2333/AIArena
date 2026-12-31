"""One resumable, owner-viewable 100-day world, independent of the web process."""

import argparse
import fcntl
import json
import os
import time
from functools import partial

from aiarena.paths import RUNS
from games.wilds import continuity, genesis, origins, workbuddy

FOLDER = RUNS / "wilds-continuity-4216-v1"
TARGET = 500
NAMES = ["小栎", "阿澈", "南星", "岚舟", "初禾", "石青"]


def screen(data, status, rejected=()):
    # Whispers and their targets, personal cues and journals never leave disk.
    if data["seed"] != 4216 or data["names"] != NAMES or data["models"] != list(workbuddy.MODELS):
        raise ValueError("直播身份不符")
    turns = data["turns"]
    if len(turns) > TARGET or any(
        len(row) != 6 or any(d.keys() - genesis.PUBLIC for d in row) for row in turns
    ):
        raise ValueError("直播动作不符")
    if any(
        type(t) is not int
        or type(i) is not int
        or not 1 <= t <= len(turns)
        or not 0 <= i < 6
        or turns[t - 1][i]["act"] != "idle"
        for t, i in rejected
    ):
        raise ValueError("无效动作标记不符")
    return {
        "version": continuity.PHASE,
        "seed": 4216,
        "start": 0,
        "names": NAMES,
        "models": list(workbuddy.MODELS),
        "target": TARGET,
        "status": status,
        "updated": int(time.time()),
        "turns": turns,
        "rejected": list(rejected),
    }


def read(after=0, folder=FOLDER):
    if not 0 <= after <= TARGET:
        raise ValueError("时段无效")
    try:
        data = json.loads((folder / "screen.json").read_bytes())
    except FileNotFoundError:
        return {"status": "waiting", "turns": [], "total": 0}
    if data["version"] != continuity.PHASE:
        raise ValueError("版本不符")
    if data["status"] == "running" and time.time() - data["updated"] > 180:
        data["status"] = "delayed"
    data["total"] = len(data["turns"])
    data["turns"] = data["turns"][after:]
    data["rejected"] = [pair for pair in data.get("rejected", []) if pair[0] > after]
    return data


def check(path, decisions=None):
    totals = genesis.audit(path, continuity.PHASE, workbuddy.MODELS, decisions=decisions)
    print("站长审计", totals, flush=True)
    return totals


def broadcast(path):
    target = FOLDER / "screen.json"
    previous = read()
    latest = previous["total"]

    def publish(data, rejected, status="running"):
        nonlocal latest
        n = len(data["turns"])
        # A restart may replay a partial day. Never undo a published turn.
        if n <= previous["total"] and data["turns"] != previous["turns"][:n]:
            raise RuntimeError("直播前缀不一致")
        if n < latest:
            return
        latest = n
        origins.atomic(target, screen(data, status, rejected))

    def update(status):
        if target.exists():
            data = json.loads(target.read_bytes())
            data.update(status=status, updated=int(time.time()))
            origins.atomic(target, data)

    try:
        for attempt in range(5):
            try:
                archive, _, _ = genesis.run(
                    FOLDER, TARGET // 5, partial(workbuddy.send, path), living=True, publish=publish
                )
                break
            except RuntimeError as exc:
                if attempt == 4 or "未能提交" not in str(exc):
                    raise
                update("retry")
                time.sleep(15 * 2**attempt)
        verified, players, _ = genesis.run(FOLDER, TARGET // 5, living=True)
        if verified != archive:
            raise RuntimeError("复算结果不一致")
        check(path, archive["decisions"])
        publish(archive, continuity.rejected_turns(players), "finished")
    except BaseException:
        update("paused")
        check(path)
        raise


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--run", action="store_true")
    args = parser.parse_args()
    os.umask(0o077)
    path = origins.ledger()
    if not args.run:
        data = read()
        print(data["status"], data["total"])
        if data["status"] == "finished":
            archive, players, _ = genesis.run(FOLDER, TARGET // 5, living=True)
            if archive["turns"] != data["turns"] or continuity.rejected_turns(players) != data["rejected"]:
                raise RuntimeError("直播复算不一致")
            check(path, archive["decisions"])
        else:
            check(path)
        return
    FOLDER.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (FOLDER / "broadcast.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        broadcast(path)


if __name__ == "__main__":
    main()
