"""Mixed seats. Stop before each choice, including simultaneous ballots."""

import copy
import logging
import secrets
import time
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait

from aiarena.models import connections

from games.mafia import forum, identity, player, protocol, recovery
from games.mafia import engine as e
from games.mafia.ai import bot as bot  # Public entry point required by RoomGame.

title = "狼人杀"
sizes = (6, 8, 12)
default_model = ""  # Waiting for the host to assign a model or invite a human.
paced = {"day_speech"}


def lineup(size, config=None):
    deck = e.public_lineup(e.role_cards(size, config))
    if not deck["specials"]:
        raise ValueError("标准暗牌屠边局至少需要 1 名神职")
    return deck


def begin(seats, *, lineup=None):
    return e.standard(secrets.randbits(128), seats, lineup=lineup)


def _shot(state, answers):
    if state["phase"] == "day_vote":
        if state.get("election"):
            return None
        target, _, ballots = e.tally_votes(state, answers)
        if target and state["players"][target]["role"] == "hunter":
            view = e._hunter_view(state, target, ballots=ballots)
            if target in answers:
                # The hunter remembers their own vote, never anyone else's notes.
                player.remember(view, target, answers[target], "day_vote")
            return target, view
    else:
        if (
            state["phase"] == "night"
            and len(state["seats"]) == 12
            and state["day"] == 1
        ):
            return None
        actions = {**state["_agency"].get("inspection", {}), **answers} if state["phase"] == "night" else {}
        target = (state["pending_dawn"]["wolf_target"] if state["phase"] == "dawn"
                  else e.choose_wolf_target(state, actions))
        if target and state["players"][target]["role"] == "hunter":
            view = e._hunter_view(state, target, actions=actions)
            if target in view["last_night"]["killed"] and view["players"][target]["death_cause"] == "狼刀":
                return target, view
    return None


def _seer_tasks(state, answers):
    sealed = state["_agency"].get("inspection", {})
    return {s: (s, "night", {}) for s in e.alive_seats(state, role="seer")
            if s not in sealed and s not in answers and e.seer_targets(state, s)}


def pending(state, answers):
    """Return only unanswered tasks. A hunter's vote and last shot have distinct keys."""
    phase = state["phase"]
    if not state.get("dark"):
        return {}  # Read-only historical room.
    if state.get("lost"):
        return {} if "badge" in answers else {"badge": (state["lost"], "badge", {})}
    if phase in ("farewell", "direction"):
        actor = state["last_words"][0] if phase == "farewell" else state["sheriff"]
        return {} if actor in answers else {actor: (actor, phase, {})}
    active = forum.pending(state, answers)
    if active is not None:
        # The seer acts on the same initial snapshot as the first whisper.
        if phase == "night" and state["_agency"].get("round", 1) == 1:
            active.update(_seer_tasks(state, answers))
        return active
    tasks = {}
    if phase == "night":
        wolves = e.wolf_order(state)
        for seat in wolves:
            if seat not in answers:
                tasks[seat] = (seat, phase, {})
        if not tasks:
            target = e.choose_wolf_target(state, dict(answers))
            for seat in e.alive_seats(state, role="witch"):
                if seat not in answers and (
                    state["witch_potions"]["poison"] or e.can_heal(state, seat, target)
                ):
                    tasks[seat] = (seat, phase, {"wolf_target": target if state["witch_potions"]["heal"] else None})
        tasks.update(_seer_tasks(state, answers))
    elif phase in ("signup", "day_vote"):
        seats = e.alive_seats(state) if phase == "signup" else e.voters(state)
        tasks = {s: (s, phase, {}) for s in seats if s not in answers}
    if not tasks and phase in ("night", "dawn", "day_vote") and "shot" not in answers:
        shot = _shot(state, answers)
        if shot:
            tasks["shot"] = (shot[0], "hunter_shot", {"view": shot[1]})
    return tasks


