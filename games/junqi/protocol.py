"""One move contract, validated locally for both transports."""

import json

from games.junqi import orders

SUBMIT = "submit_move"
SCHEMA = {
    "type": "object",
    "properties": {
        "move": {"type": "integer", "minimum": 1},
        "plan": {"type": "string", "maxLength": 50},
        "mind": {
            "type": "array",
            "items": {"type": "string", "maxLength": 32},
            "maxItems": 3,
        },
        "tactic": {"type": "string", "maxLength": 24},
    },
    "required": ["move"],
    "additionalProperties": False,
}


def request(messages, native):
    if native:
        function = {"name": SUBMIT, "description": "提交唯一走法", "parameters": SCHEMA}
        return {
            "messages": messages,
            "tools": [{"type": "function", "function": function}],
            "tool_choice": "required",
            "tool_fallback": messages,
        }
    # The system already specifies JSON. Avoid requiring gateway schema support.
    return {"messages": messages}


def unpack(text, calls, count):
    if calls:
        if (
            not isinstance(calls, list)
            or len(calls) != 1
            or not isinstance(calls[0], dict)
        ):
            raise ValueError("工具调用数量无效")
        call = calls[0]
        fn = call.get("function")
        if (
            call.get("type", "function") != "function"
            or not isinstance(fn, dict)
            or fn.get("name") != SUBMIT
        ):
            raise ValueError("工具名称无效")
        text = fn.get("arguments")
    try:
        command = orders.read(text) if isinstance(text, str) else None
    except json.JSONDecodeError:
        raise ValueError("决策格式无效") from None
    if command is None:
        raise ValueError("决策格式无效")
    fields = SCHEMA["properties"]
    if command.keys() - fields.keys():
        raise ValueError("未知决策字段")
    if type(command.get("move")) is not int:
        raise ValueError("move必须为整数")
    if not 1 <= command["move"] <= count:
        raise ValueError("编号越界")
    for key, clean in (("plan", orders.private_text), ("tactic", orders.clean)):
        if key in command:
            command[key] = clean(command[key], fields[key]["maxLength"])
    if "mind" in command:
        mind = command["mind"]
        if isinstance(mind, str):
            mind = [mind]
        spec = fields["mind"]
        command["mind"] = [
            line
            for item in (mind[: spec["maxItems"]] if isinstance(mind, list) else [])
            if (line := orders.private_text(item, spec["items"]["maxLength"]))
        ]
    return command
