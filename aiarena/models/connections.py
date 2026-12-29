"""Local provider profiles. Only identifiers and masked hints leave the server."""

import json
import math
import os
import re
import tempfile
import time
import urllib.error
import urllib.request
from contextvars import ContextVar
from functools import lru_cache
from pathlib import Path

from aiarena.models import router_pricing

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
    "gemini": ("Google AI Studio", "https://generativelanguage.googleapis.com/v1beta/openai"),
    "openrouter": ("OpenRouter", "https://openrouter.ai/api/v1"),
}
FILE = Path(
    os.getenv(
        "ORBIT_PROFILES", str(Path.home() / ".config" / "star-orbit" / "providers.json")
    )
)
router_pricing.load(FILE)
profiles = json.loads(FILE.read_text()) if FILE.exists() else {}
# A LAN endpoint must be provisioned on the host. The HTTP API cannot change its URL.
LAN_FILE = FILE.with_name(FILE.name + ".lan.json")


def is_lan(p):
    return p == "lan" or p.startswith("lan-")


def lan_file_for(p):
    return LAN_FILE if p == "lan" else FILE.with_name(f"{FILE.name}.lan.{p[4:]}.json")


if LAN_FILE.is_file():
    lan = json.loads(LAN_FILE.read_text())
    PRESETS["lan"] = (lan["label"], lan["url"].rstrip("/"))
    profiles["lan"] = lan
if FILE.parent.is_dir():
    prefix = FILE.name + ".lan."
    for extra in sorted(FILE.parent.glob(prefix + "*.json")):
        suffix = extra.name[len(prefix) : -len(".json")]
        if re.fullmatch(r"[a-zA-Z0-9_-]{1,32}", suffix):
            item = json.loads(extra.read_text())
            key = f"lan-{suffix}"
            PRESETS[key] = (item["label"], item["url"].rstrip("/"))
            profiles[key] = item


def redact(value, token):
    return value.replace(token, "[已隐藏]") if token else value


VALID = re.compile(r"[a-zA-Z0-9._:/@~+\-]{1,160}")


@lru_cache(maxsize=2)
def _input_checks(path, stamp):
    # Only the sanitized per-route summary belongs in the owner UI.
    data = json.loads(path.read_text())
    return data if isinstance(data, dict) else {}


