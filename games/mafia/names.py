"""Render the human-readable fields of Mafia frames and decisions."""
import json

from games.model_names import roster, speaker_text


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