def prompt(state, task):
    seat, kind, extra = task
    role = state["players"][seat]["role"]
    view = e.agent_view(extra.get("view", state), seat, phase=kind)
    spec = protocol.bind(view, seat, kind, extra)
    targets = spec.fields["target"].choices if "target" in spec.fields else ()
    options = {s: s + " 号" for s in targets if s in view["players"]}

    if kind == "farewell":
        return {"title": "出局遗言", "choices": {"done": "结束遗言"},
                "text": "说完遗言或留空跳过", "limit": protocol.SPEECH_LIMIT}
    if kind == "direction":
        return {"title": "警长决定发言顺序", "choices": {"cw": "顺时针", "ccw": "逆时针"}}
    if kind == "whisper":
        return {"title": f"狼队密议 · 第 {extra['round']} 轮",
                "choices": {"done": "结束讨论", **({"more": "再谈一轮"} if "more" in spec.fields else {})},
                "text": "仅狼队可见（选填）", "limit": protocol.SPEECH_LIMIT}
    if kind == "day_speech":
        title = "平票辩护" if state.get("pk") else "竞选发言" if state.get("election") else "轮到你发言"
        return {"title": title, "choices": {"done": "说完了"}, "text": "公开发言，留空放弃", "limit": protocol.SPEECH_LIMIT}
    if kind == "day_vote":
        return {
            "title": "选举警长" if state.get("election") else "放逐投票",
            "choices": options | {"abstain": "弃票"},
        }
    if kind == "signup":
        return {"title": "是否竞选警长？", "choices": {"yes": "上警", "no": "不上警"}}
    if kind == "badge":
        return {
            "title": "移交警徽",
            "choices": options | {"pass": "撕毁警徽"},
        }
    if kind == "hunter_shot":
        rows = extra["view"]["log"][len(state["log"]) :]
        votes = " · ".join(
            f"{r['seat']} → {r['target'] or '弃票'}"
            for r in rows
            if r["type"] == "vote"
        )
        return {
            "title": "你已出局，是否开枪？",
            "hint": votes or next((r["text"] for r in rows if r["type"] == "death"), ""),
            "choices": options | {"pass": "不开枪"},
        }
    if role == "seer":
        return {
            "title": "查验一人的阵营",
            "choices": options,
        }
    if role == "wolf":
        choices = options | {"pass": "空刀"}
        return {"title": "选择刀口 · 狼队同时投票", "choices": choices,
                "text": "狼队密语（选填）", "limit": 60}
    target = extra["wolf_target"]
    pot = state["witch_potions"]
    choices = {"pass": "不用药"}
    if "save" in spec.fields["action"].choices:
        choices["save"] = "双药自救" if target == seat else f"救 {target} 号"
    choices.update({s: "毒 " + name for s, name in options.items()})
    sight = e.witch_sight(state, seat, target)
    title = f"今晚 {target} 号被刀" if pot["heal"] and target else "今晚是否用毒？"
    return {
        "title": sight["text"] if sight else title,
        "choices": choices,
        **({"saveTarget": target} if "save" in choices else {}),
    }


def human(state, task, choice, text):
    seat, kind, extra = task
    if kind == "direction":
        return {"direction": choice}
    if kind == "farewell":
        return {"speech": text}
    if kind == "night" and choice == "pass" and state["players"][seat]["role"] == "wolf":
        return {"target": "pass", "note": text}
    if kind in ("whisper", "day_speech"):
        return {"speech": text, "more": kind == "whisper" and choice == "more" and bool(text)}
    if kind == "signup":
        return {"run": choice == "yes"}
    if kind == "day_vote":
        return {"target": choice}
    if kind == "night" and state["players"][seat]["role"] == "witch":
        if choice in ("save", "pass"):
            return {
                "action": choice,
                "target": extra["wolf_target"] if choice == "save" else "",
            }
        return {"action": "poison", "target": choice}
    return {"target": "" if choice == "pass" else choice, "note": text}


ACTION_SECONDS = 90


def collect(tasks, models, decide, acting=None, *, current=None, cancelled=None, retain=None):
    """Bound a simultaneous wave. Only the ticket owner commits completed answers."""
    started = time.monotonic()
    delays = connections.dispatch_delays({k: models[t[0]] for k, t in tasks.items()})
    deadlines = {k: started + delays.get(k, 0) + ACTION_SECONDS for k in tasks}

    def ask(slot):
        task = tasks[slot]
        ready_at = started + delays.get(slot, 0)
        while time.monotonic() < ready_at:
            if (current and not current()) or (cancelled and task[0] in cancelled):
                return None, None
            time.sleep(min(.1, max(0, ready_at - time.monotonic())))
        token = connections.request_deadline.set(deadlines[slot])
        try:
            if time.monotonic() >= deadlines[slot]:
                raise TimeoutError
            return decide(task)
        finally:
            connections.request_deadline.reset(token)

    def signal(slot, value):
        seat, kind, _ = tasks[slot]
        if acting and kind == "day_speech":
            acting(seat, value)

    pool = ThreadPoolExecutor(max_workers=min(12, len(tasks)))
    pending = {}
    try:
        for slot in tasks:
            signal(slot, "")
            pending[pool.submit(ask, slot)] = slot
        while pending:
            remaining = min(deadlines[k] for k in pending.values()) - time.monotonic()
            ready, _ = wait(pending, timeout=max(0, min(remaining, .3)), return_when=FIRST_COMPLETED)
            now = time.monotonic()
            ready.update(f for f, k in pending.items() if deadlines[k] <= now)
            if not ready and current and not current() and not (retain and retain()):
                break
            if cancelled:
                for future, slot in list(pending.items()):
                    if tasks[slot][0] in cancelled:
                        future.cancel()
                        ready.discard(future)
                        del pending[future]
                        signal(slot, None)
            for future in ready:
                slot = pending.pop(future)
                seat, kind, _ = tasks[slot]
                signal(slot, None)
                try:
                    if not future.done():
                        future.cancel()
                        raise TimeoutError
                    move, row = future.result()
                except Exception as exc:
                    logging.getLogger(__name__).warning("Council request failed (%s)", type(exc).__name__)
                    cause = "timeout" if isinstance(exc, TimeoutError) else "service"
                    move, row = None, {"failed": cause, "failure_kind": cause}
                if row and row.get("failed"):
                    reason = recovery.failure_label(row.get("failure_kind"))
                    row = dict(row, seat=seat, phase=kind, model=models[seat], thought="", response="",
                               failed=reason)
                    row.setdefault("seconds", round(now-started-delays.get(slot, 0), 3))
                    move = None
                if move is not None or row:
                    yield slot, move, row
    finally:
        for future, slot in pending.items():
            future.cancel()
            signal(slot, None)
        pool.shutdown(wait=False, cancel_futures=True)


