"""Harbour 2v2. Only the trusted physics service receives the complete scene."""
import atexit
import json
import math
import random
import shutil
import subprocess
import threading
from copy import deepcopy
from pathlib import Path

RULES = [
    "每队 2 人，蓝方躲藏，红方搜索。前五分之一时间为准备期，最多 12 秒，搜索队原地闭眼。每步模拟 1 秒。",
    "地面长 32 米、宽 24 米。双方可自由跑动，搬运木箱和斜坡。靠近物件可锁住，只有上锁的队伍能解锁。斜坡高端对准矮墙就能跑上墙顶、翻入掩体。",
    "队友共享 12 米内的全向视野，墙、箱和坡都遮挡视线。双方知道场地初始布局，视野外的道具只保留上次位置。观众可看全场。",
    "搜索队与躲藏者相距不超过 1.35 米且视线畅通就能将其抓获。两人全被抓则搜索队赢，到时仍有人躲过追捕则躲藏队赢。",
]
PROMPT = """
3D 躲猫猫，每步一秒，两人同时行动。g.role 为 hide 或 seek，g.turn 已完成秒数，g.max_turns 总时间，g.prep 准备秒数。
turn<prep 时搜方冻结且看不见对手或道具变化。搜方距离<=1.35米且视线无阻即抓捕，抓光获胜，否则藏方胜。
x向东0..32，z向南0..24，y是脚底离地高度。藏方每秒3米，搜方3.6米，搬运时2.2米。半径0.48米高1.65米。
g.team 两人按序 {id,x,y,z,caught,grip}，grip是正搬运的物件id或空串。g.enemies 可见对手，g.lastSeen 最近5秒目击{id,x,y,z,turn}。
g.objects 场地初始布局，视野内实时更新，observed=false表示最后已知状态。两人共享12米全向视野，墙箱坡遮挡。
物体{id,kind,x,y,z,w,d,h,yaw,lock}，底面中心，宽w沿x，深d沿z，高h。wall不可动，box木箱，ramp斜坡（yaw=0向东升高，π向西升高），从低端走上去可跨墙，边缘会下落。
返回 {moves:[第一人指令,第二人指令]}。指令为"wait"或{x,z,action,target}。x,z是要走向的地点，可一起省略。
行动在移动前执行，action可省略或填grab抓取、drop放下、lock放下并锁住、unlock解锁。target是物体id，默认当前搬运物。
抓取或上锁需在物体边缘1.1米内且无墙阻隔。搬运保持相对方向，物体会被障碍物阻挡。lock为锁定方字母或空，仅本队能解锁。被抓者无动作。
示例 function decide(g){return {moves:g.team.map((u,i)=>u.caught?"wait":{x:g.role==="seek"?5:26,z:i?18:6})}}
""".strip()


def validate(action):
    if not isinstance(action, dict) or set(action) != {"moves"} or not isinstance(action["moves"], list) or len(action["moves"]) != 2:
        return False
    for cmd in action["moves"]:
        if cmd == "wait":
            continue
        if not isinstance(cmd, dict) or cmd.keys() - {"x", "z", "action", "target"}:
            return False
        if cmd.get("action", "") not in ("", "grab", "drop", "lock", "unlock"):
            return False
        if not isinstance(cmd.get("target", ""), str) or len(cmd.get("target", "")) > 8:
            return False
        if ("x" in cmd) != ("z" in cmd):
            return False
        if any(type(v) not in (float, int) or not -1000 <= v <= 1000 for v in (cmd.get("x", 0), cmd.get("z", 0))):
            return False
    return True


