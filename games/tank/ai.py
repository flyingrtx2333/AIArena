"""Each tank is controlled exclusively by its configured player."""

import json
import re
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from typing import NamedTuple

from aiarena.models.model_names import route_key
from aiarena.cast import expressions
from aiarena.models import connections
from aiarena.models.model_names import portrait_models, roster, speaker_text
from aiarena.models.router_pricing import metering
from games.tank import radar, reactions, ricochet, tactics, traces, turn_tool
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


def _build_system_prompt(state, seat, models=None, *, protocol="tool"):
    names = roster(portrait_models(state["seats"], models))
    self_name = names[seat]
    opp_names = [f"{names[s]}({s}号)" for s in state["seats"] if s != seat]
    submission = "调用一次 submit_turn 提交动作。"
    if protocol != "tool":
        submission = f"只提交一个 JSON 对象，action 取 {', '.join(ACTIONS)}。"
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


def _is_structured_reply(text):
    return (text or "").lstrip().startswith(("{", "```"))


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
    parsed = text if isinstance(text, dict) else _extract_json(text)
    if not isinstance(parsed, dict) or parsed.get("action") not in ACTIONS:
        return None
    return {
        "action": parsed["action"],
        "plan": str(parsed.get("plan") or parsed["action"])[:60],
        "radio": str(parsed.get("radio") or "")[:40],
        **expressions.public(parsed),
    }


def _incomplete_reason(finish, limit):
    if finish == "content_filter":
        return "模型回复被过滤"
    if finish in ("length", "max_tokens"):
        return f"模型未返回完整指令 · 输出被截断（上限 {limit} token）"
    return "模型回复为空"


def _with_feedback(messages, text, calls, raw, hint, *, warning=False):
    feedback = turn_tool.feedback(text, calls, raw, hint, warning=warning)
    if feedback[0]["role"] == "user" and messages[-1]["role"] in ("user", "tool"):
        tail = dict(messages[-1], content=messages[-1]["content"] + "\n" + feedback[0]["content"])
        return [*messages[:-1], tail]
    return messages + feedback


def _event_note(moment, radio, grammar, faces):
    if not moment:
        return ""
    note = f"\n【上一回合】{reactions.MOMENTS[moment][0]}。"
    if radio:
        topic = reactions.TOPICS.get(moment, "说说此刻的感受")
        note += f"填 radio，像跟朋友开黑，{topic}。脱口而出几个字，别复述事件、解说或报名字。填 expression。"
    else:
        note += "可用 expression 表达此刻的情绪。"
    if grammar:
        note += " ".join(k + expressions.NAMES[k] for k in faces)
    return note


MAX_REVIEWS = 2


class TurnResume(NamedTuple):
    warning: str = ""
    interruption: str = ""
    reviews: int = 0
    previous: tuple = ()


@dataclass
class AttemptState:
    warning: str = ""
    interruption: str = ""
    reviews: int = 0
    previous: tuple = ()
    technical_retries: int = 0
    last_failure: dict | None = None
    truncated: bool = False
    empty: bool = False
    action_only: bool = False

    def retry(self, failure, *, truncated=False, empty=False):
        self.last_failure = failure
        if self.technical_retries >= 1:
            return False
        self.technical_retries += 1
        self.truncated, self.empty = truncated, empty
        return True


def _review_order(state, seat, act, previous, reviews):
    # A new line, expression or idle barrel angle does not change the trajectory.
    proposal = (act["move"], act["aim"] if act["fire"] else None)
    if proposal == previous:
        return "", proposal
    warning = ricochet.action_warning(state, seat, act, check_stall=not reviews)
    if warning and reviews:
        prior = ""
        if previous:
            move, aim = previous
            shot = "停火" if aim is None else f"aim={aim}°开火"
            prior = f"上次已预警move={-1 if move is None else move}、{shot}。"
        warning = f"最后一次复核。{prior}{warning}"
    return warning, proposal


