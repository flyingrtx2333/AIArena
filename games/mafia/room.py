"""Mixed seats. Stop before each choice, including reactions inside a rules phase."""

import secrets

from games.mafia import ai
from games.mafia import engine as e

title = "暗影议会 · 狼人杀"
sizes = (6, 8, 12)
paced = {"day_speech"}


def begin(seats):
    return e.new_state(secrets.randbits(128), seats)


def _night(state, answers):
    """Only wolves' proposals reach their captain. No seer or potion data."""
    wolves = ai.wolf_order(state)
    actions = dict(answers)
    if wolves and wolves[-1] in answers:
        actions[wolves[-1]] = dict(answers[wolves[-1]], final=True)
    target = e.choose_wolf_target(state, actions)
    witch = next(iter(e.alive_seats(state, role="witch")), "")
    potion = answers.get(witch, {})
    return actions, {
        "wolf_target": target,
        "saved": target if potion.get("action") == "save" else None,
        "poisoned": potion.get("target") if potion.get("action") == "poison" else None,
    }


def _shot(state, answers):
    if state["phase"] == "day_vote":
        if state.get("election"):
            return None
        target, _, ballots = e.tally_votes(state, answers)
        if target and state["players"][target]["role"] == "hunter":
            return target, ai._hunter_view(state, target, ballots=ballots)
    else:
        if (
            state["phase"] == "night"
            and len(state["seats"]) == 12
            and state["day"] == 1
        ):
            return None
        dawn = state.get("pending_dawn") or _night(state, answers)[1]
        target = dawn["wolf_target"]
        if (
            target
            and target not in (dawn["saved"], dawn["poisoned"])
            and state["players"][target]["role"] == "hunter"
        ):
            return target, ai._hunter_view(state, target, poisoned=dawn["poisoned"])
    return None


def pending(state, answers):
    """Return only unanswered tasks. A hunter's vote and last shot have distinct keys."""
    phase = state["phase"]
    if state.get("lost"):
        return {} if "badge" in answers else {"badge": (state["lost"], "badge", {})}
    tasks = {}
    if phase == "night":
        wolves = ai.wolf_order(state)
        for seat in wolves[:-1]:
            if seat not in answers:
                tasks[seat] = (seat, phase, {})
        if wolves and not tasks and wolves[-1] not in answers:
            extra = {}
            if len(wolves) == 2:
                extra["proposal"] = answers[wolves[0]]
            elif len(wolves) > 2:
                extra["proposals"] = {s: answers[s] for s in wolves[:-1]}
            tasks[wolves[-1]] = (wolves[-1], phase, extra)
        if not tasks:
            target = _night(state, answers)[1]["wolf_target"]
            for seat in e.alive_seats(state, role="witch"):
                if seat not in answers and (
                    state["witch_potions"]["poison"] or e.can_heal(state, seat, target)
                ):
                    tasks[seat] = (seat, phase, {"wolf_target": target})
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


def prompt(state, task):
    seat, kind, extra = task
    role = state["players"][seat]["role"]
    alive = e.alive_seats(state)

    def options(seats):
        return {s: s + " 号" for s in seats}

    if kind == "day_speech":
        label = (
            "平票辩护"
            if state["pk"]
            else "竞选发言"
            if state.get("election")
            else "轮到你发言"
        )
        return {
            "title": label,
            "choices": {},
            "text": "说说你的判断…",
            "limit": 260,
            "required": True,
        }
    if kind == "day_vote":
        return {
            "title": "选举警长" if state.get("election") else "放逐投票",
            "choices": options(e.vote_targets(state, seat)) | {"abstain": "弃票"},
            "text": "公开理由（选填）",
            "limit": 60,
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
            "hint": votes,
            "choices": options(e.alive_seats(extra["view"])) | {"pass": "不开枪"},
        }
    if role == "seer":
        return {
            "title": "查验一人的阵营",
            "choices": options(e.seer_targets(state, seat)),
        }
    if role == "wolf":
        proposals = list(extra.get("proposals", {}).values())
        if extra.get("proposal"):
            proposals.append(extra["proposal"])
        return {
            "title": "决定今晚的目标"
            if proposals or len(ai.wolf_order(state)) == 1
            else "向狼队提议目标",
            "hint": " · ".join(
                f"建议刀 {a['target']} 号 {a.get('note', '')}" for a in proposals
            ),
            "choices": options(e.alive_seats(state, team="good")),
            "text": "狼队密语（选填）",
            "limit": 60,
        }
    target = extra["wolf_target"]
    pot = state["witch_potions"]
    choices = {"pass": "不用药"}
    if e.can_heal(state, seat, target):
        choices["save"] = "双药自救" if target == seat else f"救 {target} 号"
    if pot["poison"]:
        choices.update({s: "毒 " + s + " 号" for s in alive if s != seat})
    return {
        "title": f"今晚 {target} 号被刀" if pot["heal"] else "今晚是否用毒？",
        "choices": choices,
        **({"saveTarget": target} if "save" in choices else {}),
    }


