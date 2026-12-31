"""First-person vision in, short sequences of simultaneous motor controls out."""

import base64
import json
import math
import time

from aiarena.models import connections

MODELS = ("workbuddy_4080:kimi-k3.2-flash", "workbuddy_4080:deepseek-v4.1-flash")
NAMES = ("Kimi", "DeepSeek")
PROVIDER = "flyingrtx"
JPEG = "data:image/jpeg;base64,"

SYSTEM = """你在一个有重力和碰撞的世界里。图像是你现在双眼朝向看到的景象。没有任务、分工或分数，你自己决定做什么。听见的话只是别人说的话。
只输出 JSON {"steps":[...],"say":"","note":""}。say 是说出口的一句中文，最多48字，沉默用空串。note 可选，只给自己留下本次所见的简短记录，最多60字。不写分析或旁白。
steps 是1到5段按顺序执行的身体控制。每段是一个非空对象，只填需要的控制字段，值为数字或数字数组，同段同时执行。未指定的姿势和握力会保持。每段只允许 s、turn、pitch、move、bend、left、right、mouth 八个键。say 和 note 只能放在最外层。
s 为持续秒数 0.25 到 6，默认1。turn 为向右转的角度，负值向左，范围±180。pitch 为视线向下的绝对角度，负值向上，范围 -60 到 85。
move 是 [右移米数,前进米数]，负值向左或后，每段最多6米。移动受地形、时间和体力限制。bend 是身体下蹲程度0至1。
left 和 right 分别控制左、右手。可用 [右偏,前伸,离脚底高,握力]，前三项单位米，右偏和前伸各在 -1 至 1 之间，负数分别表示向左、向后，离脚底高 -0.35 至 2.1。握力 0 至 1，0松开，1握紧。两肩在身体两侧约0.24米，站立肩高1.28米，蹲到底肩高0.55米，臂长约0.73米。
手也可用 [画面横坐标,画面纵坐标,握力]，三项都在0到1之间，以本次所见初始图像左上为[0,0]、右下为[1,1]，向该处伸手，够不到时只伸到臂长。只有接触才能施力，手的移动和握力共同影响物体。
mouth 是嘴张开的程度0至1。站立嘴高约1.52米，下蹲约0.79米。身体反馈以下次实际感觉为准。"""


def number(n, low, high):
    return type(n) in (float, int) and low <= n <= high and math.isfinite(n)


def clean(s, limit):
    return (
        isinstance(s, str)
        and len(s) <= limit
        and s.isprintable()
        and "<" not in s
        and ">" not in s
    )


def valid_frame(url):
    """Allow baseline camera JPEGs only, never a client-selected remote URL."""
    if not isinstance(url, str) or not url.startswith(JPEG) or len(url) > 180000:
        return False
    try:
        raw = base64.b64decode(url[len(JPEG) :], validate=True)
    except ValueError:
        return False
    if not raw.startswith(b"\xff\xd8") or not raw.endswith(b"\xff\xd9"):
        return False
    pos = 2
    found = False
    while pos + 4 < len(raw) and raw[pos] == 255:
        marker = raw[pos + 1]
        size = int.from_bytes(raw[pos + 2 : pos + 4], "big")
        if size < 2 or pos + 2 + size >= len(raw):
            return False
        if marker == 0xDA:
            return found and pos + size + 4 < len(raw)
        if marker == 0xC0:
            if (
                found
                or size != 17
                or raw[pos + 4 : pos + 10] != b"\x08\x01\x68\x02\x80\x03"
            ):
                return False
            found = True
        elif marker not in (0xDB, 0xC4, 0xDD, 0xE0, 0xE1, 0xE2, 0xEE):
            return False
        pos += 2 + size
    return False


def validate(body):
    if not isinstance(body, dict) or set(body) != {
        "seat",
        "turn",
        "frame",
        "body",
        "surroundings",
        "posture",
        "hands",
        "memory",
    }:
        raise ValueError("无效的个人感知")
    seat, turn = body["seat"], body["turn"]
    if (
        type(seat) is not int
        or seat not in (0, 1)
        or type(turn) is not int
        or not 1 <= turn <= 10000000
    ):
        raise ValueError("无效的居民或时段")
    if not valid_frame(body["frame"]):
        raise ValueError("缺失或无效的第一人称画面")
    for key, count in (("body", 4), ("surroundings", 3), ("hands", 2), ("memory", 12)):
        items = body[key]
        if (
            not isinstance(items, list)
            or len(items) > count
            or (key != "memory" and len(items) != count)
            or not all(clean(v, 100) and v for v in items)
        ):
            raise ValueError("无效的个人感受")
    posture = body["posture"]
    if (
        not isinstance(posture, list)
        or len(posture) != 3
        or not number(posture[0], -60, 85)
        or not all(number(n, 0, 1) for n in posture[1:])
    ):
        raise ValueError("无效的姿势")
    return seat, turn