def _decide_seat(
    state, seat, model_key, publish=None, models=None, local_options=None, on_attempt=None,
    *, resumed=None,
):
    start = time.monotonic()
    arcade = state.get("mode") == "ricochet"

    actors = portrait_models(state["seats"], models or {seat: model_key})
    moment = reactions.moment(state, seat)
    radio = bool(moment and seat == reactions.speaker(state))

    sends = []

    def record(**kwargs):
        row = _result(seat, model_key or "", start, **kwargs)
        if on_attempt:
            # Keep the private exchange out of live updates and replay state.
            on_attempt(seat, dict(row, trace=traces.encode(sends, token)) if sends else row)
        return row

    if model_key == "local":
        if arcade:
            act = (local_options or tactics.options(state, seat)).choose()
            thought = act["plan"]
        else:
            act, thought = choose_heuristic(state, seat)
            act["radio"] = speaker_text(actors, numbered=False)(act["radio"]) if radio else ""
        return record(
            action=act, thought=thought, response=json.dumps(act, ensure_ascii=False)
        )

    if not isinstance(model_key, str) or "|" not in model_key:
        return record(error="席位未配置有效模型")
    platform, model = route_key(model_key).split("|", 1)
    if not platform or not model:
        return record(error="席位未配置有效模型")
    scan = radar.observe(state, seat) if arcade else None
    try:
        saved = connections.game_settings(platform, model, ceiling=None, game="tank")
        token = connections.token_for(platform, "")
    except ValueError:
        return record(error="请检查模型配置和凭据")

    faces = reactions.MOMENTS[moment][1] if moment else ()
    previous = state["tanks"][seat].get("expression")
    faces = tuple(name for name in faces if name != previous)
    use_grammar = (arcade and connections.is_lan(platform) and saved["mode"] == "off"
                   and connections.profiles.get(platform, {}).get("gbnf"))
    parse_action = tactics.direct_action if arcade else _classic_action

    def frame(action_only):
        acting = radio and not action_only
        choices = () if action_only else faces
        prefs = dict(saved)
        if use_grammar:
            prefs["grammar"] = turn_tool.grammar(acting, choices)
        protocol, tool, request = turn_tool.submission(
            platform, model, prefs, arcade=arcade, radio=acting, faces=choices
        )
        if arcade:
            system, prompt = tactics.build_prompts(state, seat, protocol=protocol, scan=scan)
        else:
            system = _build_system_prompt(state, seat, models=models, protocol=protocol)
            prompt = _build_user_prompt(state, seat, models=models)
        if not action_only:
            prompt += _event_note(moment, radio, use_grammar, choices)
        messages = [{"role": "system", "content": system}, {"role": "user", "content": prompt}]
        return messages, tool, request, prefs

    def on_chunk(text):
        if publish and not _is_structured_reply(text):
            publish(seat, text)

    # A technical repair is independent of reviewing a valid proposal.
    # Resuming must not replenish reviews or execute a pending warning.
    attempt = AttemptState(*TurnResume(*(resumed or ())))
    attempt.action_only = bool(attempt.warning or attempt.interruption)
    messages, tool, request, preference = frame(attempt.action_only)
    if attempt.action_only:
        messages[1]["content"] += (
            f"\n【对局程序】继续同一回合。{attempt.warning}{attempt.interruption}只提交最终动作。"
        )
    while True:
        if attempt.truncated or attempt.empty:
            # Rebuild both messages and schema together. In particular, do not
            # put a new notice before an older tool call or replay acting fields.
            attempt.action_only = True
            messages, tool, request, preference = frame(attempt.action_only)
            reason = "被截断" if attempt.truncated else "为空"
            messages[1]["content"] += f"\n【对局程序】{attempt.warning}上次回复{reason}，直接提交动作即可。"
        limit = saved["budget"]
        if saved["mode"] != "on" and not saved.get("game_budget"):
            # Airborne shells are public to every seat. A round can need
            # two-turn planning even when this particular tank is safe now.
            extra = saved["mode"] == "auto" and (
                attempt.truncated or attempt.interruption or (arcade and state["shells"])
            )
            limit = min(limit, 2048 if extra else 1024)
        preference = dict(preference, budget=limit)
        if attempt.technical_retries and publish:
            publish(seat, "等待原模型重新出招…")
        if "tools" in request and len(messages) > 2:
            json_system = (tactics.JSON_SYSTEM_PROMPT if arcade else
                           _build_system_prompt(state, seat, models=models, protocol="json"))
            request = dict(request, tool_fallback=turn_tool.plain_history(messages, tool, json_system))
        start = time.monotonic()
        try:
            with traces.capture() as sends:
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
            failed = record(error=_incomplete_reason(exc.finish, limit), usage=exc.usage)
            if exc.finish == "content_filter":
                return failed
            if not attempt.retry(failed, truncated=exc.finish in ("length", "max_tokens"), empty=True):
                break
            continue
        except connections.PlatformError as exc:
            reason = f"模型服务 HTTP {exc.status}" if exc.status else {
                "stream_error": "模型流式服务异常",
                "stream_incomplete": "模型流式响应提前结束",
                "network": "模型连接中断",
                "response": "模型服务响应格式错误",
            }.get(exc.category, "模型服务响应异常")
            failed = record(error=reason, usage=exc.usage)
            # The shared transport already retries 503. Never loop on auth,
            # quota, or configuration failures.
            if exc.status == 429 or not connections.retryable(exc):
                return failed
            if not attempt.retry(failed):
                break
            continue
        except (TimeoutError, ConnectionError):
            if not attempt.retry(record(error="模型连接中断或超时")):
                break
            continue
        except Exception as exc:  # noqa: BLE001 - record errors without provider secrets
            return record(
                error=f"模型调用失败 · {type(exc).__name__}",
                usage=getattr(exc, "usage", None),
            )

        finish = usage.get("_finish")
        attempt.truncated = finish in ("length", "max_tokens")
        calls = usage.get("_tool_calls")
        attempt.empty = not text and not calls
        act, raw = turn_tool.parse(text, calls, tool, parse_action, token)
        if not act or attempt.truncated or finish == "content_filter":
            incomplete = attempt.truncated or attempt.empty or finish == "content_filter"
            failed = record(
                error=_incomplete_reason(finish, limit) if incomplete else "指令无效",
                response=json.dumps(
                    {"raw": raw, "rejected": True}, ensure_ascii=False
                ),
                usage=usage,
            )
            if finish == "content_filter":
                return failed
            if not attempt.retry(failed, truncated=attempt.truncated, empty=attempt.empty):
                break
            if not attempt.truncated and not attempt.empty:
                repair = "请只调用一次 submit_turn，" if "tools" in request else "请回复 JSON，"
                repair += ("move 为 -1 或 0 至 359 的整数，aim 为 0 至 359 的整数，fire 为布尔值。"
                           if arcade else f"action 必须取 {', '.join(ACTIONS)} 之一。")
                messages = _with_feedback(messages, text, calls, raw, repair)
            continue

        if arcade and attempt.reviews < MAX_REVIEWS:
            # Repeating the order confirms it. Only a changed, lethal order
            # can prompt a second review, never another blocked drive alone.
            attempt.warning, attempt.previous = _review_order(state, seat, act, attempt.previous, attempt.reviews)
            if attempt.warning:
                attempt.reviews += 1
                if attempt.reviews == MAX_REVIEWS:
                    # Keep only the current tool exchange. The earlier warning
                    # may have different conditional angles or the same call ID.
                    messages, tool, request, preference = frame(attempt.action_only)
                # This was a well-formed proposal, not a failed provider call.
                # Mark it uncommitted so a pause cannot turn it into an order.
                record(
                    thought=(usage.get("_thought") or "").strip() or act["plan"],
                    response=json.dumps(
                        {"raw": raw, "rejected": True, "action_warning": attempt.warning,
                         "reviewed_order": attempt.previous},
                        ensure_ascii=False,
                    ),
                    usage=usage,
                )
                if publish:
                    publish(seat, attempt.warning + "等待原模型重新决定…")
                hint = attempt.warning + "由你决定，重复原动作即确认。只提交一次指令。"
                messages = _with_feedback(messages, text, calls, raw, hint, warning=True)
                continue

        if attempt.action_only or not radio or len(act["radio"]) > turn_tool.RADIO_ACCEPT_LIMIT:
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
    assert attempt.last_failure is not None
    return attempt.last_failure


def decide_turn(
    state, config, publish=None, on_done=None, *, pending=None, on_attempt=None, resumed=None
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
    local = {s for s in missing if models.get(s) == "local"}
    options = tactics.turn_options(state) if local and state.get("mode") == "ricochet" else {}
    with ThreadPoolExecutor(max_workers=min(4, len(missing))) as pool:
        futs = {
            pool.submit(
                _decide_seat,
                state,
                s,
                models.get(s),
                publish,
                models,
                options.get(s) if s in local else None,
                on_attempt,
                resumed=(resumed or {}).get(s),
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
