"""Pure deterministic Werewolf / Mafia rules engine for Shadow Council."""

import copy
import random
from aiarena.cast import expressions
from games.mafia import exchange, identity

SEAT_IDS = tuple("ABCDEFGHIJKL")

ROLE_META = {
    "wolf": {"name": "狼人", "team": "wolf"},
    "seer": {"name": "预言家", "team": "good"},
    "witch": {"name": "女巫", "team": "good"},
    "hunter": {"name": "猎人", "team": "good"},
    "fool": {"name": "愚者", "team": "good"},
    "villager": {"name": "村民", "team": "good"},
}

ROLE_ROSTERS = {
    6: ["wolf", "wolf", "seer", "witch", "villager", "villager"],
    8: ["wolf", "wolf", "seer", "witch", "hunter", "villager", "villager", "villager"],
    12: ["wolf"] * 4 + ["seer", "witch", "hunter", "fool"] + ["villager"] * 4,
}
SPECIALS = ("seer", "witch", "hunter", "fool")


def public_lineup(roles):
    """Count the full deck in a fixed order, never expose the seat order."""
    roles = list(roles)
    return {
        "wolves": roles.count("wolf"),
        "villagers": roles.count("villager"),
        "specials": [r for r in SPECIALS if r in roles],
    }


def role_cards(size, lineup=None):
    if lineup is None:
        return list(ROLE_ROSTERS[size])
    if not isinstance(lineup, dict) or set(lineup) != {"wolves", "villagers", "specials"}:
        raise ValueError("阵容配置无效")
    wolves, villagers, specials = lineup["wolves"], lineup["villagers"], lineup["specials"]
    if type(wolves) is not int or not 1 <= wolves < size / 2:
        raise ValueError("至少需要 1 名狼人，且狼人须少于总人数的一半")
    if type(villagers) is not int or villagers < 1:
        raise ValueError("至少保留 1 名村民")
    if (not isinstance(specials, list) or len(specials) > len(SPECIALS)
            or any(r not in SPECIALS for r in specials) or len(set(specials)) != len(specials)):
        raise ValueError("神职无效或重复")
    if wolves + villagers + len(specials) != size:
        raise ValueError("阵容人数与房间人数不符")
    return ["wolf"] * wolves + [r for r in SPECIALS if r in specials] + ["villager"] * villagers

WIN_RULES = {
    "edge": "屠边",
    "city": "屠城",
    "parity": "人数判胜",
}
DEFAULT_RULE = "edge"

PHASE_LABELS = {
    "night": "黑夜行动",
    "signup": "上警报名",
    "dawn": "公布昨夜结果",
    "day_speech": "白天发言",
    "day_vote": "放逐投票",
    "farewell": "出局遗言",
    "direction": "警长决定发言顺序",
    "done": "已结束",
}


def win_rule(state):
    # Saved frames predate selectable rules. Never reinterpret a replay or resume.
    return state.get("win_rule", "parity")


def free_interruption(state):
    # Legacy games retain their saved speaking rules.
    return not state.get("dark") and state.get("free_interruption", True) is True


def default_seats(count=6):
    if count not in ROLE_ROSTERS:
        raise ValueError("狼人杀支持 6、8 或 12 人局")
    return list(SEAT_IDS[:count])


def new_state(seed, seats=None, max_days=8, win_rule=DEFAULT_RULE, *, lineup=None, free_interruption=False):
    seats = list(seats or default_seats(6))
    if type(free_interruption) is not bool:
        raise ValueError("自由插话开关无效")
    if not isinstance(win_rule, str) or win_rule not in WIN_RULES:
        raise ValueError("不支持的胜利条件")
    if len(seats) not in ROLE_ROSTERS or len(set(seats)) != len(seats):
        raise ValueError("请提供 6、8 或 12 个不同席位")
    rng = random.Random(int(seed))
    roles = role_cards(len(seats), lineup)
    if win_rule == "edge" and not any(r in SPECIALS for r in roles):
        win_rule = "parity"
    rng.shuffle(roles)
    players = {}
    for seat, role in zip(seats, roles):
        meta = ROLE_META[role]
        players[seat] = {
            "seat": seat,
            "role": role,
            "role_name": meta["name"],
            "team": meta["team"],
            "alive": True,
            "death_cause": "",
            "death_day": None,
            "death_turn": None,
        }
    return {
        "seed": int(seed),
        "turn": 0,
        "day": 1,
        "max_days": int(max_days),
        "win_rule": win_rule,
        "free_interruption": free_interruption,
        # Per-match flag: older saves never allowed self-rescue.
        "double_save": len(seats) == 6 and "witch" in roles,
        "sheriff": "",
        "win_reason": "",
        "phase": "night",
        "seats": seats,
        "players": players,
        "witch_potions": {"heal": "witch" in roles, "poison": "witch" in roles},
        "seer_checks": [],
        "wolf_history": [],
        "log": [
            {
                "turn": 0,
                "day": 1,
                "phase": "night",
                "type": "system",
                "seat": "",
                "target": "",
                "text": f"狼人杀开启（{len(seats)} 人 · {WIN_RULES[win_rule]}），第 1 夜降临，请闭眼。",
                "secret": False,
            }
        ],
        "last_night": {"killed": [], "saved": None, "poisoned": None},
        "last_votes": {},
        "pk": [],
        "last_speeches": [],
        "winner": "",
        "winner_team": "",
        "result": "",
    }


