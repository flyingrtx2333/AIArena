"""One move contract, validated locally for both transports."""

import json
import os
import re
import unicodedata

from games.junqi import orders


def agent_enabled(state=None):
    # New human tables opt in when created. Older saves keep their turn protocol.
    setting = os.environ.get("AIARENA_JUNQI_AGENT")
    return (
        setting == "1" if setting is not None else bool(state and state.get("_agent"))
    )


SUBMIT = "submit_move"
SCHEMA = {
    "type": "object",
    "properties": {
        "move": {"type": "integer", "minimum": 1},
        "say": {
            "type": ["object", "null"],
            "properties": {
                "to": {"type": "string", "enum": ["南", "西", "北", "东", "全桌"]},
                "text": {"type": "string", "maxLength": 18},
            },
            "required": ["to", "text"],
            "additionalProperties": False,
        },
        "reason": {"type": "string", "maxLength": 80},
        "mind": {
            "type": "array",
            "items": {"type": "string", "maxLength": 32},
            "maxItems": 3,
        },
    },
    "required": ["move", "say", "reason"],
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


def _replay_reason(value):
    text = "" if value is None else str(value)
    text = re.sub(r"[\r\n]+", " ", text)
    text = "".join(c for c in text if unicodedata.category(c) not in ("Cc", "Cs"))
    text = re.sub(r"(?<=\d) *[>＞] *(?=\d)", "→", text)
    text = text.strip()
    limit = SCHEMA["properties"]["reason"]["maxLength"]
    if len(text) <= limit:
        return text
    # Some JSON transports do not enforce maxLength. Keep complete thoughts
    # when possible, without rejecting an otherwise legal move.
    prefix = text[:limit]
    end = max(prefix.rfind(c) for c in "。！？!?")
    if end >= 0:
        return prefix[: end + 1]
    split = max(prefix.rfind(c) for c in "，,；;")
    return prefix[:split].rstrip() + "…" if split > 0 else prefix


def live_response(text):
    """Only the settled journal can publish a line. A raw draft may have failed validation."""
    if not isinstance(text, str) or not text:
        return text, ""
    try:
        command = orders.read(text)
    except ValueError:
        command = None
    if command is None:
        return ("" if "reason" in text or "say" in text else text), ""
    if "reason" not in command and "say" not in command:
        return text, ""
    command.pop("say", None)
    reason = _replay_reason(command.pop("reason", ""))
    return json.dumps(command, ensure_ascii=False), reason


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
        raise ValueError("决策JSON语法错误") from None
    if command is None:
        raise ValueError("决策不是JSON对象")
    fields = SCHEMA["properties"]
    if command.keys() - fields.keys() - {"tactic"}:
        raise ValueError("未知决策字段")
    # Report only the shape of an invalid command, never its contents.
    if "move" not in command:
        raise ValueError("缺少move编号")
    move = command["move"]
    if type(move) is not int:
        message = "move必须为整数"
        if isinstance(move, str):
            message = "move编号误加引号" if move.isdecimal() else "move误填文本"
        raise ValueError(message)
    if not 1 <= move <= count:
        raise ValueError("编号越界")
    # Required when requesting a move, best-effort when accepting one.
    if "reason" in command:
        try:
            command["reason"] = _replay_reason(command["reason"])
        except Exception:
            command["reason"] = ""
    # Still accept older clients' spectator captions, never publish them as chat.
    if "tactic" in command:
        command["tactic"] = orders.clean(command["tactic"], 24)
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
