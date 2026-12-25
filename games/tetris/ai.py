"""AI decision layer for Tetris Arena with cloud SSE streaming and heuristic fallback."""

import json
import re
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

import connections
from games.tetris.engine import board_ascii, board_metrics, legal_placements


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


def _select_candidates(options, limit=12):
    """Pick diverse top candidate placements so LLMs can weigh clear vs flatness."""
    if len(options) <= limit:
        return options
    picked = []
    seen = set()

    def add(item):
        key = (item["rot"], item["x"])
        if key not in seen and len(picked) < limit:
            seen.add(key)
            picked.append(item)

    # Always include highest line-clear option first if any
    clears = [o for o in options if o["lines_cleared"] > 0]
    clears.sort(key=lambda o: (-o["lines_cleared"], -o["score_heuristic"]))
    for c in clears[:3]:
        add(c)
    for o in options:
        add(o)
        if len(picked) >= limit:
            break
    return picked


def choose_heuristic(board, piece_type, pending_garbage=0):
    options = legal_placements(board, piece_type)
    if not options:
        return {"rot": 0, "x": 0, "plan": "无合法落点", "taunt": ""}, "无合法落点，即将顶出。"
    if pending_garbage >= 2:
        # Prefer clearing lines urgently to cancel garbage
        best = max(options, key=lambda o: (o["lines_cleared"] > 0, o["lines_cleared"], o["score_heuristic"]))
    else:
        best = options[0]
    lines = best["lines_cleared"]
    if lines >= 4:
        plan = f"四连消 {piece_type} · 狂轰干扰行"
        taunt = "接好四排干扰行！"
    elif lines >= 2:
        plan = f"{lines} 连消压制对手"
        taunt = "干扰行压境，接招！"
    elif lines == 1:
        plan = "单消减压并保持平整"
        taunt = ""
    else:
        plan = f"稳控堆高（最大 {best['max_height']}，空洞 {best['holes']}）"
        taunt = ""
    thought = (
        f"当前 {piece_type} 型方块，评估 {len(options)} 个合法落点。"
        f"选用旋转 {best['rot']}、列 {best['x']}："
        f"消行 {lines}，最高 {best['max_height']}，空洞 {best['holes']}，平整度 {best['bumpiness']}。"
    )
    return {"rot": best["rot"], "x": best["x"], "plan": plan, "taunt": taunt}, thought


def _short_model(key):
    if not key or key == "local":
        return "本地启发式"
    name = key.split("|", 1)[-1]
    if ":" in name:
        name = name.split(":", 1)[-1]
    if "/" in name:
        name = name.rsplit("/", 1)[-1]
    return name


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
    self_name = _short_model((models or {}).get(seat, "local"))
    opp_names = [
        f"{_short_model((models or {}).get(s, 'local'))}({s}号)"
        for s in state["seats"]
        if s != seat
    ]
    return (
        f"你是俄罗斯方块竞技场 {seat} 号选手（模型：{self_name}），对手：{', '.join(opp_names) or '无'}。\n"
        "规则：消2/3/4行发1/2/4排干扰行（连击+1）；未消行时待压底干扰行从底部顶起。\n"
        "候选格式：编号:r旋转x列 消 高 洞 崎 分。\n"
        '快速街机对战：极简思考（50字内），直接输出单行JSON：{"choice":编号,"plan":"10字内策略","taunt":"10字内挑衅/回怼，用模型名称呼对手"}。'
    )


def _build_user_prompt(state, seat, piece_type, next_pieces, candidates, models=None):
    p = state["players"][seat]
    heights, max_h, _, holes, bump = board_metrics(p["board"])
    opps = []
    for s in state["seats"]:
        if s == seat:
            continue
        op = state["players"][s]
        opp_name = _short_model((models or {}).get(s, "local"))
        _, omh, _, _, _ = board_metrics(op["board"])
        st = f"活 高{omh} 分{op['score']} 待{op['garbage_pending']}" if op["alive"] else "淘汰"
        if op["alive"] and op.get("taunt"):
            st += f' 喊:「{op["taunt"]}」'
        opps.append(f"{opp_name}({s}):{st}")
    cand_lines = [
        f"{idx}:r{c['rot']}x{c['x']} 消{c['lines_cleared']} 高{c['max_height']} 洞{c['holes']} 崎{c['bumpiness']} 分{c['score_heuristic']}"
        for idx, c in enumerate(candidates)
    ]
    return (
        f"T{state['turn'] + 1}/{state['max_turns']} 块:{piece_type} 下:{''.join(next_pieces)}\n"
        f"我:分{p['score']} 消{p['lines']} 连{p['combo']} 待{p['garbage_pending']} 高{max_h} 洞{holes} 崎{bump} 列{heights}\n"
        f"{board_ascii(p['board'], top_rows=6)}\n"
        f"敌:" + " | ".join(opps) + "\n"
        f"选0-{len(candidates) - 1}:\n" + "\n".join(cand_lines)
    )