def standard(seed, seats, *, lineup=None):
    """All new tables use the same rules. Old saves have no revision tag."""
    state = new_state(seed, seats, lineup=lineup)
    if state["win_rule"] != DEFAULT_RULE:
        raise ValueError("标准暗牌屠边局至少需要 1 名神职")
    state.update(dark=True, max_days=0, rules_version=2, dialogue_version=12, pack_vote=True)
    state["log"][0]["text"] = state["log"][0]["text"].replace("狼人杀开启", "标准暗牌狼人杀开启")
    return state


def public_role(state, seat):
    p = state["players"][seat]
    return bool(state["result"] or p.get("revealed") or (not state.get("dark") and not p["alive"]))


def can_read(state, seat, row):
    if not row.get("secret") or row.get("seat") == seat:
        return True
    me = state["players"][seat]
    return (me["role"] == "wolf" and row["type"] in ("wolf_chat", "whisper")
            and (me["alive"] or (row.get("day", 0), row["turn"]) <=
                 (me.get("death_day") or 0, me.get("death_turn") or 0)))


def agent_view(state, seat, *, phase=None):
    """Allow-list the information available to both local and remote players."""
    me = state["players"][seat]
    role = me["role"]
    view = {key: state[key] for key in (
        "seats", "day", "phase", "turn", "pk", "sheriff", "election", "win_rule", "double_save",
        "dark", "rules_version", "dialogue_version", "dialogue_off", "pack_vote", "last_votes", "last_speeches", "_cast") if key in state}
    view.update(result="", lineup=public_lineup(p["role"] for p in state["players"].values()),
                pending_dawn=bool(state.get("pending_dawn")),
                last_night={"killed": state["last_night"]["killed"]},
                witch_saved=state.get("witch_saved") if role == "witch" else None,
                seed=0, log=[r for r in state["log"] if can_read(state, seat, r)],
                seer_checks=state["seer_checks"] if role == "seer" else [],
                wolf_history=[w for w in state["wolf_history"] if role == "wolf"
                              and (me["alive"] or w["day"] <= (me.get("death_day") or 0))],
                witch_potions=state["witch_potions"] if role == "witch" else {},
                players={})
    for s, p in state["players"].items():
        known = s == seat or public_role(state, s) or role == p["role"] == "wolf"
        view["players"][s] = dict(alive=p["alive"], revealed=p.get("revealed", False),
                                  role=p["role"] if known else "unknown",
                                  team=p["team"] if known or role == "wolf" else "unknown")
        if known:
            view["players"][s]["role_name"] = p["role_name"]
        if s == seat:
            view["players"][s].update(death_turn=p.get("death_turn"), death_day=p.get("death_day"))
            if role == "hunter" and phase == "hunter_shot":
                view["players"][s]["death_cause"] = p.get("death_cause")
    if brain := state.get("_agency"):
        view["_agency"] = {
            "minds": {seat: brain["minds"].get(seat, {})},
            "history": {seat: brain["history"].get(seat, [])},
            "humans": brain.get("humans", []),
        }
    return view


def wolf_targets(state):
    return alive_seats(state) if state.get("dark") else alive_seats(state, team="good")


def start_night(state):
    state["day"] += 1
    state["phase"] = "night"
    _append_log(state, "system", f"第 {state['day']} 夜降临，请闭眼。")


def open_floor(state):
    if state.pop("skip_discussion", False):
        start_night(state)
    elif state.get("dark") and state["sheriff"]:
        state["phase"] = "direction"
    else:
        state["phase"] = "day_speech"


def begin_words(state, seats, after="floor"):
    state.update(phase="farewell", last_words=list(dict.fromkeys(seats)), after_words=after)


def modern(state):
    return state.get("rules_version", 1) >= 2


