"""Offline mirrored program matches. Never requests a model or loads code into the browser."""
import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))
from aiarena.matches.strategy_sandbox import MAX_CODE, DuelSeat, ScriptError, evaluate_json


def validate(value):
    if not isinstance(value, list) or len(value) != 2:
        return False
    for order in value:
        if not isinstance(order, dict):
            return False
        for key, arg in order.items():
            if key in ("fire", "jump"):
                if type(arg) is not bool:
                    return False
            elif key in ("form", "spot", "aim", "clue"):
                if type(arg) is not int or not 0 <= arg <= 100:
                    return False
            else:
                return False
    return True


def execute(sandbox, code, view):
    if not code or len(code.encode()) > MAX_CODE:
        raise ScriptError("策略为空或过长")
    data = json.dumps(view, separators=(",", ":"), allow_nan=False)
    # Give both revisions the same random stream at the same step. Never expose
    # the map seed through the PRNG, as a team could reconstruct hidden positions.
    source = ('"use strict";\nconst observation=JSON.parse(' + json.dumps(data) + ');\n'
              + 'globalThis.Date=undefined; Math.random=((s)=>()=>((s=Math.imul(s,1664525)'
                '+1013904223)>>>0)/4294967296)(observation.turn+1);\n'
              + code + '\nJSON.stringify([decide(observation),observation.memory]);')
    value = evaluate_json(source, 3, sandbox)
    if not isinstance(value, list) or len(value) != 2 or not validate(value[0]):
        raise ScriptError("指令格式与规则不符")
    action, memory = value
    try:
        encoded = json.dumps(memory, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        if not isinstance(memory, dict) or len(encoded.encode()) > 2048:
            raise ValueError
    except (ValueError, RecursionError) as exc:
        raise ScriptError("g.memory 必须为不超过 2048 字节的 JSON 对象") from exc
    return action, encoded


def run(arena, seats, index, sources, out):
    memory = {k: {} for k in seats}
    workers = {k: DuelSeat() for k in seats}
    filename = out / f"{arena}-{'-'.join(seats)}.json"
    with subprocess.Popen(["node", str(HERE / "judge.mjs"), arena, filename],
                          text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as game:
        try:
            for line in game.stdout:
                obs = json.loads(line)
                if isinstance(obs, dict):
                    obs["winner"] = seats[int(obs["winner"] == "seek")]
                    return obs
                moves = []
                for team, view in zip(seats, obs, strict=True):
                    view.update(memory=memory[team], seat=team, round=index)
                    action, saved = execute(workers[team], sources[team], view)
                    memory[team] = json.loads(saved)
                    moves.append(action)
                print(json.dumps(moves), file=game.stdin, flush=True)
            raise RuntimeError("裁判提前退出")
        finally:
            for worker in workers.values():
                worker.close()
            game.stdin.close()
            if game.poll() is None:
                game.terminate()


if __name__ == "__main__":
    out = HERE / "checks" / "programs"
    out.mkdir(parents=True, exist_ok=True)
    sources = {s: (HERE / "programs" / f"{s}.js").read_text() for s in "AB"}
    for arena in ("borgo", "port", "dock"):
        for number, seats in enumerate(("AB", "BA"), 1):
            result = run(arena, seats, number, sources, out)
            print(arena, seats, result["winner"], result["steps"], round(result["time"], 2))
