"""AI decision layer for Shadow Council (Werewolf) with prefix-cache-friendly prompts."""

import json
import random
import re
import time
from concurrent.futures import ThreadPoolExecutor

import connections
from games.mafia.engine import ROLE_META, alive_seats, choose_wolf_target, tally_votes


def _extract_json(text):
    text = (text or "").strip()
    if not text:
        return None
    fenced = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.S)
    if fenced:
        text = fenced.group(1)
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", text, re.S)
        if match:
            try:
                return json.loads(match.group(0))
            except json.JSONDecodeError:
                return None
    return None


def _short_model(key):
    if not key or key == "local":
        return "本地启发式"
    raw = str(key).split("|")[-1]
    raw = raw.split(":")[-1]
    return raw.split("/")[-1][:28]


def _seat_display(seat, models):
    models = models or {}
    return f"{seat}({_short_model(models.get(seat, 'local'))})"


def _role_rules(role):
    if role == "wolf":
        return "你是狼人，每晚与队友密谋击杀一名好人；白天必须伪装身份、带节奏、误导好人放逐村民或神职。"
    if role == "seer":
        return "你是预言家，每晚可查验一名存活玩家是否为狼人；白天合理起跳报查验结果，带领好人找出狼人。"
    if role == "witch":
        return "你是女巫，拥有一瓶解药（救昨晚被狼刀者）和一瓶毒药（毒杀一名玩家），每晚最多使用一瓶，不能自救自毒。"
    if role == "hunter":
        return "你是猎人，若被狼刀或白天放逐出局（被毒杀除外），可开枪带走一名存活玩家。"
    return "你是村民，无夜间技能；白天根据发言逻辑与投票记录推理出狼人并将其放逐。"


def _build_system_prompt(state, seat, models):
    """Static across the entire match for a given seat to maximize prompt prefix cache hits."""
    p = state["players"][seat]
    roster = "、".join(_seat_display(s, models) for s in state["seats"])
    teammates = ""
    if p["role"] == "wolf":
        mates = [
            _seat_display(s, models)
            for s in state["seats"]
            if s != seat and state["players"][s]["role"] == "wolf"
        ]
        if mates:
            teammates = f"\n你的狼人队友：{'、'.join(mates)}。"
    win_cond = (
        "狼人阵营获胜条件：存活狼人数量 >= 存活好人数量。"
        if p["team"] == "wolf"
        else "好人阵营获胜条件：放逐或淘汰所有狼人。"
    )
    return (
        f"你正在参加「暗影议会」狼人杀 AI 对决，共有 {len(state['seats'])} 名玩家：{roster}。\n"
        f"你的席位：{_seat_display(seat, models)}。\n"
        f"你的真实身份：{p['role_name']}（{'狼人阵营' if p['team'] == 'wolf' else '好人阵营'}）。\n"
        f"{_role_rules(p['role'])}{teammates}\n"
        f"{win_cond}\n"
        "请用自然、有戏剧张力的中文参与心理博弈与推理，严格只输出一个合法 JSON 对象，不要包含额外说明。"
    )


def _recent_public_log(state, limit=24):
    min_day = max(1, state["day"] - 1)
    pub = [
        row
        for row in state.get("log", [])
        if not row.get("secret") and row.get("day", 1) >= min_day
    ]
    return pub[-limit:]


