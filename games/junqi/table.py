"""Read settled public conversation in live games and archived frames."""

from aiarena.cast import expressions
from aiarena.models.characters import voice  # noqa: F401 - shared public voice API

PUBLIC = ("quip", "to", "reply_to", "expression", "intensity")


def voices(event):
    """Most recent first within a ply. All entries here have already landed."""
    # The actor's line is stored in report even if another speaker
    # addressed them first. This also restores order in older replays.
    report = event.get("report") or {}
    answers = event.get("replies", ())
    actor_last = (
        report.get("spoke_last")
        or report.get("reply_to") == event["turn"]
        and any(r["seat"] == report.get("to") and r.get("quip") for r in answers)
    )
    if actor_last:
        yield event
    for reply in reversed(answers):
        yield {"turn": event["turn"], "seat": reply["seat"], "report": reply}
    if not actor_last:
        yield event


def journal_chat(row):
    if len(row) < 8:
        return
    event = {
        "turn": row[0],
        "seat": row[1],
        "report": {**(row[8] if len(row) > 8 else {}), "quip": row[6], "to": row[7]},
        "replies": row[9] if len(row) > 9 else (),
    }
    for item in reversed(list(voices(event))):
        if (r := item["report"]).get("quip"):
            yield dict(
                turn=row[0],
                seat=item["seat"],
                quip=r["quip"],
                to=r.get("to"),
                **expressions.public(r),
            )


def timeline(state):
    return merge_chat(
        [line for row in state.get("_journal", ()) for line in journal_chat(row)],
        state.get("_talk", ()),
    )


def merge_chat(moves, messages):
    # A late reaction can arrive between two messages on the same turn.
    # Preserve the number of voices already visible when each was sent.
    if not messages:
        return moves
    result = []
    cursor = 0
    for msg in messages:
        while cursor < len(moves) and moves[cursor]["turn"] < msg["turn"]:
            result.append(moves[cursor])
            cursor += 1
        while (
            cursor < len(moves)
            and moves[cursor]["turn"] == msg["turn"]
            and moves[cursor]["seat"] in msg["after"]
        ):
            result.append(moves[cursor])
            cursor += 1
        result.append(msg)
    return result + moves[cursor:]
