"""Public observations and literal model orders for both rulesets."""

import json
import math
import re

from aiarena.cast import expressions
from aiarena.models.model_names import portrait_models, roster, speaker_text
from games.tank import radar
from games.tank.engine import ACTIONS, SIZE, map_ascii, order_radio
from games.tank.physics import (
    HIT_R,
    MOVE_DIST,
    SHELL_R,
    TANK_R,
    arena_obstacles,
    bearing,
    heading,
    shell_speed,
)

_ROLE = "你操控一辆坦克，目标击毁对手并存活。对局程序已计算来弹。按直觉立即出招，别列算式。"
_RULES = (
    "一击淘汰。各车同时先射后移，碰墙反弹可自伤，遇墙滑行。"
    "左上原点，右0°下90°左180°上270°顺时针。"
)
_CONTROLS = "移动角move与炮口角aim独立，均为0至359的整数，move=-1原地。fire决定是否开火。"
_TOOL = "只调用一次submit_turn。"
SYSTEM_PROMPT = _ROLE + _RULES + _CONTROLS + _TOOL
JSON_SYSTEM_PROMPT = _ROLE + _RULES + _CONTROLS + "只提交一个 JSON 对象。"


def direct_action(args):
    """Translate a validated order without predicting, ranking or correcting it."""
    move = None if args["move"] == -1 else args["move"]
    aim, fire = args["aim"], args["fire"]
    drive = "原地" if move is None else f"向{heading(move)}移动 {move}°"
    shot = f"开火 {aim}°" if fire else f"停火，炮口 {aim}°"
    return {
        "move": move, "aim": aim, "fire": fire,
        "plan": f"{drive} · {shot}",
        "radio": order_radio(args.get("radio", "").strip(), fire),
        **expressions.public(args),
    }


def _wall_map(walls):
    """Group collinear segments without closing gaps or dropping outer walls."""
    horizontal, vertical = {}, {}
    for x, y, u, v in walls:
        if y == v:
            horizontal.setdefault(y, []).append((min(x, u), max(x, u)))
        else:
            vertical.setdefault(x, []).append((min(y, v), max(y, v)))

    def spans(groups):
        return " ".join(
            f"{axis}[" + ",".join(f"{lo}-{hi}" for lo, hi in sorted(parts)) + "]"
            for axis, parts in sorted(groups.items())
        ) or "无"

    return f"横墙段 y[x范围] {spans(horizontal)}\n竖墙段 x[y范围] {spans(vertical)}"


def _screened(a, b, walls):
    """Whether a wall touches the line between the two current tank centres."""
    x, y = a["x"], a["y"]
    dx, dy = b["x"] - x, b["y"] - y
    left, right = sorted((x, b["x"]))
    top, bottom = sorted((y, b["y"]))
    for x1, y1, x2, y2 in walls:
        # For an axis-aligned wall, overlapping bounds plus endpoints on
        # opposite sides of the sight line also covers collinear contact.
        if max(x1, x2) < left or min(x1, x2) > right:
            continue
        if max(y1, y2) < top or min(y1, y2) > bottom:
            continue
        if (dx * (y1 - y) - dy * (x1 - x)) * (dx * (y2 - y) - dy * (x2 - x)) <= 0:
            return True
    return False


def build_prompts(st, seat, *, protocol="tool", scan=None, models=None, arena=None):
    """Every model and retry sees the same battlefield for a given seat."""
    if st.get("mode") != "ricochet":
        return (_build_system_prompt(st, seat, models, protocol=protocol),
                _build_user_prompt(st, seat, models))
    me = st["tanks"][seat]
    arena = arena or arena_obstacles(st)
    scan = scan or radar.observe(st, seat, arena=arena)
    limit = st.get("max_bounces")
    bounce_rule = "反弹不限" if limit is None else f"最多反弹{limit}次"
    lines = [
        f"场地{st['width']}×{st['height']}，每回合移动{MOVE_DIST}，{bounce_rule}",
        f"车体半径{TANK_R}，炮弹半径{SHELL_R}，命中距离小于{HIT_R}",
        _wall_map(st["walls"]),
    ]
    lines.extend((
        f"【对局程序·第{st['turn'] + 1}回合】上限{st['max_turns']}，新弹速度{shell_speed(st):g}",
        f"我({seat}) {me['x']:.2f},{me['y']:.2f} 炮口{me['angle']}° {radar.clearance(st, seat, arena=arena)}",
    ))
    for s, t in st["tanks"].items():
        if s == seat or not t["alive"]:
            continue
        dx, dy = t["x"] - me["x"], t["y"] - me["y"]
        vx, vy = t.get("vx", 0), t.get("vy", 0)
        dist = math.hypot(vx, vy)
        motion = f"上轮向{bearing(vx, vy)}°移{dist:.1f}" if dist > .01 else "上轮静止"
        sight = "有墙" if _screened(me, t, st["walls"]) else "无墙"
        lines.append(f"敌({s}) {t['x']:.2f},{t['y']:.2f} {motion} 炮口{t['angle']}° "
                     f"相距{math.hypot(dx, dy):.2f} 我看敌方位{bearing(dx, dy)}° 车心连线{sight}")
    arcs = radar.return_arcs(st, seat, None, arena=arena)
    if arcs:
        lines.append(f"原地开火时，aim={arcs}°会反弹回自己(未计拦截，移动后范围会变)")
    lines.append(scan.describe())
    return JSON_SYSTEM_PROMPT if protocol == "json" else SYSTEM_PROMPT, "\n".join(lines)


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


def event_note(moment, topic, radio, grammar, faces):
    if not moment:
        return ""
    note = f"\n【上一回合】{moment}。"
    if radio:
        topic = topic or "说说此刻的感受"
        note += f"填 radio，像跟朋友开黑，{topic}。脱口而出几个字，别复述事件、解说或报名字。填 expression。"
    else:
        note += "可用 expression 表达此刻的情绪。"
    if grammar:
        note += " ".join(k + expressions.NAMES[k] for k in faces)
    return note


def json_system(state, seat, models):
    if state.get("mode") == "ricochet":
        return JSON_SYSTEM_PROMPT
    return _build_system_prompt(state, seat, models, protocol="json")


def repair_hint(arcade, tools):
    repair = "请只调用一次 submit_turn，" if tools else "请回复 JSON，"
    return repair + ("move 为 -1 或 0 至 359 的整数，aim 为 0 至 359 的整数，fire 为布尔值。"
                     if arcade else f"action 必须取 {', '.join(ACTIONS)} 之一。")


def review_hint(warning, previous, reviews):
    if not warning or not reviews:
        return warning
    prior = ""
    if previous:
        move, aim = previous
        shot = "停火" if aim is None else f"aim={aim}°开火"
        prior = f"上次已预警move={-1 if move is None else move}、{shot}。"
    return f"最后一次复核。{prior}{warning}"


def resume_notice(warning, interruption):
    return f"\n【对局程序】继续同一回合。{warning}{interruption}只提交最终动作。"


def retry_notice(warning, truncated):
    reason = "被截断" if truncated else "为空"
    return f"\n【对局程序】{warning}上次回复{reason}，直接提交动作即可。"


def confirm_hint(warning):
    return warning + "由你决定，重复原动作即确认。只提交一次指令。"