def batch(state, tasks, models, available, decide, *, current, acting=None, cancelled=None, retain=None):
    """Use the same routing, private snapshot and retries for AI matches and rooms."""
    started = time.time()
    routes = dict(models)
    snapshot = copy.deepcopy(state)
    if "_cast" not in snapshot:
        snapshot["_cast"] = identity.cast(state["seats"], models)

    def request(task):
        key = routes[task[0]]
        if "|" not in key or key not in available:
            return {}, {"failed": "模型已停用", "failure_kind": "disabled"}
        return decide(snapshot, task, routes)

    wave = collect(tasks, routes, request, acting, current=current, cancelled=cancelled, retain=retain)
    for slot, move, row in wave:
        if row:
            task = tasks[slot]
            seat = task[0]
            prior = recovery.record(state, slot, task, models[seat])
            origin = prior.get("started", started)
            action_id = prior.get("action_id") or secrets.token_hex(8)
            row["started"] = origin
            row["elapsed_ms"] = max(0, round((time.time() - origin) * 1000))
            for attempt in (*row.get("attempts", ()), row):
                attempt.update(action_id=action_id)
        yield slot, move, row


def accept(state, answers, slot, task, original, move, row):
    """Do not consume an unanswered action or invent a default for it."""
    recovery.complete(state, slot, task, original, row)
    if move is not None:
        answers[slot] = move


def resolve(state, answers, *, events_out=None):
    e.require_dark(state)
    if state["phase"] == "day_speech" and not state.get("lost"):
        speaker, _ = forum.next_speaker(state)
        if set(answers) != {speaker}:
            raise ValueError("只接受当前发言人的行动")
        move = answers[speaker]
        if move.get("explode") or move.get("withdraw"):
            events = []
            if move.get("explode"):
                e.explode(state, speaker, events)
                if not state["result"] and any(event["type"] == "badge_lost" for event in events):
                    state["lost"] = speaker
            else:
                e.withdraw(state, speaker, events)
            player.remember(state, speaker, move, "day_speech", turn=state["turn"])
            if events_out is not None:
                events_out.extend(events)
            return state
    # A legal lineup has at most one hunter. The shot ticket has already
    # been validated against the announced board, so don't replay the
    # entire settlement twice just to recover the author's seat.
    hunter = next(iter(e.alive_seats(state, role="hunter")), None) if "shot" in answers else None
    if forum.handle(state, answers):
        # The host clears answers between whispers. Carry the sealed check
        # privately until night settlement, including across a restart.
        if state["phase"] == "night":
            for seat in e.alive_seats(state, role="seer"):
                if seat in answers:
                    state["_agency"]["inspection"] = {seat: answers[seat]}
        return state
    if state["phase"] == "night" and not state.get("lost"):
        answers = {**state["_agency"].pop("inspection", {}), **answers}
    for slot, move in answers.items():
        if slot not in ("shot", "badge"):
            player.remember(state, slot, move, state["phase"])
    if hunter:
        player.remember(state, hunter, answers["shot"], "hunter_shot")
    if "badge" in answers:
        player.remember(state, state["lost"], answers["badge"], "badge", turn=state["turn"])
    if state.get("lost"):
        former = state.pop("lost")
        badge_events = [{"type": "badge_lost", "seat": former}]
        e.transfer_badge(
            state,
            badge_events,
            former,
            answers["badge"]["target"],
        )
        if events_out is not None:
            events_out.extend(badge_events[1:])
        if state["phase"] == "day_speech" and state["sheriff"]:
            state["phase"] = "direction"
        return state
    phase = state["phase"]
    if phase == "farewell":
        text = answers[state["last_words"][0]]["speech"]
        e.step_words(state, text)
        return state
    if phase == "direction":
        direction = answers[state["sheriff"]]["direction"]
        state.update(direction=direction, phase="day_speech", turn=state["turn"] + 1)
        e._append_log(state, "system", "警长选择" + ("顺时针" if direction == "cw" else "逆时针") + "发言。")
        state["log"][-1]["direction"] = direction
        return state
    if phase in ("night", "dawn"):
        actions = dict(answers) if phase == "night" else {}
        if hunter:
            actions[hunter] = {
                "hunter_target": answers["shot"]["target"],
                "hunter_note": answers["shot"].get("note"),
            }
        nxt, events = (e.step_night if phase == "night" else e.step_dawn)(
            state, actions
        )
    elif phase == "signup":
        nxt, events = e.step_signup(state, answers)
    else:
        nxt, events = e.step_day_vote(state, answers, hunter_shot=answers.get("shot"))
    if events_out is not None:
        events_out.extend(events)
    if phase == "night":
        nxt["_agency"].pop("agreed", None)
        nxt["_agency"].pop("round", None)
    if not nxt["result"]:
        for event in events:
            if event["type"] == "badge_lost":
                nxt["lost"] = event["seat"]
    return nxt


