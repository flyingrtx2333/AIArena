"""AI decision layer for Tank Arena with cloud SSE streaming and tactical heuristic fallback."""

import json
import re
import time
from concurrent.futures import ThreadPoolExecutor

import connections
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


def _build_prompt(state, seat):
    t = state["tanks"][seat]
    enemies = []
    for s in state["seats"]:
        if s == seat:
            continue
        ot = state["tanks"][s]
        if ot["alive"]:
            line = f"- {s}: ({ot['x']},{ot['y']}) HP={ot['hp']} 护盾={ot['shield']} 击杀={ot['kills']}"
            if ot.get("radio"):
                line += f' 电台:「{ot["radio"]}」'
            enemies.append(line)
        else:
            enemies.append(f"- {s}: 已摧毁")
    pus = [f"{p['kind']}@({p['x']},{p['y']})" for p in state.get("powerups", [])]
    return (
        f"你是坦克大战竞技场的 {seat} 号指挥官。请用中文简洁思考（150字内），"
        f"然后仅输出一个 JSON 对象：{{\"action\": \"动作\", \"plan\": \"12字内意图\", \"radio\": \"可选电台(12字内)\"}}。\n"
        f"合法动作: {', '.join(ACTIONS)}\n"
        f"图例: #钢墙 B砖墙(可摧毁) ~水(可飞弹) %草丛 +补给 *炮弹 A/B/C/D坦克\n"
        f"回合 {state['turn'] + 1}/{state['max_turns']} | 风暴缩进: {state['storm_inset']} (安全坐标 {state['storm_inset']}..{SIZE - 1 - state['storm_inset']})\n"
        f"我方({seat}): 坐标({t['x']},{t['y']}) 朝向{t['dir']} HP={t['hp']}/{t['max_hp']} 冷却={t['cd']} 护盾={t['shield']} 连发={t['rapid']} 击杀={t['kills']} 积分={t['score']}\n"
        f"敌方:\n" + "\n".join(enemies) + "\n"
        f"场上补给: {', '.join(pus) or '无'}\n"
        f"地图:\n{map_ascii(state)}"
    )


def _decide_seat(state, seat, model_key, publish=None):
    start = time.monotonic()
    if not model_key or model_key == "local" or "|" not in model_key:
        act, thought = choose_heuristic(state, seat)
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
        }

    platform, model = model_key.split("|", 1)
    prompt = _build_prompt(state, seat)
    latest_stream = [""]

    def on_chunk(text):
        latest_stream[0] = text
        if publish and not (text or "").lstrip().startswith("{"):
            publish(seat, text)

    try:
        token = connections.token_for(platform, "")
        text, usage = connections.chat(
            platform, token, model, prompt, None, None, on_chunk if publish else None
        )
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
        raw_thought = (usage.get("_thought") or "").strip()
        if not raw_thought and latest_stream[0] and not latest_stream[0].lstrip().startswith("{"):
            raw_thought = latest_stream[0].strip()
        thought = raw_thought or act["plan"]
        in_tok = usage.get("prompt_tokens") if isinstance(usage.get("prompt_tokens"), int) else None
        out_tok = usage.get("completion_tokens") if isinstance(usage.get("completion_tokens"), int) else None
        details = usage.get("completion_tokens_details") or {}
        reason_tok = details.get("reasoning_tokens") if isinstance(details.get("reasoning_tokens"), int) else None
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
        }
    except Exception as exc:  # noqa: BLE001
        fb, fb_thought = choose_heuristic(state, seat)
        return {
            "seat": seat,
            "model": model_key,
            "action": fb,
            "thought": fb_thought,
            "response": "",
            "failed": f"{type(exc).__name__}: {str(exc)[:120]}",
            "seconds": round(time.monotonic() - start, 2),
            "input_tokens": None,
            "output_tokens": None,
            "reasoning_tokens": None,
        }


def decide_turn(state, config, publish=None):
    models = (config or {}).get("models") or {}
    alive_seats = [s for s in state["seats"] if state["tanks"][s]["alive"]]
    results = {}
    if not alive_seats:
        return results
    with ThreadPoolExecutor(max_workers=min(4, len(alive_seats))) as pool:
        futs = {
            pool.submit(_decide_seat, state, s, models.get(s, "local"), publish): s
            for s in alive_seats
        }
        for fut, s in futs.items():
            results[s] = fut.result()
    return results
