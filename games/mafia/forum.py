"""Turn-taking for model tables. One public turn per seat."""

from games.mafia import identity, player
from games.mafia import engine as e


def enable(state, models, members=None):
    e.require_dark(state)
    if members is None or "_cast" not in state:
        humans = {s: p["name"] for s, p in (members or {}).items()}
        state["_cast"] = identity.cast(state["seats"], models, humans)
    brain = state.setdefault("_agency", {"memos": {}, "history": {}})
    if members is not None:
        brain["humans"] = list(members)
    state["autonomous"] = True


def floor(state):
    """Remaining speakers in this round, including a resumed turn."""
    current = state["_agency"].get("floor")
    if current is not None:
        return current
    order = e.speech_order(state)
    return {"base": order}


def public_order(state):
    """Announced seats only. Never publish bids or pending night actions."""
    if (
        state["phase"] not in ("day_speech", "day_vote")
        or state.get("lost")
        or state.get("result")
        or e.free_interruption(state)
    ):
        return []
    spoken = []
    for row in reversed(state["log"]):
        if row.get("day") != state["day"] or row.get("phase") != "day_speech":
            break  # A ballot separates the first round from a tie-break.
        if row["type"] in ("speech", "pass") and not row.get("secret"):
            spoken.append(row["seat"])
    remaining = []
    if state["phase"] == "day_speech":
        if state.get("dark") and state.get("_agency"):
            remaining = floor(state)["base"]
        else:
            saved = state.get("_agency", {}).get("floor") or {}
            remaining = saved.get("base", state.get("remaining_speakers", []))
    return list(dict.fromkeys([*reversed(spoken), *remaining]))


def next_speaker(state):
    base = floor(state)["base"]
    return (base[0], "base") if base else ("", "")


def pending(state, answers):
    brain = state["_agency"]
    if state["phase"] == "day_speech":
        seat, _ = next_speaker(state)
        return {} if not seat or seat in answers else {seat: (seat, "day_speech", {})}
    if state["phase"] == "night":
        pack = e.wolf_order(state)
        if len(pack) > 1 and not brain.get("agreed"):
            current = brain.get("round", 1)
            return {
                s: (s, "whisper", {"round": current})
                for s in brain.get("private_replies", pack)
                if s not in answers
            }
    return None


def _speak(state, answers):
    order = e.speech_order(state)
    seat = order.pop(0)
    move = answers[seat]
    player.remember(state, seat, move, "day_speech")
    state.update(turn=state["turn"] + 1, last_votes={}, last_speeches=[])
    state.pop("remaining_speakers", None)
    text = move.get("speech", "")
    if text:
        e._append_log(state, "speech", text, seat=seat)
        event = state["log"][-1]
        event.update(autonomous=True, defense=bool(state["pk"]), campaign=bool(state.get("election")))
        state["last_speeches"] = [
            dict(seat=seat, text=text, suspect="", autonomous=True, mentions=event.get("mentions", []))
        ]
    else:
        e._append_log(state, "pass", "放弃发言", seat=seat)
        state["log"][-1]["autonomous"] = True
    if order:
        state["_agency"]["floor"] = {"base": order}
    else:
        state["_agency"].pop("floor", None)
        state["phase"] = "day_vote"


def handle(state, answers):
    """Publish one speech or settle a simultaneous private wolf discussion."""
    brain = state["_agency"]
    if state.get("lost"):
        return False
    if state["phase"] == "day_speech":
        _speak(state, answers)
        return True
    if state["phase"] != "night" or brain.get("agreed"):
        return False
    pack = e.wolf_order(state)
    if len(pack) < 2:
        return False
    current = brain.get("round", 1)
    called = set()
    for s in brain.pop("private_replies", pack):
        move = answers[s]
        player.remember(state, s, move, "whisper")
        if move.get("speech"):
            e._append_log(state, "whisper", move["speech"], seat=s, secret=True)
            state["log"][-1].update(turn=state["turn"] + 1, round=current)
            if s in brain.get("humans", ()):
                called.update(state["log"][-1].get("mentions", ()))
    # Chats in a wave are simultaneous. If nobody requested another full
    # round, a named wolf ally can still answer privately or choose to pass.
    replies = [s for s in pack if s in called and s not in brain.get("humans", ())]
    if current < 3 and any(a.get("more") for a in answers.values()):
        brain["round"] = current + 1
    elif current < 3 and replies:
        brain.update(round=current + 1, private_replies=replies)
    else:
        brain["agreed"] = True
    return True
