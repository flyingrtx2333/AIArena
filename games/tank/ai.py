"""AI decision layer for Tank Arena with cloud SSE streaming and tactical heuristic fallback."""

import json
import re
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

import connections
from games.model_names import portrait_models, roster, speaker_text
from games.tank.engine import (
    ACTIONS,
    BRICK,
    BUSH,
    DIRS,
    EMPTY,
    SIZE,
    STEEL,
    in_safe_zone,
    map_ascii,
)


from games.tank import ricochet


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


def _line_of_sight_enemy(state, seat, d):
    t = state["tanks"][seat]
    dx, dy = DIRS[d]
    x, y = t["x"] + dx, t["y"] + dy
    bricks = 0
    while 0 <= x < SIZE and 0 <= y < SIZE:
        tile = state["grid"][y][x]
        if tile == STEEL:
            return None, bricks
        if tile == BRICK:
            bricks += 1
        for s, ot in state["tanks"].items():
            if s != seat and ot["alive"] and ot["x"] == x and ot["y"] == y:
                return s, bricks
        x += dx
        y += dy
    return None, bricks


def _shell_threat(state, x, y):
    for sh in state.get("shells", []):
        dx, dy = DIRS[sh["dir"]]
        sx, sy = sh["x"], sh["y"]
        for _ in range(1, 5):
            sx += dx
            sy += dy
            if not (0 <= sx < SIZE and 0 <= sy < SIZE):
                break
            if state["grid"][sy][sx] in (STEEL, BRICK):
                break
            if sx == x and sy == y:
                return True
    return False