def public():
    result = {}
    path = FILE.with_name(FILE.name + ".input-checks.json")
    try:
        checks = _input_checks(path, path.stat().st_mtime_ns)
    except (OSError, ValueError):
        checks = {}
    for key, (label, url) in PRESETS.items():
        item = profiles.get(key, {})
        result[key] = {
            "label": label,
            "url": url,
            "models": item.get("models", []),
            "options": item.get("options", {}),
            "reasoning": {m: reasoning_level(key, m, settings(key, m)) for m in item.get("models", [])},
            "hint": "免密"
            if is_lan(key)
            else "••••" + item["token"][-4:]
            if item
            else "",
        }
        known = {}
        for model in dict.fromkeys([*item.get("models", []), *item.get("options", {})]):
            row = checks.get(key + "|" + model)
            if not isinstance(row, dict):
                continue
            status = row.get("status")
            if status not in ("verified", "image_error", "offline", "rate", "unavailable", "catalog"):
                continue
            date = row.get("date")
            if isinstance(date, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
                known[model] = {"status": status, "date": date, "inputs": _input_types(row)}
        if known:
            result[key]["inputChecks"] = known
    router = result["openrouter"]
    router["prices"] = {
        m: router_pricing.quote(m) for m in dict.fromkeys([*router["models"], *router["options"]])
    }
    result["openrouter"]["routing"] = profiles.get("openrouter", {}).get("routing", "price")
    return result


def _priorities():
    path = FILE.with_name(FILE.name + ".priority.json")
    if not path.exists():
        return []
    groups = json.loads(path.read_text())
    if not isinstance(groups, list) or not all(
        isinstance(group, list) and all(isinstance(k, str) for k in group) for group in groups
    ):
        raise ValueError("模型优先级配置无效")
    keys = [key for group in groups for key in group]
    if len(keys) != len(set(keys)):
        raise ValueError("模型优先级配置重复")
    return groups


def labels():
    routes = {
        p + "|" + m: PRESETS[p][0] + " / " + m
        for p, item in profiles.items()
        for m in item["models"]
    }
    # Each character owns only its slots. Disabled IDs are skipped, and other
    # characters keep their positions even across providers and LAN endpoints.
    order = list(routes)
    for group in _priorities():
        members = set(group)
        enabled = iter(key for key in group if key in routes)
        order = [next(enabled) if key in members else key for key in order]
    return {key: routes[key] for key in order}


def set_priority(before, ordered):
    """Reorder existing enabled routes under the provider write lock."""
    if (not isinstance(before, list) or not isinstance(ordered, list)
            or len(before) < 2 or len(before) != len(ordered)
            or not all(isinstance(key, str) for key in [*before, *ordered])):
        raise ValueError("模型优先级无效")
    members = set(before)
    if len(members) != len(before) or members != set(ordered):
        raise ValueError("模型优先级无效")
    if before != [key for key in labels() if key in members]:
        raise ValueError("模型配置已变更，请刷新后重试")
    groups = [[k for k in group if k not in members] for group in _priorities()]
    groups = [group for group in groups if len(group) > 1]
    groups.append(ordered)
    _write_json(FILE.with_name(FILE.name + ".priority.json"), groups)


def token_for(p, value):
    if p not in PRESETS:
        raise ValueError("未知平台")
    if is_lan(p):
        return ""
    key = value.strip() or profiles.get(p, {}).get("token", "")
    if not re.fullmatch(r"[!-~]{10,1024}", key):
        raise ValueError("请填写有效的 API Key")
    return key


EFFORT_OPTIONS = ("low", "medium", "high", "max")


def options(value=None):
    value = value or {}
    budget = value.get("budget", 4096)
    mode = value.get("mode", "auto")
    effort = value.get("effort", "low")
    if (
        type(budget) is not int
        or budget not in (256, 512, 1024, 2048, 4096, 8192, 16384)
        or mode not in ("auto", "on", "off")
        or effort not in EFFORT_OPTIONS
    ):
        raise ValueError("推理参数无效")
    return {"budget": budget, "mode": mode, "effort": effort}


def settings(p, model):
    saved = profiles.get(p, {}).get("options", {}).get(model)
    if is_lan(p) and saved is None:
        return options({"mode": "off", "budget": 1024})
    return options(saved)


@lru_cache(maxsize=2)
def _read_game_options(path, stamp):
    return json.loads(path.read_text())


def game_options():
    """Separate from credentials and independent of model-center saves."""
    path = FILE.with_name(FILE.name + ".games.json")
    try:
        return _read_game_options(path, path.stat().st_mtime_ns)
    except FileNotFoundError:
        return {}


def set_game_options(game, route, values, before):
    """Replace a single row under the provider lock. Empty fields inherit."""
    saved = game_options()
    rows = saved.get(game, {}).copy()
    if not isinstance(route, str) or (route != "*" and route not in labels() and route not in rows):
        raise ValueError("模型配置已变更，请刷新后重试")
    if rows.get(route, {}) != before:
        raise ValueError("游戏设置已变更，请刷新后重试")
    if not isinstance(values, dict) or values.keys() - {"mode", "effort", "budget"}:
        raise ValueError("游戏设置无效")
    options(values)
    lan = is_lan(route.partition("|")[0])
    if game == "junqi" and ("mode" in values or ("effort" in values and (route == "*" or lan))):
        raise ValueError("军棋仅支持为单个云端模型设置推理强度")
    if lan and values.get("budget", 0) > 4096:
        raise ValueError("局域网模型输出上限为 4096")
    if values:
        rows[route] = values
    else:
        rows.pop(route, None)
    updated = {**saved, game: rows}
    if not rows:
        del updated[game]
    _write_json(FILE.with_name(FILE.name + ".games.json"), updated)
    _read_game_options.cache_clear()
    return updated


def game_settings(p, model, ceiling=256, *, game=None, provider_default_reasoning=False):
    """Resolve each field independently. Explicit budgets replace short-turn defaults."""
    opts = settings(p, model)
    rows = game_options().get(game, {}) if game else {}
    override = {**rows.get("*", {}), **rows.get(f"{p}|{model}", {})}
    if override:
        opts = options({**opts, **override})
    if "budget" in override:
        if is_lan(p):
            opts["budget"] = min(opts["budget"], 4096)
        opts["game_budget"] = True
    elif ceiling is not None and opts["mode"] != "on":
        opts = dict(opts, budget=min(opts["budget"], ceiling))
    if provider_default_reasoning:
        # Only an explicit game override opts in. Model-center defaults
        # (including its implicit "low") must not add fields to requests.
        if "effort" in override:
            return {"budget": opts["budget"], "mode": "on", "effort": override["effort"]}
        return {"budget": opts["budget"], "provider_default_reasoning": True}
    return opts


# Capabilities for installed routes before the first catalog refresh. A refresh
# can teach us about new routes without another network call during a match.
_ROUTER_DEFAULTS = {
    "z-ai/glm-5.3-flash": (True, ("low", "high", "max")),
    "z-ai/glm-5.3": (True, ("low", "high", "max")),
    "z-ai/glm-5.4": (True, ("low", "high", "max")),
    "z-ai/glm-5.2": (False, ("high", "xhigh")),
    "tencent/hy4.1-flash": (False, ("high",)),
    "deepseek/deepseek-v4.1-flash": (False, ("low", "high", "max")),
    "nvidia/nemotron-3.5-super-vl": (False, ()),
}
_router_models = {}
_EFFORTS = ("minimal", "low", "medium", "high", "xhigh", "max")


def _router_capabilities(model):
    if model in _router_models:
        return _router_models[model]
    model = model.lower().partition(":")[0]
    if model in _router_models:
        return _router_models[model]
    base = re.sub(r"-(?:\d{4}|\d{8})$", "", model)
    return _ROUTER_DEFAULTS.get(base)


def _model_name(p, model):
    # Router suffixes select routes. Other gateways use a vendor prefix.
    name = model.partition(":")[0] if p == "openrouter" else model.rpartition(":")[2]
    return name.lower().split("/")[-1]


def reasoning_level(p, model, opts):
    """Resolve the requested setting once for both API requests and UI badges."""
    mode, effort = opts["mode"], opts.get("effort", "low")
    if is_lan(p):
        return mode  # Local templates support a switch, not effort levels.
    name = _model_name(p, model)
    if p == "openrouter":
        capability = _router_capabilities(model)
        if capability is not None:
            mandatory, supported = capability
            if mode == "off":
                if not mandatory:
                    return "off"
                if supported is None:
                    return "low"
                return supported[0] if supported else "on"
            if supported == ():
                return "on"
            if mode == "auto" and supported and effort not in supported:
                # Never map a nonzero preference to "none".
                lower = [s for s in supported if _EFFORTS.index(s) <= _EFFORTS.index(effort)]
                return lower[-1] if lower else supported[0]
            return effort
    if mode == "off":
        if (name.startswith(("gemini-4", "gemini-2.5-pro", "gemini-3-pro"))
                or p == "flyingrtx" and name.startswith(("glm-5", "glm-4.7", "kimi-k3"))):
            return "low"
        return "off"
    if mode == "on" or p == "deepseek" or name.startswith((
        "deepseek-v4", "deepseek-r", "deepseek-flash", "glm-5", "glm-4.7",
        "kimi-k3", "hy4", "nemotron", "qwen3", "qwen4", "o1", "o3", "o4",
        "gpt-5", "gpt-6", "gemini-2.5", "gemini-3", "gemini-4",
    )):
        return effort
    return "auto"  # Unknown model: keep the provider default, never force off.


# Structured actions share these capabilities across games. Unlisted routes
# receive a plain-text contract and keep the provider's reasoning defaults.
_ACTION_PROTOCOLS = dict.fromkeys(("openai", "gemini", "openrouter", "flyingrtx"), "tool")
_NO_FORCED_TOOL_WITH_REASONING = {("openai", "gpt-6-luna")}
_BURST_LIMITS = {"flyingrtx|workbuddy_4080:": (3, 2.5)}


def action_protocol(p, model, opts):
    if (p, model) in _NO_FORCED_TOOL_WITH_REASONING and reasoning_level(p, model, opts) != "off":
        return "json"
    return _ACTION_PROTOCOLS.get(p, "text")


def truncated_action_options(p, model, opts):
    """Reduce automatic reasoning only for a retry after an incomplete response."""
    if opts["mode"] != "auto":
        return opts
    current = reasoning_level(p, model, opts)
    lower = {"max": "high", "xhigh": "high", "high": "medium", "medium": "low"}
    reduced = dict(opts, effort=lower.get(current, "low"))
    if reasoning_level(p, model, reduced) == current:
        # Some providers only have a switch or one supported level. Required
        # reasoning is still enforced by reasoning_level when mode is off.
        reduced["mode"] = "off"
    return reduced


def dispatch_delays(assignments):
    from aiarena.models.model_names import route_key
    delays = {}
    for prefix, (width, interval) in _BURST_LIMITS.items():
        slots = [k for k, model in assignments.items() if route_key(model).startswith(prefix)]
        for i, slot in enumerate(slots):
            delays[slot] = (i // width) * interval
    return delays


def _router_strategy(strategy):
    if strategy not in ("price", "throughput", "latency", "auto"):
        raise ValueError("OpenRouter 路由策略无效")
    return strategy


def _router_limits(limits):
    # OpenRouter accepts USD per million tokens, not the catalog's per-token rates.
    if not isinstance(limits, dict) or any(
        k not in ("prompt", "completion") or type(v) not in (int, float)
        or not 0 <= v <= 2**53 - 1 or not math.isfinite(v)
        for k, v in limits.items()
    ):
        raise ValueError("OpenRouter 输入和输出限价须为非负数")
    return dict(limits)


def _router_policy(model, preview=None):
    # Read independently of game-specific reasoning/budget overrides. Only the
    # model-center test action supplies an unsaved preview.
    profile = profiles.get("openrouter", {})
    saved = profile.get("options", {}).get(model, {})
    preview = preview or {}
    strategy = _router_strategy(preview.get("routing", profile.get("routing", "price")))
    limits = _router_limits(preview.get("max_price", saved.get("max_price", {})))
    policy = {"allow_fallbacks": True}
    if strategy != "auto":
        policy["sort"] = strategy
    if limits:
        policy["max_price"] = limits
    return policy


def set_enabled(p, model, enabled):
    """Change one saved route under the provider write lock, never a browser snapshot."""
    item = profiles.get(p, {})
    models = list(item.get("models", []))
    preferences = item.get("options", {}).copy()
    if not isinstance(model, str) or (model not in models and model not in preferences):
        raise ValueError("模型配置已变更，请刷新后重试")
    if not isinstance(enabled, bool):
        raise ValueError("无效的启用状态")
    if enabled == (model in models):
        return
    if enabled:
        models.append(model)
    else:
        models.remove(model)
        # Older profiles may only contain an enabled ID. Keep it discoverable.
        preferences.setdefault(model, settings(p, model))
    save(p, "", models, preferences=preferences)


def save(p, key, models, remove=False, preferences=None, *, routing=None):
    if p not in PRESETS:
        raise ValueError("未知平台")
    data = profiles.copy()
    if is_lan(p) and remove:
        raise ValueError("局域网端点由主机配置")
    if remove:
        data.pop(p, None)
    else:
        token = token_for(p, key)
        # The key, enabled models and per-model preferences are edited independently.
        # Disabling the last model must not remove the provider or reset its limits.
        if not isinstance(models, list) or len(models) > 32:
            raise ValueError("每个提供商最多启用 32 个模型")
        if preferences is None:
            preferences = {}
        if not isinstance(preferences, dict) or not all(isinstance(v, dict) for v in preferences.values()):
            raise ValueError("推理参数无效")
        ids = [*models, *preferences]
        if not all(isinstance(m, str) and VALID.fullmatch(m) and (not token or token not in m) for m in ids):
            raise ValueError("请填写有效的模型 ID")
        configured = dict.fromkeys(ids)
        data[p] = {
            "token": token,
            "models": list(dict.fromkeys(models)),
            "options": {
                m: options(preferences[m] if m in preferences else settings(p, m)) for m in configured
            },
        }
        if p == "openrouter":
            previous = profiles.get(p, {})
            data[p]["routing"] = _router_strategy(
                previous.get("routing", "price") if routing is None else routing
            )
            for model, opts in data[p]["options"].items():
                saved = previous.get("options", {}).get(model, {})
                draft = preferences.get(model, {})
                # Old clients omit the field. An explicit empty object clears the cap.
                limits = _router_limits(draft.get("max_price", saved.get("max_price", {})))
                if limits:
                    opts["max_price"] = limits
    lans = {k: data.pop(k) for k in list(data) if is_lan(k)}
    target = lan_file_for(p) if is_lan(p) else FILE
    lan_payload = None
    if is_lan(p):
        lan_payload = {
            "gbnf": profiles.get(p, {}).get("gbnf", False),
            "label": PRESETS[p][0],
            "url": PRESETS[p][1],
            "models": lans[p]["models"],
            "options": lans[p]["options"],
        }
        if any(opt["budget"] > 4096 for opt in lan_payload["options"].values()):
            raise ValueError("局域网模型输出上限为 4096")
    _write_json(target, lan_payload if is_lan(p) else data)
    if lan_payload is not None:
        lans[p] = lan_payload
    data.update(lans)
    profiles.clear()
    profiles.update(data)


def _write_json(target, data):
    target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=target.parent, delete=False) as f:
        json.dump(data, f)
    os.replace(f.name, target)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class PlatformError(ValueError):
    """Only controlled labels may reach the ledger."""

    def __init__(self, category, message, status=None, usage=None):
        super().__init__(message)
        self.category = category
        self.status = status
        self.usage = usage if isinstance(usage, dict) else {}


def tool_signature(call):
    extra = call.get("extra_content")
    google = extra.get("google") if isinstance(extra, dict) else None
    value = google.get("thought_signature") if isinstance(google, dict) else None
    return value if isinstance(value, str) else None


def read_stream(response, token, publish):
    text, thought, usage, finish = [], "", {}, None
    tool_calls = {}
    prefixes = [token[:n] for n in range(len(token) - 1, 0, -1)]
    for raw in response:
        line = raw.decode("utf-8").strip()
        if not line.startswith("data:"):
            continue
        chunk = line[5:].strip()
        if chunk == "[DONE]":
            break
        item = json.loads(chunk)
        if item.get("error"):
            err = item["error"]
            msg = err.get("message") if isinstance(err, dict) else str(err)
            detail = redact(str(msg).strip()[:120], token) if msg else ""
            raise PlatformError(
                "stream_error",
                f"流式响应异常 · {detail}" if detail else "流式响应异常",
                usage=usage,
            )
        usage = item.get("usage") or usage
        for choice in item.get("choices") or []:
            if choice.get("index", 0):
                continue
            delta = choice.get("delta") or {}
            finish = choice.get("finish_reason") or finish
            content_part = delta.get("content")
            if isinstance(content_part, str) and content_part:
                text.append(content_part)
            for tc in delta.get("tool_calls") or []:
                if not isinstance(tc, dict):
                    continue
                idx = tc.get("index", len(tool_calls))
                entry = tool_calls.setdefault(
                    idx,
                    {"id": "", "type": "function", "function": {"name": "", "arguments": ""}},
                )
                if tc.get("id"):
                    entry["id"] = tc["id"]
                if tc.get("type"):
                    entry["type"] = tc["type"]
                # Gemini attaches an opaque signature to the function call.
                # Keep it on the in-memory call for the matching tool response.
                if signature := tool_signature(tc):
                    entry["extra_content"] = {"google": {"thought_signature": signature}}
                fn = tc.get("function") or {}
                if fn.get("name"):
                    entry["function"]["name"] += fn["name"]
                if fn.get("arguments"):
                    entry["function"]["arguments"] += fn["arguments"]
            part = reasoning(delta, token, strip=False)
            if part or (isinstance(content_part, str) and content_part):
                if part:
                    thought += part
                preview = thought if thought else "".join(text)
                safe = redact(preview, token)
                # Withhold a possible key prefix split across network chunks.
                if token and token[0] in safe[-len(token) :]:
                    for prefix in prefixes:
                        if safe.endswith(prefix):
                            safe = safe[: -len(prefix)]
                            break
                publish(safe)
    if not finish:
        raise PlatformError("stream_incomplete", "流式响应提前结束", usage=usage)
    msg = {
        "content": "".join(text),
        "reasoning_content": redact(thought, token),
    }
    if tool_calls:
        msg["tool_calls"] = [
            dict(tc, id=tc["id"] or f"call_{i}")
            for i, tc in ((i, tool_calls[i]) for i in sorted(tool_calls))
        ]
    return {
        "choices": [{"finish_reason": finish, "message": msg}],
        "usage": usage,
    }


# A game's turn clock also covers retries performed inside chat(). Never
# change the process-wide socket timeout or the settings of other games.
request_deadline = ContextVar("request_deadline", default=None)
request_observer = ContextVar("request_observer", default=None)
usage_observer = ContextVar("usage_observer", default=None)


def call(p, token, body=None, publish=None):
    url = PRESETS[p][1] + ("/chat/completions" if body else "/models")
    req = urllib.request.Request(
        url,
        json.dumps(body).encode() if body else None,
        headers={
            "Content-Type": "application/json",
            **({"Authorization": "Bearer " + token} if not is_lan(p) else {}),
        },
    )
    try:
        handlers = [NoRedirect]
        if is_lan(p):
            handlers.append(urllib.request.ProxyHandler({}))
        timeout = (90 if is_lan(p) else 180) if body else 15
        deadline = request_deadline.get()
        if deadline is not None:
            timeout = min(timeout, deadline - time.monotonic())
            if timeout <= 0:
                raise TimeoutError
        with urllib.request.build_opener(*handlers).open(req, timeout=timeout) as r:
            if (
                publish
                and "text/event-stream" in r.headers.get("Content-Type", "").lower()
            ):
                return read_stream(r, token, publish)
            return json.load(r)
    except urllib.error.HTTPError as exc:
        msg = {
            401: "密钥或地域不匹配",
            403: "权限不足",
            429: "余额或频率受限",
            404: "未找到模型或接口，可手动填写模型 ID",
            400: "请检查模型及参数",
            402: "余额不足",
            502: "上游网关异常",
            503: "服务过载或暂时不可用",
            504: "上游响应超时",
        }.get(exc.code, "请求被拒绝")
        detail = ""
        try:
            raw = exc.read().decode("utf-8", "replace")
        except Exception:
            raw = ""
        if raw:
            try:
                payload = json.loads(raw)
                if isinstance(payload, list) and payload:
                    payload = payload[0]
                if isinstance(payload, dict):
                    err = payload.get("error")
                    if isinstance(err, dict):
                        detail = err.get("message") or ""
                    elif isinstance(err, str):
                        detail = err
                    else:
                        detail = payload.get("message") or ""
            except ValueError:
                detail = raw
        detail = redact(str(detail).strip().replace("\n", " ")[:120], token)
        raise PlatformError(
            "http",
            f"HTTP {exc.code} · {msg} · {detail}" if detail else f"HTTP {exc.code} · {msg}",
            exc.code,
        ) from None
    except PlatformError:
        raise
    except TimeoutError:
        raise TimeoutError("平台响应超时") from None
    except OSError as exc:
        if isinstance(getattr(exc, "reason", None), TimeoutError):
            raise TimeoutError("平台响应超时") from None
        raise PlatformError("network", "无法连接平台") from None
    except (ValueError, TypeError, AttributeError):
        raise PlatformError("response", "平台响应格式错误") from None


def _input_types(entry):
    """Expose only declared inputs. Image generation says nothing about image input."""
    arch = entry.get("architecture")
    for source in (entry, arch):
        raw = source.get("input_modalities") if isinstance(source, dict) else None
        if isinstance(raw, list) and raw:
            inputs = [k for k in ("text", "image", "audio", "video", "file") if k in raw]
            if "vision" in raw and "image" not in inputs:
                inputs.append("image")
            if inputs:
                return inputs
    caps = entry.get("capabilities")
    if isinstance(caps, dict):
        if caps.get("vision") is False and (caps.get("chat") is True or caps.get("text") is True):
            return ["text"]
        caps = [k for k, v in caps.items() if v is True]
    if isinstance(caps, list) and "vision" in caps:
        return ["text", "image"] if "chat" in caps or "text" in caps else ["image"]
    return []


def catalog(p, key, *, inputs=None):
    token = token_for(p, key)
    data = call(p, token)
    items = sorted(
        {
            m["id"]
            for m in data.get("data", [])
            if isinstance(m, dict)
            and isinstance(m.get("id"), str)
            and VALID.fullmatch(m["id"])
            and (not token or token not in m["id"])
        }
    )
    if not items:
        raise ValueError("未获取到模型，请手动填写模型 ID")
    if inputs is not None:
        allowed = set(items)
        for entry in data["data"]:
            if not isinstance(entry, dict) or not isinstance(entry.get("id"), str):
                continue
            if entry["id"] in allowed and (types := _input_types(entry)):
                inputs[entry["id"]] = types
    if p == "openrouter":
        router_pricing.sync(data["data"], set(items))
        for entry in data["data"]:
            if not isinstance(entry, dict) or entry.get("id") not in items:
                continue
            meta = entry.get("reasoning")
            if not isinstance(meta, dict):
                continue
            levels = meta.get("supported_efforts", [])
            if levels is None or isinstance(levels, list):
                supported = None if levels is None else tuple(s for s in _EFFORTS if s in levels)
                _router_models[entry["id"]] = (meta.get("mandatory") is True, supported)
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
        self.finish = reason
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


DECISION_DELAYS = (1, 2)


def retryable(exc):
    """Retry transient failures only. chat already retries a 503 once."""
    if isinstance(exc, EmptyReply):
        return exc.finish != "content_filter"
    if isinstance(exc, (PlatformError, urllib.error.HTTPError)):
        status = exc.status
        if status:
            return status in (408, 429, 500, 502, 504)
        return getattr(exc, "category", None) in (
            "network", "response", "provider", "stream_error", "stream_incomplete"
        )
    return isinstance(exc, (OSError, json.JSONDecodeError))


def action_retry(exc, protocol):
    """One bounded retry, preserving effort even on a busy gateway."""
    if isinstance(exc, PlatformError):
        if exc.status == 400 and protocol != "text" and "reasoning" not in str(exc).lower():
            return "text"
        if exc.status == 503:
            return protocol
    return protocol if retryable(exc) else None


def failure_kind(exc):
    if isinstance(exc, EmptyReply):
        return "empty"
    if isinstance(exc, PlatformError):
        if exc.status == 400 and "reasoning" in str(exc).lower():
            return "reasoning"
        return {400: "parameters", 401: "access", 403: "access", 402: "credits",
                404: "unavailable", 429: "rate", 500: "upstream", 502: "upstream", 503: "upstream",
                504: "timeout"}.get(exc.status, "service")
    return "timeout" if isinstance(exc, TimeoutError) else "service"


def reasoning(message, token, strip=True):
    for field in ("reasoning_content", "reasoning", "thinking"):
        value = message.get(field)
        if isinstance(value, str) and value:
            return redact(value.strip() if strip else value, token)
    return ""


def chat(
    p,
    token,
    model,
    prompt,
    limit,
    preference=None,
    publish=None,
    messages=None,
    tools=None,
    tool_choice=None,
    response_format=None,
    *,
    router_preview=None,
    router_auto_efforts=(),
    tool_fallback=None,
    single_attempt=False,
):
    if not VALID.fullmatch(model) or (token and token in model):
        raise ValueError("模型 ID 无效")
    opts = settings(p, model) if preference is None else options(preference)
    limit = limit if limit is not None else opts["budget"]
    body = {
        "model": model,
        "messages": list(messages)
        if messages
        else [{"role": "user", "content": prompt}],
    }
    if response_format:
        body["response_format"] = response_format
    if tools:
        body["tools"] = tools
        body["tool_choice"] = tool_choice or "auto"
        if tool_fallback is None and not single_attempt:
            body["parallel_tool_calls"] = True
    limit_key = "max_completion_tokens" if p == "openai" else "max_tokens"
    body[limit_key] = limit
    mode = opts["mode"]
    name = _model_name(p, model)
    dash = p.startswith("bailian") or model.startswith("dashscope:")
    deep = name.startswith("deepseek-v4")
    is_gemini = p == "gemini" or name.startswith("gemini-")
    # "auto" normally resolves to a model-specific level. Some callers need
    # the provider's actual default, with no reasoning controls on the wire.
    use_default = preference and preference.get("provider_default_reasoning")
    level = "auto" if use_default else reasoning_level(p, model, opts)
    if is_lan(p):
        if not tools and preference and preference.get("grammar"):
            body["grammar"] = preference["grammar"]
        if level != "auto":
            body["chat_template_kwargs"] = {"enable_thinking": level == "on"}
        body["max_tokens"] = min(limit, 4096)
    elif p == "openrouter":
        body["provider"] = _router_policy(model, router_preview)
        # A caller can supply supported efforts for an uncatalogued route.
        # The live catalog and explicit modes always take precedence.
        if not use_default and level == "auto" and mode == "auto" and opts["effort"] in router_auto_efforts:
            level = opts["effort"]
        if level == "on":
            body["reasoning"] = {"enabled": True}
        elif level != "auto":
            body["reasoning"] = {"effort": "none" if level == "off" else level}
    elif level == "off":
        if p in ("openai", "flyingrtx", "gemini") or name.startswith(("gpt-", "gemini-")):
            body["reasoning_effort"] = "none"
        elif dash:
            body["enable_thinking"] = False
        elif deep or p == "deepseek":
            body["thinking"] = {"type": "disabled"}
        else:
            body["enable_thinking"] = False
    elif level != "auto":
        if mode == "off":
            # This route requires reasoning, even when the user disables it.
            body[limit_key] = max(limit, min(opts["budget"], 1024))
        if p not in ("flyingrtx", "gemini", "openai"):
            if dash:
                body["enable_thinking"] = True
            elif deep or p == "deepseek":
                body["thinking"] = {"type": "enabled"}
            elif mode == "on" and not name.startswith(("gpt-", "o1", "o3", "o4")):
                body["enable_thinking"] = True
        body["reasoning_effort"] = level

    def perform(payload):
        # Account for every transport attempt, including a fallback inside
        # one chat() call. No credentials or exchange bodies enter billing.
        observe = usage_observer.get()
        try:
            reply = call(p, token, payload, publish) if publish else call(p, token, payload)
        except Exception as exc:
            if observe:
                observe(p, model, getattr(exc, "usage", None), True)
            raise
        if observe:
            result = reply if isinstance(reply, dict) else {}
            observe(p, model, result.get("usage"), not result or bool(result.get("error")))
        return reply

    def send(payload):
        if publish:
            payload = dict(
                payload, stream=True, stream_options={"include_usage": True}
            )
        observe = request_observer.get()
        return observe(perform, payload) if observe else perform(payload)

    used_fallback = False
    try:
        data = send(body)
    except PlatformError as exc:
        if single_attempt:
            raise
        retry_none = body.get("reasoning_effort") == "none"
        flyingrtx_none_rejected = (
            p == "flyingrtx"
            and retry_none
            and (
                exc.status == 503
                or (
                    exc.category == "stream_error"
                    and "unavailable" in str(exc).lower()
                )
            )
        )
        if flyingrtx_none_rejected and preference and preference.get("preserve_effort_on_busy"):
            # A caller with a bounded retry policy will repeat this request at
            # the same effort. An unavailable route need not reject the setting.
            raise
        if (p == "openrouter" and exc.status == 400
                and body.get("reasoning") == {"effort": "none"}
                and "reasoning is mandatory" in str(exc).lower()):
            # A new model or route can start requiring reasoning. Retry only
            # this explicit parameter rejection, preserving the original cap.
            data = send(dict(body, reasoning={"effort": "low"}))
        elif exc.status == 503 and not flyingrtx_none_rejected:
            time.sleep(1.5)
            data = send(body)
        else:
            # A schema rejection must not also remove a supported effort.
            strip_effort = (mode == "auto" and "reasoning_effort" in body
                            and (not (tools or response_format) or "reasoning" in str(exc).lower()))
            if flyingrtx_none_rejected or (
                exc.status == 400 and (tools or response_format or strip_effort or retry_none)
            ):
                # Fallback once for models/endpoints rejecting tool schemas, auto reasoning_effort, or reasoning_effort="none".
                drop = {"response_format"}
                if tools:
                    drop.update(("tools", "tool_choice", "parallel_tool_calls"))
                if strip_effort:
                    drop.add("reasoning_effort")
                fallback = {k: v for k, v in body.items() if k not in drop}
                if retry_none:
                    if is_gemini or p == "flyingrtx":
                        fallback["reasoning_effort"] = "low"
                        fallback[limit_key] = max(
                            fallback.get(limit_key, limit), min(opts["budget"], 1024)
                        )
                    else:
                        fallback.pop("reasoning_effort", None)
                if tools and tool_fallback is not None:
                    # A stateless retry cannot contain orphaned role:tool messages.
                    # The caller supplies the equivalent plain JSON transcript.
                    fallback["messages"] = tool_fallback
                    used_fallback = True
                elif tools:
                    msgs = [dict(m) for m in fallback["messages"]]
                    note = '\n若不支持工具调用，请仅输出 JSON：{"tool_calls":[{"name":"工具名","arguments":{...}}]}'
                    # Compact turn prompts carry legal routes and choices in the
                    # schema. Preserve them even if the endpoint rejected tools.
                    if len(tools) == 1 and tools[0].get("function", {}).get("name") == "submit_turn":
                        note += "\n" + json.dumps(tools[0]["function"], ensure_ascii=False, separators=(",", ":"))
                    if msgs and msgs[0].get("role") == "system":
                        msgs[0]["content"] = msgs[0].get("content", "") + note
                    fallback["messages"] = msgs
                data = send(fallback)
            else:
                raise
    try:
        if data.get("error"):
            raise PlatformError("provider", "平台返回错误响应")
        choice = data["choices"][0]
        message = choice["message"]
        text = message.get("content")
        tool_calls = message.get("tool_calls") or []
        usage = data.get("usage")
        usage = usage.copy() if isinstance(usage, dict) else {}
        # Empty replies and Gemini's inferred reasoning count both read this field.
        if not isinstance(usage.get("completion_tokens_details"), dict):
            usage.pop("completion_tokens_details", None)
        if is_gemini:
            out_details = usage.get("completion_tokens_details") or {}
            if not isinstance(out_details.get("reasoning_tokens"), int):
                total_tok = usage.get("total_tokens")
                prompt_tok = usage.get("prompt_tokens")
                comp_tok = usage.get("completion_tokens")
                if (
                    type(total_tok) is int
                    and type(prompt_tok) is int
                    and type(comp_tok) is int
                    and total_tok - prompt_tok - comp_tok >= 0
                ):
                    usage["completion_tokens_details"] = dict(
                        out_details,
                        reasoning_tokens=total_tok - prompt_tok - comp_tok,
                    )
        finish = choice.get("finish_reason")
        usage["_finish"] = (
            finish
            if finish
            in ("stop", "length", "max_tokens", "content_filter", "tool_calls")
            else "unknown"
        )
        usage["_thought"] = reasoning(message, token)
        if used_fallback:
            usage["_tool_fallback"] = True
        if tool_calls:
            usage["_tool_calls"] = tool_calls
        if (
            isinstance(text, str)
            and choice.get("finish_reason") in ("length", "max_tokens")
            and publish
            and not tool_calls
        ):
            # Never execute a truncated final command, even after a restart.
            text = text.rpartition("\n")[0]
        has_text = isinstance(text, str) and bool(text.strip())
        if not has_text and not tool_calls:
            raise EmptyReply(choice, usage, limit)
        return redact(text.strip(), token) if has_text else "", usage
    except (KeyError, IndexError, TypeError, AttributeError):
        raise PlatformError(
            "response", "请选用支持 Chat Completions 的文本模型"
        ) from None
