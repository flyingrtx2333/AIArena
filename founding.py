"""One opening line per model. Disjoint pools avoid collisions without a second API call."""

import random
import re
from collections import Counter

SLOTS = "ABCDEFGH"
PAINT = {
    "天青": "#54defe",
    "橘焰": "#ff993e",
    "薄荷": "#62efba",
    "紫藤": "#c796ff",
    "绯红": "#ff5867",
    "明黄": "#fada4b",
    "宝蓝": "#558cff",
    "桃粉": "#fa80cc",
    "白银": "#d8e6f4",
    "青柠": "#abe956",
    "翡翠": "#00b88b",
    "琥珀": "#e9b277",
    "雾蓝": "#92bafb",
    "蔷薇": "#da439d",
    "赤铜": "#d56843",
    "靛紫": "#886bff",
}
INSIGNIA = [
    "飞翼",
    "凤凰",
    "新芽",
    "莲花",
    "太阳",
    "星环",
    "山峰",
    "罗盘",
    "闪电",
    "王冠",
    "盾牌",
    "月牙",
    "星门",
    "雪花",
    "三叉戟",
    "彗星",
]


def roster(count):
    if type(count) is not int or not 2 <= count <= len(SLOTS):
        raise ValueError("帝国数量须为 2 至 8")
    return SLOTS[:count]


def model_names(config):
    names = {}
    for c, model in config["models"].items():
        names[c] = (
            "Qwen3 1.7B"
            if model == "local"
            else model.partition("|")[2] or config.get("versions", {}).get(c, model)
        )
    return names


def prepare(s, config):
    names = model_names(config)
    count = Counter(names.values())
    ordinal = Counter()
    rng = random.Random(s["seed"] ^ 0xED69)
    paints = list(PAINT)
    marks = INSIGNIA.copy()
    rng.shuffle(paints)
    rng.shuffle(marks)
    k = len(names)
    for i, (c, n) in enumerate(s["nations"].items()):
        name = names[c]
        ordinal[name] += 1
        prefix = name + (f"-{ordinal[name]}" if count[name] > 1 else "")
        menu = {"colors": paints[i::k], "marks": marks[i::k]}
        n.update(
            prefix=prefix,
            name=prefix + "-待命",
            choices=menu,
            color=PAINT[menu["colors"][0]],
            logo=menu["marks"][0],
        )
    s["target"] = (2 * len(s["stars"]) + 2) // 3


def opening(n):
    if "choices" not in n:
        return "先给你的星际帝国取一个中文名字，首行写国名再写名字。"
    menu = n["choices"]
    return (
        f"先给自己取2至5字的独特中文昵称，不含模型名。从候选中各选一个颜色和徽章。"
        f"颜色可选{'、'.join(menu['colors'])}。徽章可选{'、'.join(menu['marks'])}。"
        "首行严格写四项，以空格隔开：国名 昵称 颜色 徽章。换行后再写计划。\n"
    )


def adopt(n, c, args):
    if "choices" not in n:
        n["name"] = args[0].strip('“”"')[:8] or c
        return
    menu = n.pop("choices")
    raw = " ".join(args[1:])
    nick = re.sub(r"[^一-龥a-zA-Z0-9]", "", args[0])[:10] if args else ""
    if nick in ("中文国号", "名称", "昵称", "国名"):
        nick = ""
    paint = next((x for x in menu["colors"] if x in raw), None)
    logo = next((x for x in menu["marks"] if x in raw), None)
    missing = [
        t for t, val in [("昵称", nick), ("颜色", paint), ("徽章", logo)] if not val
    ]
    paint = paint or menu["colors"][0]
    nick = nick or "帝国" + c
    n.update(
        nick=nick,
        paint=paint,
        color=PAINT[paint],
        logo=logo or menu["marks"][0],
        name=n["prefix"] + "-" + nick,
        defaults=missing,
    )
