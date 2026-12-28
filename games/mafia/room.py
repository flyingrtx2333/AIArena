"""Mixed seats. Stop before each choice, including reactions inside a rules phase."""

import copy
import logging
import secrets
import time
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait

from aiarena.models import connections

from games.mafia import ai, dialogue, forum, identity, player, recovery
from games.mafia import engine as e

title = "狼人杀"
sizes = (6, 8, 12)
paced = {"day_speech", "listen"}


def lineup(size, config=None):
    deck = e.public_lineup(e.role_cards(size, config))
    if not deck["specials"]:
        raise ValueError("标准暗牌屠边局至少需要 1 名神职")
    return deck


def begin(seats, *, lineup=None, free_interruption=False):
    if free_interruption is not False:
        raise ValueError("标准暗牌局按顺序发言")
    return e.standard(secrets.randbits(128), seats, lineup=lineup)


def _night(state, answers):
    """Only wolves' proposals reach their captain. No seer or potion data."""
    wolves = ai.wolf_order(state)
    actions = dict(answers)
    if wolves and wolves[-1] in answers and not state.get("pack_vote"):
        actions[wolves[-1]] = dict(answers[wolves[-1]], final=True)
    return actions


def _shot(state, answers):
    if state["phase"] == "day_vote":
        if state.get("election"):
            return None
        target, _, ballots = e.tally_votes(state, answers)
        if target and state["players"][target]["role"] == "hunter":
            view = ai._hunter_view(state, target, ballots=ballots)
            if state.get("_agency") and target in answers:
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
        actions = _night(state, answers) if state["phase"] == "night" else {}
        target = (state["pending_dawn"]["wolf_target"] if state["phase"] == "dawn"
                  else e.choose_wolf_target(state, actions))
        if target and state["players"][target]["role"] == "hunter":
            view = ai._hunter_view(state, target, actions=actions)
            if target in view["last_night"]["killed"] and view["players"][target]["death_cause"] == "狼刀":
                return target, view
    return None


def pending(state, answers):
    """Return only unanswered tasks. A hunter's vote and last shot have distinct keys."""
    phase = state["phase"]
    if state.get("lost"):
        return {} if "badge" in answers else {"badge": (state["lost"], "badge", {})}
    if phase in ("farewell", "direction") and not state.get("_agency", {}).get("hear"):
        actor = state["last_words"][0] if phase == "farewell" else state["sheriff"]
        return {} if actor in answers else {actor: (actor, phase, {})}
    if state.get("_agency"):
        active = forum.pending(state, answers)
        if active is not None:
            return active
    tasks = {}
    if phase == "night":
        wolves = ai.wolf_order(state)
        if state.get("_agency") and not state.get("pack_vote"):
            wolves = wolves[-1:]
        for seat in (wolves if state.get("pack_vote") else wolves[:-1]):
            if seat not in answers:
                tasks[seat] = (seat, phase, {})
        if not state.get("pack_vote") and wolves and not tasks and wolves[-1] not in answers:
            extra = {}
            if len(wolves) == 2 and answers[wolves[0]].get("target"):
                extra["proposal"] = answers[wolves[0]]
            elif len(wolves) > 2:
                extra["proposals"] = {s: answers[s] for s in wolves[:-1] if answers[s].get("target")}
            tasks[wolves[-1]] = (wolves[-1], phase, extra)
        if not tasks:
            target = e.choose_wolf_target(state, _night(state, answers))
            for seat in e.alive_seats(state, role="witch"):
                if seat not in answers and (
                    state["witch_potions"]["poison"] or e.can_heal(state, seat, target)
                ):
                    tasks[seat] = (seat, phase, {"wolf_target": target if state["witch_potions"]["heal"] else None})
        for seat in e.alive_seats(state, role="seer"):
            if seat not in answers and e.seer_targets(state, seat):
                tasks[seat] = (seat, phase, {})
    elif phase == "day_speech":
        seat = ai.speech_order(state)[0]
        return {} if seat in answers else {seat: (seat, phase, {})}
    elif phase in ("signup", "day_vote"):
        seats = e.alive_seats(state) if phase == "signup" else e.voters(state)
        tasks = {s: (s, phase, {}) for s in seats if s not in answers}
    if not tasks and phase in ("night", "dawn", "day_vote") and "shot" not in answers:
        shot = _shot(state, answers)
        if shot:
            tasks["shot"] = (shot[0], "hunter_shot", {"view": shot[1]})
    return tasks


