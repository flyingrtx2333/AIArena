"""Turn-taking for model tables. One public turn per seat."""
from games.mafia import ai, dialogue, engine as e, identity, player


def enable(state, models, members=None):
    e.require_dark(state)
    if members is None or "_cast" not in state:
        humans = {s: p["name"] for s, p in (members or {}).items()}
        state["_cast"] = identity.cast(state["seats"], models, humans)
    brain = state.setdefault("_agency", {"minds": {}, "history": {}})
    if members is not None:
        brain["humans"] = list(members)
    state["autonomous"] = True


def floor(state):
    """Remaining speakers in this round, including a resumed turn."""
    current = state["_agency"].get("floor")
    if current is not None:
        return current
    order = list(ai.speech_order(state))
    return {"base": order}


def public_order(state):
    """Announced seats only. Never publish bids or pending night actions."""
    if (state["phase"] not in ("day_speech", "day_vote") or state.get("lost")
            or state.get("result") or e.free_interruption(state)):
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
    if brain.get("hear"):
        event = state["log"][-1]
        tasks = {}
        for s in e.alive_seats(state):
            if (event["type"] == "speech" and s == event["seat"]) or s in answers:
                continue
            direct = identity.addressed(event, s) or s == event.get("look_at")
            skills_only = False
            if dialogue.optimized(state):
                # Everyone gets their full visible transcript at their next
                # decision. Only a live mention or the player's own attention
                # needs a separate request now. Never advance seen here.
                watch = brain["minds"].get(s, {}).get("watch")
                if event["type"] not in ("speech", "farewell") or not (direct or watch and watch == event["seat"]):
                    if not dialogue.skills(state, s):
                        continue
                    # A hidden skill alone must not make a seat visibly react
                    # where a player without that skill had no such chance.
                    skills_only = True
            if s in brain.get("humans", ()):
                continue
            extra = {}
            if skills_only:
                extra["skills_only"] = True
            tasks[s] = (s, "listen", extra)
        return tasks
    if state["phase"] == "day_speech":
        seat, kind = next_speaker(state)
        if seat in answers:
            return {}
        # Catch up in parallel with the next speaker. Never run two decisions
        # against the same player's notebook at once.
        jobs = {s: (s, "listen", {"catchup": True})
                for s in brain.get("due", {}) if s not in brain.get("caught", {})}
        if seat in brain.get("caught", {}):
            return {}
        if seat and seat not in jobs:
            jobs[seat] = (seat, "day_speech", {"floor": kind})
        return jobs
    if state["phase"] == "night":
        pack = ai.wolf_order(state)
        if len(pack) > 1 and not brain.get("agreed"):
            current = brain.get("round", 1)
            return {s: (s, "whisper", {"round": current, "captain": pack[-1]})
                    for s in brain.get("private_replies", pack) if s not in answers}
    return None


def _finish_floor(state):
    if not next_speaker(state)[0] and not state["_agency"].get("due"):
        state["_agency"].pop("floor", None)
        state["phase"] = "day_vote"


def _hear(state, answers, *, finish=True):
    brain = state["_agency"]
    brain.pop("hear", None)
    event = state["log"][-1]
    reactions = {}
    for seat in state["seats"]:
        if seat not in answers:
            continue
        move = answers[seat]
        if "_deferred" in move:
            brain.setdefault("due", {})[seat] = move["_deferred"]
            continue
        brain.get("due", {}).pop(seat, None)
        player.remember(state, seat, move, "listen")
        face = player.acting(move, state["seats"])
        if face:
            reactions[seat] = face
    if reactions:
        # A single vote turn can include both the public result and lights out.
        # Faces belong to the result, never to what happened after eyes closed.
        if state["phase"] == "night" and event["type"] == "system" and len(state["log"]) > 1:
            previous = state["log"][-2]
            if (previous["turn"] == event["turn"] and previous["day"] < event["day"]
                    and not previous.get("secret")):
                event = previous
        event.setdefault("reactions", {}).update(reactions)
        if event["type"] == "speech":
            state["last_speeches"][-1]["reactions"] = event["reactions"]
    if state["phase"] != "day_speech" or event["type"] == "farewell":
        return
    if finish:
        _finish_floor(state)


def _speak(state, answers):
    brain = state["_agency"]
    f = brain["floor"] = floor(state)
    s = f["base"].pop(0)
    move = answers[s]
    player.remember(state, s, move, "day_speech")
    if brain.get("caught"):
        _hear(state, brain.pop("caught"), finish=False)
    state["turn"] += 1
    state["last_votes"] = {}
    state["last_speeches"] = []
    state.pop("remaining_speakers", None)
    text = move.get("speech", "")
    tags = dict(autonomous=True, **player.acting(move, state["seats"]))
    if move.get("_assisted"):
        tags["assisted"] = True
    if move.get("reply_to"):
        tags.update(reply_to=move["reply_to"])
    if not text:
        e._append_log(state, "pass", "未收到发言，本轮跳过" if move.get("_missed") else "放弃发言", seat=s)
        state["log"][-1].update(tags)
        _finish_floor(state)
        return
    target = move.get("suspect", "")
    e._append_log(state, "speech", text, seat=s, target=target)
    state["log"][-1].update(tags, defense=bool(state["pk"]), campaign=bool(state.get("election")))
    event = state["log"][-1]
    state["last_speeches"] = [dict(seat=s, text=text, suspect=target, mentions=event.get("mentions", []), **tags)]
    brain["hear"] = True


def handle(state, answers):
    """Intermediate decisions (private chats, listeners) share their parent turn."""
    brain = state["_agency"]
    if state.get("lost"):
        return False
    if brain.get("hear"):
        _hear(state, answers)
        return True
    if state["phase"] == "day_speech":
        if not answers and brain.get("caught"):
            _hear(state, brain.pop("caught"))
            return True
        _speak(state, answers)
        return True
    if state["phase"] != "night" or brain.get("agreed") or len(ai.wolf_order(state)) < 2:
        return False
    current = brain.get("round", 1)
    pack = ai.wolf_order(state)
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


def after_rules(state, previous):
    brain = state["_agency"]
    brain.pop("agreed", None)
    brain.pop("round", None)
    if state["result"] or state["phase"] in ("farewell", "direction"):
        return
    # Batch public settlement events. No listening across the hidden first
    # night of an election. A ballot itself remains fully simultaneous.
    if previous in ("night", "dawn", "day_vote") and not state.get("pending_dawn"):
        if state["log"][-1]["type"] in ("death", "system", "hunter", "fool", "badge", "sheriff", "farewell"):
            brain["hear"] = True