def create(seed, seats, max_turns):
    rng = random.Random(seed)
    objects = []

    def add(key, x, z, w, d, h=2.05, yaw=0):
        kind = {"W": "wall", "C": "box", "R": "ramp"}[key[0]]
        objects.append(dict(id=key, kind=kind, x=x, y=0, z=z, w=w, d=d, h=h, yaw=yaw, lock=""))

    # The sheltered bay has an open doorway just wider than a crate.
    add("W1", 2, 6, .6, 8.6)
    add("W2", 6.15, 2, 7.7, .6)
    add("W3", 6.15, 10, 7.7, .6)
    add("W4", 10, 3.3, .6, 2.6)
    add("W5", 10, 8.7, .6, 2.6)
    add("W6", 17, 17, .6, 5)
    add("W7", 11, 20, 5, .6)
    add("W8", 23, 12, .7, 6)
    add("W9", 16, 4, 4, .6)
    add("C1", 7, 6, 1.6, 2.5, 2.1)
    add("C2", 7.5, 18, 1.6, 2.5, 2.1)
    add("C3", 22, 5, 1.8, 1.8, 2.1)
    add("C4", 22, 20, 2, 2, 2.1)
    add("R1", 15, 8.7, 4.6, 2.2, 2.25, math.pi)
    add("R2", 12, 15, 4.6, 2.2, 2.25)
    # Randomise crossing lanes and the loading area while keeping entrances clear.
    for obj in objects:
        if obj["id"] in ("W6", "W7", "W8", "W9", "C3", "C4", "R1", "R2"):
            obj["x"] += round(rng.uniform(-.8, .8), 3)
            if obj["id"] != "R1":
                obj["z"] += round(rng.uniform(-1.1, 1.1), 3)
            if obj["id"] == "W7":
                obj["x"] = max(10.9, obj["x"])  # Clear C2 even at the northmost offset.
    units = [dict(id=seats[i//2]+str(i%2+1), x=x, y=0, z=z, vy=0, caught=False, grip="", yaw=1.57 if i<2 else -1.57)
             for i, (x, z) in enumerate(((5.5, 6), (6, 18), (28, 6), (28, 18)))]
    board = dict(seed=seed, turn=0, max_turns=max_turns, prep=min(12, max_turns//5), seats=list(seats),
                 units=units, objects=objects, samples=[], winner="", result="",
                 players={s: dict(boxes=0, ramps=0, jumps=0, alive=True, score=0) for s in seats},
                 sightings={s: [] for s in seats}, visible={s: [] for s in seats},
                 known={s: [dict(o, observed=False) for o in objects if o["kind"] != "wall"] for s in seats})
    _summary(board)
    return board


def _summary(board):
    a, b = board["seats"]
    n = sum(not u["caught"] for u in board["units"][:2])
    board["players"][a].update(stat=f"躲藏 · 剩余 {n} 人", alive=bool(n), score=n)
    board["players"][b].update(stat=f"搜索 · 抓获 {2-n} 人", score=2-n)
    if not n or board["turn"] >= board["max_turns"]:
        board["winner"] = a if n else b
        board["result"] = f"{a} 队躲藏成功，{n} 人未被抓" if n else f"{b} 队抓获全部躲藏者"


def view(board, seat):
    hide = seat == board["seats"][0]
    walls = [dict(o, observed=True) for o in board["objects"] if o["kind"] == "wall"]
    return deepcopy(dict(seat=seat, role="hide" if hide else "seek", turn=board["turn"],
                         max_turns=board["max_turns"], prep=board["prep"],
                         team=[u for u in board["units"] if u["id"][0] == seat],
                         enemies=[u for u in board["units"] if u["id"] in board["visible"][seat]],
                         lastSeen=board["sightings"][seat], objects=walls+board["known"][seat]))


def bot(board, seat):
    from .bots import decide
    return decide(view(board, seat))


def report(board, seat):
    p = board["players"][seat]
    return f'{p["stat"]}，搬箱 {p["boxes"]} 次，移坡 {p["ramps"]} 次，越障 {p["jumps"]} 次。'


# The worker loads only the trusted rigid-body engine. The protocol is stateless
# across requests, including between concurrent holdout trials and official play.
_lock = threading.Lock()
_process = None


@atexit.register
def _close():
    global _process
    if _process is not None:
        _process.terminate()
        _process.wait()
        _process.stdin.close()
        _process.stdout.close()
        _process = None


def node_path():
    return shutil.which("node") or next((p for p in ("/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node")
                                         if Path(p).is_file()), None)


def step(board, actions):
    global _process
    if board["result"]:
        return board, []
    cmds = []
    for seat in board["seats"]:
        cmd = actions.get(seat)
        cmds.extend(cmd["moves"] if validate(cmd) else ["wait", "wait"])
    payload = {k: board[k] for k in ("units", "objects", "seats", "turn", "prep", "players", "known", "sightings", "visible")}
    data = json.dumps([payload, cmds], allow_nan=False, separators=(",", ":")) + "\n"
    with _lock:
        if _process is None or _process.poll() is not None:
            _close()
            node = node_path()
            if not node:
                raise RuntimeError("3D 躲猫猫需要 Node.js")
            _process = subprocess.Popen([node, Path(__file__).with_name("physics.mjs")],
                                        stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf8")
        _process.stdin.write(data)
        _process.stdin.flush()
        line = _process.stdout.readline()
    if not line:
        raise RuntimeError("3D 物理进程意外退出")
    changes, events = json.loads(line)
    board = {**board, **changes, "turn": board["turn"]+1}
    _summary(board)
    if board["result"]:
        events.append(board["result"])
    return board, events