def _build_user_prompt(state, seat, phase, models, extra=None):
    p = state["players"][seat]
    extra = extra or {}
    alive = alive_seats(state)
    dead = [s for s in state["seats"] if not state["players"][s]["alive"]]
    alive_str = "、".join(_seat_display(s, models) for s in alive)
    dead_str = (
        "、".join(
            f"{s}({state['players'][s]['death_cause'] or '出局'})" for s in dead
        )
        if dead
        else "无"
    )

    lines = [
        f"当前：第 {state['day']} 天 / 阶段：{phase}",
        f"存活：{alive_str}",
        f"出局：{dead_str}",
    ]

    # Private knowledge
    if p["role"] == "wolf":
        mates = [s for s in state["seats"] if s != seat and state["players"][s]["role"] == "wolf"]
        lines.append(f"【私密】狼队友：{'、'.join(mates) if mates else '无'}")
        recent_w = state.get("wolf_history", [])[-4:]
        if recent_w:
            lines.append(
                "【私密】狼队记录："
                + "；".join(f"D{w['day']}-{w['seat']}刀{w['target']}({w['note']})" for w in recent_w)
            )
    elif p["role"] == "seer":
        checks = state.get("seer_checks", [])
        if checks:
            lines.append(
                "【私密】查验结果："
                + "；".join(
                    f"D{c['day']}:{c['target']}={'狼人' if c['team'] == 'wolf' else '好人'}"
                    for c in checks
                )
            )
        else:
            lines.append("【私密】尚未查验任何玩家。")
    elif p["role"] == "witch":
        pot = state.get("witch_potions", {})
        lines.append(
            f"【私密】药水状态：解药={'可用' if pot.get('heal') else '已用'}，毒药={'可用' if pot.get('poison') else '已用'}"
        )
        if phase == "night":
            wt = extra.get("wolf_target")
            if wt and pot.get("heal"):
                lines.append(f"【私密】今晚狼人准备击杀：{wt} 号。")
            else:
                lines.append("【私密】今晚无可用解药或无人遇袭。")

    pub_log = _recent_public_log(state, limit=24)
    if pub_log:
        lines.append("近期公开实录：")
        for row in pub_log:
            tag = f"D{row['day']}"
            if row["type"] == "speech":
                lines.append(f"- [{tag} 发言] {row['seat']}: {row['text']}")
            elif row["type"] == "vote":
                lines.append(f"- [{tag} 投票] {row['seat']}: {row['text']}")
            else:
                lines.append(f"- [{tag} 系统] {row['text']}")

    if phase == "night" and p["role"] == "wolf":
        candidates = alive_seats(state, team="good")
        lines.append(f"可选击杀目标：{'、'.join(candidates)}")
        lines.append('请返回 JSON：{"target":"<存活好人席位>","note":"<给狼队友的一句密语，限20字>"}')
    elif phase == "night" and p["role"] == "seer":
        candidates = [s for s in alive if s != seat]
        lines.append(f"可选查验目标：{'、'.join(candidates)}")
        lines.append('请返回 JSON：{"target":"<存活其他席位>","note":"<查验思路，限20字>"}')
    elif phase == "night" and p["role"] == "witch":
        candidates = [s for s in alive if s != seat]
        lines.append(f"可选毒杀目标：{'、'.join(candidates)}")
        lines.append('请返回 JSON：{"action":"save|poison|pass","target":"<毒杀目标或空>","note":"<理由，限20字>"}')
    elif phase == "day_speech":
        others = [s for s in alive if s != seat]
        lines.append(f"可怀疑对象：{'、'.join(others)}")
        lines.append('请返回 JSON：{"speech":"<公开发言，40~90字，带逻辑推理或伪装博弈>","suspect":"<最怀疑的席位或空>"}')
    elif phase == "day_vote":
        others = [s for s in alive if s != seat]
        lines.append(f"可放逐目标：{'、'.join(others)} 或 abstain")
        lines.append('请返回 JSON：{"target":"<放逐目标席位或abstain>","reason":"<一句投票理由，限25字>"}')
    elif phase == "hunter_shot":
        others = [s for s in alive if s != seat]
        lines.append(f"可带走目标：{'、'.join(others)}")
        lines.append('请返回 JSON：{"target":"<带走目标席位>","note":"<遗言，限25字>"}')
    return "\n".join(lines)


def _suspect_scores(state, seat):
    scores = {s: 0 for s in alive_seats(state) if s != seat}
    for row in state.get("last_speeches", []):
        sup = row.get("suspect")
        if sup in scores:
            scores[sup] += 1
    for row in state.get("log", [])[-16:]:
        if row.get("type") == "speech" and row.get("target") in scores:
            scores[row["target"]] += 1
    return scores


