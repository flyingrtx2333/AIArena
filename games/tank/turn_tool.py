"""One model submission per tank, for native calls and text-only gateways."""

import json
import re

from aiarena.cast import expressions
from aiarena.models import connections
from games.tank.engine import ACTIONS

RADIO_LIMIT = 15
# Keep the schema concise but allow a short overrun from unconstrained gateways.
RADIO_ACCEPT_LIMIT = 24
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


def _unique_fields(pairs):
    fields = dict(pairs)
    if len(fields) != len(pairs):
        raise ValueError("重复字段")
    return fields


def load_object(text):
    """Reject duplicate fields before decoding any turn or tool envelope."""
    try:
        obj = json.loads(text, object_pairs_hook=_unique_fields)
    except (ValueError, RecursionError):
        return None
    return obj if isinstance(obj, dict) else None


def plain_history(messages, tool, system):
    """A tool-less transport retry needs the evidence, never orphaned calls."""
    schema = json.dumps(tool["function"]["parameters"], ensure_ascii=False, separators=(",", ":"))
    frame = messages[1]["content"]
    for m in messages[2:]:
        if m["role"] in ("tool", "user"):
            frame += "\n" + m["content"]
    return [{"role": "system", "content": system + "\n" + schema},
            {"role": "user", "content": frame}]


def definition(*, arcade, radio=False, faces=()):
    if not arcade:
        required = ["action"]
        fields = {
            "action": {"type": "string", "enum": list(ACTIONS)},
            "plan": {"type": "string", "maxLength": 20, "description": "简短战术意图"},
        }
    else:
        required = ["move", "aim", "fire"]
        fields = {
            "move": {"type": "integer", "minimum": -1, "maximum": 359,
                     "description": "移动角度，-1 原地"},
            "aim": {"type": "integer", "minimum": 0, "maximum": 359, "description": "炮口角度"},
            "fire": {"type": "boolean", "description": "是否开火"},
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


def grammar(radio, faces):
    """The local text decoder submits the same controls as remote tools."""
    root = r'root ::= "{\"move\":" ("-1" | angle) ",\"aim\":" angle ",\"fire\":" ("true" | "false")'
    if radio:
        root += r' (",\"radio\":\"" [一-龥] [一-龥0-9，。！？、…,.!?~]{0,14} "\"")?'
    if faces:
        names = " | ".join(json.dumps(name) for name in faces)
        root += r' (",\"expression\":\"" (' + names + r') "\"")?'
    return root + ' "}"\nangle ::= [0-9] | [1-9] [0-9] | [12] [0-9] [0-9] | "3" [0-5] [0-9]\n'


def submission(platform, model, preference, *, arcade, radio=False, faces=()):
    tool = definition(arcade=arcade, radio=radio, faces=faces)
    if preference.get("grammar"):
        return "json", tool, {}
    if platform == "openai" and model == "gpt-6-luna" and preference["mode"] != "off":
        # Luna rejects function tools with reasoning in Chat Completions.
        # Keep the requested effort and send the identical fields as structured text.
        output = {
            "type": "json_schema",
            "json_schema": {"name": "submit_turn", "schema": tool["function"]["parameters"]},
        }
        return "json", tool, {"response_format": output}
    return "tool", tool, {"tools": [tool], "tool_choice": "auto"}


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
        if field["type"] == "boolean" and type(value) is not bool:
            return False
        if field["type"] == "integer" and (
            type(value) is not int or not field["minimum"] <= value <= field["maximum"]
        ):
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
            body = re.sub(r"^```(?:json)?\s*|\s*```$", "", body, flags=re.IGNORECASE)
        obj = load_object(body) if body.startswith("{") else None
        if not obj or "tool_calls" not in obj:
            if "action" in tool["function"]["parameters"]["properties"]:
                return parse_action(text), text  # Legacy classic text replies.
            if obj and obj.get("type") == "submit_turn":
                del obj["type"]
            return (parse_action(obj) if _valid(obj, tool) else None), text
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
    args = load_object(raw)
    if fn.get("name") != "submit_turn" or not _valid(args, tool):
        return None, raw
    return parse_action(args), raw


def feedback(text, calls, raw, hint, *, warning=False):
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
    prefix = "【对局程序】" if warning else "【对局程序】上条回复无法识别。"
    messages.append({"role": "user", "content": prefix + hint})
    return messages
