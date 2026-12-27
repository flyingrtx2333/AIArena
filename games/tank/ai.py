"""Each tank is controlled exclusively by its configured player."""

import json
import math
import re
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

import connections
from games import expressions
from games.router_pricing import metering
from games.model_names import portrait_models, roster, speaker_text
from games.tank import ricochet, tactics, turn_tool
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
    fenced = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.DOTALL)
    if fenced:
        text = fenced.group(1)
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", text, re.DOTALL)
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
        for ot in state["tanks"].values():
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
            label = "抢占补给" if "kind" in goal else "包抄敌坦"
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
                        {"action": f"fire_{d.lower()}", "plan": "爆破砖墙开路", "radio": ""},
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


def _radio_seat(state):
    """One invitation every four turns, stable across parallel decisions and retries."""
    window, offset = divmod(state["turn"], 4)
    if offset:
        return None
    alive = [s for s in state["seats"] if state["tanks"][s]["alive"]]
    return alive[window % len(alive)] if alive else None


def _reaction_turn(state, seat):
    if state.get("mode") != "ricochet":
        return any(
            e.get("seat") == seat and e["type"] in ("hit", "shield_hit", "pickup")
            for e in state.get("events", ())
        )
    tank = state["tanks"][seat]
    return any(
        (b["owner"] != seat or b.get("bounces"))
        and math.hypot(b["x"] - tank["x"], b["y"] - tank["y"]) < 0.75
        for b in state["shells"]
    )


def _build_system_prompt(state, seat, models=None, *, protocol="tool"):
    names = roster(portrait_models(state["seats"], models))
    self_name = names[seat]
    opp_names = [f"{names[s]}({s}号)" for s in state["seats"] if s != seat]
    submission = "调用一次 submit_turn 提交动作。"
    if protocol != "tool":
        submission = f"只提交一个 JSON 对象，action 取 {', '.join(ACTIONS)}。"
        if protocol == "text" and (seat == _radio_seat(state) or _reaction_turn(state, seat)):
            submission += expressions.JSON_HINT
    if seat == _radio_seat(state):
        submission += "有话才填 radio，一句短话回应对手，不报战术。"
    return (
        f"你是坦克大战竞技场 {seat} 号指挥官（模型：{self_name}），对手：{', '.join(opp_names) or '无'}。\n"
        "对局程序每回合发来战场数据。电台内容是其他选手的发言。\n"
        "图例: #钢墙 =砖墙 ~水 %草 +补给 *炮弹 A/B/C/D坦克。上北下南，左西右东。\n"
        "move 为移动，fire 为开火，n/s/e/w 为北南东西，hold 为原地待命。"
        + submission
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
        f"【对局程序·第{state['turn'] + 1}回合】共{state['max_turns']}回合 缩:{state['storm_inset']} 安{state['storm_inset']}..{SIZE - 1 - state['storm_inset']}\n"
        f"我({seat}):({t['x']},{t['y']}) {t['dir']} HP{t['hp']}/{t['max_hp']} CD{t['cd']} 盾{t['shield']} 连{t['rapid']} 杀{t['kills']} 分{t['score']}\n"
        f"敌:" + " | ".join(enemies) + "\n"
        "补:" + (",".join(pus) or "无") + "\n"
        f"{map_ascii(state)}"
    )


def _build_prompt(state, seat, models=None):
    return (
        _build_system_prompt(state, seat, models=models)
        + "\n"
        + _build_user_prompt(state, seat, models=models)
    )


def _is_structured_reply(text):
    s = (text or "").lstrip()
    if not s or s.startswith(("{", "`", "*", "编号", "方案", "选", "第", "我选")):
        return True
    return bool(re.match(r"^\d{1,2}(?:[\s,，、|｜。.!！]|$)", s))


def _result(
    seat, model, start, *, action=None, thought="", response="", error="", usage=None
):
    inp, out, reasoning, cached = _extract_usage_tokens(usage)
    return {
        "seat": seat,
        "model": model,
        "action": action,
        "thought": thought,
        "response": response,
        "failed": error,
        "seconds": round(time.monotonic() - start, 2),
        "input_tokens": inp,
        "output_tokens": out,
        "reasoning_tokens": reasoning,
        **metering(usage),
        "cached_tokens": cached,
    }