def choose_heuristic(state, seat):
    if state.get("mode") == "ricochet":
        act = ricochet.suggest(state, seat)
        return act, act["plan"]
    t = state["tanks"][seat]
    x, y = t["x"], t["y"]
    inset = state.get("storm_inset", 0)
    enemies = [ot for s, ot in state["tanks"].items() if s != seat and ot["alive"]]

    def walkable(nx, ny):
        if not (0 <= nx < SIZE and 0 <= ny < SIZE):
            return False
        if state["grid"][ny][nx] not in (EMPTY, BUSH):
            return False
        for s, ot in state["tanks"].items():
            if ot["alive"] and ot["x"] == nx and ot["y"] == ny:
                return False
        return True

    # 1. Dodge incoming shell
    if _shell_threat(state, x, y):
        safe_moves = []
        for d, (dx, dy) in DIRS.items():
            nx, ny = x + dx, y + dy
            if walkable(nx, ny) and not _shell_threat(state, nx, ny):
                safe_moves.append(d)
        if safe_moves:
            d = safe_moves[0]
            return (
                {"action": f"move_{d.lower()}", "plan": f"规避炮弹，向{d}侧移", "radio": "有来袭弹道！"},
                f"检测到弹道威胁当前格 ({x},{y})，优先横向规避至 {d}。",
            )

    # 2. Fire immediately if clear line of sight to an enemy
    if t["cd"] == 0:
        for d in DIRS:
            target, bricks = _line_of_sight_enemy(state, seat, d)
            if target and bricks == 0:
                return (
                    {"action": f"fire_{d.lower()}", "plan": f"锁定 {target}，向{d}开火", "radio": f"瞄准 {target}！"},
                    f"方向 {d} 直视敌坦 {target}，无掩体阻挡，果断开火。",
                )

    # 3. Retreat into storm safe zone if outside
    if not in_safe_zone(x, y, inset):
        best_d = None
        best_dist = 999
        for d, (dx, dy) in DIRS.items():
            nx, ny = x + dx, y + dy
            if walkable(nx, ny):
                dist = abs(nx - SIZE // 2) + abs(ny - SIZE // 2)
                if dist < best_dist:
                    best_dist = dist
                    best_d = d
        if best_d:
            return (
                {"action": f"move_{best_d.lower()}", "plan": "撤离电磁风暴", "radio": "向安全区转移"},
                f"处于风暴区外，向中心安全区方向 {best_d} 撤离。",
            )

    # 4. Break brick blocking enemy line of sight
    if t["cd"] == 0:
        for d in DIRS:
            target, bricks = _line_of_sight_enemy(state, seat, d)
            if target and bricks == 1:
                return (
                    {"action": f"fire_{d.lower()}", "plan": f"轰开掩体压制 {target}", "radio": "破墙！"},
                    f"方向 {d} 仅隔一层砖墙即可射击 {target}，开炮破障。",
                )

    # 5. Chase nearest power-up or enemy
    goal = None
    if state.get("powerups"):
        goal = min(state["powerups"], key=lambda p: abs(p["x"] - x) + abs(p["y"] - y))
    elif enemies:
        goal = min(enemies, key=lambda ot: abs(ot["x"] - x) + abs(ot["y"] - y))

    if goal:
        best_d = None
        best_score = 9999
        for d, (dx, dy) in DIRS.items():
            nx, ny = x + dx, y + dy
            if walkable(nx, ny) and in_safe_zone(nx, ny, inset) and not _shell_threat(state, nx, ny):
                dist = abs(nx - goal["x"]) + abs(ny - goal["y"])
                if dist < best_score:
                    best_score = dist
                    best_d = d
        if best_d:
            label = "抢占补给" if "kind" in goal else f"包抄敌坦"
            return (
                {"action": f"move_{best_d.lower()}", "plan": f"{label} · 向{best_d}推进", "radio": ""},
                f"安全无直接射击线，朝目标 ({goal['x']},{goal['y']}) 方向 {best_d} 推进。",
            )
        # If blocked by brick toward goal, blast ahead
        if t["cd"] == 0:
            for d, (dx, dy) in DIRS.items():
                nx, ny = x + dx, y + dy
                if 0 <= nx < SIZE and 0 <= ny < SIZE and state["grid"][ny][nx] == BRICK:
                    return (
                        {"action": f"fire_{d.lower()}", "plan": f"爆破砖墙开路", "radio": ""},
                        f"周边移动受阻，向 {d} 开炮打通砖墙。",
                    )

    return {"action": "hold", "plan": "原地警戒", "radio": ""}, "原地警戒观察局势。"


def _extract_usage_tokens(usage):
    usage = usage or {}
    in_tok = usage.get("prompt_tokens") if isinstance(usage.get("prompt_tokens"), int) else None
    out_tok = usage.get("completion_tokens") if isinstance(usage.get("completion_tokens"), int) else None
    out_details = usage.get("completion_tokens_details") or {}
    reason_tok = out_details.get("reasoning_tokens") if isinstance(out_details.get("reasoning_tokens"), int) else None
    in_details = usage.get("prompt_tokens_details") or {}
    cached_tok = in_details.get("cached_tokens") if isinstance(in_details.get("cached_tokens"), int) else (
        usage.get("prompt_cache_hit_tokens") if isinstance(usage.get("prompt_cache_hit_tokens"), int) else None
    )
    return in_tok, out_tok, reason_tok, cached_tok


def _build_system_prompt(state, seat, models=None):
    names = roster(portrait_models(state["seats"], models))
    self_name = names[seat]
    opp_names = [f"{names[s]}({s}号)" for s in state["seats"] if s != seat]
    return (
        f"你是坦克大战竞技场 {seat} 号指挥官（模型：{self_name}），对手：{', '.join(opp_names) or '无'}。\n"
        f"合法动作: {', '.join(ACTIONS)}\n"
        "图例: #钢墙 B砖墙 ~水 %草 +补给 *炮弹 A/B/C/D坦克。\n"
        '快速街机对战：极简思考（50字内），直接输出单行JSON：{"action":"动作","plan":"10字内意图","radio":"10字内电台，用称呼，别念代号"}。'
    )


def _build_user_prompt(state, seat, models=None):
    actors = portrait_models(state["seats"], models)
    names = roster(actors)
    speak = speaker_text(actors, numbered=False)
    t = state["tanks"][seat]
    enemies = []
    for s in state["seats"]:
        if s == seat:
            continue
        ot = state["tanks"][s]
        opp_name = names[s]
        if ot["alive"]:
            line = f"{opp_name}({s}):({ot['x']},{ot['y']}) HP{ot['hp']} 盾{ot['shield']} 杀{ot['kills']}"
            if ot.get("radio"):
                line += f' 电:「{speak(ot["radio"])}」'
            enemies.append(line)
        else:
            enemies.append(f"{opp_name}({s}):毁")
    pus = [f"{p['kind']}@({p['x']},{p['y']})" for p in state.get("powerups", [])]
    return (
        f"T{state['turn'] + 1}/{state['max_turns']} 缩:{state['storm_inset']} 安{state['storm_inset']}..{SIZE - 1 - state['storm_inset']}\n"
        f"我({seat}):({t['x']},{t['y']}) {t['dir']} HP{t['hp']}/{t['max_hp']} CD{t['cd']} 盾{t['shield']} 连{t['rapid']} 杀{t['kills']} 分{t['score']}\n"
        f"敌:" + " | ".join(enemies) + "\n"
        f"补:" + (",".join(pus) or "无") + "\n"
        f"{map_ascii(state)}"
    )


def _build_prompt(state, seat, models=None):
    return _build_system_prompt(state, seat, models=models) + "\n" + _build_user_prompt(state, seat, models=models)


def _is_structured_reply(text):
    s = (text or "").lstrip()
    if not s or s.startswith(("{", "```")):
        return True
    return bool(re.match(r"^[01]\s*\|", s))


def _decide_seat(state, seat, model_key, publish=None, models=None, shell_tracks=None):
    start = time.monotonic()
    actors = portrait_models(state["seats"], models or {seat: model_key})
    speak = speaker_text(actors, numbered=False)
    if not model_key or model_key == "local" or "|" not in model_key:
        act, thought = choose_heuristic(state, seat)
        act["radio"] = speak(act["radio"])
        return {
            "seat": seat,
            "model": model_key or "local",
            "action": act,
            "thought": thought,
            "response": json.dumps(act, ensure_ascii=False),
            "failed": "",
            "seconds": round(time.monotonic() - start, 2),
            "input_tokens": None,
            "output_tokens": None,
            "reasoning_tokens": None,
            "cached_tokens": None,
        }

    platform, model = model_key.split("|", 1)
    arcade = state.get("mode") == "ricochet"
    if arcade:
        sys_prompt, user_prompt = ricochet.prompts(state, seat, shell_tracks=shell_tracks)
        user_prompt += "\n调侃称呼 " + " ".join(f"{s}={name}" for s, name in roster(actors).items())
    else:
        sys_prompt = _build_system_prompt(state, seat, models=models)
        user_prompt = _build_user_prompt(state, seat, models=models)
    opts = connections.settings(platform, model)
    arcade_pref = dict(opts, mode="off") if opts["mode"] == "auto" else dict(opts)
    limit = min(opts["budget"], 256) if arcade_pref["mode"] == "off" else opts["budget"]
    latest_stream = [""]

    def on_chunk(text):
        latest_stream[0] = text
        if publish and not _is_structured_reply(text):
            publish(seat, text)

    try:
        token = connections.token_for(platform, "")
        text, usage = connections.chat(
            platform,
            token,
            model,
            "",
            limit,
            arcade_pref,
            on_chunk if publish else None,
            messages=[
                {"role": "system", "content": sys_prompt},
                {"role": "user", "content": user_prompt},
            ],
        )
        if arcade:
            act = ricochet.parse_reply(text)
            if act is None:
                raise ValueError("无法解析坦克指令")
        else:
            parsed = _extract_json(text) or {}
            action_name = str(parsed.get("action") or "").strip().lower()
            if action_name not in ACTIONS:
                fb, _ = choose_heuristic(state, seat)
                action_name = fb["action"]
            act = {
                "action": action_name,
                "plan": str(parsed.get("plan") or action_name)[:60],
                "radio": str(parsed.get("radio") or "")[:40],
            }
        if act.get("radio"):
            act["radio"] = speak(act["radio"])
        raw_thought = (usage.get("_thought") or "").strip()
        if not raw_thought and latest_stream[0] and not _is_structured_reply(latest_stream[0]):
            raw_thought = latest_stream[0].strip()
        thought = raw_thought or act["plan"]
        in_tok, out_tok, reason_tok, cached_tok = _extract_usage_tokens(usage)
        return {
            "seat": seat,
            "model": model_key,
            "action": act,
            "thought": thought,
            "response": text or json.dumps(act, ensure_ascii=False),
            "failed": "",
            "seconds": round(time.monotonic() - start, 2),
            "input_tokens": in_tok,
            "output_tokens": out_tok,
            "reasoning_tokens": reason_tok,
            "cached_tokens": cached_tok,
        }
    except Exception as exc:  # noqa: BLE001
        fb, fb_thought = choose_heuristic(state, seat)
        fb["radio"] = speak(fb["radio"])
        in_tok, out_tok, reason_tok, cached_tok = _extract_usage_tokens(getattr(exc, "usage", None))
        return {
            "seat": seat,
            "model": model_key,
            "action": fb,
            "thought": fb_thought,
            "response": "",
            "failed": f"{type(exc).__name__}: {str(exc)[:120]}",
            "seconds": round(time.monotonic() - start, 2),
            "input_tokens": in_tok,
            "output_tokens": out_tok,
            "reasoning_tokens": reason_tok,
            "cached_tokens": cached_tok,
        }


def decide_turn(state, config, publish=None, on_done=None):
    models = (config or {}).get("models") or {}
    alive_seats = [s for s in state["seats"] if state["tanks"][s]["alive"]]
    results = {}
    if not alive_seats:
        return results
    shell_tracks = ricochet.tactics.simulate_shells(state) if state.get("mode") == "ricochet" else None
    with ThreadPoolExecutor(max_workers=min(4, len(alive_seats))) as pool:
        futs = {
            pool.submit(_decide_seat, state, s, models.get(s, "local"), publish, models, shell_tracks): s
            for s in alive_seats
        }
        for fut in as_completed(futs):
            s = futs[fut]
            res = fut.result()
            results[s] = res
            if on_done:
                on_done(s, res)
    return results