def step_words(state, text):
    speaker = state["last_words"].pop(0)
    state["turn"] += 1
    if text:
        _append_log(state, "farewell", text, seat=speaker)
    else:
        _append_log(state, "pass", "放弃遗言", seat=speaker)
    if not state["last_words"]:
        del state["last_words"]
        after = state.pop("after_words", None)
        if after == "dawn":
            state["phase"] = "dawn"
        elif after == "night" or (not after and state["players"][speaker]["death_cause"] == "放逐"):
            start_night(state)
        else:
            open_floor(state)


def can_withdraw(state, seat):
    return (modern(state) and state["phase"] == "day_speech" and not state.get("pk")
            and seat in (state.get("election") or ()) and not state.get("lost"))


def withdraw(state, seats, events, *, after_speech=False):
    """Retiring does not turn a candidate into a first-round voter."""
    retired = [s for s in state["seats"] if s in seats and can_withdraw(state, s)]
    if not retired:
        return
    if not after_speech:
        state["turn"] += 1
    for s in retired:
        state["election"].remove(s)
        _append_log(state, "withdraw", f"{s} 号退出竞选。", seat=s)
    brain = state.get("_agency", {})
    floor = brain.get("floor")
    if floor:
        floor["base"] = [s for s in floor["base"] if s not in retired]
    if len(state["election"]) <= 1:
        for key in ("floor", "hear", "due", "caught", "retry"):
            brain.pop(key, None)
        _award_badge(state, events, next(iter(state["election"]), ""), "全员退水")
    elif floor and not floor["base"] and not brain.get("hear"):
        brain.pop("floor")
        state["phase"] = "day_vote"


def can_explode(state, seat):
    return (state.get("dark") and state["phase"] == "day_speech" and not state.get("lost")
            and seat in alive_seats(state, role="wolf"))


def explode(state, seat, events):
    if not can_explode(state, seat):
        raise ValueError("当前不能自爆")
    if not modern(state) or not state.get("_agency", {}).get("hear"):
        state["turn"] += 1
    _kill_player(state, seat, "自爆")
    state["players"][seat]["revealed"] = True
    state.update(pk=[], last_speeches=[], last_votes={})
    state.pop("remaining_speakers", None)
    for k in ("floor", "hear", "due", "caught", "retry"):
        state.get("_agency", {}).pop(k, None)
    _append_log(state, "death", f"{seat} 号狼人自爆，结束发言。", target=seat)
    events.append({"type": "death", "seat": seat, "cause": "自爆"})
    state.pop("registered", None)
    if state.pop("election", None):
        # Resolve the already sealed first night before deciding the winner.
        dawn = state["pending_dawn"]
        already_dead = seat == dawn["poisoned"] or (seat == dawn["wolf_target"] and seat != dawn["saved"])
        state.update(phase="dawn", skip_discussion=not (modern(state) and already_dead))
        _append_log(state, "system", "警选中止，本局无警长。")
        if modern(state):
            begin_words(state, [seat], "dawn")
    elif not _finish(state, events):
        if modern(state):
            begin_words(state, [seat], "night")
        else:
            start_night(state)


def alive_seats(state, team=None, role=None):
    return [
        s
        for s in state["seats"]
        if state["players"][s]["alive"]
        and (team is None or state["players"][s]["team"] == team)
        and (role is None or state["players"][s]["role"] == role)
    ]


def _append_log(state, entry_type, text, seat="", target="", secret=False):
    state["log"].append(
        {
            "turn": state["turn"],
            "day": state["day"],
            "phase": state["phase"],
            "type": entry_type,
            "seat": seat,
            "target": target,
            "text": text,
            "secret": bool(secret),
        }
    )
    if entry_type in ("speech", "whisper", "farewell", "vote", "election_vote", "wolf_chat", "hunter"):
        identity.annotate(state, state["log"][-1])


def _kill_player(state, seat, cause):
    p = state["players"].get(seat)
    if not p or not p["alive"]:
        return False
    p["alive"] = False
    p["death_cause"] = cause
    p["death_day"] = state["day"]
    p["death_turn"] = state["turn"]
    return True


