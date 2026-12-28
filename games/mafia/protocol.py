"""One action per seat. Build constraints only from the seat's projected view."""
import json

from games.mafia import dialogue, engine as e, player


def _enum(values):
    return {"type": "string", "enum": list(values)}


def action(view, seat, phase, extra, *, compact=False):
    """Describe the same legal options for a tool, JSON fallback and repairs."""
    # The last words use the eliminated seat's full prior memory. Request
    # only its decision here, so a diary update cannot replace the line.
    compact = compact or phase == "farewell"
    alive = e.alive_seats(view)
    others = [s for s in alive if s != seat]
    boolean = {"type": "boolean"}
    props = {}
    required = []
    name = phase
    if phase == "night" and view["players"][seat]["role"] == "witch":
        name = "use_potion"
        choices = ["pass"]
        if e.can_heal(view, seat, extra.get("wolf_target")):
            choices.append("save")
        if view["witch_potions"]["poison"] and others:
            choices.append("poison")
            props["target"] = dict(_enum(others), description="仅毒人时必填")
        props["action"] = _enum(choices)
        required = ["action"]
    elif phase in ("night", "day_vote", "hunter_shot", "badge"):
        if phase == "day_vote":
            name, choices = "vote", [*e.vote_targets(view, seat), "abstain"]
        elif phase == "badge":
            choices = [*e.eligible_seats(view), "pass"]
        elif phase == "hunter_shot":
            choices = [*others, "pass"]
        elif view["players"][seat]["role"] == "wolf":
            name, choices = "wolf_vote", [*e.wolf_targets(view), "pass"]
        else:
            name, choices = "inspect", e.seer_targets(view, seat)
        props["target"] = _enum(choices)
        required = ["target"]
    elif phase == "signup":
        props["run"] = boolean
        required = ["run"]
    elif phase == "direction":
        props["direction"] = _enum(("cw", "ccw"))
        required = ["direction"]
    elif phase in ("listen", "day_speech", "whisper", "farewell"):
        if phase == "listen":
            name = "listen_react"
        else:
            if phase == "day_speech":
                name = "speak"
            props["speech"] = {"type": "string", "maxLength": player.SPEECH_LIMIT,
                               "description": "只填说出口的原话。明确过麦或发动技能时填空字符串。"}
            required = ["speech"]
            props["pass"] = dict(boolean, description="只在主动过麦时填true")
            if compact:
                required.append("pass")
            if phase == "whisper":
                props["more"] = boolean
        if phase in ("day_speech", "listen"):
            for skill in dialogue.skills(view, seat):
                props[skill] = boolean
                if phase == "listen":
                    required.append(skill)
            if not compact and not extra.get("skills_only"):
                if phase == "day_speech" and others:
                    props["reply_to"] = dict(_enum(others), description="仅在接对方说过的话时填，单纯提及或@谁无需填")
                    props["suspect"] = dict(_enum(others), description="当众指认")
                props["expression"] = _enum(player.COUNCIL_FACES)
                props["intensity"] = {"type": "number", "minimum": 0, "maximum": 1}
                props["gesture"] = _enum(player.GESTURES)
                if others:
                    props["look_at"] = _enum(others)
                props["beats"] = {"type": "array", "items": {"type": "object"}, "maxItems": 3,
                                  "description": "只填表情动作变化，发言写在顶层speech"}
    else:
        raise ValueError("未知的狼人杀行动")
    if not compact:
        props["mind"] = {"type": "object", "description": "仅自己可见的笔记变化，省略沿用"}
    schema = {"type": "object", "properties": props, "required": required, "additionalProperties": False}
    # Strict mode on some providers requires every property to be required.
    # Do not force a vote alongside a pass, or a diary entry on every turn.
    function = {"name": name, "parameters": schema}
    if required and set(required) == props.keys():
        function["strict"] = True
    return function


def json_messages(messages, function):
    """Keep optional public reactions available on text-only endpoints."""
    # Text-only endpoints must receive the very same enumerations and required
    # fields, without invalidating the enclosing JSON or appending to a quote.
    body = json.loads(messages[-1]["content"])
    body["提交要求"] = {"格式": "只返回一个完整JSON对象。", "行动": function["name"],
                       "参数格式": function["parameters"]}
    return [*messages[:-1], dict(messages[-1], content=player.compact(body))]


def repair_message(function, code):
    body = {"修正行动": function["name"], "问题": code, "说明": correction(function, code),
            "要求": "重新提交一次，只填行动，省略笔记和表情。"}
    key = code.removeprefix("missing_").removeprefix("boolean_")
    if field := function["parameters"]["properties"].get(key):
        body["待修正字段"] = {key: field}
    return {"role": "user", "content": player.compact(body)}


def submission(text, usage, function):
    """Accept a single named call or a complete compatible JSON reply. Never mix them."""
    calls = usage.get("_tool_calls")
    if not calls:
        return player.decode(text), "fallback" if usage.get("_tool_fallback") else "json", ""
    if not isinstance(calls, list) or len(calls) != 1 or not isinstance(calls[0], dict):
        return None, "tool", "tool_count"
    call = calls[0].get("function")
    if not isinstance(call, dict) or call.get("name") != function["name"]:
        return None, "tool", "tool_name"
    args = call.get("arguments")
    if isinstance(args, str):
        try:
            args = json.loads(args)
        except (ValueError, RecursionError):
            return None, "tool", "json"
    return args, "tool", ""


def issue(function, data):
    """A bounded diagnostic, never the rejected string, hidden notes or provider error."""
    if not isinstance(data, dict):
        return "json"
    schema = function["parameters"]
    if "speech" in schema["properties"]:
        if data.get("pass") is True and isinstance(data.get("speech"), str) and data["speech"].strip():
            return "ambiguous_speech"
        if not isinstance(data.get("speech"), str) or not data["speech"].strip():
            return "missing_speech"
        if len(data["speech"].strip()) > player.SPEECH_LIMIT:
            return "speech_length"
    for key in schema["required"]:
        if key not in data:
            return "missing_" + key
        if schema["properties"][key]["type"] == "boolean" and type(data[key]) is not bool:
            return "boolean_" + key
    if function["name"] == "use_potion":
        # An exhausted bottle requires a different choice, not a new victim.
        choices = schema["properties"]["action"]["enum"]
        if "poison" in choices and str(data.get("action")).strip().lower() == "poison":
            return "target"
    return next((key for key in ("action", "target", "direction") if key in schema["required"]), "fields")


def correction(function, code):
    props = function["parameters"]["properties"]
    if code.startswith(("missing_", "boolean_")) and code != "missing_speech":
        field = code.split("_", 1)[1]
        if field in props and props[field]["type"] == "boolean":
            return f"缺少有效的{field}。请填布尔值true或false。"
        code = field
    if code in props and "enum" in props[code]:
        return f"{code}缺失或不合法，只能选" + "、".join(props[code]["enum"]) + "。"
    if code in ("speech_length", "missing_speech"):
        cause = "发言过长" if code == "speech_length" else "缺少发言"
        return (f"{cause}。原话写在顶层speech，上限{player.SPEECH_LIMIT}字，几个字也行。"
                "主动过麦才填pass=true并留空speech。")
    return {"tool_count": "一次只能提交一个行动。", "tool_name": "请使用本次指定的工具。",
            "ambiguous_speech": "不能同时发言和过麦。请只交speech或pass=true。",
            "limit": "上次输出被截断。", "json": "上次参数不是完整的JSON对象。",
            "empty": "上次没有收到行动。"}.get(code, "上次行动字段无效。")
