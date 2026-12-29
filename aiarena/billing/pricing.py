"""The owner's primary routes determine availability. Pricing determines the tier and cost."""
from dataclasses import dataclass
from math import isfinite

from aiarena.models.catalog import MODELS
from aiarena.models import model_names, router_pricing

GAMES = {"mafia", "junqi"}
# Reference for owner reporting only. No cash is collected in this phase.
LEGACY_PACK_FEN = 2990
PACK_FEN = 3000
PACK_POINTS = 3000
USD_CNY = 6.7004


@dataclass(frozen=True)
class Offer:
    name: str
    pro: bool
    # CNY per million uncached input, cached input, output. Same snapshot as pricing.js.
    rates: tuple


def usd(*rates):
    return tuple(v * USD_CNY for v in rates)


# Known per-route tiers and cost estimates. Other primaries use the basic
# seat price. Never infer their provider cost from a different route.
OFFERS = {
    "tencent|hy4-flash": Offer("HY4 Flash", False, (.5, .02, 2)),
    "tencent|glm-5.3-flash": Offer("GLM-5.3 Flash", False, (.8, .23, 2.8)),
    "flyingrtx|dashscope:qwen4-35b-a3b": Offer("Qwen4 35B A3B", False, (.4, .008, 2.4)),
    "openai|gpt-6-luna": Offer("GPT-6 Luna", False, usd(.1, .01, .5)),
    "openrouter|deepseek/deepseek-v4.1-flash-1214": Offer("DeepSeek V4.1 Flash", False, ()),
    "openrouter|z-ai/glm-5.3-flash": Offer("GLM-5.3 Flash", False, ()),
    "tencent|glm-5.4": Offer("GLM-5.4", True, (8, 2, 28)),
    "tencent|kimi-k3.1-pro": Offer("Kimi K3.1 Pro", True, (13, 1.3, 68)),
    "gemini|models/gemini-3.5-flash-lite": Offer("Gemini 3.5 Flash Lite", True, usd(.3, .03, 2.5)),
    "flyingrtx|volcengine_ark:doubao-seed-2-1-pro-260628": Offer("Doubao Seed 2.1 Pro", True, (6, 1.2, 30)),
}


def payer(room):
    # Transferring a site-owned table never delegates the site account.
    if room.get("game") not in GAMES or room.get("creator", "owner") == "owner":
        return None
    host = room.get("manager", "owner")
    if host == "owner":
        return room["creator"]
    return host[7:] if host.startswith("player:") and host != "player:owner" else None


def premium(key):
    return key in OFFERS and OFFERS[key].pro


def _native_actor(key):
    if "|" in key and not model_names.stand_in(key):
        return model_names.character(key)
    return ""


def _primaries():
    # Same enabled order and native portraits as owner-cast.js.
    first = {}
    for key in MODELS.copy():
        if actor := _native_actor(key):
            first.setdefault(actor, key)
    return {key: actor for actor, key in first.items()}


def routes(room):
    if not payer(room):
        return {}
    if room["phase"] == "lobby":
        return _primaries()
    if not room.get("charge"):
        return {}
    # The persisted seat assignments are the signed-off lineup. A priority
    # change affects future games only. A disabled seat cannot be substituted.
    enabled = MODELS.copy()
    return {key: actor for key in room.get("models", {}).values()
            if key in enabled and (actor := _native_actor(key))}


def menu(room, enabled, policy):
    if enabled is None:
        enabled = routes(room)
    items = {}
    for key, actor in enabled.items():
        pro = premium(key)
        items[actor] = dict(pro=pro, rate=policy["proRate" if pro else "basicRate"], brand=actor)
    return items


def selected(room, actor, pro):
    if actor == "local":
        return actor
    for key, name in routes(room).items():
        if actor == name:
            if premium(key) and not pro:
                raise ValueError("该模型需要 Pro 试用资格")
            return key
    raise ValueError("请选择可用的模型")


def quote(room, keys, wallet):
    keys = [k for k in keys if k and k != "local"]
    # reserve() runs after phase changes to playing. Recheck the actual
    # primary at debit time rather than accepting an already stale seat.
    enabled = _primaries() if payer(room) else {}
    pro = any(premium(k) for k in keys)
    error = ""
    if any(k not in enabled for k in keys):
        error = "模型已停用或首选已变化，请重新选择"
    elif pro and not wallet["pro"]:
        error = "高级模型需要 Pro 试用资格"
    elif any(not billable(k) for k in keys):
        error = "所选模型暂不支持按量计费，请换一个模型"
    elif pro and wallet["trial"] < 1:
        error = "Pro 试用积分不足 1 分"
    elif keys and wallet["balance"] < 1:
        error = "余额满 1 积分可开局"
    return dict(points=int(bool(keys)), metered=True, error=error)


def billable(key):
    return key.startswith("openrouter|") or bool(key in OFFERS and OFFERS[key].rates)


def tokens(row):
    usage = row.get("usage") or {}
    return tuple(usage.get(k, row.get(k + "_tokens", row.get(k))) for k in ("input", "output", "cached"))


def cost(key, row):
    usage = row.get("usage") or {}
    billing = usage.get("billing") or row.get("billing") or {}
    receipt = billing.get("usd")
    rates = OFFERS[key].rates if key in OFFERS else ()
    extra = 0
    if key.startswith("openrouter|"):
        if type(receipt) in (float, int) and isfinite(receipt) and receipt >= 0:
            return "actual", receipt * USD_CNY
        quote = billing.get("quote") or router_pricing.quote(key.split("|", 1)[1], row.get("stamp"))
        prices = quote["prices"] if quote else {}
        if not {"in", "out"} <= prices.keys() or prices.get("tiers"):
            return "missing", 0
        rates = usd(prices["in"], prices.get("read", prices["in"]), prices["out"])
        extra = prices.get("request", 0) * USD_CNY
    inp, out, hit = tokens(row)
    hit = 0 if hit is None else hit
    if not rates or not all(type(v) is int and v >= 0 for v in (inp, out, hit)) or hit > inp:
        return "missing", 0
    if key.startswith("openai|") and inp > 272000:
        rates = (rates[0]*2, rates[1]*2, rates[2]*1.5)
    if key.startswith("openrouter|"):
        written = billing.get("write", 0)
        thinking = usage.get("reasoning", row.get("reasoning_tokens", row.get("reasoning"))) or 0
        if (type(written) is not int or not 0 <= written <= inp-hit or
                type(thinking) is not int or not 0 <= thinking <= out):
            return "missing", 0
        extra += (written * (prices.get("write", prices["in"]) - prices["in"])
                  + thinking * (prices.get("reason", prices["out"]) - prices["out"])) * USD_CNY / 1e6
    return "estimate", ((inp-hit)*rates[0] + hit*rates[1] + out*rates[2]) / 1e6 + extra