def human(state, task, choice, text):
    seat, kind, extra = task
    if kind == "day_speech":
        return {"speech": text}
    if kind == "signup":
        return {"run": choice == "yes"}
    if kind == "day_vote":
        return {"target": choice, "reason": text}
    if kind == "night" and state["players"][seat]["role"] == "witch":
        if choice in ("save", "pass"):
            return {
                "action": choice,
                "target": extra["wolf_target"] if choice == "save" else "",
            }
        return {"action": "poison", "target": choice}
    return {"target": "" if choice == "pass" else choice, "note": text}


def bot(state, task, models):
    seat, kind, extra = task
    if kind == "night" and state["players"][seat]["role"] in ("wolf", "seer"):
        choices = prompt(state, task)["choices"]
        if len(choices) == 1:
            return {"target": next(iter(choices))}, None
    move, row = ai._call_model(
        extra.get("view", state), seat, models[seat], kind, models, extra=extra
    )
    return move, row


def resolve(state, answers):
    if state.get("lost"):
        former = state.pop("lost")
        e.transfer_badge(
            state,
            [{"type": "badge_lost", "seat": former}],
            former,
            answers["badge"]["target"],
        )
        return state
    phase = state["phase"]
    if phase in ("night", "dawn"):
        actions = _night(state, answers)[0] if phase == "night" else {}
        if "shot" in answers:
            hunter = _shot(state, answers)[0]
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
        nxt, events = e.step_day_speech(
            state, [dict(answers[speaker], seat=speaker, remaining=others)]
        )
    else:
        nxt, events = e.step_day_vote(state, answers, hunter_shot=answers.get("shot"))
    if not nxt["result"]:
        for event in events:
            if event["type"] == "badge_lost":
                nxt["lost"] = event["seat"]
    return nxt


def view(state, seat):
    me = state["players"][seat]
    over = bool(state["result"])
    players = {}
    for s, p in state["players"].items():
        visible = (
            over
            or s == seat
            or p.get("revealed")
            or not p["alive"]
            or me["role"] == p["role"] == "wolf"
        )
        players[s] = {"alive": p["alive"]}
        if visible:
            players[s].update(role=p["role"], role_name=p["role_name"], team=p["team"])
        if not p["alive"]:
            players[s].update(
                cause=p["death_cause"],
                death_cause=p["death_cause"],
                death_turn=p["death_turn"],
            )

    def visible_entry(row):
        if not row["secret"] or row["seat"] == seat:
            return True
        return (
            me["role"] == "wolf"
            and row["type"] == "wolf_chat"
            and (me["alive"] or row["turn"] <= me["death_turn"])
        )

    stage = state["phase"]
    label = e.PHASE_LABELS[stage]
    if state.get("lost"):
        label = "移交警徽"
    elif state.get("pk"):
        label = "平票辩护" if stage == "day_speech" else "平票复投"
    elif state.get("election"):
        label = "竞选发言" if stage == "day_speech" else "警长投票"
    return {
        "win_rule": e.win_rule(state),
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
        "speaker": ai.speech_order(state)[0]
        if stage == "day_speech" and not state.get("lost")
        else "",
        "log": [r for r in state["log"] if visible_entry(r)],
        "potions": state["witch_potions"] if me["role"] == "witch" else None,
    }
