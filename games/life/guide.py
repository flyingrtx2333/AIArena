"""An optional, one-shot decision for an existing Sunny Bay resident."""

import json

from aiarena.models import characters, connections

ACTIVITIES = {
    "cook": "做饭，花16，恢复饱腹",
    "wash": "洗漱",
    "snack": "吃水果",
    "nap": "小憩",
    "read": "看书",
    "sleep": "睡七小时",
    "paint": "画画，稿酬48起",
    "work": "写稿，稿酬110起",
    "water": "打理花草",
    "chat": "和室友聊天",
    "joke": "给室友讲笑话",
}
SKILLS = {"art", "writing", "cooking", "garden"}


def _bounded(x, limit=100):
    return type(x) is int and 0 <= x <= limit


def _valid_keys(keys):
    return isinstance(keys, list) and all(isinstance(k, str) and k in ACTIVITIES for k in keys)


def choose(body, *, chat):
    route = body.get("model")
    if not isinstance(route, str) or route not in connections.labels():
        raise ValueError("请在模型中心启用所选模型")
    actor, needs, skills = body.get("actor"), body.get("needs"), body.get("skills")
    choices, history = body.get("choices"), body.get("history")
    if not (
        actor in ("deepseek", "claude")
        and _bounded(body.get("time"), 10**9)
        and _bounded(body.get("money"), 10**9)
        and _bounded(body.get("bond"))
        and isinstance(needs, list) and len(needs) == 5 and all(map(_bounded, needs))
        and isinstance(skills, dict) and skills.keys() == SKILLS
        and all(_bounded(v, 10) for v in skills.values())
        and _valid_keys(history) and len(history) <= 6
        and choices and _valid_keys(choices) and len(choices) == len(set(choices))
    ):
        raise ValueError("无效的住户状态")
    day, minute = divmod(body["time"], 1440)
    state = {
        "时间": f"第{day+1}天 {minute//60:02}:{minute%60:02}",
        "家庭余额": body["money"],
        "友谊": body["bond"],
        "状态（越高越好，满分100）": dict(zip(("饱腹", "精力", "清洁", "乐趣", "社交"), needs)),
        "技能": skills,
        "近期活动": [ACTIVITIES[k] for k in history],
        "可选行动": {k: ACTIVITIES[k] for k in choices},
    }
    provider, model = route.split("|", 1)
    opts = connections.game_settings(provider, model, ceiling=512, game="life")
    system = (
        f"你是晴湾小筑的住户 {actor}，和室友一起生活。{characters.voice(actor)}。"
        '决定下一件想做的事。只返回 JSON 对象 {"action":"可选行动中的英文键","say":"此刻想说的一句话"}。'
        "say 可留空，最多36字，不要输出推理过程。"
    )
    reply, _ = chat(
        provider, connections.token_for(provider, ""), model, "", opts["budget"], opts,
        single_attempt=True,
        messages=[
            {"role": "system", "content": system},
            {"role": "user", "content": json.dumps(state, ensure_ascii=False)},
        ],
    )
    try:
        data = json.loads(reply[reply.index("{"):reply.rindex("}") + 1])
    except (AttributeError, ValueError):
        raise ValueError("模型未返回可用行动") from None
    if (not isinstance(data, dict) or data.get("action") not in choices
            or not isinstance(data.get("say", ""), str)):
        raise ValueError("模型未返回可用行动")
    return {"action": data["action"], "say": " ".join(data.get("say", "").split())[:36]}
