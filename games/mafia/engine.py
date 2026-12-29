"""Pure deterministic Werewolf / Mafia rules engine for Shadow Council."""

import copy
import random

from games.mafia import identity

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

WIN_RULES = {"edge": "屠边"}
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
    # Older replay frames predate selectable rules.
    return state.get("win_rule", "parity")


def free_interruption(state):
    # Read-only replay metadata.
    return not state.get("dark") and state.get("free_interruption", True) is True


def default_seats(count=6):
    if count not in ROLE_ROSTERS:
        raise ValueError("狼人杀支持 6、8 或 12 人局")
    return list(SEAT_IDS[:count])


def require_dark(state):
    if not state.get("dark"):
        raise ValueError("旧版狼人杀对局仅供回看，请新开标准暗牌局")


def standard(seed, seats=None, *, lineup=None):
    seats = list(default_seats() if seats is None else seats)
    if len(seats) not in ROLE_ROSTERS or len(set(seats)) != len(seats):
        raise ValueError("请提供 6、8 或 12 个不同席位")
    rng = random.Random(int(seed))
    roles = role_cards(len(seats), lineup)
    if not any(r in SPECIALS for r in roles):
        raise ValueError("标准暗牌屠边局至少需要 1 名神职")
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
        "dark": True,
        "autonomous": True,
        "_agency": {"memos": {}, "history": {}},
        "rules_version": 2,
        "pack_vote": True,
        "max_days": 0,
        "win_rule": DEFAULT_RULE,
        "free_interruption": False,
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
                "text": f"标准暗牌狼人杀开启（{len(seats)} 人 · 屠边），第 1 夜降临，请闭眼。",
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
    """Allow-list the information available to a single player."""
    me = state["players"][seat]
    role = me["role"]
    view = {key: state[key] for key in (
        "seats", "day", "phase", "turn", "pk", "sheriff", "election", "win_rule", "double_save",
        "dark", "registered", "lost", "_cast") if key in state}
    if state["phase"] == "day_speech" and not state.get("lost"):
        view["order"] = speech_order(state)
        view["speaker"] = next(iter(view["order"]), "")
    elif state["phase"] == "farewell":
        view["speaker"] = next(iter(state.get("last_words", [])), "")
    view.update(result="", lineup=public_lineup(p["role"] for p in state["players"].values()),
                pending_dawn=bool(state.get("pending_dawn")),
                last_night={"killed": state["last_night"]["killed"]},
                witch_saved=state.get("witch_saved") if role == "witch" else None,
                log=[r for r in state["log"] if can_read(state, seat, r)],
                seer_checks=state["seer_checks"] if role == "seer" else [],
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
    brain = state.get("_agency", {})
    view["memo"] = brain.get("memos", {}).get(seat, "")
    if phase == "debrief" and state.get("result"):
        view.update(result=state["result"], win_reason=state["win_reason"],
                    notes=brain.get("history", {}).get(seat, []))
    return view


def wolf_order(state):
    wolves = alive_seats(state, team="wolf")
    if len(wolves) > 2:
        offset = (state["day"] - 1) % len(wolves)
        wolves = wolves[offset:] + wolves[:offset]
    elif state["day"] % 2 == 0:
        wolves.reverse()
    return wolves
def wolf_targets(state):
    return alive_seats(state)


def start_night(state):
    state["day"] += 1
    state["phase"] = "night"
    _append_log(state, "system", f"第 {state['day']} 夜降临，请闭眼。")


def open_floor(state):
    if state.pop("skip_discussion", False):
        start_night(state)
    elif state["sheriff"]:
        state["phase"] = "direction"
    else:
        state["phase"] = "day_speech"


def begin_words(state, seats, after="floor"):
    state.update(phase="farewell", last_words=list(dict.fromkeys(seats)), after_words=after)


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
        elif after == "night":
            start_night(state)
        else:
            open_floor(state)


def speech_order(state):
    alive = alive_seats(state)
    if not alive:
        return []
    if floor := state.get("_agency", {}).get("floor"):
        return list(floor["base"])
    if state.get("remaining_speakers"):
        return list(state["remaining_speakers"])
    if special := state.get("pk") or state.get("election"):
        rng = random.Random(f"campaign:{state['seed']}:{state['day']}:{bool(state.get('pk'))}")
        participants = special if state.get("pk") else state.get("registered", special)
        order = [s for s in state["seats"] if s in participants]
        if rng.randrange(2):
            order.reverse()
        offset = rng.randrange(len(order))
        return [s for s in order[offset:] + order[:offset] if s in special]
    seats = state["seats"]
    rng = random.Random(f"floor:{state['seed']}:{state['day']}")
    anchor = state.get("sheriff") or state.get("start_at") or rng.choice(alive)
    direction = state.get("direction") if state.get("sheriff") else rng.choice(("cw", "ccw"))
    step = -1 if direction == "ccw" else 1
    order = [seats[(seats.index(anchor) + i * step) % len(seats)] for i in range(1, len(seats) + 1)]
    return [s for s in order if s in alive]


def has_floor(state, seat):
    if state["phase"] != "day_speech" or state.get("lost"):
        return False
    if "speaker" in state:
        return state["speaker"] == seat
    return next(iter(speech_order(state)), None) == seat


def can_withdraw(state, seat):
    return has_floor(state, seat) and not state.get("pk") and seat in (state.get("election") or ())


def withdraw(state, seat, events):
    """Retiring does not turn a candidate into a first-round voter."""
    if not can_withdraw(state, seat):
        raise ValueError("当前不能退水")
    state["turn"] += 1
    state["last_speeches"] = []
    remaining = speech_order(state)[1:]
    state["election"].remove(seat)
    _append_log(state, "withdraw", f"{seat} 号退出竞选。", seat=seat)
    brain = state["_agency"]
    brain.pop("floor", None)
    state.pop("remaining_speakers", None)
    if len(state["election"]) <= 1:
        _award_badge(state, events, next(iter(state["election"]), ""), "全员退水")
    elif remaining:
        brain["floor"] = {"base": remaining}
    else:
        state["phase"] = "day_vote"


def can_explode(state, seat):
    return (state.get("dark") and has_floor(state, seat)
            and seat in alive_seats(state, role="wolf"))


def explode(state, seat, events):
    if not can_explode(state, seat):
        raise ValueError("当前不能自爆")
    state["turn"] += 1
    _kill_player(state, seat, "自爆")
    state["players"][seat]["revealed"] = True
    state.update(pk=[], last_speeches=[], last_votes={})
    state.pop("remaining_speakers", None)
    for k in ("floor", "retry"):
        state.get("_agency", {}).pop(k, None)
    _append_log(state, "death", f"{seat} 号狼人自爆，结束发言。", target=seat)
    events.append({"type": "death", "seat": seat, "cause": "自爆"})
    state.pop("registered", None)
    if state.pop("election", None):
        # Resolve the already sealed first night before deciding the winner.
        dawn = state["pending_dawn"]
        already_dead = seat == dawn["poisoned"] or (seat == dawn["wolf_target"] and seat != dawn["saved"])
        state.update(phase="dawn", skip_discussion=not already_dead)
        _append_log(state, "system", "警选中止，本局无警长。")
        begin_words(state, [seat], "dawn")
    elif not _finish(state, events):
        begin_words(state, [seat], "night")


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
    require_dark(state)
    # Resolve the entire chain first. A wolf win always requires a surviving wolf.
    if not wolves:
        team, reason = "good", "全狼出局"
    elif not goods:
        team, reason = "wolf", "神民全灭"
    elif len(goods) == len(villagers):
        team, reason = "wolf", "屠神"
    elif not villagers:
        team, reason = "wolf", "屠民"
    else:
        return False
    state["winner_team"] = team
    state["winner"] = ",".join(s for s in state["seats"] if state["players"][s]["team"] == team)
    state["result"] = {"good": "好人阵营胜", "wolf": "狼人阵营胜"}[team]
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
    targets = wolf_targets(state)
    tally = {}
    for w in wolves:
        target = ((actions or {}).get(w) or {}).get("target")
        if target in targets or target == "pass":
            tally[target] = tally.get(target, 0) + 1
    if not tally:
        return None
    leaders = sorted(s for s in tally if tally[s] == max(tally.values()))
    choice = random.Random(f"pack:{state['seed']}:{state['day']}").choice(leaders)
    return None if choice == "pass" else choice


def seer_targets(state, seat):
    seen = {c["target"] for c in state["seer_checks"]}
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
    if not state["witch_potions"]["heal"] or witch not in alive_seats(state, role="witch"):
        return None
    text = f"今晚 {victim} 号被刀" if victim else "今晚没有刀口"
    if victim == witch and not can_heal(state, witch, victim):
        text += "，你不能自救"
    return dict(turn=state["turn"], day=state["day"], phase="night", type="witch_sight",
                seat=witch, target=victim or "", text=text, secret=True)


def prepare_night(state, actions):
    """Resolve sealed choices on a copy, stopping at the announcement, before any shot."""
    require_dark(state)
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
    targets = wolf_targets(nxt)
    for w in wolves:
        act = actions.get(w) or {}
        if not act:
            continue
        target = act.get("target")
        note = str(act.get("note") or "").strip()[:60]
        if target == "pass":
            nxt["wolf_history"].append({"day": nxt["day"], "seat": w, "target": "", "note": note})
            events.append({"type": "wolf_chat", "seat": w, "target": "", "note": note})
            _append_log(nxt, "wolf_chat", "选择空刀" + (f"：{note}" if note else ""), seat=w, secret=True)
            nxt["log"][-1]["final"] = len(wolves) == 1
            continue
        if target in targets:
            nxt["wolf_history"].append({"day": nxt["day"], "seat": w, "target": target, "note": note})
            msg = ("决定刀" if len(wolves) == 1 else "提议刀") + f" {target} 号" + (f"：{note}" if note else "")
            _append_log(nxt, "wolf_chat", msg, seat=w, target=target, secret=True)
            nxt["log"][-1]["final"] = len(wolves) == 1
            events.append({"type": "wolf_chat", "seat": w, "target": target, "note": note})

    wolf_target = choose_wolf_target(nxt, actions)

    if len(wolves) > 1:
        events.append({"type": "wolf_result", "target": wolf_target or ""})
        _append_log(nxt, "wolf_chat", f"决定刀 {wolf_target} 号" if wolf_target else "狼队决定空刀",
                    target=wolf_target or "", secret=True)
        nxt["log"][-1]["final"] = True

    # Seer check
    seers = alive_seats(nxt, role="seer")
    for seer in seers:
        act = actions.get(seer) or {}
        candidates = seer_targets(nxt, seer)
        target = act.get("target")
        if target in candidates:
            team = nxt["players"][target]["team"]
            team_cn = "狼人" if team == "wolf" else "好人"
            nxt["seer_checks"].append({"day": nxt["day"], "target": target, "team": team})
            msg = f"查验 {target} 号 → {team_cn}"
            _append_log(nxt, "seer", msg, seat=seer, target=target, secret=True)
            nxt["log"][-1]["inspection"] = team_cn
            events.append({"type": "seer", "seat": seer, "target": target, "team": team})

    # Witch potion
    saved = None
    poisoned = None
    witches = alive_seats(nxt, role="witch")
    for witch in witches:
        if sight := witch_sight(nxt, witch, wolf_target):
            nxt["log"].append(sight)
        act = actions.get(witch) or {}
        if not act:
            continue
        wact = str(act.get("action") or "pass").lower()
        target = act.get("target")
        if wact == "save" and can_heal(nxt, witch, wolf_target):
            nxt["witch_potions"]["heal"] = False
            saved = wolf_target
            if saved == witch:
                nxt["witch_potions"]["poison"] = False
                msg = "首夜自救，耗尽解药和毒药"
            else:
                msg = f"使用解药救活 {wolf_target} 号"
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
            msg = f"使用毒药毒杀 {target} 号"
            _append_log(nxt, "witch", msg, seat=witch, target=target, secret=True)
            events.append({"type": "witch_poison", "seat": witch, "target": target})
        else:
            _append_log(nxt, "witch", "未使用药水", seat=witch, target="", secret=True)
        nxt["log"][-1]["potion"] = "解药" if saved else "毒药" if poisoned else "未使用"

    # All twelve seats may run, speak and vote before the first casualties
    # are announced. Only the engine sees the pending outcome during polling.
    if len(nxt["seats"]) == 12 and nxt["day"] == 1:
        nxt["pending_dawn"] = {"wolf_target": wolf_target, "saved": saved, "poisoned": poisoned}
        nxt["phase"] = "signup"
        _append_log(nxt, "system", "天亮了，开始竞选警长。竞选结束后公布昨夜结果。")
        return nxt, events
    _announce_night(nxt, events, wolf_target, saved, poisoned)
    return nxt, events


def used_poison(row):
    """Only journals predating structured potion records need text interpretation."""
    if "potion" in row:
        return row["potion"] == "毒药"
    text = row.get("text", "").partition("（")[0]
    return text.startswith("使用毒药") or "毒杀" in text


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
                p["revealed"] = True
                msg = f"猎人 {dead_s} 号倒下前开枪带走了 {h_target} 号" + (f"：{h_note}" if h_note else "！")
                _append_log(nxt, "hunter", msg, seat=dead_s, target=h_target, secret=False)
                events.append({"type": "hunter", "seat": dead_s, "target": h_target})

    if not _finish(nxt, events):
        if nxt["day"] == 1 and killed:
            shots = [ev["target"] for ev in events if ev["type"] == "hunter"]
            begin_words(nxt, killed + shots)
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
    require_dark(state)
    nxt = copy.deepcopy(state)
    nxt["turn"] += 1
    seats = alive_seats(nxt)
    candidates = [s for s in seats if choices.get(s, {}).get("run") is True]
    events = [{"type": "signup", "seats": candidates}]
    if candidates:
        _append_log(nxt, "signup", "上警 · " + "、".join(f"{s} 号" for s in candidates))
        nxt["log"][-1]["candidates"] = candidates[:]
    if len(candidates) == 1:
        _award_badge(nxt, events, candidates[0])
    elif not candidates or len(candidates) == len(seats):
        _award_badge(nxt, events, "", "全员上警" if candidates else "无人上警")
    else:
        nxt.update(election=candidates, phase="day_speech")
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
    excluded = state.get("pk") or state.get("registered") or state.get("election") or []
    return [s for s in eligible_seats(state) if s not in excluded]


def vote_targets(state, seat):
    pool = state.get("pk") or state.get("election") or eligible_seats(state)
    return [s for s in pool if s != seat]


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


def _hunter_view(state, hunter, *, ballots=None, actions=None):
    """The dying hunter acts after simultaneous casualties, before victory is checked."""
    if ballots is None:
        view, _ = prepare_night(state, actions)
        view["phase"] = "dawn"
        return view
    view = copy.deepcopy(state)
    view["pk"] = []
    view["players"][hunter].update(alive=False, death_day=state["day"], death_cause="放逐")
    for voter, target in ballots.items():
        view["log"].append(
            {
                "day": state["day"],
                "type": "vote",
                "turn": state["turn"] + 1,
                "text": "选择弃票" if target == "abstain" else f"投给 {target} 号",
                "seat": voter,
                "target": "" if target == "abstain" else target,
                "weight": 1.5 if voter == state.get("sheriff") else 1,
            }
        )
    return view


def step_day_vote(state, votes, hunter_shot=None):
    require_dark(state)
    nxt = copy.deepcopy(state)
    events = []
    if nxt["phase"] != "day_vote":
        raise ValueError("当前不是放逐投票阶段")
    nxt["turn"] += 1
    exiled, counts, cleaned = tally_votes(nxt, votes)
    nxt["last_votes"] = cleaned
    election = bool(nxt.get("election"))
    kind = "election_vote" if election else "vote"

    for s, target in cleaned.items():
        missed = ((votes or {}).get(s) or {}).get("_missed")
        if missed:
            msg = "未收到选票，按弃票处理"
        elif target == "abstain":
            msg = "选择弃票"
        else:
            msg = f"投给 {target} 号"
        _append_log(nxt, kind, msg, seat=s, target="" if target == "abstain" else target)
        if missed:
            nxt["log"][-1]["missed"] = True
        if s == nxt.get("sheriff") and target != "abstain":
            nxt["log"][-1].update(weight=1.5, text=msg + " · 1.5 票")
        events.append({"type": kind, "seat": s, "target": target})

    # One tie-break only. Candidates defend themselves, the remaining seats vote.
    if not exiled and counts and not nxt.get("pk"):
        leaders = [s for s, count in counts.items() if count == max(counts.values())]
        if election or len(leaders) < len(cleaned):
            nxt.update(pk=leaders, phase="day_speech", last_speeches=[])
            # Vote insertion order is unrelated to the randomized speaking queue.
            order = speech_order(nxt)
            _append_log(nxt, "system", f"平票加赛 · {'、'.join(order)} 号依次辩护，其余有票玩家复投。")
            nxt["log"][-1]["runoff"] = order
            events.append({"type": "pk", "seats": order})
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
        nxt["log"][-1]["exile_votes"] = counts[exiled]
        events.append({"type": "death", "seat": exiled, "cause": "放逐"})
        if nxt["players"][exiled]["role"] == "hunter" and hunter_shot:
            h_target = hunter_shot.get("target") if isinstance(hunter_shot, dict) else hunter_shot
            h_note = str((hunter_shot or {}).get("note") or "").strip()[:60] if isinstance(hunter_shot, dict) else ""
            if h_target in alive_seats(nxt) and h_target != exiled:
                _kill_player(nxt, h_target, "猎人带走")
                nxt["players"][exiled]["revealed"] = True
                msg = f"猎人 {exiled} 号出局前开枪带走了 {h_target} 号" + (f"：{h_note}" if h_note else "！")
                _append_log(nxt, "hunter", msg, seat=exiled, target=h_target, secret=False)
                events.append({"type": "hunter", "seat": exiled, "target": h_target})
    else:
        _append_log(nxt, "system", "投票结果：平票或无人有效投票，今日无人出局。")

    if not _finish(nxt, events):
        if exiled and not nxt["players"][exiled]["alive"]:
            shots = [ev["target"] for ev in events if ev["type"] == "hunter"]
            begin_words(nxt, [exiled] + shots, "night")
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
