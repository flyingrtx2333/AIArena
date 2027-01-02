"""Local, single-flight IPC to the frozen 1.6L player. No provider or user credentials."""
import atexit
import json
import os
from pathlib import Path
import random
import select
import subprocess
import sys
import threading

from games.junqi import engine as g

_worker = None
_lock = threading.Lock()


def _read(process, timeout):
    if not select.select([process.stdout], [], [], timeout)[0]:
        raise TimeoutError("军长1.6L 超时")
    raw = process.stdout.readline(512)
    if not raw:
        raise RuntimeError("军长1.6L 进程退出")
    reply = json.loads(raw)
    if "error" in reply:
        raise ValueError("军长1.6L " + reply["error"])
    return reply


def _close():
    global _worker
    if _worker is not None:
        worker, _worker = _worker, None
        worker.stdin.close()
        try:
            worker.wait(timeout=1)
        except subprocess.TimeoutExpired:
            worker.kill()
            worker.wait()
        worker.stdout.close()


def close():
    with _lock:
        _close()


atexit.register(close)


def request(payload=None):
    """Each actual move/layout is metered by the existing caller. Never auto-retry."""
    global _worker
    with _lock:
        try:
            if _worker is None or _worker.poll() is not None:
                _close()
                home = Path(os.environ["ORBIT_JUNQI_16L"]).resolve(strict=True)
                script = Path(__file__).with_name("general16_worker.py")
                _worker = subprocess.Popen(
                    [sys.executable, "-I", "-B", "-u", str(script), os.environ.get("ORBIT_JUNQI_23", ""),
                     os.environ.get("ORBIT_JUNQI_24", "")], cwd=home,
                    env={"PATH": os.defpath, "LANG": "en_US.UTF-8", "OMP_NUM_THREADS": "1",
                         "MKL_NUM_THREADS": "1", "OPENBLAS_NUM_THREADS": "1"},
                    stdin=subprocess.PIPE, stdout=subprocess.PIPE, bufsize=0,
                )
                if _read(_worker, 45) != {"ready": "1.6L", "params": [5821, 3159229]}:
                    raise RuntimeError("军长1.6L 加载失败")
            if payload is None:
                return
            data = json.dumps(payload, ensure_ascii=False, allow_nan=False).encode() + b"\n"
            if len(data) > 131072 or _worker.stdin.write(data) != len(data):
                raise ValueError("军长1.6L 输入异常")
            return _read(_worker, 10)["result"]
        except Exception:
            _close()
            raise


def loaded():
    worker = _worker
    return worker is not None and worker.poll() is None


def arrange(seat, first, seed):
    role = (g.SEATS.index(seat) - g.SEATS.index(first)) % 4
    template = bool(random.Random(str(seed) + "pool").getrandbits(1))
    pieces = request({"role": role, "seed": seed, "template": template})
    g.validate(pieces)
    return pieces


def observation(view):
    seat = view["active"]
    if len(view["journal"]) != view["turn"] or any(
        p and p[0] != seat and p[1:] != "?" and not (
            p[1:] == "旗" and view["players"][p[0]]["revealed"]
        ) for p in view["board"]
    ):
        raise ValueError("军棋视图或历史异常")
    data = {key: view[key] for key in (
        "board", "active", "turn", "quiet", "result", "tracks", "inactive",
        "campaign", "tracked_from_start",
    )}
    data["players"] = {
        s: {k: player[k] for k in ("alive", "count", "revealed", "ko_turn")}
        for s, player in view["players"].items()
    }
    data["log"] = [{"path": event["path"]} for event in view["log"]]
    data["journal"] = [row[:6] for row in view["journal"]]
    return {"view": data, "losses": view["losses"]}


def choose(view, legal, moves):
    src, dst = request(observation(view))
    if type(src) is not int or type(dst) is not int or dst not in legal.get(src, {}):
        raise ValueError("军长1.6L 非法走法")
    # The frozen model sorts moves by cell. The site menu may use another order.
    return [(a, b) for a, b, *_ in moves].index((src, dst)) + 1
