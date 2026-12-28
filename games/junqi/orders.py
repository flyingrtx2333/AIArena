"""Junqi command wire format. The referee alone translates IDs into moves."""

import json
import re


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


def binding(board, move):
    a, b = move[:2]
    return f"{board[a][1:]}{a + 1}>{b + 1}"


def format_for(*, correction=False):
    """Deployment is separate from the single move contract."""
    if correction:
        return {}
    string = {"type": "string"}
    props = {
        "formation": string,
        "mirror": {"type": "boolean"},
        "swaps": {
            "type": "array",
            "items": {
                "type": "array",
                "items": {"type": "integer"},
                "minItems": 2,
                "maxItems": 2,
            },
        },
        "mines": string,
        "force": string,
        "mind": {"type": "array", "items": string},
        "plan": string,
    }
    return {
        "response_format": {
            "type": "json_schema",
            "json_schema": {
                "name": "junqi_deploy",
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


def messages(system, payload):
    return [
        {"role": "system", "content": system},
        {
            "role": "user",
            "content": json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
        },
    ]
