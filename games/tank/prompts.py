"""Public observations and literal model orders for the ricochet arena."""

import math
import re

from aiarena.cast import expressions
from games.tank.physics import (
    HIT_R,
    MOVE_DIST,
    SHELL_R,
    TANK_R,
    bearing,
    heading,
    reach,
    shell_speed,
    teammates,
)

TEAM_RULES = "A–D 为蓝队，E–H 为红队。炮弹穿过队友，反弹仍可自伤。消灭对方全队即全队获胜，同时全灭或到上限双方仍有车存活则平局。"
_ROLE = "你操控一辆坦克，目标击毁对手并存活。到回合上限仍有多辆车存活则平局。直接出招。"
_RULES = (
    "一击淘汰。各车从起点同时开火，车弹同步移动。炮弹跨回合保持原速，反弹前不伤发射者，反弹后可自伤，车遇墙滑行。"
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


def _shell_marker(shell):
    angle = bearing(shell["vx"], shell["vy"])
    arrow = (">", "v>", "v", "v<", "<", "^<", "^", "^>")[(angle + 22) // 45 % 8]
    return f"{shell['id']}{arrow}"


def _ascii_map(st):
    """Place current tanks and shells inside cells, keeping wall edges intact."""
    width, height = st["width"], st["height"]
    grid = [[" "] * (width * 5 + 1) for _ in range(height * 2 + 1)]
    for x, y, u, v in st["walls"]:
        left, right = sorted((5 * x, 5 * u))
        top, bottom = sorted((2 * y, 2 * v))
        if y == v:
            for i in range(left, right + 1):
                grid[top][i] = "+" if i % 5 == 0 else "-"
        else:
            for j in range(top, bottom + 1):
                grid[j][left] = "+" if j % 2 == 0 else "|"

    seats = {}
    for seat, tank in st["tanks"].items():
        if tank["alive"]:
            cell = int(tank["x"]), int(tank["y"])
            seats[cell] = seats.get(cell, "") + seat
    shells = {}
    for shell in st["shells"]:
        cell = int(shell["x"]), int(shell["y"])
        shells.setdefault(cell, []).append(_shell_marker(shell))

    overflow = []
    for x, y in sorted(seats.keys() | shells.keys()):
        tanks = seats.get((x, y), "")
        markers = shells.get((x, y), ())
        label = tanks + "".join(markers)
        if len(label) > 4:
            label = (tanks + "*")[:4]
            overflow.append(f"* ({x},{y}) " + " ".join(markers))
        grid[2 * y + 1][5 * x + 1:5 * x + 5] = label.center(4)

    lines = ["y\\x " + "".join(f"{i:<5}" for i in range(width + 1)).rstrip()]
    for j, row in enumerate(grid):
        label = f"{j // 2:>3} " if j % 2 == 0 else "    "
        lines.append(label + "".join(row).rstrip())
    return "\n".join(lines + overflow)


def _shells(st, seat):
    shells = st["shells"]
    if not shells:
        return "无在途弹"
    me = st["tanks"][seat]
    lines = ["在途弹 车#弹号 x,y vx,vy(格/回合) 已反弹次数"]
    for b in shells:
        dx, dy = b["x"] - me["x"], b["y"] - me["y"]
        position = f"在我{heading(bearing(dx, dy))}方" if dx or dy else "与我同点"
        owner = "己弹" if b["owner"] == seat else "敌弹"
        if teammates(st, seat, b["owner"]):
            owner = "友弹"
        angle = bearing(b["vx"], b["vy"])
        speed = math.hypot(b["vx"], b["vy"])
        lines.append(f"{b['owner']}#{b['id']} {b['x']:.3f},{b['y']:.3f} "
                     f"{b['vx']:.3f},{b['vy']:.3f} {b['bounces']} | "
                     f"{owner}{position}，距我{math.hypot(dx, dy):.2f}格，"
                     f"向{heading(angle)}{angle}°飞行，速度{speed:.2f}格/回合")
    return "\n".join(lines)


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


def build_prompts(st, seat, *, protocol="tool"):
    """Every model and retry sees the same public battlefield for a given seat."""
    me = st["tanks"][seat]
    limit = st.get("max_bounces")
    bounce_rule = "反弹不限" if limit is None else f"最多反弹{limit}次"
    lines = [
        f"场地{st['width']}×{st['height']}，每回合移动{MOVE_DIST}，{bounce_rule}",
        f"车体半径{TANK_R}，炮弹半径{SHELL_R}，命中距离小于{HIT_R}",
        "【ASCII 地图】横向x，纵向y。- 和 | 是墙，+ 是墙端或接点，大写字母是车。"
        "格内数字是弹号，后缀 > v < ^ 表示右下左上，可组合为斜向。* 格的炮弹另列。精确位置和速度见下方。",
        _ascii_map(st),
    ]
    if st.get("recent_report"):
        lines.append("【已结算战报】起点→终点，#弹号@开火角\n" + st["recent_report"])
    lines.extend((
        f"【对局程序·第{st['turn'] + 1}回合】上限{st['max_turns']}，新弹速度{shell_speed(st):g}",
        f"我({seat}) {me['x']:.3f},{me['y']:.3f}{_motion(me)} "
        f"炮口{me['angle']}°",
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
        role = "友" if teammates(st, seat, s) else "敌"
        lines.append(f"{role}({s}) {t['x']:.3f},{t['y']:.3f}{_motion(t)} 炮口{t['angle']}° "
                     f"相距{gap:.2f}{change} 车心连线{sight}{out_of_range}")
    lines.append(_shells(st, seat))
    system = JSON_SYSTEM_PROMPT if protocol == "json" else SYSTEM_PROMPT
    if st.get("teams"):
        system = system.replace(_ROLE, "你操控一辆坦克参加 4v4。" + TEAM_RULES)
    return system, "\n".join(lines)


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


def retry_notice(truncated):
    reason = "被截断" if truncated else "为空"
    return f"\n【对局程序】上次回复{reason}，直接提交动作即可。"