def choose_heuristic(state, seat, phase, extra=None):
    rng = random.Random(f"{state['seed']}-{state['turn']}-{seat}-{phase}")
    p = state["players"][seat]
    alive = alive_seats(state)
    others = [s for s in alive if s != seat]
    extra = extra or {}

    if phase == "night":
        if p["role"] == "wolf":
            targets = alive_seats(state, team="good")
            target = rng.choice(targets) if targets else ""
            return {"target": target, "note": f"先处理 {target} 号，减少好人推力"}
        if p["role"] == "seer":
            checked = {c["target"] for c in state.get("seer_checks", [])}
            unchecked = [s for s in others if s not in checked]
            target = rng.choice(unchecked or others) if others else ""
            return {"target": target, "note": f"优先验证 {target} 号身份"}
        if p["role"] == "witch":
            pot = state.get("witch_potions", {})
            wt = extra.get("wolf_target")
            if state["day"] == 1 and pot.get("heal") and wt and wt != seat:
                return {"action": "save", "target": "", "note": "首夜保人留信息"}
            if pot.get("poison") and state["day"] >= 2 and others:
                scores = _suspect_scores(state, seat)
                top = max(scores, key=lambda k: scores[k]) if scores else ""
                if top and scores[top] >= 2:
                    return {"action": "poison", "target": top, "note": f"{top} 号疑点最高"}
            return {"action": "pass", "target": "", "note": "暂存药水观察"}

    if phase == "hunter_shot":
        scores = _suspect_scores(state, seat)
        target = max(scores, key=lambda k: scores[k]) if scores else (others[0] if others else "")
        return {"target": target, "note": f"带走最可疑的 {target} 号"}

    if phase == "day_speech":
        if p["role"] == "seer":
            checks = state.get("seer_checks", [])
            wolves_found = [c["target"] for c in checks if c["team"] == "wolf" and c["target"] in alive]
            if wolves_found:
                t = wolves_found[0]
                return {
                    "speech": f"我跳预言家！昨晚查验结果是查杀，{t} 号是狼人，建议今天全票放逐 {t} 号。",
                    "suspect": t,
                }
            if checks:
                last = checks[-1]
                good_pick = rng.choice(others) if others else ""
                return {
                    "speech": f"我是预言家，昨晚验了 {last['target']} 号是{'狼人' if last['team'] == 'wolf' else '金水好人'}，大家帮我听一下其他人的逻辑。",
                    "suspect": good_pick if last["team"] == "good" else last["target"],
                }
        if p["role"] == "wolf":
            good_targets = alive_seats(state, team="good")
            t = rng.choice(good_targets) if good_targets else ""
            return {
                "speech": f"目前信息不多，但我觉得 {t} 号刚才的立场有点摇摆，建议重点盘一盘 {t} 号。",
                "suspect": t,
            }
        scores = _suspect_scores(state, seat)
        t = max(scores, key=lambda k: scores[k]) if scores else (rng.choice(others) if others else "")
        return {
            "speech": f"我是好人，结合目前发言来看，{t} 号的逻辑让我有点担心，今天倾向先出 {t} 号。",
            "suspect": t,
        }

    if phase == "day_vote":
        if p["role"] == "seer":
            wolves_found = [c["target"] for c in state.get("seer_checks", []) if c["team"] == "wolf" and c["target"] in alive]
            if wolves_found:
                return {"target": wolves_found[0], "reason": "预言家查杀目标"}
        if p["role"] == "wolf":
            good_targets = alive_seats(state, team="good")
            t = rng.choice(good_targets) if good_targets else "abstain"
            return {"target": t, "reason": "觉得此人发言最可疑"}
        scores = _suspect_scores(state, seat)
        t = max(scores, key=lambda k: scores[k]) if scores else (rng.choice(others) if others else "abstain")
        return {"target": t, "reason": f"综合发言怀疑 {t} 号"}

    return {"action": "pass", "target": "", "note": ""}


