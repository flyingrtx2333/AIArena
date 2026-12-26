"""Pure deterministic Werewolf / Mafia rules engine for Shadow Council."""

import copy
import random

SEAT_IDS = ("A", "B", "C", "D", "E", "F", "G", "H")

ROLE_META = {
    "wolf": {"name": "狼人", "team": "wolf"},
    "seer": {"name": "预言家", "team": "good"},
    "witch": {"name": "女巫", "team": "good"},
    "hunter": {"name": "猎人", "team": "good"},
    "villager": {"name": "村民", "team": "good"},
}

ROLE_ROSTERS = {
    6: ["wolf", "wolf", "seer", "witch", "villager", "villager"],
    8: ["wolf", "wolf", "seer", "witch", "hunter", "villager", "villager", "villager"],
}

PHASE_LABELS = {
    "night": "黑夜行动",
    "day_speech": "白天发言",
    "day_vote": "放逐投票",
    "done": "已结束",
}


def default_seats(count=6):
    if count not in ROLE_ROSTERS:
        raise ValueError("暗影议会目前仅支持 6 或 8 人局")
    return list(SEAT_IDS[:count])


def new_state(seed, seats=None, max_days=8):
    seats = list(seats or default_seats(6))
    if len(seats) not in ROLE_ROSTERS:
        raise ValueError("暗影议会目前仅支持 6 或 8 人局")
    rng = random.Random(int(seed))
    roles = list(ROLE_ROSTERS[len(seats)])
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
        "phase": "night",
        "seats": seats,
        "players": players,
        "witch_potions": {"heal": True, "poison": True},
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
                "text": f"暗影议会开启（{len(seats)} 人局），第 1 夜降临，请闭眼。",
                "secret": False,
            }
        ],
        "last_night": {"killed": [], "saved": None, "poisoned": None},
        "last_votes": {},
        "last_speeches": [],
        "winner": "",
        "winner_team": "",
        "result": "",
    }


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
    if len(wolves) == 0:
        all_good = [s for s in state["seats"] if state["players"][s]["team"] == "good"]
        state["winner_team"] = "good"
        state["winner"] = ",".join(all_good)
        state["result"] = "好人阵营胜"
        state["phase"] = "done"
        return True
    if len(wolves) >= len(goods):
        all_wolves = [s for s in state["seats"] if state["players"][s]["team"] == "wolf"]
        state["winner_team"] = "wolf"
        state["winner"] = ",".join(all_wolves)
        state["result"] = "狼人阵营胜"
        state["phase"] = "done"
        return True
    if state["day"] > state["max_days"]:
        state["winner_team"] = "draw"
        state["winner"] = ""
        state["result"] = "达到最大天数 · 平局"
        state["phase"] = "done"
        return True
    return False


def choose_wolf_target(state, actions):
    wolves = alive_seats(state, team="wolf")
    good_alive = alive_seats(state, team="good")
    if not wolves or not good_alive:
        return None
    tally = {}
    for w in wolves:
        act = (actions or {}).get(w) or {}
        t = act.get("target")
        if t in good_alive:
            tally[t] = tally.get(t, 0) + 1
    if not tally:
        return good_alive[0]
    best = max(tally.values())
    for s in good_alive:
        if tally.get(s) == best:
            return s
    return good_alive[0]


def step_night(state, actions):
    nxt = copy.deepcopy(state)
    events = []
    if nxt["phase"] != "night":
        raise ValueError("当前不是黑夜阶段")
    actions = actions or {}
    nxt["turn"] += 1

    wolves = alive_seats(nxt, team="wolf")
    good_alive = alive_seats(nxt, team="good")
    for w in wolves:
        act = actions.get(w) or {}
        target = act.get("target")
        if target not in good_alive:
            target = good_alive[0] if good_alive else ""
        note = str(act.get("note") or "").strip()[:60]
        if target:
            nxt["wolf_history"].append(
                {"day": nxt["day"], "seat": w, "target": target, "note": note}
            )
            msg = f"提议刀 {target} 号" + (f"：{note}" if note else "")
            _append_log(nxt, "wolf_chat", msg, seat=w, target=target, secret=True)
            events.append({"type": "wolf_chat", "seat": w, "target": target, "note": note})

    wolf_target = choose_wolf_target(nxt, actions)

    # Seer check
    seers = alive_seats(nxt, role="seer")
    for seer in seers:
        act = actions.get(seer) or {}
        candidates = [s for s in alive_seats(nxt) if s != seer]
        checked = {c["target"] for c in nxt["seer_checks"]}
        target = act.get("target")
        if target not in candidates:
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
        act = actions.get(witch) or {}
        wact = str(act.get("action") or "pass").lower()
        target = act.get("target")
        note = str(act.get("note") or "").strip()[:60]
        if wact == "save" and nxt["witch_potions"]["heal"] and wolf_target:
            nxt["witch_potions"]["heal"] = False
            saved = wolf_target
            msg = f"使用解药救活 {wolf_target} 号" + (f"（{note}）" if note else "")
            _append_log(nxt, "witch", msg, seat=witch, target=wolf_target, secret=True)
            events.append({"type": "witch_save", "seat": witch, "target": wolf_target})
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

    killed = []
    if wolf_target and wolf_target != saved:
        if _kill_player(nxt, wolf_target, "狼刀"):
            killed.append(wolf_target)
            events.append({"type": "death", "seat": wolf_target, "cause": "狼刀"})
    if poisoned and poisoned != wolf_target:
        if _kill_player(nxt, poisoned, "毒杀"):
            killed.append(poisoned)
            events.append({"type": "death", "seat": poisoned, "cause": "毒杀"})
    elif poisoned and poisoned == wolf_target and poisoned not in killed:
        if _kill_player(nxt, poisoned, "毒杀"):
            killed.append(poisoned)
            events.append({"type": "death", "seat": poisoned, "cause": "毒杀"})
    elif poisoned and poisoned == wolf_target and poisoned in killed:
        nxt["players"][poisoned]["death_cause"] = "毒杀"

    nxt["last_night"] = {"killed": killed, "saved": saved, "poisoned": poisoned}
    nxt["last_votes"] = {}
    nxt["last_speeches"] = []

    if not killed:
        _append_log(nxt, "system", f"第 {nxt['day']} 天黎明：昨晚是平安夜，无人出局。")
    else:
        names = "、".join(f"{s} 号" for s in killed)
        _append_log(nxt, "death", f"第 {nxt['day']} 天黎明：昨晚 {names} 倒下了。", target=",".join(killed))

    # Hunter shot if killed by wolf (not poison)
    for dead_s in list(killed):
        p = nxt["players"][dead_s]
        if p["role"] == "hunter" and p["death_cause"] != "毒杀":
            h_target = (actions.get(dead_s) or {}).get("hunter_target")
            h_note = str((actions.get(dead_s) or {}).get("hunter_note") or "").strip()[:60]
            if h_target in alive_seats(nxt) and h_target != dead_s:
                _kill_player(nxt, h_target, "猎人带走")
                msg = f"猎人 {dead_s} 号倒下前开枪带走了 {h_target} 号" + (f"：{h_note}" if h_note else "！")
                _append_log(nxt, "hunter", msg, seat=dead_s, target=h_target, secret=False)
                events.append({"type": "hunter", "seat": dead_s, "target": h_target})

    if check_winner(nxt):
        _append_log(nxt, "system", f"对局结束：{nxt['result']}。")
        events.append({"type": "winner", "team": nxt["winner_team"], "result": nxt["result"]})
    else:
        nxt["phase"] = "day_speech"
    return nxt, events