def check_winner(state):
    wolves = alive_seats(state, team="wolf")
    goods = alive_seats(state, team="good")
    villagers = alive_seats(state, role="villager")
    rule = win_rule(state)
    # Resolve the entire chain first. A wolf win always requires a surviving wolf.
    if not wolves:
        team, reason = "good", "全狼出局"
    elif rule == "edge" and not goods:
        team, reason = "wolf", "神民全灭"
    elif rule == "edge" and len(goods) == len(villagers):
        team, reason = "wolf", "屠神"
    elif rule == "edge" and not villagers:
        team, reason = "wolf", "屠民"
    elif rule == "city" and not goods:
        team, reason = "wolf", "屠城"
    elif rule == "parity" and len(wolves) >= len(goods):
        team, reason = "wolf", "人数达标"
    elif not state.get("dark") and (state["day"] > state["max_days"] or (
        state["day"] == state["max_days"] and state["phase"] == "day_vote"
    )):
        team, reason = "draw", "达到天数上限"
    else:
        return False
    state["winner_team"] = team
    state["winner"] = ",".join(s for s in state["seats"] if state["players"][s]["team"] == team)
    state["result"] = {"good": "好人阵营胜", "wolf": "狼人阵营胜", "draw": "平局"}[team]
    state["win_reason"] = reason
    state["finish_phase"] = state["phase"]
    state["phase"] = "done"
    return True


def _finish(state, events):
    sheriff = state.get("sheriff")
    if sheriff and not state["players"][sheriff]["alive"]:
        state["sheriff"] = ""
        events.append({"type": "badge_lost", "seat": sheriff})
    if not check_winner(state):
        return False
    _append_log(state, "system", f"对局结束：{state['result']} · {state['win_reason']}。")
    events.append({"type": "winner", "team": state["winner_team"],
                   "result": state["result"], "reason": state["win_reason"]})
    return True


def choose_wolf_target(state, actions):
    wolves = alive_seats(state, team="wolf")
    if not wolves or not alive_seats(state, team="good"):
        return None
    good_alive = wolf_targets(state)
    if state.get("pack_vote"):
        tally = {}
        for w in wolves:
            target = ((actions or {}).get(w) or {}).get("target")
            if target in good_alive or target == "pass":
                tally[target] = tally.get(target, 0) + 1
        if not tally:
            return None
        leaders = sorted(s for s in tally if tally[s] == max(tally.values()))
        choice = random.Random(f"pack:{state['seed']}:{state['day']}").choice(leaders)
        return None if choice == "pass" else choice
    tally = {}
    for w in wolves:
        act = (actions or {}).get(w) or {}
        t = act.get("target")
        if state.get("dark") and t == "pass" and (act.get("final") or len(wolves) == 1):
            return None
        if t in good_alive:
            if act.get("final"):
                return t
            tally[t] = tally.get(t, 0) + 1
    if not tally:
        if state.get("_agency") or any(((actions or {}).get(w) or {}).get("_missed") for w in wolves):
            return None
        return good_alive[0]
    best = max(tally.values())
    for s in good_alive:
        if tally.get(s) == best:
            return s
    return good_alive[0]


def seer_targets(state, seat):
    seen = {c["target"] for c in state["seer_checks"]} if "win_rule" in state else set()
    return [s for s in alive_seats(state) if s != seat and s not in seen]


def can_heal(state, witch, victim):
    pot = state["witch_potions"]
    if not pot["heal"] or not victim or victim not in alive_seats(state):
        return False
    if victim != witch:
        return True
    return bool(state.get("double_save") and len(state["seats"]) == 6
                and state["day"] == 1 and pot["poison"])


def witch_sight(state, witch, victim):
    """Knowing the sealed knife is independent of being able to use a potion."""
    if not state.get("dark") or not state["witch_potions"]["heal"] or witch not in alive_seats(state, role="witch"):
        return None
    text = f"今晚 {victim} 号被刀" if victim else "今晚没有刀口"
    if victim == witch and not can_heal(state, witch, victim):
        text += "，你不能自救"
    return dict(turn=state["turn"], day=state["day"], phase="night", type="witch_sight",
                seat=witch, target=victim or "", text=text, secret=True)