def _validate(state, seat, phase, parsed, extra=None):
    if not isinstance(parsed, dict):
        return None
    p = state["players"][seat]
    alive = alive_seats(state)
    others = [s for s in alive if s != seat]
    extra = extra or {}

    if phase == "night":
        if p["role"] == "wolf":
            t = str(parsed.get("target") or "").strip().upper()
            if t in alive_seats(state, team="good"):
                return {"target": t, "note": str(parsed.get("note") or "").strip()[:60]}
            return None
        if p["role"] == "seer":
            t = str(parsed.get("target") or "").strip().upper()
            if t in others:
                return {"target": t, "note": str(parsed.get("note") or "").strip()[:60]}
            return None
        if p["role"] == "witch":
            act = str(parsed.get("action") or "pass").strip().lower()
            if act not in ("save", "poison", "pass"):
                return None
            t = str(parsed.get("target") or "").strip().upper()
            pot = state.get("witch_potions", {})
            if act == "save" and not (pot.get("heal") and extra.get("wolf_target")):
                act = "pass"
            if act == "poison" and not (pot.get("poison") and t in others):
                act = "pass"
                t = ""
            return {"action": act, "target": t, "note": str(parsed.get("note") or "").strip()[:60]}
    if phase == "day_speech":
        speech = str(parsed.get("speech") or "").strip()
        if not speech:
            return None
        suspect = str(parsed.get("suspect") or "").strip().upper()
        if suspect not in others:
            suspect = ""
        return {"speech": speech[:260], "suspect": suspect}
    if phase == "day_vote":
        t = str(parsed.get("target") or "").strip()
        if t.lower() == "abstain":
            t = "abstain"
        else:
            t = t.upper()
            if t not in others:
                return None
        return {"target": t, "reason": str(parsed.get("reason") or "").strip()[:80]}
    if phase == "hunter_shot":
        t = str(parsed.get("target") or "").strip().upper()
        if t in others:
            return {"target": t, "note": str(parsed.get("note") or "").strip()[:60]}
        return None
    return None


def _call_model(state, seat, model_key, phase, models, on_stream=None, extra=None):
    t0 = time.monotonic()
    usage = None
    if not model_key or model_key == "local" or "|" not in model_key:
        res = choose_heuristic(state, seat, phase, extra=extra)
        return res, {
            "seat": seat,
            "model": model_key or "local",
            "phase": phase,
            "thought": f"[{phase}] 本地启发式决策",
            "response": json.dumps(res, ensure_ascii=False),
            "failed": "",
            "seconds": round(time.monotonic() - t0, 3),
            "usage": None,
        }

    provider, model_id = model_key.split("|", 1)
    prof = connections.public().get(provider, {})
    opts = dict((prof.get("options") or {}).get(model_id) or {})
    default_max = 320 if phase == "day_speech" else 256
    sys_prompt = _build_system_prompt(state, seat, models)
    user_prompt = _build_user_prompt(state, seat, phase, models, extra=extra)
    thought_buf = []

    def _emit(chunk):
        thought_buf.append(chunk)
        if on_stream:
            on_stream(seat, "".join(thought_buf)[-800:])

    try:
        token = connections.token_for(provider, "")
        text, usage = connections.chat(
            provider,
            token,
            model_id,
            user_prompt,
            _emit,
            opts,
            system=sys_prompt,
            max_tokens=default_max,
        )
        parsed = _extract_json(text)
        valid = _validate(state, seat, phase, parsed, extra=extra)
        if valid is None:
            fallback = choose_heuristic(state, seat, phase, extra=extra)
            return fallback, {
                "seat": seat,
                "model": model_key,
                "phase": phase,
                "thought": "".join(thought_buf) or text,
                "response": json.dumps(fallback, ensure_ascii=False),
                "failed": "格式无效，已回退启发式",
                "seconds": round(time.monotonic() - t0, 3),
                "usage": usage,
            }
        return valid, {
            "seat": seat,
            "model": model_key,
            "phase": phase,
            "thought": "".join(thought_buf) or f"[{phase}] 云端决策",
            "response": json.dumps(valid, ensure_ascii=False),
            "failed": "",
            "seconds": round(time.monotonic() - t0, 3),
            "usage": usage,
        }
    except Exception as exc:  # noqa: BLE001
        fallback = choose_heuristic(state, seat, phase, extra=extra)
        reason = str(exc) if isinstance(exc, (ValueError, connections.EmptyReply, connections.PlatformError)) else type(exc).__name__
        return fallback, {
            "seat": seat,
            "model": model_key,
            "phase": phase,
            "thought": "".join(thought_buf),
            "response": json.dumps(fallback, ensure_ascii=False),
            "failed": reason[:140],
            "seconds": round(time.monotonic() - t0, 3),
            "usage": usage,
        }