def _build_prompt(state, seat, piece_type, next_pieces, candidates, models=None):
    return (
        _build_system_prompt(state, seat, models=models)
        + "\n"
        + _build_user_prompt(state, seat, piece_type, next_pieces, candidates, models=models)
    )


def _decide_seat(state, seat, model_key, publish=None, models=None):
    p = state["players"][seat]
    turn_idx = state["turn"]
    queue = state["queue"]
    piece_type = queue[turn_idx % len(queue)]
    next_pieces = [queue[(turn_idx + i) % len(queue)] for i in range(1, 4)]

    start = time.monotonic()
    if not model_key or model_key == "local" or "|" not in model_key:
        act, thought = choose_heuristic(p["board"], piece_type, p["garbage_pending"])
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

    options = legal_placements(p["board"], piece_type)
    candidates = _select_candidates(options, 6)
    if not candidates:
        act = {"rot": 0, "x": 0, "plan": "无合法落点", "taunt": ""}
        return {
            "seat": seat,
            "model": model_key,
            "action": act,
            "thought": "无合法落点",
            "response": "",
            "failed": "",
            "seconds": round(time.monotonic() - start, 2),
            "input_tokens": None,
            "output_tokens": None,
            "reasoning_tokens": None,
            "cached_tokens": None,
        }

    platform, model = model_key.split("|", 1)
    sys_prompt = _build_system_prompt(state, seat, models=models)
    user_prompt = _build_user_prompt(state, seat, piece_type, next_pieces, candidates, models=models)
    opts = connections.settings(platform, model)
    arcade_pref = dict(opts, mode="off") if opts["mode"] == "auto" else dict(opts)
    limit = min(opts["budget"], 256) if arcade_pref["mode"] == "off" else opts["budget"]
    latest_stream = [""]

    def on_chunk(text):
        latest_stream[0] = text
        if publish and not (text or "").lstrip().startswith("{"):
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
        parsed = _extract_json(text) or {}
        choice = parsed.get("choice")
        if isinstance(choice, str) and choice.isdigit():
            choice = int(choice)
        if not isinstance(choice, int) or not (0 <= choice < len(candidates)):
            m = re.search(r"\b(\d+)\b", text or "")
            choice = int(m.group(1)) if m and int(m.group(1)) < len(candidates) else 0
        chosen = candidates[choice]
        act = {
            "rot": chosen["rot"],
            "x": chosen["x"],
            "plan": str(parsed.get("plan") or f"落点 {choice}")[:60],
            "taunt": str(parsed.get("taunt") or "")[:40],
        }
        raw_thought = (usage.get("_thought") or "").strip()
        if not raw_thought and latest_stream[0] and not latest_stream[0].lstrip().startswith("{"):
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
    except Exception as exc:  # noqa: BLE001 - fallback cleanly and report error
        fallback, fb_thought = choose_heuristic(p["board"], piece_type, p["garbage_pending"])
        in_tok, out_tok, reason_tok, cached_tok = _extract_usage_tokens(getattr(exc, "usage", None))
        return {
            "seat": seat,
            "model": model_key,
            "action": fallback,
            "thought": fb_thought,
            "response": "",
            "failed": f"{type(exc).__name__}: {str(exc)[:120]}",
            "seconds": round(time.monotonic() - start, 2),
            "input_tokens": in_tok,
            "output_tokens": out_tok,
            "reasoning_tokens": reason_tok,
            "cached_tokens": cached_tok,
        }


def decide_turn(state, config, publish=None, on_ready=None):
    """Run all alive players' decisions in parallel."""
    models = (config or {}).get("models") or {}
    alive_seats = [s for s in state["seats"] if state["players"][s]["alive"]]
    results = {}
    if not alive_seats:
        return results
    with ThreadPoolExecutor(max_workers=min(4, len(alive_seats))) as pool:
        futs = {
            pool.submit(_decide_seat, state, s, models.get(s, "local"), publish, models): s
            for s in alive_seats
        }
        for fut in as_completed(futs):
            s = futs[fut]
            results[s] = fut.result()
            if on_ready:
                on_ready(s, results[s])
    return {s: results[s] for s in alive_seats}
