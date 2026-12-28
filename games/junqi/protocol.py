"""Bounded function calling for a single masked turn. No cross-seat session state."""

import json

from aiarena.models import connections
from games.junqi import atlas, orders

VERSION = 4
SUBMIT = "submit_move"
# Wire names and arguments are a fixed vocabulary. No caller-provided seat, path
# or board is ever used to execute a query.
READS = {
    "compare_moves": (
        "比较",
        "仅补查未在重点对照列出的走法，比较反击与接应。对照内编号已有完整结果，不会再算",
        ("moves",),
    ),
    "inspect_piece": ("棋子", "查该子战史、身份可能性及疑标", ("cell",)),
    "find_route": ("路线", "查己子到目标的路线", ("start", "goal")),
    "threats": ("威胁", "查能攻到该格的子", ("cell",)),
    "recall": ("回忆", "从指定步回看八步", ("turn",)),
    "simulate_moves": (
        "试算",
        "在相同可行暗局中推演候选，可请求深入思考",
        ("moves", "deep"),
    ),
    "breach": ("拆雷", "查目标雷区的清障路线", ("cell",)),
}


def enabled(model):
    return model.startswith(
        ("openai|", "gemini|", "flyingrtx|workbuddy_", "openrouter|")
    )


def start(messages, view):
    if view.get("facts"):
        prompt = atlas.instructions(view) + (
            "直接调用submit_move定案，或先查一轮，最多三个查询。收到结果后只调用一次submit_move。"
        )
        return [dict(messages[0], content=prompt), *messages[1:]]
    prompt = (
        atlas.instructions(view)
        + "你可直接submit_move，或主动查一轮需要的新证据。重点对照等同已查compare_moves，补查只填新编号。争旗、兑子或拆雷拿不准时可用simulate_moves深入推演。收到结果或复核后只调用submit_move定案。"
    )
    return [dict(messages[0], content=prompt), *messages[1:]]


def request(platform, view, messages, wire, *, final, correction, speech, probe):
    """Use the same legal menu and full evidence in either transport."""
    size = len(view["routes"])
    if wire:
        # Keep the definitions byte-identical across both passes. Gateways
        # rejecting named choice fall back to the corresponding JSON transcript.
        choice = (
            {"type": "function", "function": {"name": SUBMIT}}
            if final
            else "auto"
            if platform == "openai"
            else "required"
        )
        return {
            "messages": wire,
            "tools": functions(facts=view.get("facts", False)),
            "tool_choice": choice,
            "tool_fallback": messages,
        }
    return dict(
        messages=messages,
        **orders.format_for(
            platform,
            count=size,
            routes=None if view["atlas"] else view["routes"],
            speech=speech,
            recipients=[
                name for s, name in view["names"].items() if s != view["active"]
            ],
            probe=probe,
            correction=correction,
            consult=view["atlas"] or not final,
            stable=view["atlas"] and not correction,
        ),
    )


def function(name, description, fields):
    return {
        "type": "function",
        "function": {
            "name": name,
            "description": description,
            "parameters": {
                "type": "object",
                "properties": fields,
                "required": list(fields),
                "additionalProperties": False,
            },
        },
    }


def functions(*, facts=False):
    text = {"type": "string"}
    integer = {"type": "integer"}
    result = [
        function(
            SUBMIT,
            "提交唯一走法。move 是菜单整数编号",
            {
                "move": {**integer, "minimum": 1},
                "plan": text,
                "mind": {"type": "array", "items": text},
                "tactic": text,
            },
        )
    ]
    for name, (_, description, keys) in READS.items():
        if facts:
            description = {
                "compare_moves": "按编号查全部交战分支、可能反击与反吃，最多四手",
                "simulate_moves": "按编号展开交战、反击和旗前变化，其他棋静止。deep 请求加深推理",
                "breach": "查各工兵和炸弹到目标的静态通路",
            }.get(name, description)
        fields = {
            k: (
                {"type": "array", "items": integer, "minItems": 1, "maxItems": 4}
                if k == "moves"
                else {"type": "boolean"}
                if k == "deep"
                else integer
            )
            for k in keys
        }
        result.append(function(name, description, fields))
    return result


class InvalidToolArguments(ValueError):
    """Malformed model data, distinct from an internal Python type error."""