def night_stage(state, tasks, seat):
    """Announce a phase, never the actor, target, or number of sealed answers."""
    brain = state.get("_agency", {})
    if state.get("lost") or brain.get("hear"):
        return "dusk"
    if state.get("dark"):
        return "dusk"
    # Keep the entire private discussion (including the gap between waves)
    # and the final target in one phase. A seer can act in parallel.
    if brain and not brain.get("agreed") and len(ai.wolf_order(state)) > 1:
        return "wolf"
    pending_roles = {state["players"][s]["role"] for s, kind, _ in tasks.values() if kind == "night"}
    if "wolf" in pending_roles:
        return "wolf"
    if "seer" in pending_roles:
        return "seer"
    # All deaths are publicly revealed. Keep the witch phase through dawn
    # even if no potion is available or a hunter has a private last shot.
    witches = e.alive_seats(state, role="witch")
    return "witch" if witches and seat not in witches else "dawn"


def prompt(state, task):
    seat, kind, extra = task
    role = state["players"][seat]["role"]
    alive = e.alive_seats(state)

    def options(seats):
        return {s: s + " 号" for s in seats}

    if kind == "farewell":
        return {"title": "出局遗言", "choices": {"done": "结束遗言"},
                "text": "说完遗言或留空跳过", "limit": 260}
    if kind == "direction":
        return {"title": "警长决定发言顺序", "choices": {"cw": "顺时针", "ccw": "逆时针"}}
    if kind == "listen":
        return {"title": "要接话吗？", "choices": {"skip": "旁听", "bid": "申请发言"}}
    if kind == "whisper":
        return {"title": f"狼队密议 · 第 {extra['round']} 轮",
                "choices": {"done": "结束讨论", **({"more": "再谈一轮"} if extra["round"] < 3 else {})},
                "text": "仅狼队可见（选填）", "limit": 260}
    if kind == "day_speech" and state.get("_agency"):
        label = {"base": "轮到你发言", "interrupt": "轮到你接话", "resume": "继续发言"}
        choices = {"done": "说完了"}
        if e.free_interruption(state):
            choices["more"] = "还想继续"
        title = ("平票辩护" if state.get("pk") else "竞选发言" if state.get("election")
                 else label[extra["floor"]])
        return {"title": title, "choices": choices,
                "text": "公开发言，留空放弃", "limit": 260}
    if kind == "day_speech":
        duel = state.get("duel")
        label = (
            f"回应{duel['source']}号 · {duel['reason']}"
            if duel else "平票辩护"
            if state["pk"]
            else "竞选发言"
            if state.get("election")
            else "轮到你发言"
        )
        return {
            "title": label,
            "choices": {},
            "text": "说说你怎么回应…" if duel else "说说你的判断…",
            "limit": 260,
            "required": True,
        }
    if kind == "day_vote":
        return {
            "title": "选举警长" if state.get("election") else "放逐投票",
            "choices": options(e.vote_targets(state, seat)) | {"abstain": "弃票"},
            **({} if state.get("dark") else {"text": "公开理由（选填）", "limit": 60}),
        }
    if kind == "signup":
        return {"title": "是否竞选警长？", "choices": {"yes": "上警", "no": "不上警"}}
    if kind == "badge":
        return {
            "title": "移交警徽",
            "choices": options(e.eligible_seats(state)) | {"pass": "撕毁警徽"},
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
            "choices": options(e.alive_seats(extra["view"])) | {"pass": "不开枪"},
        }
    if role == "seer":
        return {
            "title": "查验一人的阵营",
            "choices": options(e.seer_targets(state, seat)),
        }
    if role == "wolf" and (state.get("dark") or state.get("_agency")):
        choices = options(e.wolf_targets(state))
        if state.get("dark"):
            choices["pass"] = "空刀"
        return {"title": "选择刀口 · 狼队同时投票" if state.get("pack_vote") else "决定今晚的目标", "choices": choices,
                "text": "狼队密语（选填）", "limit": 60}
    if role == "wolf":
        proposals = list(extra.get("proposals", {}).values())
        if extra.get("proposal"):
            proposals.append(extra["proposal"])
        note = "狼队密语（选填）" if len(ai.wolf_order(state)) > 1 else "行动理由（选填）"
        if proposals:
            note = "可先写我冲锋、我潜伏或卖我"
            if any(p["role"] == "seer" for p in state["players"].values()):
                note = "可先写我悍跳、我冲锋、我潜伏或卖我"
        return {
            "title": "决定今晚的目标"
            if proposals or len(ai.wolf_order(state)) == 1
            else "向狼队提议目标",
            "hint": " · ".join(
                f"建议刀 {a['target']} 号 {a.get('note', '')}" for a in proposals
            ),
            "choices": options(e.alive_seats(state, team="good")),
            "text": note,
            "limit": 60,
        }
    target = extra["wolf_target"]
    pot = state["witch_potions"]
    choices = {"pass": "不用药"}
    if e.can_heal(state, seat, target):
        choices["save"] = "双药自救" if target == seat else f"救 {target} 号"
    if pot["poison"]:
        choices.update({s: "毒 " + s + " 号" for s in alive if s != seat})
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
    if kind == "listen":
        return {"request": choice == "bid" and extra["can_bid"] and e.free_interruption(state)}
    if kind in ("whisper", "day_speech") and state.get("_agency"):
        return {"speech": text, "more": choice == "more" and bool(text) and (kind == "whisper" or e.free_interruption(state))}
    if kind == "day_speech":
        return {"speech": text}
    if kind == "signup":
        return {"run": choice == "yes"}
    if kind == "day_vote":
        return {"target": choice} if state.get("dark") else {"target": choice, "reason": text}
    if kind == "night" and state["players"][seat]["role"] == "wolf" and (extra.get("proposal") or extra.get("proposals")):
        for prefix, code in (("我悍跳", "跳"), ("我冲锋", "冲"), ("我潜伏", "藏"), ("卖我", "卖")):
            if text.startswith(prefix):
                return {"target": choice, "plan": seat + code, "note": text[len(prefix):].lstrip(" ，,。")}
    if kind == "night" and state["players"][seat]["role"] == "witch":
        if choice in ("save", "pass"):
            return {
                "action": choice,
                "target": extra["wolf_target"] if choice == "save" else "",
            }
        return {"action": "poison", "target": choice}
    return {"target": "" if choice == "pass" else choice, "note": text}


