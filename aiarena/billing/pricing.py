"""Public offers are deliberately separate from the owner's provider catalog."""
from dataclasses import dataclass
from math import isfinite

from aiarena.models.catalog import MODELS
from aiarena.models import model_names, router_pricing

SEAT = {"mafia": 20, "junqi": 50}
PRO_FACTOR = 15
# Reference for owner reporting only. No cash is collected in this phase.
PACK_FEN = 2990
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


# Exact routes only. Adding a provider, a stand-in or an expensive variant to
# the site catalog must never silently make it available to player accounts.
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
    if room.get("game") not in SEAT or room.get("creator", "owner") == "owner":
        return None
    host = room.get("manager", "owner")
    if host == "owner":
        return room["creator"]
    return host[7:] if host.startswith("player:") and host != "player:owner" else None


def routes(room):
    if not payer(room):
        return {}
    if room["phase"] != "lobby" and not room.get("charge"):
        return {}
    return {key: offer.name for key, offer in OFFERS.items() if key in MODELS}


def public_key(key):
    if not key or key == "local":
        return key
    # Never publish private provider IDs. The public product name is also the
    # selector key. Duplicate routes resolve to the first enabled route.
    return OFFERS[key].name if key in OFFERS else "已停用"


def menu(room):
    items = {}
    for key, label in routes(room).items():
        pro = OFFERS[key].pro
        items.setdefault(label, dict(pro=pro, points=SEAT[room["game"]] * (PRO_FACTOR if pro else 1),
                                     brand=model_names.character(key)))
    return items


def selected(room, label, pro):
    if label == "local":
        return label
    for key, name in routes(room).items():
        if label == name:
            if OFFERS[key].pro and not pro:
                raise ValueError("该模型需要 Pro 试用资格")
            return key
    raise ValueError("请选择可用的模型")


def quote(room, keys, wallet):
    keys = [k for k in keys if k and k != "local"]
    enabled = routes(room)
    unit = SEAT[room["game"]]
    premium = sum(1 for k in keys if k in OFFERS and OFFERS[k].pro)
    basic = (len(keys) - premium) * unit
    total = basic + premium * unit * PRO_FACTOR
    gift = min(basic, wallet["gift"])
    error = ""
    if any(k not in enabled for k in keys):
        error = "模型已停用，请更换"
    elif premium and not wallet["pro"]:
        error = "高级模型需要 Pro 试用资格"
    elif total - gift > wallet["trial"]:
        error = "Pro 积分不足，赠分仅可用于基础模型" if premium else "积分不足"
    return dict(points=total, giftUsed=gift, trialUsed=total-gift, error=error)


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