def prepare_night(state, actions):
    """Resolve sealed choices on a copy, stopping at the announcement, before any shot."""
    nxt = copy.deepcopy(state)
    events = []
    if nxt["phase"] == "dawn":
        nxt["turn"] += 1
        _announce_night(nxt, events, **nxt.pop("pending_dawn"))
        return nxt, events
    if nxt["phase"] != "night":
        raise ValueError("当前不是黑夜阶段")
    actions = actions or {}
    nxt["turn"] += 1

    wolves = alive_seats(nxt, team="wolf")
    good_alive = wolf_targets(nxt)
    for w in sorted(wolves, key=lambda s: bool((actions.get(s) or {}).get("final"))):
        act = actions.get(w) or {}
        if state.get("_agency") and not act:
            # Only the captain submits a target after free-form pack discussion.
            continue
        target = act.get("target")
        note = str(act.get("note") or "").strip()[:60]
        if nxt.get("dark") and target == "pass":
            nxt["wolf_history"].append({"day": nxt["day"], "seat": w, "target": "", "note": note})
            events.append({"type": "wolf_chat", "seat": w, "target": "", "note": note})
            _append_log(nxt, "wolf_chat", "选择空刀" + (f"：{note}" if note else ""), seat=w, secret=True)
            continue
        if target not in good_alive:
            if state.get("_agency") or act.get("_missed"):
                continue
            target = good_alive[0] if good_alive else ""
        if target:
            record = {"day": nxt["day"], "seat": w, "target": target, "note": note}
            plan = exchange.valid_plan(nxt, act.get("plan")) if act.get("final") and len(wolves) > 1 else ""
            if plan:
                record["plan"] = plan
                note += f" · {plan[0]}号{exchange.TACTICS[plan[1]]}"
            nxt["wolf_history"].append(record)
            msg = ("决定刀" if act.get("final") or len(wolves) == 1 else "提议刀") + f" {target} 号" + (f"：{note}" if note else "")
            _append_log(nxt, "wolf_chat", msg, seat=w, target=target, secret=True)
            events.append({"type": "wolf_chat", "seat": w, "target": target, "note": note})

    wolf_target = choose_wolf_target(nxt, actions)

    if nxt.get("pack_vote") and len(wolves) > 1:
        events.append({"type": "wolf_result", "target": wolf_target or ""})
        _append_log(nxt, "wolf_chat", f"决定刀 {wolf_target} 号" if wolf_target else "狼队决定空刀",
                    target=wolf_target or "", secret=True)

    # Seer check
    seers = alive_seats(nxt, role="seer")
    for seer in seers:
        act = actions.get(seer) or {}
        candidates = seer_targets(nxt, seer)
        checked = {c["target"] for c in nxt["seer_checks"]}
        target = act.get("target")
        if target not in candidates:
            if state.get("_agency") or act.get("_missed"):
                continue
            unchecked = [s for s in candidates if s not in checked]
            target = unchecked[0] if unchecked else (candidates[0] if candidates else "")
        note = str(act.get("note") or "").strip()[:60]
        if target:
            team = nxt["players"][target]["team"]
            team_cn = "狼人" if team == "wolf" else "好人"
            nxt["seer_checks"].append({"day": nxt["day"], "target": target, "team": team})
            msg = f"查验 {target} 号 → {team_cn}" + (f"（{note}）" if note else "")
            _append_log(nxt, "seer", msg, seat=seer, target=target, secret=True)
            events.append({"type": "seer", "seat": seer, "target": target, "team": team})

    # Witch potion
    saved = None
    poisoned = None
    witches = alive_seats(nxt, role="witch")
    for witch in witches:
        if sight := witch_sight(nxt, witch, wolf_target):
            nxt["log"].append(sight)
        act = actions.get(witch) or {}
        if state.get("_agency") and not act:
            continue
        wact = str(act.get("action") or "pass").lower()
        target = act.get("target")
        note = str(act.get("note") or "").strip()[:60]
        if wact == "save" and can_heal(nxt, witch, wolf_target):
            nxt["witch_potions"]["heal"] = False
            saved = wolf_target
            if saved == witch:
                nxt["witch_potions"]["poison"] = False
                msg = "首夜自救，耗尽解药和毒药"
            else:
                msg = f"使用解药救活 {wolf_target} 号"
            msg += f"（{note}）" if note else ""
            nxt["witch_saved"] = saved
            _append_log(nxt, "witch", msg, seat=witch, target=wolf_target, secret=True)
            events.append({"type": "witch_save", "seat": witch, "target": wolf_target,
                           "self_save": saved == witch})
        elif (
            wact == "poison"
            and nxt["witch_potions"]["poison"]
            and target in alive_seats(nxt)
            and target != witch
        ):
            nxt["witch_potions"]["poison"] = False
            poisoned = target
            msg = f"使用毒药毒杀 {target} 号" + (f"（{note}）" if note else "")
            _append_log(nxt, "witch", msg, seat=witch, target=target, secret=True)
            events.append({"type": "witch_poison", "seat": witch, "target": target})
        else:
            msg = "未使用药水" + (f"（{note}）" if note else "")
            _append_log(nxt, "witch", msg, seat=witch, target="", secret=True)

    # All twelve seats may run, speak and vote before the first casualties
    # are announced. Only the engine sees the pending outcome during polling.
    if len(nxt["seats"]) == 12 and nxt["day"] == 1:
        nxt["pending_dawn"] = {"wolf_target": wolf_target, "saved": saved, "poisoned": poisoned}
        nxt["phase"] = "signup"
        _append_log(nxt, "system", "天亮了，开始竞选警长。竞选结束后公布昨夜结果。")
        return nxt, events
    _announce_night(nxt, events, wolf_target, saved, poisoned)
    return nxt, events


