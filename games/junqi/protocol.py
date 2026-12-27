"""Bounded function calling for a single masked turn. No cross-seat session state."""

import json

import connections
from games.junqi import atlas, orders

VERSION = 2
SUBMIT = "submit_move"
# Wire names and arguments are a fixed vocabulary. No caller-provided seat, path
# or board is ever used to execute a query.
READS = {
    "compare_moves": ("比较", "比较反击、接应及落点风险", ("moves",)),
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
    prompt = (
        atlas.instructions(view)
        + "已有证据足够，直接调用submit_move。仅缺会改变选择的信息时查一轮。收到复核或结果后只调用submit_move定案。"
    )
    return [dict(messages[0], content=prompt), messages[1]]


def request(platform, view, messages, wire, *, final, correction, speech, probe):
    """Use the same legal menu and full evidence in either transport."""
    size = len(view["routes"])
    if wire:
        return {
            "messages": wire,
            "tools": functions(size, final=final, compared=view.get("compared", ())),
            "tool_choice": "auto" if platform == "openai" else "required",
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
            consult=not final,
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


def functions(size, final=False, compared=()):
    text = {"type": "string"}
    integer = {"type": "integer"}
    result = [
        function(
            SUBMIT,
            "提交唯一走法。move 是菜单整数编号",
            {
                "move": {**integer, "enum": list(range(1, size + 1))},
                "plan": text,
                "mind": {"type": "array", "items": text},
                "tactic": text,
            },
        )
    ]
    if not final:
        for name, (_, description, keys) in READS.items():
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
            if name == "compare_moves" and compared:
                description = "只查重点对照以外的备选。已查：" + ",".join(
                    map(str, compared)
                )
            result.append(function(name, description, fields))
    return result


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
            raise TypeError("工具类型无效")
        ident = c.get("id")
        if not isinstance(ident, str) or not 1 <= len(ident) <= 256 or ident in ids:
            raise ValueError("无效或重复的工具编号")
        ids.add(ident)
        f = c["function"]
        if not isinstance(f, dict) or not isinstance(f.get("arguments"), str):
            raise TypeError("工具参数必须为JSON")
        name = f.get("name")
        args = orders.read(f["arguments"])
        if not isinstance(args, dict):
            raise TypeError("工具参数无效")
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
            if (
                len(calls) != 1
                or set(args) - {"move", "plan", "mind", "tactic"}
                or type(args.get("move")) is not int
                or args["move"] < 1
                or not all(isinstance(args.get(k, ""), str) for k in ("plan", "tactic"))
                or not isinstance(args.get("mind", []), list)
                or not all(isinstance(v, str) for v in args.get("mind", []))
            ):
                raise ValueError("须单独提交唯一编号")
            return args, safe
        if final or name not in READS:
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


def followup(original, calls, review, replies):
    """Each tool result references its real request. No invented assistant turns."""
    messages = [*original, {"role": "assistant", "content": "", "tool_calls": calls}]
    for i, c in enumerate(calls):
        if c["function"]["name"] == SUBMIT:
            value = {"已落子": False, "待核对": review}
        else:
            value = {"查询": replies[i][0], "结果": replies[i][1]}
            if c["function"]["name"] == "simulate_moves":
                value["列"] = "编号,样本,当场败,一轮后仍在,灭敌,己方出局,轮数"
        messages.append(
            {
                "role": "tool",
                "tool_call_id": c["id"],
                "content": json.dumps(value, ensure_ascii=False, separators=(",", ":")),
            }
        )
    return messages
