"""One opening line per model. Disjoint pools avoid collisions without a second API call."""

import random
import re
from collections import Counter

from aiarena.models.model_names import family, stand_in

SLOTS = "ABCDEFGHIJKLMNOPQRSTUVWXYZΓΔΘΛΣΩ"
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
EXTENDED = {f"星辉{i+1}":"#"+color for i,color in enumerate("77d4a7 ef9446 e271b7 78a6cf 94c56b 5ba8ac fdce93 d48993 8caef8 f78951 c0a159 77bcec ef7968 8cd6c3 a680c3 f6eb72".split())}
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


BRANDS = [
    ("deepseek", "DeepSeek", r"deepseek"),
    ("qwen", "通义千问", r"qwen|qwq|qvq"),
    ("zhipu", "智谱", r"glm|zhipu|chatglm"),
    ("hunyuan", "混元", r"hunyuan|\bhy[0-9]|hy-"),
    ("nvidia", "NVIDIA", r"nvidia|nemotron"),
    ("openai", "OpenAI", r"\bgpt-|chatgpt|\bo[134](?:-|\b)|openai"),
    ("claude", "Claude", r"claude|anthropic"),
    ("gemini", "Gemini", r"gemini|gemma"),
    ("kimi", "Kimi", r"kimi|moonshot"),
    ("minimax", "MiniMax", r"minimax|abab"),
    ("grok", "Grok", r"grok|xai"),
    ("meta", "Meta", r"llama|(?:^|[/:])(?:meta[-_ ]?)?muse(?=$|[-_. :])"),
    ("inkling", "Inkling", r"(?:^|[/:])(?:thinking[-_ ]?machines[-_ ]?)?inkling(?=$|[-_. :])"),
    ("solar", "Solar", r"(?:^|[/:])(?:upstage[-_ ]?)?solar(?=$|[-_. :])"),
    ("mistral", "Mistral", r"mistral|mixtral|codestral|devstral"),
    ("doubao", "豆包", r"doubao|seed-"),
    ("stepfun", "阶跃星辰", r"stepfun|\bstep-"),
    ("baichuan", "百川", r"baichuan"),
    ("yi", "零一万物", r"\byi-"),
    ("cohere", "Cohere", r"cohere|command-"),
]


def brand_for(model_name):
    raw = (model_name or "").lower().partition("|")[2] or (model_name or "").lower()
    for slug, label, pattern in BRANDS:
        if re.search(pattern, raw):
            return slug, label
    return None


def roster(count):
    if type(count) is not int or not 2 <= count <= len(SLOTS):
        raise ValueError("帝国数量须为 2 至 32")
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
    if len(names)>16:
        paints.extend(EXTENDED)
        marks.extend(INSIGNIA)
    rng.shuffle(paints)
    rng.shuffle(marks)
    k = len(names)
    for i, (c, n) in enumerate(s["nations"].items()):
        name = names[c]
        ordinal[name] += 1
        prefix = name + (f"-{ordinal[name]}" if count[name] > 1 else "")
        actor = stand_in(config["models"][c])
        brand = (actor, family(actor)) if actor else brand_for(name)
        if brand:
            slug, label = brand
            menu = {"colors": paints[i::k]}
            n.update(
                prefix=prefix,
                name=prefix + "-待命",
                choices=menu,
                color=(PAINT | EXTENDED)[menu["colors"][0]],
                brand=slug,
                logo=label,
            )
        else:
            menu = {"colors": paints[i::k], "marks": marks[i::k]}
            n.update(
                prefix=prefix,
                name=prefix + "-待命",
                choices=menu,
                color=(PAINT | EXTENDED)[menu["colors"][0]],
                logo=menu["marks"][0],
            )
    s["target"] = (2 * len(s["stars"]) + 2) // 3


def opening(n):
    if "choices" not in n:
        return "先给你的星际帝国取一个中文名字，首行写国名再写名字。"
    menu = n["choices"]
    if "marks" not in menu:
        return (
            f"先给自己取2至5字的独特中文昵称，不含模型名。从候选中选一个颜色。"
            f"颜色可选{'、'.join(menu['colors'])}。"
            "首行严格写三项，以空格隔开：国名 昵称 颜色。换行后再写计划。\n"
        )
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
    if "marks" not in menu:
        missing = [t for t, val in [("昵称", nick), ("颜色", paint)] if not val]
        paint = paint or menu["colors"][0]
        nick = nick or "帝国" + c
        n.update(
            nick=nick,
            paint=paint,
            color=(PAINT | EXTENDED)[paint],
            name=n["prefix"] + "-" + nick,
            defaults=missing,
        )
        return
    logo = next((x for x in menu["marks"] if x in raw), None)
    missing = [
        t for t, val in [("昵称", nick), ("颜色", paint), ("徽章", logo)] if not val
    ]
    paint = paint or menu["colors"][0]
    nick = nick or "帝国" + c
    n.update(
        nick=nick,
        paint=paint,
        color=(PAINT | EXTENDED)[paint],
        logo=logo or menu["marks"][0],
        name=n["prefix"] + "-" + nick,
        defaults=missing,
    )