def decide_night(state, config, on_stream=None):
    models = config.get("models") or {}
    actions = {}
    records = []

    wolves = alive_seats(state, team="wolf")
    seers = alive_seats(state, role="seer")
    first_wave = wolves + seers
    if first_wave:
        with ThreadPoolExecutor(max_workers=max(1, len(first_wave))) as pool:
            futs = {
                s: pool.submit(_call_model, state, s, models.get(s, "local"), "night", models, on_stream)
                for s in first_wave
            }
            for s, fut in futs.items():
                res, rec = fut.result()
                actions[s] = res
                records.append(rec)

    wolf_target = choose_wolf_target(state, actions)
    witches = alive_seats(state, role="witch")
    pot = state.get("witch_potions", {})
    for w in witches:
        if pot.get("heal") or pot.get("poison"):
            res, rec = _call_model(
                state,
                w,
                models.get(w, "local"),
                "night",
                models,
                on_stream,
                extra={"wolf_target": wolf_target},
            )
            actions[w] = res
            records.append(rec)
        else:
            actions[w] = {"action": "pass", "target": "", "note": "药水已用尽"}

    # Check if hunter dies tonight from wolf kill (not saved, not poisoned)
    witch_act = actions.get(witches[0], {}) if witches else {}
    saved = wolf_target if witch_act.get("action") == "save" else None
    poisoned = witch_act.get("target") if witch_act.get("action") == "poison" else None
    if wolf_target and wolf_target != saved and wolf_target != poisoned:
        if state["players"][wolf_target]["role"] == "hunter":
            h_res, h_rec = _call_model(
                state,
                wolf_target,
                models.get(wolf_target, "local"),
                "hunter_shot",
                models,
                on_stream,
            )
            actions.setdefault(wolf_target, {})
            actions[wolf_target]["hunter_target"] = h_res.get("target")
            actions[wolf_target]["hunter_note"] = h_res.get("note")
            records.append(h_rec)

    return actions, records


def decide_day_speech(state, config, on_stream=None, on_speech=None):
    models = config.get("models") or {}
    alive = alive_seats(state)
    if not alive:
        return [], []
    offset = (state["day"] - 1) % len(alive)
    order = alive[offset:] + alive[:offset]

    import copy

    working = copy.deepcopy(state)
    speeches = []
    records = []
    for seat in order:
        res, rec = _call_model(working, seat, models.get(seat, "local"), "day_speech", models, on_stream)
        entry = {"seat": seat, "speech": res["speech"], "suspect": res.get("suspect", "")}
        speeches.append(entry)
        records.append(rec)
        working["log"].append(
            {
                "turn": working["turn"] + 1,
                "day": working["day"],
                "phase": "day_speech",
                "type": "speech",
                "seat": seat,
                "target": entry["suspect"],
                "text": entry["speech"],
                "secret": False,
            }
        )
        if on_speech:
            on_speech({"seat": seat, "text": entry["speech"], "suspect": entry["suspect"]})
    return speeches, records


def decide_day_vote(state, config, on_stream=None):
    models = config.get("models") or {}
    alive = alive_seats(state)
    votes = {}
    records = []
    if alive:
        with ThreadPoolExecutor(max_workers=max(1, len(alive))) as pool:
            futs = {
                s: pool.submit(_call_model, state, s, models.get(s, "local"), "day_vote", models, on_stream)
                for s in alive
            }
            for s, fut in futs.items():
                res, rec = fut.result()
                votes[s] = res
                records.append(rec)

    hunter_shot = None
    exiled, _, _ = tally_votes(state, votes)
    if exiled and state["players"][exiled]["role"] == "hunter":
        h_res, h_rec = _call_model(state, exiled, models.get(exiled, "local"), "hunter_shot", models, on_stream)
        hunter_shot = h_res
        records.append(h_rec)
    return votes, hunter_shot, records