def step_night(state, actions):
    if state["phase"] != "night":
        raise ValueError("当前不是黑夜阶段")
    nxt, events = prepare_night(state, actions)
    if nxt.get("pending_dawn"):
        return nxt, events
    return _resolve_night(nxt, events, actions or {})


def step_dawn(state, actions):
    if state["phase"] != "dawn":
        raise ValueError("尚未完成警长竞选")
    nxt, events = prepare_night(state, {})
    return _resolve_night(nxt, events, actions or {})


def _announce_night(nxt, events, wolf_target, saved, poisoned):
    # A poisoned hunter cannot fire, even if also attacked. Keep the
    # sealed casualties separate from those still alive after the election.
    casualties = {}
    if wolf_target and wolf_target != saved:
        casualties[wolf_target] = "狼刀"
    if poisoned:
        casualties[poisoned] = "毒杀"
    killed = []
    for seat, cause in casualties.items():
        if _kill_player(nxt, seat, cause):
            killed.append(seat)
            events.append({"type": "death", "seat": seat, "cause": cause})

    if nxt.get("dark"):
        random.Random(f"dawn:{nxt['seed']}:{nxt['day']}").shuffle(killed)
        nxt["start_at"] = killed[0] if len(killed) == 1 else ""
    nxt["last_night"] = {"killed": killed, "saved": saved, "poisoned": poisoned}
    nxt["last_votes"] = {}
    nxt["last_speeches"] = []

    if not killed and casualties:
        # A campaign explosion already removed the casualty. Never name
        # them a second time or turn an actual death into a peaceful night.
        _append_log(nxt, "system", f"第 {nxt['day']} 天黎明：昨夜没有其他玩家出局。")
        nxt["log"][-1]["dawn"] = "no_others"
    elif not killed:
        _append_log(nxt, "system", f"第 {nxt['day']} 天黎明：昨晚是平安夜，无人出局。")
        nxt["log"][-1]["dawn"] = "peaceful"
    else:
        names = "、".join(f"{s} 号" for s in killed)
        _append_log(nxt, "death", f"第 {nxt['day']} 天黎明：昨晚 {names} 倒下了。", target=",".join(killed))


def _resolve_night(nxt, events, actions):
    killed = nxt["last_night"]["killed"]
    for dead_s in killed:
        p = nxt["players"][dead_s]
        if p["role"] == "hunter" and p["death_cause"] != "毒杀":
            h_target = (actions.get(dead_s) or {}).get("hunter_target")
            h_note = str((actions.get(dead_s) or {}).get("hunter_note") or "").strip()[:60]
            if h_target in alive_seats(nxt) and h_target != dead_s:
                _kill_player(nxt, h_target, "猎人带走")
                if nxt.get("dark"):
                    p["revealed"] = True
                msg = f"猎人 {dead_s} 号倒下前开枪带走了 {h_target} 号" + (f"：{h_note}" if h_note else "！")
                _append_log(nxt, "hunter", msg, seat=dead_s, target=h_target, secret=False)
                events.append({"type": "hunter", "seat": dead_s, "target": h_target})

    if not _finish(nxt, events):
        if nxt.get("dark") and nxt["day"] == 1 and killed:
            shots = [ev["target"] for ev in events if ev["type"] == "hunter"]
            begin_words(nxt, killed + (shots if modern(nxt) else []))
        else:
            open_floor(nxt)
    return nxt, events


def _award_badge(nxt, events, seat, reason=""):
    nxt["sheriff"] = seat
    message = f"{seat} 号当选警长，放逐票计 1.5 票。" if seat else reason + "，本局无警长。"
    _append_log(nxt, "sheriff", message, target=seat)
    events.append({"type": "sheriff", "target": seat})
    nxt.pop("election", None)
    nxt.pop("registered", None)
    nxt.update(phase="dawn", pk=[])


def step_signup(state, choices):
    if state["phase"] != "signup":
        raise ValueError("当前不是上警阶段")
    nxt = copy.deepcopy(state)
    nxt["turn"] += 1
    seats = alive_seats(nxt)
    candidates = [s for s in seats if choices.get(s, {}).get("run") is True]
    events = [{"type": "signup", "seats": candidates}]
    if candidates:
        _append_log(nxt, "signup", "上警 · " + "、".join(f"{s} 号" for s in candidates))
    if len(candidates) == 1:
        _award_badge(nxt, events, candidates[0])
    elif not candidates or len(candidates) == len(seats):
        _award_badge(nxt, events, "", "全员上警" if candidates else "无人上警")
    else:
        nxt.update(election=candidates, phase="day_speech")
        if modern(nxt):
            nxt["registered"] = candidates[:]
    return nxt, events


