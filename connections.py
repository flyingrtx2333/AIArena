"""Local provider profiles. Only identifiers and masked hints leave the server."""

import json
import os
import re
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

PRESETS = {
    "flyingrtx": ("FlyingRTX", "https://api.flyingrtx.com/v1"),
    "tencent": ("腾讯云 TokenHub · 境内", "https://tokenhub.tencentmaas.com/v1"),
    "tencent-intl": (
        "腾讯云 TokenHub · 新加坡",
        "https://tokenhub-intl.tencentmaas.com/v1",
    ),
    "tokenhub": ("TokenHub.com", "https://us-api.tokenhub.com/v1"),
    "bailian": ("阿里百炼 · 北京", "https://dashscope.aliyuncs.com/compatible-mode/v1"),
    "bailian-intl": (
        "阿里百炼 · 新加坡",
        "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
    ),
    "openai": ("OpenAI", "https://api.openai.com/v1"),
    "deepseek": ("DeepSeek", "https://api.deepseek.com/v1"),
    "openrouter": ("OpenRouter", "https://openrouter.ai/api/v1"),
}
FILE = Path(
    os.getenv(
        "ORBIT_PROFILES", str(Path.home() / ".config" / "star-orbit" / "providers.json")
    )
)
profiles = json.loads(FILE.read_text()) if FILE.exists() else {}
VALID = re.compile(r"[a-zA-Z0-9._:/@+\-]{1,160}")


def public():
    result = {}
    for key, (label, url) in PRESETS.items():
        item = profiles.get(key, {})
        result[key] = {
            "label": label,
            "url": url,
            "models": item.get("models", []),
            "options": item.get("options", {}),
            "hint": "••••" + item["token"][-4:] if item else "",
        }
    return result


def labels():
    return {
        p + "|" + m: PRESETS[p][0] + " / " + m
        for p, item in profiles.items()
        for m in item["models"]
    }


def token_for(p, value):
    if p not in PRESETS:
        raise ValueError("未知平台")
    key = value.strip() or profiles.get(p, {}).get("token", "")
    if not re.fullmatch(r"[!-~]{10,1024}", key):
        raise ValueError("请填写有效的 API Key")
    return key


def options(value=None):
    value = value or {}
    budget = value.get("budget", 2048)
    mode = value.get("mode", "auto")
    effort = value.get("effort", "low")
    if (
        type(budget) is not int
        or budget not in (256, 512, 1024, 2048, 4096, 8192, 16384)
        or mode not in ("auto", "on", "off")
        or effort not in ("low", "medium", "high", "max")
    ):
        raise ValueError("推理参数无效")
    return {"budget": budget, "mode": mode, "effort": effort}


def settings(p, model):
    return options(profiles.get(p, {}).get("options", {}).get(model))


def save(p, key, models, remove=False, preferences=None):
    if p not in PRESETS:
        raise ValueError("未知平台")
    data = profiles.copy()
    if remove:
        data.pop(p, None)
    else:
        token = token_for(p, key)
        if (
            not isinstance(models, list)
            or not 1 <= len(models) <= 32
            or not all(VALID.fullmatch(m) and token not in m for m in models)
        ):
            raise ValueError("请填入 1 至 32 个有效模型 ID")
        data[p] = {
            "token": token,
            "models": list(dict.fromkeys(models)),
            "options": {
                m: options((preferences or {}).get(m, settings(p, m))) for m in models
            },
        }
    FILE.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=FILE.parent, delete=False) as f:
        json.dump(data, f)
    os.replace(f.name, FILE)
    profiles.clear()
    profiles.update(data)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def call(p, token, body=None):
    url = PRESETS[p][1] + ("/chat/completions" if body else "/models")
    req = urllib.request.Request(
        url,
        json.dumps(body).encode() if body else None,
        headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer " + token,
        },
    )
    try:
        with urllib.request.build_opener(NoRedirect).open(
            req, timeout=60 if body else 15
        ) as r:
            return json.load(r)
    except urllib.error.HTTPError as exc:
        msg = {
            401: "密钥或地域不匹配",
            403: "权限不足",
            429: "余额或频率受限",
            404: "未找到模型或接口，可手动填写模型 ID",
            400: "请检查模型及参数",
            402: "余额不足",
        }.get(exc.code, "请求被拒绝")
        raise ValueError(f"{PRESETS[p][0]} · {exc.code} {msg}") from None
    except (OSError, ValueError):
        raise ValueError("无法连接平台或响应格式错误") from None


def catalog(p, key):
    token = token_for(p, key)
    data = call(p, token)
    items = sorted(
        {
            m["id"]
            for m in data.get("data", [])
            if isinstance(m, dict)
            and isinstance(m.get("id"), str)
            and VALID.fullmatch(m["id"])
            and token not in m["id"]
        }
    )
    if not items:
        raise ValueError("未获取到模型，请手动填写模型 ID")
    return items


class EmptyReply(ValueError):
    def __init__(self, choice, usage, limit):
        self.usage = usage
        reason = choice.get("finish_reason")
        if reason not in (
            "stop",
            "length",
            "content_filter",
            "tool_calls",
            "max_tokens",
        ):
            reason = "unknown"
        details = usage.get("completion_tokens_details") or {}
        count = details.get("reasoning_tokens")
        note = (
            f"推理 {count} tokens"
            if type(count) is int
            else (
                "有推理内容"
                if choice.get("message", {}).get("reasoning_content")
                else "推理用量未知"
            )
        )
        tip = (
            "请提高云端上限或降低思考强度"
            if reason in ("length", "max_tokens")
            else "请检查模型的思考设置或切换模型"
        )
        super().__init__(f"正文为空 · {reason} · 上限 {limit} · {note} · {tip}")


def chat(p, token, model, prompt, limit, preference=None):
    if not VALID.fullmatch(model) or token in model:
        raise ValueError("模型 ID 无效")
    opts = settings(p, model) if preference is None else options(preference)
    limit = limit if limit is not None else opts["budget"]
    body = {"model": model, "messages": [{"role": "user", "content": prompt}]}
    body["max_completion_tokens" if p == "openai" else "max_tokens"] = limit
    mode = opts["mode"]
    name = model.lower().split(":")[-1].split("/")[-1]
    dash = p.startswith("bailian") or model.startswith("dashscope:")
    deep = name.startswith("deepseek-v4")
    if mode == "off":
        if p == "openai" or name.startswith("gpt-"):
            body["reasoning_effort"] = "none"
        elif deep or p == "deepseek":
            body["thinking"] = {"type": "disabled"}
        else:
            body["enable_thinking"] = False
    elif mode == "on" or (mode == "auto" and deep):
        if mode == "on":
            if deep or p == "deepseek":
                if not dash:
                    body["thinking"] = {"type": "enabled"}
            elif p != "openai" and not name.startswith(("gpt-", "o1", "o3", "o4")):
                body["enable_thinking"] = True
        body["reasoning_effort"] = opts["effort"]
    elif dash and name.startswith(("qwen3", "qwen-plus", "qwen-flash", "qwen-turbo")):
        body["enable_thinking"] = False
    data = call(p, token, body)
    try:
        choice = data["choices"][0]
        text = choice["message"].get("content")
        usage = data.get("usage") or {}
        if not isinstance(text, str) or not text.strip():
            raise EmptyReply(choice, usage, limit)
        return text.strip().replace(token, "[已隐藏]"), usage
    except (KeyError, IndexError, TypeError, AttributeError):
        raise ValueError("请选用支持 Chat Completions 的文本模型") from None
