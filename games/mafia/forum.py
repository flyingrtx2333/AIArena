"""Turn-taking for model tables. Selection depends on seats and bids only."""
from games.mafia import ai, dialogue, engine as e, identity, player


def enable(state, models, members=None):
    if members is None or "_cast" not in state:
        humans = {s: p["name"] for s, p in (members or {}).items()}
        state["_cast"] = identity.cast(state["seats"], models, humans)
    if state.get("dark") or any("|" in key for key in models.values()):
        brain = state.setdefault("_agency", {"minds": {}, "history": {}})
        if members is not None:
            brain["humans"] = list(members)
        state["autonomous"] = True


def floor(state):
    """A protected base floor plus a finite, rotating extra floor per discussion."""
    current = state["_agency"].get("floor")
    if current is not None:
        return current
    order = list(ai.speech_order(state))
    # On migration a partial speaking order omits people who already spoke.
    audience = state.get("pk") or state.get("election") or e.alive_seats(state)
    return {"base": order, "queue": [], "remaining": len(order) if e.free_interruption(state) else 0, "used": {}, "audience": list(audience)}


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
        remaining = floor(state)["base"] if state.get("_agency") else ai.speech_order(state)
    return list(dict.fromkeys([*reversed(spoken), *remaining]))


def hand(state, seat):
    """One guaranteed extra turn per human and floor. Never steal the current turn."""
    if not e.free_interruption(state) or state["phase"] != "day_speech" or state.get("lost") or state.get("duel"):
        return ""
    audience = state.get("pk") or state.get("election") or e.alive_seats(state)
    if seat not in audience or seat not in e.alive_seats(state):
        return ""
    brain = state.get("_agency")
    speaker = ("" if brain and brain.get("hear") else
               next_speaker(state)[0] if brain else ai.speech_order(state)[0])
    if seat == speaker:
        return ""
    if seat in state.get("_hands", ()):
        return "queued"
    if seat in state.get("_raised", ()):
        return ""
    return "open"


def raise_hand(state, seat):
    if hand(state, seat) != "open":
        raise ValueError("发言顺序已更新，请查看当前发言")
    state.setdefault("_hands", []).append(seat)
    state.setdefault("_raised", []).append(seat)


def next_speaker(state):
    f = floor(state)
    if e.free_interruption(state) and (f["remaining"] or f.get("priority")) and f["queue"] and not f.get("yield_base"):
        return f["queue"][0]
    return (f["base"][0], "base") if f["base"] else ("", "")


def postpone(state, seat, kind):
    """Let one other base speaker through without spending the failed turn."""
    f = state["_agency"]["floor"] = floor(state)
    if not e.free_interruption(state):
        return
    if kind == "base":
        if len(f["base"]) > 1:
            f["base"].append(f["base"].pop(0))
    else:
        # A grant is stronger than a queued bid. Only its holder can pass it.
        f["grant"] = seat
        if f["base"] and f["base"][0] != seat:
            f["yield_base"] = True


def _called(brain, event, seat):
    humans = brain.get("humans", ())
    return (event["type"] == "speech" and (event["seat"] in humans or seat in humans)
            and identity.addressed(event, seat))


def _can_bid(state, brain, event, f, seat):
    # A late question can open one additional reply per seat on this floor.
    # It never creates a bid, bypasses an election or takes away a base turn.
    return bool(e.free_interruption(state) and f and seat in f["audience"] and (f["remaining"] or
                (seat not in f.get("extra", ()) and _called(brain, event, seat))))


