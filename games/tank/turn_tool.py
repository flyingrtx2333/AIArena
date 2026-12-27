"""One model submission per tank, for native calls and text-only gateways."""

import json
import re

import connections
from games import expressions
from games.tank.engine import ACTIONS
from games.tank.tactics import load_object


RADIO_LIMIT = 15
_ACTING = {
    "radio": {
        "type": "string", "minLength": 1, "maxLength": RADIO_LIMIT,
        "description": "针对刚才的事件说一句中文短话",
    },
    "expression": {
        "type": "string", "enum": list(expressions.NAMES),
    },
    "intensity": {"type": "number", "minimum": 0, "maximum": 1},
}


def is_mistral_nano(platform, model):
    return platform == "openrouter" and model.partition(":")[0] == "mistralai/mistral-5-nano"


def definition(count=None, *, radio=False, faces=()):
    if count is None:
        required = ["action"]
        fields = {
            "action": {"type": "string", "enum": list(ACTIONS)},
            "plan": {"type": "string", "maxLength": 20, "description": "简短战术意图"},
        }
    else:
        required = ["choice"]
        fields = {
            "choice": {
                "type": "integer",
                "enum": list(range(1, count + 1)),
                "description": "菜单行号",
            }
        }
    if radio:
        fields["radio"] = _ACTING["radio"]
        required.append("radio")
    if faces:
        fields["expression"] = {
            "type": "string", "enum": list(faces),
            "description": " ".join(k + expressions.NAMES[k] for k in faces),
        }
        if radio:
            required.append("expression")
        fields["intensity"] = _ACTING["intensity"]
    return {
        "type": "function",
        "function": {
            "name": "submit_turn",
            "description": "提交本回合唯一指令",
            "parameters": {
                "type": "object",
                "additionalProperties": False,
                "required": required,
                "properties": fields,
            },
        },
    }


def submission(platform, model, preference, count, *, radio=False, faces=()):
    if preference.get("grammar"):
        return "text", None, {}
    tool = definition(count, radio=radio, faces=faces)
    if platform == "openai" and model == "gpt-6-luna" and preference["mode"] != "off":
        # Luna rejects function tools with reasoning in Chat Completions.
        # Keep the requested effort and send the identical fields as structured text.
        output = {
            "type": "json_schema",
            "json_schema": {"name": "submit_turn", "schema": tool["function"]["parameters"]},
        }
        return "json", tool, {"response_format": output}
    request = {"tools": [tool], "tool_choice": "auto"}
    if is_mistral_nano(platform, model):
        # Before the first catalog refresh this route otherwise defaults to high.
        request["router_auto_efforts"] = ("low", "high", "max")
    return "tool", tool, request


def _valid(args, tool):
    # Tool arguments can still arrive unconstrained, especially after a 400.
    schema = tool["function"]["parameters"]
    # Request a performance on key events, but never retry a legal action
    # just because a gateway omitted the line or chose another known face.
    fields = {**schema["properties"], **_ACTING}
    required = set(schema["required"]) - _ACTING.keys()
    if not args or args.keys() - fields.keys() or required - args.keys():
        return False
    for key, value in args.items():
        field = fields[key]
        if field["type"] == "integer" and type(value) is not int:
            return False
        if field["type"] == "number" and (
            type(value) not in (int, float) or not field["minimum"] <= value <= field["maximum"]
        ):
            return False
        if field["type"] == "string" and not isinstance(value, str):
            return False
        if key != "radio" and "maxLength" in field and len(value) > field["maxLength"]:
            return False
        if "enum" in field and value not in field["enum"]:
            return False
    return True


def parse(text, calls, tool, parse_action, token):
    """Return the accepted action and its raw payload. Never select among calls."""
    if not calls:
        body = text.strip()
        if body.startswith("```"):
            body = re.sub(r"^```(?:json)?\s*|\s*```$", "", body, flags=re.I)
        obj = load_object(body) if body.startswith("{") else None
        if not obj or "tool_calls" not in obj:
            return parse_action(text), text
        if set(obj) != {"tool_calls"}:
            return None, text
        calls = obj["tool_calls"]
    if not isinstance(calls, list) or len(calls) != 1 or not isinstance(calls[0], dict):
        return None, text
    call = calls[0]
    fn = call.get("function", call)
    if call.get("type", "function") != "function" or not isinstance(fn, dict):
        return None, text
    raw = fn.get("arguments")
    if isinstance(raw, dict):
        raw = json.dumps(raw, ensure_ascii=False, separators=(",", ":"))
    if not isinstance(raw, str):
        return None, text
    raw = connections.redact(raw, token)
    if fn.get("name") != "submit_turn" or not _valid(load_object(raw), tool):
        return None, raw
    return parse_action(raw), raw


def feedback(text, calls, raw, hint):
    """Only replay a complete, identifiable tool call. Never replay reasoning."""
    if isinstance(calls, list) and len(calls) == 1 and isinstance(calls[0], dict):
        call_id = calls[0].get("id")
        fn = calls[0].get("function")
        if (
            isinstance(call_id, str) and call_id
            and isinstance(fn, dict) and fn.get("name") == "submit_turn"
            and isinstance(fn.get("arguments"), (str, dict))
        ):
            call = {
                "id": call_id,
                "type": "function",
                "function": {"name": "submit_turn", "arguments": raw},
            }
            return [
                {"role": "assistant", "content": "", "tool_calls": [call]},
                {"role": "tool", "tool_call_id": call_id, "content": "【对局程序】" + hint},
            ]
    messages = []
    if text and not calls:
        messages.append({"role": "assistant", "content": text[:200]})
    messages.append({"role": "user", "content": "【对局程序】上条回复无法识别。" + hint})
    return messages
