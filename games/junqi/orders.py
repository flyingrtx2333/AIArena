"""Junqi command wire format. The referee alone translates IDs into moves."""

import json
import re

from aiarena.cast import expressions
from aiarena.models import connections
from games.junqi.formations import OPENINGS


def _unique(pairs):
    data = dict(pairs)
    if len(pairs) != len(data):
        raise ValueError("重复指令字段")
    return data


def read(text):
    stripped = text.strip()
    if stripped.startswith("```"):
        fence = re.fullmatch(
            r"```(?:json)?\s*(\{.*\})\s*```", stripped, re.DOTALL | re.IGNORECASE
        )
        if fence:
            stripped = fence[1]
    if not stripped.startswith("{"):
        return None
    try:
        return json.loads(stripped, object_pairs_hook=_unique)
    except RecursionError as exc:
        raise ValueError("指令嵌套过深") from exc


def clean(value, limit):
    if not isinstance(value, str) or re.search(r"[\r\n<>|｜]", value):
        return ""
    return value.strip()[:limit]


def private_text(value, limit):
    """A copied route like 62>61 is data in a plan, never an executable order."""
    if isinstance(value, str):
        value = re.sub(r"(?<=\d)[ \t]*[-=]?[>＞][ \t]*(?=\d)", "→", value)
    return clean(value, limit)


def _reaction_schema():
    fields = {
        "on": {"type": "string"},
        "speech": {"type": "string"},
        "expression": {"type": "string", "enum": list(expressions.NAMES)},
        "intensity": {"type": "number"},
    }
    return {
        "type": "array",
        "items": {
            "type": "object",
            "properties": fields,
            "required": list(fields),
            "additionalProperties": False,
        },
    }


def binding(board, move):
    a, b = move[:2]
    return f"{board[a][1:]}{a + 1}>{b + 1}"


def matches(command, expected):
    # Old text-only providers can still use a single unambiguous menu ID.
    if "route" not in command:
        return True
    value = command["route"]
    return (
        isinstance(value, str)
        and value.strip().replace("→", ">").replace(" ", "") == expected
    )


def normalize_speech(command, routes):
    """Accept Seed's alternate field only on a fully bound, unambiguous move."""
    n = command.get("move")
    if (
        "speech" not in command
        and isinstance(command.get("speak"), str)
        and type(n) is int
        and 1 <= n <= len(routes)
        and command.get("route") == routes[n - 1]
    ):
        command["speech"] = command.pop("speak")


def format_for(
    platform,
    *,
    count=0,
    routes=None,
    speech=False,
    correction=False,
    consult=True,
    stable=False,
    probe=False,
    recipients=(),
):
    """Non-schema gateways still receive the same JSON contract in the prompt."""
    if platform not in ("openai", "gemini") and not connections.is_lan(platform):
        return {}
    if correction and (not count or routes is not None):
        # Legacy deployment and move repair use a bare menu number.
        return {}
    string = {"type": "string"}
    if count:
        props = {
            "move": (
                {"type": "integer", "minimum": 1}
                if stable
                else {"type": "integer", "enum": list(range(1, count + 1))}
            ),
            **({"route": {"type": "string", "enum": routes}} if routes else {}),
            "tactic": string,
            "plan": string,
        }
        if platform == "gemini" and routes:
            # Two independent enums admit mismatched number/route pairs.
            # Use the exact legal binding as a single, unique action.
            props.pop("move")
        props["mind"] = {"type": "array", "items": string}
        if consult:
            props["ask"] = {"type": "array", "items": string}
        if speech:
            props.update(
                speech=string,
                to={"type": "string", "enum": [*recipients, "全桌", ""]}
                if recipients
                else string,
                when=string,
                react=_reaction_schema(),
                listen=_reaction_schema(),
                expression={"type": "string", "enum": list(expressions.NAMES)},
                intensity={"type": "number"},
            )
            if probe:
                for outcome in ("hit", "miss"):
                    fields = {
                        k: props[k] for k in ("speech", "expression", "intensity")
                    }
                    props[outcome] = {
                        "type": "object",
                        "properties": fields,
                        "required": list(fields),
                        "additionalProperties": False,
                    }
    else:
        props = {
            "formation": string,
            "mirror": {"type": "boolean"},
            "swaps": {
                "type": "array",
                "items": {"type": "array", "items": {"type": "integer"}},
            },
            "mines": string,
            "force": string,
            "mind": {"type": "array", "items": string},
            "plan": string,
        }
        if connections.is_lan(platform) or platform == "gemini":
            props["formation"] = {"type": "string", "enum": list(OPENINGS)}
            props["swaps"]["items"].update(minItems=2, maxItems=2)
    if correction:
        props = {"move": props["move"]}
    return {
        "response_format": {
            "type": "json_schema",
            "json_schema": {
                "name": "junqi_move" if count else "junqi_deploy",
                "strict": True,
                "schema": {
                    "type": "object",
                    "properties": props,
                    "required": list(props),
                    "additionalProperties": False,
                },
            },
        }
    }


def choice(text, menu, *, command=None, face=None, board=None):
    if command is None:
        command = read(text)
    if command is not None:
        if command.keys() - {
            "move",
            "route",
            "tactic",
            "plan",
            "speech",
            "to",
            "when",
            "react",
            "listen",
            "hit",
            "miss",
            "mind",
            "expression",
            "intensity",
            "ask",
        }:
            raise ValueError("未知决策字段")
        number = command.get("move")
        if type(number) is not int or not 1 <= number <= len(menu):
            raise ValueError("编号越界")
        if face is not None:
            face.update(expressions.public(command))
        return (
            list(menu)[number - 1],
            clean(command.get("tactic"), 64),
            clean(command.get("speech"), 64),
            private_text(command.get("plan"), 180),
        )

    # Numeric correction requests and legacy providers. Never extract a number
    # from an ambiguous sentence, a list of choices or a partial JSON object.
    if route := re.fullmatch(
        r"([一-鿿]{0,2})([1-9][0-9]{0,2})([一-鿿]{0,2})\s*[>→]\s*([1-9][0-9]{0,2})",
        text.strip(),
    ):
        # A gateway can copy a grouped label (62工兵) or a binding (工兵62).
        # Match the entire order to a single legal move and our own rank.
        src, dst = int(route[2]) - 1, int(route[4]) - 1
        rank = route[1] + route[3]
        for key, (a, b, _) in menu.items():
            if (src, dst) == (a, b):
                if rank and (
                    board is None or board[a][1:] != rank or (route[1] and route[3])
                ):
                    raise ValueError("棋子与行动不符")
                return key, "", "", ""
        raise ValueError("无效路线")
    raw, _, rest = text.strip().replace("｜", "|").partition("|")
    key = raw.strip().strip("`\"'").upper()
    # The compact menu labels every move M<number>:destination. Some
    # providers copy the label even when asked for just its numeric part.
    if re.fullmatch(r"M[1-9][0-9]{0,3}", key):
        key = key[1:]
    match = re.fullmatch(r"(?:(?:选项|编号|我选)\s*[:：]?\s*)?(\d{1,4})[。.]?", key)
    if match and 1 <= int(match[1]) <= len(menu):
        key = list(menu)[int(match[1]) - 1]
    if key not in menu:
        raise ValueError("无效选项")
    explanation, _, line = rest.partition("|")
    if re.search(r"[\r\n<>]", rest):
        explanation = line = ""
    return key, clean(explanation, 64), line, ""


def messages(system, payload):
    return [
        {"role": "system", "content": system},
        {
            "role": "user",
            "content": json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
        },
    ]