def live_view(state, seat, tasks, answers):
    """Project sealed dawn to everyone. Only the shooter receives a choice."""
    if state.get("dark") and state["phase"] in ("night", "dawn") and "shot" in tasks:
        return view(tasks["shot"][2]["view"], seat)
    result = view(state, seat)
    # The seer can still be choosing. Show an already sealed knife to the
    # witch without a dummy pass, a provider request or an acknowledgement.
    if (state["phase"] == "night" and seat not in tasks
            and state["players"][seat]["role"] == "witch"
            and all(w in answers and "target" in answers[w] for w in e.wolf_order(state))):
        if sight := e.witch_sight(state, seat, e.choose_wolf_target(state, answers)):
            result["log"].append(dict(sight, turn=state["turn"] + 1))
    return result


def view(state, seat, *, replay=False):
    me = state["players"][seat]
    over = bool(state["result"])
    players = {}
    for s, p in state["players"].items():
        visible = (
            over
            or s == seat
            or e.public_role(state, s)
            or me["role"] == p["role"] == "wolf"
        )
        players[s] = {"alive": p["alive"]}
        if visible:
            players[s].update(role=p["role"], role_name=p["role_name"], team=p["team"])
        if p.get("revealed"):
            players[s]["revealed"] = True
        if not p["alive"]:
            cause = p["death_cause"]
            if state.get("dark") and not over and cause in ("狼刀", "毒杀"):
                cause = "夜间出局"
            players[s].update(
                cause=cause,
                death_cause=cause,
                death_turn=p["death_turn"],
                death_day=p["death_day"],
            )

    stage = state["phase"]
    brain = state.get("_agency")
    current = ""
    if stage == "day_speech" and not replay and state.get("dark") and brain:
        current = forum.next_speaker(state)[0]
    if stage == "farewell" and state.get("last_words"):
        current = state["last_words"][0]
    label = e.PHASE_LABELS[stage]
    if state.get("lost"):
        label = "移交警徽"
    elif state.get("pk"):
        label = "平票辩护" if stage == "day_speech" else "平票复投"
    elif state.get("election"):
        label = "竞选发言" if stage == "day_speech" else "警长投票"
    return {
        "dark": bool(state.get("dark")),
        "rules_version": state.get("rules_version", 1),
        "pack_vote": bool(state.get("pack_vote")),
        "win_rule": e.win_rule(state),
        "free_interruption": e.free_interruption(state),
        "max_days": state["max_days"],
        "double_save": state.get("double_save", False),
        "pk": state.get("pk", []),
        "election": state.get("election"),
        "last_votes": state.get("last_votes", {}),
        "day": state["day"],
        "phase": stage,
        "label": label,
        "turn": state["turn"],
        "players": players,
        "sheriff": state["sheriff"],
        "result": state["result"],
        "reason": state["win_reason"],
        "winner_team": state["winner_team"],
        "finish_phase": state.get("finish_phase"),
        "speaker": current if not state.get("lost") else "",
        "speech_limit": protocol.SPEECH_LIMIT,
        "speech_order": state.get("speech_order", []) if replay else forum.public_order(state),
        "autonomous": bool(brain),
        "notebooks": {},
        "log": [r for r in state["log"] if e.can_read(state, seat, r)],
        "potions": state["witch_potions"] if me["role"] == "witch" else None,
    }
