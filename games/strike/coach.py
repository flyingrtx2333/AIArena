"""Optional between-round tactics. Both human and CPU fighters use the browser simulation."""

import json
import re

from aiarena.models.model_names import route_key
from aiarena.models import connections, catalog

STYLES = ("nova", "rush", "fang", "veil", "arc", "frost")
TACTICS = ("balanced", "press", "zone", "counter")
PROMPT = (
    "你是实时格斗教练。根据双方流派、血量、气量和上一轮结果选择本轮战术。"
    "nova远波 rush突进 fang擒拿 veil架返 arc浮空 frost地波。"
    "战术 balanced均衡 press近身压制 zone拉开距离 counter防反。"
    "只返回一个战术英文单词。"
)


def advise(request, *, chat=None):
    key = request["model"]
    if not isinstance(key, str) or (key != route_key(key) and key not in catalog.MODELS):
        raise ValueError("请在模型中心启用所选模型")
    key = route_key(key)
    if key not in connections.labels():
        raise ValueError("请在模型中心启用所选模型")
    platform, model = key.split("|", 1)
    info = {}
    for side in ("self", "enemy"):
        data = request[side]
        if data["style"] not in STYLES:
            raise ValueError("未知流派")
        hp, power = data["hp"], data["power"]
        if (
            type(hp) is not int
            or type(power) is not int
            or not (1 <= hp <= 1000 and 0 <= power <= 300)
        ):
            raise ValueError("无效对局")
        info[side] = [data["style"], hp, power]
    if request["last"] not in ("win", "loss", "draw", "first"):
        raise ValueError("无效赛果")
    info["last"] = request["last"]
    options = connections.game_settings(platform, model, ceiling=None, game="strike")
    reply, usage = (chat or connections.chat)(
        platform,
        connections.token_for(platform, ""),
        model,
        "",
        options["budget"] if options.get("game_budget") else connections.capped(options["budget"], 256),
        options,
        messages=[
            {"role": "system", "content": PROMPT},
            {"role": "user", "content": json.dumps(info, separators=(",", ":"))},
        ],
    )
    choices = re.findall(r"\b(?:balanced|press|counter|zone)\b", reply.lower())
    if len(choices) != 1:
        raise ValueError("模型未返回明确战术")
    return {
        "tactic": choices[0],
        "tokens": usage.get("total_tokens")
        or (usage.get("completion_tokens") or 0) + (usage.get("prompt_tokens") or 0),
    }