def unpack(text, usage, final):
    """Convert typed requests to the same strictly bounded referee queries as JSON."""
    calls = usage.get("_tool_calls")
    if not calls:
        return orders.read(text), []
    if (
        not isinstance(calls, list)
        or not 1 <= len(calls) <= 3
        or (final and len(calls) != 1)
    ):
        raise ValueError("工具调用数量无效")
    questions, ids, safe = [], set(), []
    for c in calls:
        if not isinstance(c, dict) or c.get("type", "function") != "function":
            raise ValueError("工具类型无效")
        ident = c.get("id")
        if not isinstance(ident, str) or not 1 <= len(ident) <= 256 or ident in ids:
            raise ValueError("无效或重复的工具编号")
        ids.add(ident)
        f = c.get("function")
        if not isinstance(f, dict) or not isinstance(f.get("arguments"), str):
            raise InvalidToolArguments("工具参数必须为JSON")
        name = f.get("name")
        if not isinstance(name, str):
            raise InvalidToolArguments("工具名称无效")
        args = orders.read(f["arguments"])
        if not isinstance(args, dict):
            raise InvalidToolArguments("工具参数无效")
        saved = {
            "id": ident,
            "type": "function",
            "function": {"name": name, "arguments": f["arguments"]},
        }
        if signature := connections.tool_signature(c):
            saved["extra_content"] = {"google": {"thought_signature": signature}}
        safe.append(saved)
        if name == SUBMIT:
            # Some gateways flatten a one-item notes array. The order itself
            # stays strict, and memory.notes still validates every patch.
            if isinstance(args.get("mind"), str):
                args["mind"] = [args["mind"]] if args["mind"] else []
            if len(calls) != 1:
                raise ValueError("须单独提交唯一编号")
            if type(args.get("move")) is not int:
                raise ValueError("move必须为整数")
            if (
                set(args) - {"move", "plan", "mind", "tactic"}
                or args["move"] < 1
                or not all(isinstance(args.get(k, ""), str) for k in ("plan", "tactic"))
                or not isinstance(args.get("mind", []), list)
                or not all(isinstance(v, str) for v in args.get("mind", []))
            ):
                raise ValueError("提交字段无效")
            return args, safe
        if final and name in READS:
            raise ValueError("超过查询轮数")
        if name not in READS:
            raise ValueError("不可用的军棋查询")
        label, _, keys = READS[name]
        if set(args) - set(keys) or type(args.get("deep", False)) is not bool:
            raise ValueError("不支持的查询参数")
        numbers = args.get("moves") if "moves" in keys else [args.get(k) for k in keys]
        if (
            not isinstance(numbers, list)
            or not 1 <= len(numbers) <= 4
            or not all(type(i) is int and 1 <= i <= 999 for i in numbers)
        ):
            raise ValueError("无效的编号或格号")
        questions.append(label + " " + " ".join(map(str, numbers)))
    return {"ask": questions}, safe


def deep_requested(calls):
    # Depth is metadata, never a fourth query or an unmatched tool result.
    return any(
        c["function"]["name"] == "simulate_moves"
        and orders.read(c["function"]["arguments"]).get("deep")
        for c in calls
    )


def followup(original, calls, review, replies, context=None):
    """Each tool result references its real request. No invented assistant turns."""
    messages = [*original, {"role": "assistant", "content": "", "tool_calls": calls}]
    for i, c in enumerate(calls):
        if c["function"]["name"] == SUBMIT:
            value = {"已落子": False, "待核对": review}
        else:
            value = {"查询": replies[i][0], "结果": replies[i][1]}
        if i == len(calls) - 1:
            value.update(context or {})
            value["定案"] = (
                "查询已结束。根据已有证据自主选棋，只调用一次submit_move提交，不能再查。"
            )
        messages.append(
            {
                "role": "tool",
                "tool_call_id": c["id"],
                "content": json.dumps(value, ensure_ascii=False, separators=(",", ":")),
            }
        )
    return messages


# Only these local validation errors can be returned to the model. Provider
# exceptions, opaque signatures, plans, and free-form arguments never enter logs.
_ERRORS = {
    "须单独提交唯一编号",
    "move必须为整数",
    "编号越界",
    "提交字段无效",
    "未知决策字段",
    "工具调用数量无效",
    "工具名称无效",
    "工具类型无效",
    "工具参数必须为JSON",
    "工具参数无效",
    "无效或重复的工具编号",
    "不可用的军棋查询",
    "不支持的查询参数",
    "无效的编号或格号",
    "超过查询轮数",
    "棋子与行动不符",
    "无效查询",
    "无效选项",
    "本轮未启用工具",
    "重复指令字段",
    "回复截断",
}


def reason(exc):
    return str(exc) if str(exc) in _ERRORS else "决策格式无效"


def diagnostics(calls):
    """Retain the shape of rejected arguments, never raw model-generated text."""
    if not isinstance(calls, list):
        return []
    result = []
    for c in calls[:4]:
        f = c.get("function") if isinstance(c, dict) else None
        if not isinstance(f, dict):
            result.append({"name": "invalid"})
            continue
        name = f.get("name")
        known = isinstance(name, str) and (name == SUBMIT or name in READS)
        item = {"name": name if known else "unknown"}
        result.append(item)
        args = f.get("arguments")
        if isinstance(args, str):
            try:
                args = orders.read(args)
            except ValueError:
                args = None
        if not isinstance(args, dict):
            item["invalid_args"] = True
            continue
        allowed = (
            {"move", "mind", "tactic", "plan"}
            if name == SUBMIT
            else set(READS[name][2])
            if known
            else set()
        )
        item["types"] = {k: type(v).__name__ for k, v in args.items() if k in allowed}
        item["extra"] = len(args) - len(item["types"])
        if type(args.get("move")) is int:
            item["move"] = args["move"]
    return result
