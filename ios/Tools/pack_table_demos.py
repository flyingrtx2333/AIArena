"""From the repo root run PYTHONPATH=. python3 ios/Tools/pack_table_demos.py.
Only public engine projections go into the offline spectator demos.
"""
import json
from pathlib import Path

from games.mystery import ai, engine

out = Path(__file__).resolve().parents[1] / "Arena/Resources"


def record(seed):
    state = engine.create(seed)
    frames, events = [], []
    while True:
        public = engine.view(state).copy()
        public.pop("roles", None)
        frames.append(dict(state=public, events=events))
        if state["result"]:
            break
        assert state["turn"] < 160
        models = dict.fromkeys(state["seats"], "local")
        moves = ai.decide_turn(state, dict(models=models))
        state, events = engine.step(state, {seat: row["action"] for seat, row in moves.items()})
    (out / "mystery-demo.json").write_text(
        json.dumps(frames, ensure_ascii=False, separators=(",", ":")) + "\n"
    )


if __name__ == "__main__":
    record(715)