RANGES = {
    "s": (0.25, 6),
    "turn": (-180, 180),
    "pitch": (-60, 85),
    "bend": (0, 1),
    "mouth": (0, 1),
}


def validate_step(step, index):
    prefix = f"第{index}段"
    if (
        not isinstance(step, dict)
        or not step
        or set(step) - RANGES.keys() - {"move", "left", "right"}
    ):
        raise ValueError(prefix + "身体控制字段无效")
    for key, limits in RANGES.items():
        if key in step and not number(step[key], *limits):
            raise ValueError(prefix + key + "超出范围")
    if "move" in step:
        delta = step["move"]
        if (
            not isinstance(delta, list)
            or len(delta) != 2
            or not all(number(n, -6, 6) for n in delta)
            or math.hypot(*delta) > 6.01
        ):
            raise ValueError(prefix + "移动超出范围")
    for side in ("left", "right"):
        if side not in step:
            continue
        label = "左手" if side == "left" else "右手"
        hand = step[side]
        if (
            not isinstance(hand, list)
            or len(hand) not in (3, 4)
            or not number(hand[-1], 0, 1)
        ):
            raise ValueError(prefix + label + "姿势或握力无效")
        if len(hand) == 3 and not all(number(n, 0, 1) for n in hand[:2]):
            raise ValueError(prefix + label + "画面坐标超出范围")
        if len(hand) == 4 and not (
            number(hand[0], -1, 1)
            and number(hand[1], -1, 1)
            and number(hand[2], -0.35, 2.1)
        ):
            raise ValueError(prefix + label + "空间坐标超出范围")


def parse(text):
    text = text.strip()
    if text.startswith("```") and text.endswith("```"):
        text = text.partition("\n")[2][:-3].strip()
    try:
        data = json.loads(text)
    except (ValueError, RecursionError) as exc:
        raise ValueError("未收到身体控制") from exc
    steps = data.get("steps") if isinstance(data, dict) else None
    if not isinstance(steps, list) or not 1 <= len(steps) <= 5:
        raise ValueError("需要1至5段身体控制")
    for i, step in enumerate(steps, 1):
        validate_step(step, i)
    say = data.get("say", "")
    if not clean(say, 48):
        raise ValueError("发言超出范围")
    result = {"steps": steps, "say": say}
    observation = data.get("note", "")
    if observation and clean(observation, 60):
        result["note"] = observation
    return result


def choose(body, *, chat):
    seat, turn = validate(body)
    model = MODELS[seat]
    if f"{PROVIDER}|{model}" not in connections.labels():
        raise ValueError(f"未启用 WorkBuddy {NAMES[seat]} 线路")
    wind, ground, sounds = body["surroundings"]
    pitch, bend, mouth = body["posture"]
    personal = {
        "我": NAMES[seat],
        "身体感受": "，".join(body["body"]),
        "风": wind,
        "脚下": ground,
        "听见": sounds,
        "视线下倾": pitch,
        "下蹲": bend,
        "张口": mouth,
        "左手": body["hands"][0],
        "右手": body["hands"][1],
        "记得": body["memory"],
    }
    messages = [
        {"role": "system", "content": SYSTEM},
        {
            "role": "user",
            "content": [
                {"type": "text", "text": json.dumps(personal, ensure_ascii=False)},
                {"type": "image_url", "image_url": {"url": body["frame"]}},
            ],
        },
    ]
    deadline = connections.request_deadline.set(time.monotonic() + 75)
    try:
        opts = connections.game_settings(PROVIDER, model, game="newworld", ceiling=2048)
        text, usage = chat(
            PROVIDER,
            connections.token_for(PROVIDER, ""),
            model,
            "",
            connections.capped(opts["budget"], 2048),
            opts,
            messages=messages,
            response_format={"type": "json_object"},
            single_attempt=True,
        )
    except Exception as exc:
        raise ValueError(f"WorkBuddy {NAMES[seat]} 视觉请求失败，请重试") from exc
    finally:
        connections.request_deadline.reset(deadline)
    if usage.get("_finish") in ("length", "content_filter", "max_tokens"):
        raise ValueError("模型未返回完整动作")
    return {
        "turn": turn,
        "seat": seat,
        "model": model,
        "action": parse(text),
    }