def step_day_speech(state, speeches):
    nxt = copy.deepcopy(state)
    events = []
    if nxt["phase"] != "day_speech":
        raise ValueError("当前不是白天发言阶段")
    nxt["turn"] += 1
    cleaned = []
    for item in speeches or []:
        seat = item.get("seat")
        if seat not in nxt["players"] or not nxt["players"][seat]["alive"]:
            continue
        text = str(item.get("speech") or "").strip()[:260]
        if not text:
            text = "我暂时先观察局势，等大家发言后再做判断。"
        suspect = str(item.get("suspect") or "").strip().upper()
        if suspect not in nxt["players"] or suspect == seat or not nxt["players"][suspect]["alive"]:
            suspect = ""
        row = {"seat": seat, "text": text, "suspect": suspect}
        cleaned.append(row)
        _append_log(nxt, "speech", text, seat=seat, target=suspect, secret=False)
        events.append({"type": "speech", "seat": seat, "text": text, "suspect": suspect})
    nxt["last_speeches"] = cleaned
    nxt["phase"] = "day_vote"
    return nxt, events


def tally_votes(state, votes):
    alive = alive_seats(state)
    counts = {}
    cleaned = {}
    for s in alive:
        item = (votes or {}).get(s) or {}
        target = str(item.get("target") or "abstain").strip()
        if target != "abstain" and (target not in alive or target == s):
            target = "abstain"
        cleaned[s] = target
        if target != "abstain":
            counts[target] = counts.get(target, 0) + 1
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

    for s in alive_seats(nxt):
        target = cleaned.get(s, "abstain")
        reason = str(((votes or {}).get(s) or {}).get("reason") or "").strip()[:80]
        if target == "abstain":
            msg = "选择弃票" + (f"（{reason}）" if reason else "")
        else:
            msg = f"投给 {target} 号" + (f"（{reason}）" if reason else "")
        _append_log(nxt, "vote", msg, seat=s, target="" if target == "abstain" else target, secret=False)
        events.append({"type": "vote", "seat": s, "target": target})

    if exiled:
        _kill_player(nxt, exiled, "放逐")
        _append_log(
            nxt,
            "death",
            f"投票结果：{exiled} 号以 {counts[exiled]} 票被放逐出局。",
            target=exiled,
            secret=False,
        )
        events.append({"type": "death", "seat": exiled, "cause": "放逐"})
        if nxt["players"][exiled]["role"] == "hunter" and hunter_shot:
            h_target = hunter_shot.get("target") if isinstance(hunter_shot, dict) else hunter_shot
            h_note = str((hunter_shot or {}).get("note") or "").strip()[:60] if isinstance(hunter_shot, dict) else ""
            if h_target in alive_seats(nxt) and h_target != exiled:
                _kill_player(nxt, h_target, "猎人带走")
                msg = f"猎人 {exiled} 号出局前开枪带走了 {h_target} 号" + (f"：{h_note}" if h_note else "！")
                _append_log(nxt, "hunter", msg, seat=exiled, target=h_target, secret=False)
                events.append({"type": "hunter", "seat": exiled, "target": h_target})
    else:
        _append_log(nxt, "system", "投票结果：平票或无人有效投票，今日无人出局。")

    if check_winner(nxt):
        _append_log(nxt, "system", f"对局结束：{nxt['result']}。")
        events.append({"type": "winner", "team": nxt["winner_team"], "result": nxt["result"]})
    else:
        nxt["day"] += 1
        nxt["phase"] = "night"
        _append_log(nxt, "system", f"第 {nxt['day']} 夜降临，请闭眼。")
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