def pending(state, answers):
    brain = state["_agency"]
    if brain.get("hear"):
        event = state["log"][-1]
        f = floor(state) if state["phase"] == "day_speech" else None
        tasks = {}
        for s in e.alive_seats(state):
            if (event["type"] == "speech" and s == event["seat"]) or s in answers:
                continue
            direct = identity.addressed(event, s) or s == event.get("look_at")
            skills_only = False
            if dialogue.optimized(state) and not e.free_interruption(state):
                # Everyone gets the verbatim unread events at their next
                # decision. Only a live mention or the player's own attention
                # needs a separate request now. Never advance seen here.
                watch = brain["minds"].get(s, {}).get("watch")
                if event["type"] not in ("speech", "farewell") or not (direct or watch and watch == event["seat"]):
                    if not dialogue.skills(state, s):
                        continue
                    # A hidden skill alone must not make a seat visibly react
                    # where a player without that skill had no such chance.
                    skills_only = True
            listen = brain["minds"].get(s, {}).get("listen", "all")
            if (e.free_interruption(state) and event["type"] == "speech" and s not in brain.get("due", {})
                    and not _called(brain, event, s)
                    and (listen == "turn" or (listen == "direct" and not direct))):
                continue
            can_bid = _can_bid(state, brain, event, f, s)
            if s in brain.get("humans", []) and (not can_bid or s in state.get("_hands", ())):
                continue
            extra = {"can_bid": can_bid}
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
        jobs = {s: (s, "listen", {"can_bid": bid and _can_bid(state, brain, state["log"][-1], floor(state), s), "catchup": True})
                for s, bid in brain.get("due", {}).items() if s not in brain.get("caught", {})}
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
    f = state["_agency"]["floor"] = floor(state)
    hands = state.get("_hands", []) if e.free_interruption(state) else []
    if hands:
        # Promote only at a settled boundary, never while the AI is thinking.
        queue = [q for q in f["queue"] if q[0] not in hands]
        at = int(bool(queue and queue[0][0] == f.get("grant")))
        queue[at:at] = [[s, "interrupt"] for s in hands]
        f["queue"] = queue
        f["priority"] = list(dict.fromkeys(hands + f.get("priority", [])))
    if not next_speaker(state)[0] and not state["_agency"].get("due"):
        state.pop("_raised", None)
        state.pop("_hands", None)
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
    f = brain["floor"] = floor(state)
    if not e.free_interruption(state):
        # Observations above are still saved, but no listener can acquire a floor.
        f["queue"] = []
        f["priority"] = []
        f["remaining"] = 0
        if finish:
            _finish_floor(state)
        return
    # A later observation supersedes an earlier bid. A reserved continuation
    # always gets a chance to revise or pass when the player regains the floor.
    queue = [q for q in f["queue"] if q[1] == "resume" or q[0] == f.get("grant") or q[0] not in answers
             or answers[q[0]].get("_missed") or "_deferred" in answers[q[0]]
             or answers[q[0]].get("request")]
    queued = {s for s, _ in queue}
    order = f["audience"]
    pivot = order.index(event["seat"]) + 1 if event["seat"] in order else state["day"] % len(order)
    priority = [s for s in f.get("priority", []) if s in queued]
    for s in order[pivot:] + order[:pivot]:
        if not answers.get(s, {}).get("request") or not _can_bid(state, brain, event, f, s):
            continue
        if _called(brain, event, s) and s not in priority:
            priority.append(s)
        if s not in queued:
            queue.append([s, "interrupt"])
    # A recovered grant comes first, then requested replies to a human exchange.
    f["priority"] = priority
    f["queue"] = sorted(queue, key=lambda q: (q[0] != f.get("grant"), q[0] not in priority,
                                               f["used"].get(q[0], 0), q[1] == "resume"))
    if finish:
        _finish_floor(state)


def _speak(state, answers):
    brain = state["_agency"]
    f = brain["floor"] = floor(state)
    s, kind = next_speaker(state)
    move = answers[s]
    if s in state.get("_hands", ()):
        state["_hands"].remove(s)
    f.pop("yield_base", None)
    player.remember(state, s, move, "day_speech")
    if kind == "base":
        f["base"].pop(0)
    else:
        f.pop("grant", None)
        f["queue"].pop(0)
        if s in f.get("priority", ()):
            f["priority"].remove(s)
        if f["remaining"]:
            f["remaining"] -= 1
        else:
            f.setdefault("extra", []).append(s)
        f["used"][s] = f["used"].get(s, 0) + 1
    # Late bids become eligible only after the already selected speaker.
    if brain.get("caught"):
        _hear(state, brain.pop("caught"), finish=False)
    state["turn"] += 1
    state["last_votes"] = {}
    state["last_speeches"] = []
    state.pop("remaining_speakers", None)
    state.pop("duel", None)
    text = move.get("speech", "")
    tags = dict(autonomous=True, **player.acting(move, state["seats"]))
    if move.get("_assisted"):
        tags["assisted"] = True
    if kind != "base":
        tags[kind] = True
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
    if e.free_interruption(state) and move.get("more") and f["remaining"]:
        f["queue"].append([s, "resume"])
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
