"""Each tank is controlled exclusively by its configured player."""

import json
import re
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

import connections
from games import expressions
from games.router_pricing import metering
from games.model_names import portrait_models, roster, speaker_text
from games.tank import ricochet, tactics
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
            act["radio"] = speaker_text(actors, numbered=False)(act["radio"])
        return record(
            action=act, thought=thought, response=json.dumps(act, ensure_ascii=False)
        )

    if not isinstance(model_key, str) or "|" not in model_key:
        return record(error="席位未配置有效模型")
    platform, model = model_key.split("|", 1)
    if not platform or not model:
        return record(error="席位未配置有效模型")
    try:
        preference = connections.game_settings(platform, model)
        token = connections.token_for(platform, "")
    except ValueError:
        return record(error="请检查模型配置和凭据")

    limit = preference["budget"]
    if arcade:
        system, prompt = tactics.build_prompts(state, seat, choices=choices)
        prompt += "\n调侃称呼 " + " ".join(f"{s}={name}" for s, name in roster(actors).items())
        count = len(choices.menu)
        if not count:
            return record(error="当前没有可选指令")
        valid = "、".join(str(i) for i in range(1, count + 1))
        repair = f"刚才的指令无效。只输出一个数字，可选 {valid}。"
        if (
            connections.is_lan(platform)
            and preference["mode"] == "off"
            and connections.profiles.get(platform, {}).get("gbnf")
        ):
            digit = f"[1-{count}]" if count > 1 else '"1"'
            preference["grammar"] = (
                "root ::= "
                + digit
                + r' ("|" [一-龥] [一-龥0-9，。！？、…,.!?~]{0,15})?'
                + "\n"
            )
    else:
        system = _build_system_prompt(state, seat, models=models)
        prompt = _build_user_prompt(state, seat, models=models)
        repair = '刚才的指令无效。只返回合法的 {"action":"动作"}。'

    if not preference.get("grammar"):
        system += expressions.SHORT_HINT if arcade else expressions.JSON_HINT

    def on_chunk(text):
        if publish and not _is_structured_reply(text):
            publish(seat, text)

    # At most one correction, by the same player on the same frame. Never
    # reinterpret missing, ambiguous or truncated replies as a legal move.
    truncated = False
    for attempt in range(2):
        start = time.monotonic()
        if truncated and preference["mode"] == "auto":
            # Leave room for a visible order when reasoning consumed the
            # arcade cap. Keep the user's ceiling, effort and retry count.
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
                messages=[
                    {"role": "system", "content": system},
                    {
                        "role": "user",
                        "content": prompt + ("\n" + repair if attempt else ""),
                    },
                ],
            )
        except connections.EmptyReply as exc:
            failed = record(error="模型未返回完整指令", usage=exc.usage)
            truncated = exc.finish in ("length", "max_tokens")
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
        act = choices.parse(text) if arcade else _classic_action(text)
        if not act or truncated or finish in ("content_filter", "tool_calls"):
            failed = record(
                error="模型未返回完整指令" if truncated else "指令无效",
                response=json.dumps(
                    {"raw": text, "rejected": True}, ensure_ascii=False
                ),
                usage=usage,
            )
            if finish == "content_filter":
                return failed
            continue

        if act["radio"]:
            act["radio"] = speaker_text(actors, numbered=False)(act["radio"])
        response = json.dumps(
            {**act, "raw": text, "adjusted": False}, ensure_ascii=False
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
