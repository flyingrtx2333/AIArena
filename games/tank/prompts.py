"""Public observations and literal model orders for the ricochet arena."""

import math
import re

from aiarena.cast import expressions
from games.tank import radar
from games.tank.physics import (
    HIT_R,
    MOVE_DIST,
    SHELL_R,
    TANK_R,
    arena_obstacles,
    bearing,
    heading,
    reach,
    shell_speed,
)

_ROLE = "你操控一辆坦克，目标击毁对手并存活。到回合上限仍有多辆车存活则平局。直接出招。"
_RULES = (
    "一击淘汰。各车从起点同时开火，车弹同步移动。炮弹可跨回合飞行，碰墙反弹可自伤，车遇墙滑行。"
    "左上原点，右0°下90°左180°上270°顺时针。"
)
_CONTROLS = "移动角move与炮口角aim独立，均为0至359的整数，move=-1原地。fire决定是否开火。"
_TOOL = "只调用一次submit_turn。"
SYSTEM_PROMPT = _ROLE + _RULES + _CONTROLS + _TOOL
JSON_SYSTEM_PROMPT = _ROLE + _RULES + _CONTROLS + "只提交一个 JSON 对象。"


def order_radio(text, shot):
    if (
        not text
        or text in ("开火", "停火", "无", "-")
        or re.match(r"^\d+\s*[°上下左右]", text)
    ):
        return ""
    if re.search(
        "停火|别开炮|不开火" if shot else "开火|开炮|发射|吃我一炮|火力全开", text
    ):
        return ""
    return text[:40]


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


def _motion(tank):
    if "vx" not in tank or "vy" not in tank:
        return ""
    vx, vy = tank["vx"], tank["vy"]
    dist = math.hypot(vx, vy)
    return f" 上轮向{bearing(vx, vy)}°移{dist:.2f}" if dist > .01 else " 上轮静止"


def turn_report(frame):
    """Summarize a settled frame, using only public motion and projectile IDs."""
    if not frame.get("motion"):
        return ""
    _, starts, shells = frame["motion"][0]
    # Tick zero contains existing shells followed by this turn's launches.
    launched = {owner: sid for sid, owner, *_ in shells}
    parts = []
    for seat, (x, y) in starts.items():
        tank = frame["tanks"][seat]
        # Motion starts are serialized at three decimals. Avoid double rounding
        # them to two, which can make a stationary tank appear to move.
        start, end = f"{x:.3f},{y:.3f}", f"{tank['x']:.3f},{tank['y']:.3f}"
        drive = f"{start}→{end}" if start != end else f"{start}原地"
        shot = f"发#{launched[seat]}@{tank['angle']}°" if tank.get("fired") else "停火"
        parts.append(f"{seat} {drive} {shot}")
        if miss := tank.get("near_miss"):
            parts.append(f"{miss['owner']}#{miss['shell_id']}擦过{seat}")
    for hit in frame.get("events", ()):
        if hit["type"] == "kill":
            parts.append(f"{hit['owner']}#{hit['shell_id']}击毁{hit['seat']}")
    return f"第{frame['turn']}回合 " + " | ".join(parts)


def build_prompts(st, seat, *, protocol="tool", scan=None, arena=None):
    """Every model and retry sees the same battlefield for a given seat."""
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
    if st.get("recent_report"):
        lines.append("【已结算战报】起点→终点，#弹号@开火角\n" + st["recent_report"])
    lines.extend((
        f"【对局程序·第{st['turn'] + 1}回合】上限{st['max_turns']}，新弹速度{shell_speed(st):g}",
        f"我({seat}) {me['x']:.2f},{me['y']:.2f}{_motion(me)} "
        f"炮口{me['angle']}° {radar.clearance(st, seat, arena=arena)}",
    ))
    for s, t in st["tanks"].items():
        if s == seat or not t["alive"]:
            continue
        dx, dy = t["x"] - me["x"], t["y"] - me["y"]
        gap = math.hypot(dx, dy)
        change = ""
        if st["turn"]:
            before = math.hypot(dx - t.get("vx", 0) + me.get("vx", 0),
                                dy - t.get("vy", 0) + me.get("vy", 0))
            if abs(before - gap) >= .01:
                change = f"（上轮{'拉近' if before > gap else '拉远'}{abs(before - gap):.2f}）"
        out_of_range = "，本回合新弹够不到" if gap > reach(st) else ""
        sight = "有墙" if _screened(me, t, st["walls"]) else "无墙"
        lines.append(f"敌({s}) {t['x']:.2f},{t['y']:.2f}{_motion(t)} 炮口{t['angle']}° "
                     f"相距{gap:.2f}{change} 我看敌方位{bearing(dx, dy)}° 车心连线{sight}{out_of_range}")
    arcs = radar.return_arcs(st, seat, None, arena=arena)
    if arcs:
        lines.append(f"原地开火时，aim={arcs}°会反弹回自己(未计拦截，移动后范围会变)")
    lines.append(scan.describe())
    return JSON_SYSTEM_PROMPT if protocol == "json" else SYSTEM_PROMPT, "\n".join(lines)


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


def repair_hint(tools):
    repair = "请只调用一次 submit_turn，" if tools else "请回复 JSON，"
    return repair + "move 为 -1 或 0 至 359 的整数，aim 为 0 至 359 的整数，fire 为布尔值。"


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
    return warning + "请核对风险，重新提交一次最终动作。"