# These clocks apply to one request wave, never to the right to act.
LISTEN_SECONDS = 12
ACTION_SECONDS = 28


def missed(kind):
    """Legacy save marker. Only optional human listening can expire."""
    return {"_missed": True}


def _wave_delays(tasks, models, delays):
    """Spread large simultaneous bursts to the shared WorkBuddy gateway.

    Each dispatched seat keeps its whole request clock. Never hold a
    speaker behind a catch-up listen or delay unrelated providers.
    """
    starts = dict(delays or {})
    shared = [slot for slot, (seat, kind, _) in tasks.items()
              if kind in ("listen", "day_vote", "signup") and
              (models.get(seat) or "").startswith("flyingrtx|workbuddy_4080:")]
    for i, slot in enumerate(shared):
        starts[slot] = max(starts.get(slot, 0), (i // 3) * 2.5)
    return starts


def optional(state, task):
    return (task[1] == "listen" and dialogue.enabled(state, "parallel")
            and not dialogue.skills(state, task[0]))


def display_seconds(state):
    text = state["log"][-1].get("text", "") if state["log"] else ""
    return min(6, max(3.5, 1.4 + len(text) * .068))


def collect(tasks, models, decide, acting=None, *, delays=None, current=None, cancelled=None,
            window=None, observers=(), defer_short=False):
    """One bounded wave. Only the ticket owner can accept a completed answer."""
    started = time.monotonic()
    if window is not None:
        # Spread the shared gateway by public address and seat order only.
        delays = dict(delays or {})
        shared = [k for k, (s, _, _) in tasks.items()
                  if models[s].startswith("flyingrtx|workbuddy_4080:")]
        for i, k in enumerate(shared):
            delays[k] = max(delays.get(k, 0), (i // 3) * 1.6)
    else:
        delays = _wave_delays(tasks, models, delays)
    deadlines = {}
    for k, (_, kind, _) in tasks.items():
        short = kind == "listen" and (window is None or k in observers)
        deadlines[k] = started + delays.get(k, 0) + (LISTEN_SECONDS if short else ACTION_SECONDS)
        if defer_short and k in observers and window is not None:
            deadlines[k] = min(deadlines[k], started + window)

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

    pool = ThreadPoolExecutor(max_workers=min(12, len(tasks)))
    pending = {}
    try:
        for slot, task in tasks.items():
            if (defer_short and window is not None and slot in observers
                    and delays.get(slot, 0) > 0 and window - delays[slot] < 2.4):
                # The shared gateway has no useful slot before this display
                # expires. Leave the cursor alone and don't charge a request.
                yield slot, {"_unread": True}, None
                continue
            if acting:
                acting(task[0], "")
            pending[pool.submit(ask, slot)] = slot
        while pending:
            if observers and all(k in observers for k in pending.values()):
                for k in pending.values():
                    deadlines[k] = min(deadlines[k], started + window)
            remaining = min(deadlines[k] for k in pending.values()) - time.monotonic()
            ready, _ = wait(pending, timeout=max(0, min(remaining, .3)), return_when=FIRST_COMPLETED)
            now = time.monotonic()
            ready.update(f for f, k in pending.items() if deadlines[k] <= now)
            if not ready and current and not current():
                break
            if cancelled:
                for future, slot in list(pending.items()):
                    if tasks[slot][0] in cancelled:
                        future.cancel()
                        ready.discard(future)
                        del pending[future]
            # An overlapping make-up listen cannot hold up the new speech.
            # Its unread events stay in the inbox if the speaker finishes first.
            for future in sorted(ready, key=lambda f: tasks[pending[f]][1] == "day_speech"):
                slot = pending.pop(future)
                seat, kind, _ = tasks[slot]
                if acting:
                    acting(seat, None)
                try:
                    if not future.done():
                        future.cancel()
                        if slot in observers:
                            yield slot, {"_unread": True}, dict(seat=seat, phase=kind, model=models[seat],
                                thought="", response="", failed="展示结束，保留未读", failure_kind="unread",
                                seconds=round(now - started, 3))
                            continue
                        raise TimeoutError
                    move, row = future.result()
                except Exception as exc:
                    logging.getLogger(__name__).warning("Council request failed (%s)", type(exc).__name__)
                    cause = "timeout" if isinstance(exc, TimeoutError) else "service"
                    move, row = None, {"failed": cause, "failure_kind": cause}
                if row and row.get("failed"):
                    reason = {"limit":"输出未完成", "invalid":"行动格式无效", "empty":"空回复",
                              "access":"平台拒绝访问", "credits":"额度不足", "rate":"请求受限",
                              "unavailable":"模型暂不可用", "upstream":"模型服务暂不可用",
                              "disabled":"模型已停用", "timeout":"响应超时"}.get(row.get("failure_kind"),"请求失败")
                    row = dict(row, seat=seat, phase=kind, model=models[seat], thought="", response="",
                               failed=reason + "，保留行动，自动重试")
                    row.setdefault("seconds", round(now-started-delays.get(slot, 0), 3))
                    move = None
                if move is not None or row:
                    yield slot, move, row
                if kind == "day_speech" and move is not None:
                    return
    finally:
        for future, slot in pending.items():
            future.cancel()
            if acting:
                acting(tasks[slot][0], None)
        pool.shutdown(wait=False, cancel_futures=True)


def batch(state, tasks, models, available, decide, *, current, acting=None, cancelled=None):
    """Share the same routing, private snapshot and retry policy in both modes."""
    started = time.time()
    routes, delays = recovery.plan(state, tasks, models, available)
    snapshot = copy.deepcopy(state)
    if "_cast" not in snapshot:
        snapshot["_cast"] = identity.cast(state["seats"], models)

    def request(task):
        key = routes[task[0]]
        if key != "local" and key not in available:
            return {}, {"failed": "模型已停用", "failure_kind": "disabled"}
        return decide(snapshot, task, routes)

    listening = dialogue.enabled(state, "parallel") and all(t[1] == "listen" for t in tasks.values())
    observers = {k for k, t in tasks.items() if optional(state, t)}
    if listening:
        event = state["log"][-1]
        tasks = dict(sorted(tasks.items(), key=lambda pair: not identity.addressed(event, pair[1][0])))
    modern = dialogue.optimized(state)
    wave = collect(tasks, routes, request, None if listening else acting, delays=delays,
                   current=current, cancelled=cancelled, observers=observers, defer_short=modern,
                   window=display_seconds(state) if listening else None)
    for slot, move, row in wave:
        if modern and row:
            task = tasks[slot]
            seat = task[0]
            prior = recovery.record(state, slot, task, models[seat])
            origin = prior.get("started", started)
            action_id = prior.get("action_id") or secrets.token_hex(8)
            row["started"] = origin
            row["elapsed_ms"] = max(0, round((time.time() - origin) * 1000))
            for attempt in (*row.get("attempts", ()), row):
                attempt.update(action_id=action_id, optional=slot in observers,
                               backup=routes[seat] != models[seat])
        yield slot, move, row


def accept(state, answers, slot, task, original, move, row):
    """Checkpoint a valid move, or schedule recovery without consuming a turn."""
    seat, kind, extra = task
    brain = state.get("_agency")
    if dialogue.optimized(state):
        recovery.observe_usage(state, seat, row)
    if optional(state, task) and (move is None or move.get("_unread")):
        if row:
            row["failed"] = row.get("failed", "旁听未完成").split("，")[0] + "，保留未读"
        recovery.complete(state, slot, task, original, None)
        answers[slot] = {"_unread": True}
        return
    previous = recovery.record(state, slot, task, original)
    recovery.complete(state, slot, task, original, row)
    if move is not None:
        if kind == "day_speech" and row and row.get("model", original) != original:
            move = dict(move, _assisted=True)
        if extra.get("catchup"):
            brain.setdefault("caught", {})[seat] = move
        else:
            answers[slot] = move
        return
    if not brain or state["phase"] != "day_speech":
        return
    if kind == "day_speech" and not previous:
        forum.postpone(state, seat, extra["floor"])
    elif (kind == "listen" and not extra.get("catchup") and not dialogue.enabled(state, "parallel")
          and forum.next_speaker(state)[0]
          and not e.can_explode(state, seat) and not e.can_withdraw(state, seat)):
        answers[slot] = {"_deferred": extra["can_bid"]}


def reopen(state, answers):
    """Recover uncommitted misses persisted by older servers, not human timeouts."""
    for slot, move in list(answers.items()):
        if move.get("_missed") and slot not in state.get("_agency", {}).get("humans", ()):
            del answers[slot]


def bot(state, task, models, *, can_retry=None):
    seat, kind, extra = task
    if models[seat] == "local" and kind in ("listen", "whisper"):
        return ({"request": False} if kind == "listen" else {"speech": ""}), None
    if not state.get("_agency") and kind == "night" and state["players"][seat]["role"] in ("wolf", "seer"):
        choices = prompt(state, task)["choices"]
        if len(choices) == 1:
            return {"target": next(iter(choices))}, None
    view = extra.get("view", state)
    if view is not state and "_cast" in state:
        view = dict(view, _cast=state["_cast"])
    move, row = ai._call_model(
        view, seat, models[seat], kind, models, extra=extra,
        can_retry=can_retry, repair_invalid=True,
    )
    return move, row


def resolve(state, answers, *, events_out=None):
    active = state.get("_agency")
    # An overdue skill has priority over an unpublished speech prepared in parallel.
    caught = active.get("caught", {}) if active else {}
    explosions = [s for s in state["seats"] if e.can_explode(state, s)
                  and (answers.get(s, {}).get("explode") or caught.get(s, {}).get("explode"))]
    if explosions:
        if e.modern(state):
            import random
            random.Random(f"skills:{state['seed']}:{state['turn']}").shuffle(explosions)
        events = []
        e.explode(state, explosions[0], events)
        for event in events:
            if event["type"] == "badge_lost" and not state["result"]:
                state["lost"] = event["seat"]
        if events_out is not None:
            events_out.extend(events)
        return state
    retiring = [s for s, move in {**caught, **answers}.items()
                if move.get("withdraw") and e.can_withdraw(state, s)]
    if retiring:
        events = []
        hearing = bool(active and active.get("hear"))
        if hearing:
            forum._hear(state, answers, finish=False)
        e.withdraw(state, retiring, events, after_speech=hearing)
        if events_out is not None:
            events_out.extend(events)
        return state
    # A legal lineup has at most one hunter. The shot ticket has already
    # been validated against the announced board, so don't replay the
    # entire settlement twice just to recover the author's seat.
    hunter = next(iter(e.alive_seats(state, role="hunter")), None) if "shot" in answers else None
    if active:
        if forum.handle(state, answers):
            return state
        for slot, move in answers.items():
            if slot not in ("shot", "badge"):
                player.remember(state, slot, move, state["phase"])
        if hunter:
            player.remember(state, hunter, answers["shot"], "hunter_shot")
        if "badge" in answers:
            player.remember(state, state["lost"], answers["badge"], "badge")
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
        if state.get("dark") and state["phase"] == "day_speech" and state["sheriff"]:
            state["phase"] = "direction"
        return state
    phase = state["phase"]
    if phase == "farewell":
        text = answers[state["last_words"][0]]["speech"]
        e.step_words(state, text)
        if active and text and dialogue.enabled(state, "light"):
            active["hear"] = True
        return state
    if phase == "direction":
        direction = answers[state["sheriff"]]["direction"]
        state.update(direction=direction, phase="day_speech", turn=state["turn"] + 1)
        e._append_log(state, "system", "警长选择" + ("顺时针" if direction == "cw" else "逆时针") + "发言。")
        return state
    if phase in ("night", "dawn"):
        actions = _night(state, answers) if phase == "night" else {}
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
    elif phase == "day_speech":
        speaker, *others = ai.speech_order(state)
        hands = list(state.get("_hands", []))
        extra = speaker in hands
        if extra:
            hands.remove(speaker)
        entering = [s for s in hands if s not in state.get("_scheduled", [])]
        nxt, events = e.step_day_speech(
            state, [dict(answers[speaker], seat=speaker, remaining=entering + others)], allow_reply=e.free_interruption(state)
        )
        if answers[speaker].get("_assisted"):
            nxt["log"][-1]["assisted"] = True
        if extra:
            nxt["log"][-1]["interrupt"] = True
        if hands:
            nxt.update(_hands=hands, _scheduled=hands)
        else:
            nxt.pop("_hands", None)
            nxt.pop("_scheduled", None)
        if nxt["phase"] != "day_speech":
            nxt.pop("_raised", None)
    else:
        nxt, events = e.step_day_vote(state, answers, hunter_shot=answers.get("shot"))
    if events_out is not None:
        events_out.extend(events)
    if active:
        forum.after_rules(nxt, phase)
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
    if (state["phase"] == "night" and state.get("pack_vote") and seat not in tasks
            and state["players"][seat]["role"] == "witch"
            and all(w in answers and "target" in answers[w] for w in ai.wolf_order(state))):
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
    if stage == "day_speech" and not replay:
        current = ("" if brain and brain.get("hear") else
                   forum.next_speaker(state)[0] if brain else ai.speech_order(state)[0])
    if stage == "farewell" and state.get("last_words"):
        current = state["last_words"][0]
    label = e.PHASE_LABELS[stage]
    if state.get("lost"):
        label = "移交警徽"
    elif state.get("duel"):
        label = "当面对质"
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
        "duel": state.get("duel"),
        "turn": state["turn"],
        "players": players,
        "sheriff": state["sheriff"],
        "result": state["result"],
        "reason": state["win_reason"],
        "winner_team": state["winner_team"],
        "finish_phase": state.get("finish_phase"),
        "speaker": current if not state.get("lost") else "",
        "autonomous": bool(brain),
        "notebooks": player.archive(state),
        "log": [r for r in state["log"] if e.can_read(state, seat, r)],
        "potions": state["witch_potions"] if me["role"] == "witch" else None,
    }
