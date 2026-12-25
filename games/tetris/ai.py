"""AI decision layer for Tetris Arena with cloud SSE streaming and heuristic fallback."""

import json
import re
import time
from concurrent.futures import ThreadPoolExecutor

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


def _build_prompt(state, seat, piece_type, next_pieces, candidates):
    p = state["players"][seat]
    heights, max_h, _, holes, bump = board_metrics(p["board"])
    opps = []
    for s in state["seats"]:
        if s == seat:
            continue
        op = state["players"][s]
        _, omh, _, _, _ = board_metrics(op["board"])
        st = f"存活 最高{omh} 分{op['score']} 待压底干扰行{op['garbage_pending']}" if op["alive"] else "已淘汰"
        if op["alive"] and op.get("taunt"):
            st += f' 喊话:「{op["taunt"]}」'
        opps.append(f"- {s}: {st}")
    cand_lines = [
        f"{idx}: 旋{c['rot']} 列{c['x']} -> 消{c['lines_cleared']}行 | 最高{c['max_height']} 空洞{c['holes']} 崎岖{c['bumpiness']} 评分{c['score_heuristic']}"
        for idx, c in enumerate(candidates)
    ]
    return (
        f"你是俄罗斯方块竞技场中的 {seat} 号 AI。请用中文简洁思考（控制在 150 字以内），"
        f"然后仅输出一个 JSON 对象：{{\"choice\": 编号, \"plan\": \"12字内策略\", \"taunt\": \"挑衅或回怼对手(12字内)\"}}。\n"
        f"规则：消2/3/4行向对手发送1/2/4排底部干扰行，连击额外+1；若本回合未消行，待压底干扰行将从底部顶起。\n"
        f"回合 {state['turn'] + 1}/{state['max_turns']} | 当前方块: {piece_type} | 后续: {' '.join(next_pieces)}\n"
        f"我方状态: 积分{p['score']} 消行{p['lines']} 连击{p['combo']} 待压底干扰行{p['garbage_pending']} 最高{max_h} 空洞{holes} 崎岖{bump}\n"
        f"各列高度: {heights}\n"
        f"盘面顶视:\n{board_ascii(p['board'])}\n"
        f"对手状态:\n" + ("\n".join(opps) or "无") + "\n"
        f"候选落点（选编号 0-{len(candidates) - 1}）：\n" + "\n".join(cand_lines)
    )


def _decide_seat(state, seat, model_key, publish=None):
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
        }

    options = legal_placements(p["board"], piece_type)
    candidates = _select_candidates(options, 12)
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
        }

    platform, model = model_key.split("|", 1)
    prompt = _build_prompt(state, seat, piece_type, next_pieces, candidates)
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
    except Exception as exc:  # noqa: BLE001 - fallback cleanly and report error
        fallback, fb_thought = choose_heuristic(p["board"], piece_type, p["garbage_pending"])
        return {
            "seat": seat,
            "model": model_key,
            "action": fallback,
            "thought": fb_thought,
            "response": "",
            "failed": f"{type(exc).__name__}: {str(exc)[:120]}",
            "seconds": round(time.monotonic() - start, 2),
            "input_tokens": None,
            "output_tokens": None,
            "reasoning_tokens": None,
        }


def decide_turn(state, config, publish=None):
    """Run all alive players' decisions in parallel."""
    models = (config or {}).get("models") or {}
    alive_seats = [s for s in state["seats"] if state["players"][s]["alive"]]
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
