"""Export only public, completed tank matches. No database, prompts or calls enter the app."""
import json
import sqlite3
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
out = root / "Arena" / "Resources"
db = sqlite3.connect(Path(sys.argv[1]).resolve().as_uri() + "?mode=ro", uri=True)
db.row_factory = sqlite3.Row


def fields(data, keys):
    return {k: data[k] for k in keys.split() if k in data}


matches = []
with db:
    for mid in [19, 14, 13]:
        row = dict(db.execute("SELECT * FROM matches WHERE id=?", (mid,)).fetchone())
        config = json.loads(row["config"])
        assert row["result"] and not config.get("demo")
        match = fields(row, "id latest winner result created")
        match["config"] = fields(config, "models seats")
        frames = []
        for turn, raw, events in db.execute(
            "SELECT turn,state,events FROM frames WHERE match_id=? ORDER BY turn", (mid,)
        ):
            state = json.loads(raw)
            assert turn == len(frames) and state["mode"] == "ricochet"
            display = fields(state, "mode width height walls motion winner")
            display["tanks"] = {
                seat: fields(tank, "x y angle alive kills radio plan fired")
                for seat, tank in state["tanks"].items()
            }
            frames.append({"turn": turn, "state": display, "events": [
                fields(ev, "type seat owner tick x y bounces shell_id") for ev in json.loads(events)
            ]})
        assert len(frames) == match["latest"] + 1
        matches.append(match)
        (out / f"battle-{mid}.json").write_text(json.dumps(frames, ensure_ascii=False, separators=(",", ":")) + "\n")
(out / "featured.json").write_text(json.dumps(matches, ensure_ascii=False, indent=2) + "\n")
