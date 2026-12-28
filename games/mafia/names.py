"""Render the human-readable fields of Mafia frames and decisions."""
import json

from aiarena.models.model_names import roster as roster
from aiarena.models.model_names import speaker_text as render_names
from games.mafia import identity


def speaker_text(models, *, numbered=True):
    # Old model replies can contain both forms, e.g. 混元四C. Strip the
    # duplicate before brand expansion. The stored source remains untouched.
    table = identity.cast(list(models), models)
    render = render_names(models, numbered=numbered)
    return lambda text: render(identity.shorten(table, text)) if text else text


def view_frame(frame, models):
    # Only touch freshly deserialized copies. Targets, votes and database rows stay stable.
    render = speaker_text(models)
    st = frame["state"]
    for row in st["log"] + st["last_speeches"] + st["wolf_history"] + frame["events"]:
        for key in ("text", "note"):
            if row.get(key):
                row[key] = render(row[key])
    return frame


def view_response(raw, render):
    try:
        decision = json.loads(raw)
    except (ValueError, TypeError):
        return raw
    if not isinstance(decision, dict):
        return raw
    for key in ("speech", "reason", "note", "farewell"):
        if isinstance(decision.get(key), str):
            decision[key] = render(decision[key])
    return json.dumps(decision, ensure_ascii=False)