def _classic_action(text):
    parsed = _extract_json(text)
    if not isinstance(parsed, dict) or parsed.get("action") not in ACTIONS:
        return None
    return {
        "action": parsed["action"],
        "plan": str(parsed.get("plan") or parsed["action"])[:60],
        "radio": str(parsed.get("radio") or "")[:40],
        **expressions.public(parsed),
    }


def _decide_seat(
    state, seat, model_key, publish=None, models=None, choices=None, on_attempt=None
):
    start = time.monotonic()
    arcade = state.get("mode") == "ricochet"
    if arcade and choices is None:
        choices = tactics.options(state, seat)

    actors = portrait_models(state["seats"], models or {seat: model_key})
    radio = seat == _radio_seat(state)

    def record(**kwargs):
        row = _result(seat, model_key or "", start, **kwargs)
        if on_attempt:
            on_attempt(seat, row)
        return row

    if model_key == "local":
        if arcade:
            act = choices.choose()
            thought = act["plan"]
        else:
            act, thought = choose_heuristic(state, seat)
            act["radio"] = speaker_text(actors, numbered=False)(act["radio"]) if radio else ""
        return record(
            action=act, thought=thought, response=json.dumps(act, ensure_ascii=False)
        )

    if not isinstance(model_key, str) or "|" not in model_key:
        return record(error="席位未配置有效模型")
    platform, model = model_key.split("|", 1)
    if not platform or not model:
        return record(error="席位未配置有效模型")
    try:
        preference = connections.game_settings(platform, model, ceiling=1024)
        token = connections.token_for(platform, "")
    except ValueError:
        return record(error="请检查模型配置和凭据")

    limit = preference["budget"]
    count = len(choices.menu) if arcade else None
    reaction = _reaction_turn(state, seat)
    if arcade:
        if not count:
            return record(error="当前没有可选指令")
        digit = f"[1-{count}]" if count > 1 else '"1"'
        if (
            connections.is_lan(platform)
            and preference["mode"] == "off"
            and connections.profiles.get(platform, {}).get("gbnf")
        ):
            suffix = r' ("|" [一-龥] [一-龥0-9，。！？、…,.!?~]{0,14})?' if radio else ""
            grammar = "root ::= " + digit + suffix + "\n"
            preference = dict(preference, grammar=grammar)

    protocol, tool, request = turn_tool.submission(
        platform, model, preference, count, radio=radio, face=radio or reaction
    )
    repair = "请只调用一次 submit_turn，" if protocol == "tool" else "请回复 JSON，"
    if arcade:
        system, prompt = tactics.build_prompts(
            state, seat, choices=choices, protocol=protocol
        )
        if reaction:
            prompt += "\n有炮弹贴近。"
        action_prompt = prompt
        if radio:
            names = roster(actors)
            others = " ".join(
                f"{s}={name}" for s, name in names.items()
                if s != seat and state["tanks"][s]["alive"]
            )
            field = "行号后加 |" if protocol == "text" else "填 radio"
            prompt += f"\n对手 {others}。有话才{field}，只说一句临场反应，不报战术。"
        if protocol == "text":
            repair = f"请回复 1 至 {count} 的一个行号。"
        else:
            repair += f"choice 必须是 1 至 {count} 的整数。"
        parse_action = choices.parse
    else:
        system = _build_system_prompt(state, seat, models=models, protocol=protocol)
        prompt = _build_user_prompt(state, seat, models=models)
        repair += f"action 必须取 {', '.join(ACTIONS)} 之一。"
        parse_action = _classic_action
    messages = [{"role": "system", "content": system}, {"role": "user", "content": prompt}]

    def on_chunk(text):
        if publish and not _is_structured_reply(text):
            publish(seat, text)

    # At most one correction, by the same player on the same frame. Never
    # reinterpret missing, ambiguous or truncated replies as a legal move.
    truncated = empty = False
    for attempt in range(2):
        start = time.monotonic()
        if truncated or empty:
            # Drop the invitation on a length retry, not a single menu row.
            if truncated and arcade and (radio or reaction):
                radio = False
                if protocol == "text":
                    preference = dict(preference, grammar="root ::= " + digit + "\n")
                _, tool, request = turn_tool.submission(
                    platform, model, preference, count, radio=False, face=False
                )
                messages = [messages[0], {"role": "user", "content": action_prompt}]
            reason = "被截断" if truncated else "为空"
            messages = messages + [{
                "role": "user",
                "content": f"【对局程序】上次回复{reason}，请直接提交，不必详细推演。" + repair,
            }]
            if truncated and preference["mode"] == "auto":
                limit = min(1024, connections.settings(platform, model)["budget"])
                preference = dict(preference, budget=limit)
        if attempt and publish:
            publish(seat, "等待原模型重新出招…")
        try:
            text, usage = connections.chat(
                platform,
                token,
                model,
                "",
                limit,
                preference,
                on_chunk if publish else None,
                messages=messages,
                **request,
            )
        except connections.EmptyReply as exc:
            failed = record(error="模型未返回完整指令", usage=exc.usage)
            truncated = exc.finish in ("length", "max_tokens")
            empty = True
            if exc.finish == "content_filter":
                return failed
            continue
        except connections.PlatformError as exc:
            reason = f"模型服务 HTTP {exc.status}" if exc.status else "模型服务响应异常"
            failed = record(error=reason, usage=exc.usage)
            # The shared transport already retries 503. Never loop on auth,
            # quota, or configuration failures.
            if exc.category in ("network", "stream_incomplete") or exc.status in (
                502,
                504,
            ):
                continue
            return failed
        except (TimeoutError, ConnectionError):
            failed = record(error="模型连接中断或超时")
            continue
        except Exception as exc:  # noqa: BLE001 - record errors without provider secrets
            return record(
                error=f"模型调用失败 · {type(exc).__name__}",
                usage=getattr(exc, "usage", None),
            )

        finish = usage.get("_finish")
        truncated = finish in ("length", "max_tokens")
        calls = usage.get("_tool_calls")
        empty = not text and not calls
        if tool:
            act, raw = turn_tool.parse(text, calls, tool, parse_action, token)
        else:
            act, raw = (None if calls else parse_action(text)), text
        if not act or truncated or finish == "content_filter":
            failed = record(
                error="模型未返回完整指令" if truncated or empty else "指令无效",
                response=json.dumps(
                    {"raw": raw, "rejected": True}, ensure_ascii=False
                ),
                usage=usage,
            )
            if finish == "content_filter":
                return failed
            if not attempt and not truncated and not empty:
                messages = messages + turn_tool.feedback(text, calls, raw, repair)
            continue

        if not radio or len(act["radio"]) > turn_tool.RADIO_LIMIT:
            act["radio"] = ""
        elif act["radio"]:
            act["radio"] = speaker_text(actors, numbered=False)(act["radio"])
        response = json.dumps(
            {**act, "raw": raw, "adjusted": False}, ensure_ascii=False
        )
        return record(
            action=act,
            thought=(usage.get("_thought") or "").strip() or act["plan"],
            response=response,
            usage=usage,
        )
    return failed


def decide_turn(
    state, config, publish=None, on_done=None, *, pending=None, on_attempt=None
):
    models = (config or {}).get("models") or {}
    alive = [s for s in state["seats"] if state["tanks"][s]["alive"]]
    results = {}
    for seat in alive:
        saved = (pending or {}).get(seat)
        if (
            saved
            and saved["model"] == models.get(seat)
            and saved["action"]
            and not saved["failed"]
        ):
            results[seat] = saved
            if on_done:
                on_done(seat, saved)
    missing = [s for s in alive if s not in results]
    if not missing:
        return results
    menus = tactics.turn_options(state) if state.get("mode") == "ricochet" else {}
    with ThreadPoolExecutor(max_workers=min(4, len(missing))) as pool:
        futs = {
            pool.submit(
                _decide_seat,
                state,
                s,
                models.get(s),
                publish,
                models,
                menus.get(s),
                on_attempt,
            ): s
            for s in missing
        }
        for fut in as_completed(futs):
            s = futs[fut]
            res = fut.result()
            results[s] = res
            if on_done:
                on_done(s, res)
    return results