def transfer_badge(state, events, former, target):
    # Complete the same turn, after the last hunter shot. The successor
    # cannot be an eliminated player or a publicly revealed fool.
    if not any(e["type"] == "badge_lost" and e["seat"] == former for e in events) or state["result"]:
        return
    target = target if target in eligible_seats(state) else ""
    state["sheriff"] = target
    msg = f"把警徽交给 {target} 号" if target else "撕毁警徽"
    _append_log(state, "badge", f"{former} 号{msg}。", seat=former, target=target)
    state["log"][-1]["day"] = state["players"][former]["death_day"]
    events.append({"type": "badge", "seat": former, "target": target})


def eligible_seats(state):
    return [s for s in alive_seats(state) if not state["players"][s].get("revealed")]


def voters(state):
    excluded = state.get("election") or state.get("pk") or []
    if modern(state):
        if state.get("pk"):
            excluded = state["pk"]
        elif state.get("election"):
            excluded = state.get("registered", excluded)
    return [s for s in eligible_seats(state) if s not in excluded]


def vote_targets(state, seat):
    pool = state.get("pk") or state.get("election") or eligible_seats(state)
    return [s for s in pool if s != seat]


def step_day_speech(state, speeches, *, allow_reply=False):
    nxt = copy.deepcopy(state)
    events = []
    if nxt["phase"] != "day_speech":
        raise ValueError("当前不是白天发言阶段")
    if speeches is None:  # Still awaiting the first speaker. [] closes an empty floor.
        return nxt, events
    nxt["turn"] += 1
    cleaned = []
    speakers = set(nxt.get("remaining_speakers") or nxt.get("pk") or nxt.get("election") or alive_seats(nxt))
    for item in speeches or []:
        seat = item.get("seat")
        if seat not in speakers or not nxt["players"][seat]["alive"]:
            continue
        speakers.remove(seat)
        if item.get("_missed") or item.get("pass"):
            _append_log(nxt, "pass", "未收到发言，本轮跳过" if item.get("_missed") else "放弃发言", seat=seat)
            continue
        text = str(item.get("speech") or "").strip()[:260]
        if not text:
            text = "我先过，听后面的。"
        suspect = str(item.get("suspect") or "").strip().upper()
        if suspect not in nxt["players"] or suspect == seat or not nxt["players"][suspect]["alive"]:
            suspect = ""
        tags = {**exchange.speech_tags(nxt, seat), **expressions.public(item)}
        row = {"seat": seat, "text": text, "suspect": suspect, **tags}
        cleaned.append(row)
        _append_log(nxt, "speech", text, seat=seat, target=suspect, secret=False)
        nxt["log"][-1].update(tags)
        if nxt.get("election"):
            nxt["log"][-1]["campaign"] = True
        if nxt.get("pk"):
            nxt["log"][-1]["defense"] = True
        events.append({"type": "speech", **row})
    nxt["last_speeches"] = cleaned
    nxt["last_votes"] = {}
    nxt["remaining_speakers"] = speeches[-1].get("remaining", []) if speeches else []
    if nxt.pop("duel", None):
        nxt["remaining_speakers"] = []
    elif allow_reply and cleaned and not speakers and not nxt["remaining_speakers"]:
        duel = exchange.challenge(nxt)
        if duel:
            nxt["duel"] = duel
            nxt["remaining_speakers"] = [duel["seat"]]
    nxt["phase"] = "day_speech" if nxt["remaining_speakers"] else "day_vote"
    return nxt, events


def tally_votes(state, votes):
    counts = {}
    cleaned = {}
    for s in voters(state):
        item = (votes or {}).get(s) or {}
        target = str(item.get("target") or "abstain").strip()
        if target != "abstain" and target not in vote_targets(state, s):
            target = "abstain"
        cleaned[s] = target
        if target != "abstain":
            counts[target] = counts.get(target, 0) + (1.5 if s == state.get("sheriff") else 1)
    if not counts:
        return None, counts, cleaned
    top = max(counts.values())
    leaders = [s for s, c in counts.items() if c == top]
    return (leaders[0] if len(leaders) == 1 else None), counts, cleaned


