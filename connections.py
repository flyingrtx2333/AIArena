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


def save(p, key, models, remove=False):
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
        data[p] = {"token": token, "models": list(dict.fromkeys(models))}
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


def chat(p, token, model, prompt, limit):
    if not VALID.fullmatch(model) or token in model:
        raise ValueError("模型 ID 无效")
    body = {"model": model, "messages": [{"role": "user", "content": prompt}]}
    body["max_completion_tokens" if p == "openai" else "max_tokens"] = limit
    if p.startswith("bailian") and model.startswith(
        ("qwen3", "qwen-plus", "qwen-flash", "qwen-turbo")
    ):
        body["enable_thinking"] = False
    data = call(p, token, body)
    try:
        text = data["choices"][0]["message"]["content"]
        if not isinstance(text, str) or not text.strip():
            raise ValueError("模型未输出正文，请调高预算或使用非推理模型")
        return text.strip().replace(token, "[已隐藏]"), data.get("usage") or {}
    except (KeyError, IndexError, TypeError):
        raise ValueError("请选用支持 Chat Completions 的文本模型") from None