def step_day_vote(state, votes, hunter_shot=None):
    nxt = copy.deepcopy(state)
    events = []
    if nxt["phase"] != "day_vote":
        raise ValueError("当前不是放逐投票阶段")
    nxt["turn"] += 1
    exiled, counts, cleaned = tally_votes(nxt, votes)
    nxt["last_votes"] = cleaned
    election = bool(nxt.get("election"))
    kind = "election_vote" if election else "vote"

    closing = (votes or {}).get(exiled) or {}
    farewell = str(closing.get("farewell") or ("" if state.get("_agency") else closing.get("reason")) or "").strip()[:60]
    for s, target in cleaned.items():
        reason = str(((votes or {}).get(s) or {}).get("reason") or "").strip()[:80]
        if nxt.get("dark"):
            reason = ""
        if not state.get("_agency") and not election and s == exiled and not closing.get("farewell"):
            reason = ""
        if ((votes or {}).get(s) or {}).get("_missed"):
            msg = "未收到选票，按弃票处理"
        elif target == "abstain":
            msg = "选择弃票" + (f"（{reason}）" if reason else "")
        else:
            msg = f"投给 {target} 号" + (f"（{reason}）" if reason else "")
        _append_log(nxt, kind, msg, seat=s, target="" if target == "abstain" else target)
        if s == nxt.get("sheriff") and target != "abstain":
            nxt["log"][-1].update(weight=1.5, text=msg + " · 1.5 票")
        events.append({"type": kind, "seat": s, "target": target})

    # One tie-break only. Candidates defend themselves, the remaining seats vote.
    if not exiled and counts and not nxt.get("pk"):
        leaders = [s for s, count in counts.items() if count == max(counts.values())]
        if election or len(leaders) < len(cleaned):
            nxt.update(pk=leaders, phase="day_speech", last_speeches=[])
            _append_log(nxt, "system", f"平票加赛 · {'、'.join(leaders)} 号依次辩护，其余玩家复投。")
            events.append({"type": "pk", "seats": leaders})
            return nxt, events
    if election:
        _award_badge(nxt, events, exiled or "", "再次平票" if counts else "无人投出有效票")
        return nxt, events
    nxt["pk"] = []
    if exiled and nxt["players"][exiled]["role"] == "fool":
        nxt["players"][exiled]["revealed"] = True
        _append_log(nxt, "fool", f"{exiled} 号愚者翻牌，免于放逐，保留发言权，失去投票权。", seat=exiled)
        events.append({"type": "fool", "seat": exiled})
        if nxt.get("sheriff") == exiled:
            nxt["sheriff"] = ""
            _append_log(nxt, "badge", "愚者翻牌，警徽作废。", seat=exiled)
    elif exiled:
        _kill_player(nxt, exiled, "放逐")
        _append_log(
            nxt,
            "death",
            f"投票结果：{exiled} 号以 {counts[exiled]} 票被放逐出局。",
            target=exiled,
            secret=False,
        )
        events.append({"type": "death", "seat": exiled, "cause": "放逐"})
        if farewell and not nxt.get("dark"):
            _append_log(nxt, "farewell", farewell, seat=exiled)
            events.append({"type": "farewell", "seat": exiled, "text": farewell})
        if nxt["players"][exiled]["role"] == "hunter" and hunter_shot:
            h_target = hunter_shot.get("target") if isinstance(hunter_shot, dict) else hunter_shot
            h_note = str((hunter_shot or {}).get("note") or "").strip()[:60] if isinstance(hunter_shot, dict) else ""
            if h_target in alive_seats(nxt) and h_target != exiled:
                _kill_player(nxt, h_target, "猎人带走")
                if nxt.get("dark"):
                    nxt["players"][exiled]["revealed"] = True
                msg = f"猎人 {exiled} 号出局前开枪带走了 {h_target} 号" + (f"：{h_note}" if h_note else "！")
                _append_log(nxt, "hunter", msg, seat=exiled, target=h_target, secret=False)
                events.append({"type": "hunter", "seat": exiled, "target": h_target})
    else:
        _append_log(nxt, "system", "投票结果：平票或无人有效投票，今日无人出局。")

    if not _finish(nxt, events):
        if nxt.get("dark") and exiled and not nxt["players"][exiled]["alive"]:
            shots = [ev["target"] for ev in events if ev["type"] == "hunter"]
            begin_words(nxt, [exiled] + (shots if modern(nxt) else []), "night")
        else:
            start_night(nxt)
    return nxt, events


def summary(state):
    winner_team = state.get("winner_team") or ""
    out = {}
    for s in state["seats"]:
        p = state["players"][s]
        out[s] = {
            "role": p["role"],
            "role_name": p["role_name"],
            "team": p["team"],
            "alive": p["alive"],
            "ko_turn": p["death_turn"],
            "death_cause": p["death_cause"],
            "score": 1 if (winner_team in ("good", "wolf") and p["team"] == winner_team) else 0,
        }
    return out
