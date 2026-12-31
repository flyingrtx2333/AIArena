"""A sealed news round followed by a simultaneous, single-price virtual market."""

import math
import random
from copy import deepcopy

from aiarena.models import model_names, prompt_guard

SEATS = tuple("ABCDEFG")
DAYS = 12
CAPITAL = 100_000
LISTINGS = {"NVA": ("星核科技", 100), "TID": ("潮汐能源", 64), "LUX": ("鎏金消费", 128)}
REPORTS = {
    "NVA": (
        ("新一代芯片良率超预期", "拿下数据中心三年大单", "端侧算力模组提前量产"),
        ("旗舰芯片推迟一个季度交付", "核心供应商暂停供货", "两家大客户取消预订"),
    ),
    "TID": (
        ("海上风场提前并网", "储能电站中标规模翻倍", "长协电价上调"),
        ("海底电缆故障导致停产", "新电站审批延期", "燃料采购成本大幅上升"),
    ),
    "LUX": (
        ("海外首店首周销售破纪录", "旗舰系列全线售罄", "季度毛利率创历史新高"),
        ("核心商圈门店客流腰斩", "主力系列紧急召回", "库存积压迫使全线打折"),
    ),
}


def rules():
    return dict(days=DAYS, capital=CAPITAL, stocks=list(LISTINGS), leverage=2, maintenance=0.25)


def _stock(rng, name, price):
    # Synthetic pre-game sessions, anchored at the opening quote. In-game
    # candles below use the actual auction, announcement and liquidation path.
    prices = [price]
    for _ in range(23):
        prices.insert(0, round(prices[0] * rng.uniform(.957, 1.043), 2))
    bars = [dict(high=round(max(a, b) * rng.uniform(1, 1.022), 2),
                 low=round(min(a, b) * rng.uniform(.978, 1), 2))
            for a, b in zip(prices, prices[1:])]
    return dict(name=name, price=price, history=prices, bars=bars)


def _opening(st):
    rng = random.Random(f"{st['seed']}/{st['day']}")
    symbol = rng.choice(list(LISTINGS))
    bear = rng.randrange(2)
    st["report"] = dict(stock=symbol, side="bear" if bear else "bull", text=rng.choice(REPORTS[symbol][bear]))
    seats = acting(st)
    st["insiders"] = rng.sample(seats, min(2, len(seats)))


def create(seed, seats=SEATS, *, names=None):
    if tuple(seats) != SEATS:
        raise ValueError("华尔街需要七个席位")
    rng = random.Random(seed)
    names = names or model_names.roster(dict.fromkeys(SEATS, "local"))
    players = {s: dict(name=names[s], equity=CAPITAL, alive=True, change=0, cash=CAPITAL,
                       positions=dict.fromkeys(LISTINGS, 0)) for s in seats}
    st = dict(seed=seed, seats=list(SEATS), players=players, day=1, days=DAYS, capital=CAPITAL,
              turn=0, phase="news", result="", winner="", log=[], reversals=[],
              stocks={k: _stock(rng, *item) for k, item in LISTINGS.items()})
    _opening(st)
    return st


def acting(st):
    return [] if st["result"] else [s for s in st["seats"] if st["players"][s]["alive"]]


def _exposure(st, player):
    return round(sum(abs(q) * st["stocks"][k]["price"] for k, q in player["positions"].items()), 2)


def _limits(st, player):
    # A sale may cross through flat into a short. A leveraged account above
    # its limit can still reduce risk, including closing a position in full.
    available = 2 * player["equity"] - _exposure(st, player)
    limits = {}
    for symbol, qty in player["positions"].items():
        price = st["stocks"][symbol]["price"]
        max_position = max(0, abs(qty) + round(available * 100) // round(price * 100))
        limits[symbol] = dict(buy=max(0, max_position - qty), sell=max(0, max_position + qty))
    return limits


def _visible(row, seat):
    if row["kind"] == "fill":
        return row["seat"] == seat
    return row["kind"] != "dm" or seat in (row["seat"], row["to"])


def view(st, seat=None):
    data = {k: st[k] for k in ("phase", "turn", "day", "days", "capital", "stocks", "seats", "result", "winner")}
    data["players"] = {s: {k: p[k] for k in ("name", "equity", "alive", "change")}
                       for s, p in st["players"].items()}
    data["log"] = [row for row in st["log"] if _visible(row, seat)]
    if seat in st["players"]:
        player = st["players"][seat]
        data["mine"] = dict(player, limits=_limits(st, player), exposure=_exposure(st, player),
                            tip=st["report"] if seat in st["insiders"] and not st["result"] else None)
    if st["result"]:
        data["reversals"] = st["reversals"]
    return deepcopy(data)


def _speech(text):
    if not isinstance(text, str) or len(text) > 80 or not prompt_guard.printable_speech(text):
        raise ValueError("每条消息限 80 字，请去掉换行和特殊控制符")
    prompt_guard.require_text(text)
    return text.strip()


def action(visible, seat, obj):
    if not isinstance(obj, dict) or seat not in acting(visible):
        raise ValueError("当前不能行动")
    symbol = obj.get("stock")
    if not isinstance(symbol, str) or symbol not in LISTINGS:
        raise ValueError("请选择一只股票")
    if visible["phase"] == "trade":
        qty = obj.get("qty")
        limits = visible["mine"]["limits"][symbol]
        if type(qty) is not int or not -limits["sell"] <= qty <= limits["buy"]:
            raise ValueError("股数须为整数且不能超出可交易额度")
        return dict(stock=symbol, qty=qty)
    side = obj.get("side", "flat")
    public, dm = _speech(obj.get("public", "")), _speech(obj.get("dm", ""))
    to = obj.get("to", "") if dm else ""
    if side not in ("bull", "bear", "flat"):
        raise ValueError("请选择发言立场")
    if dm and (to == seat or to not in acting(visible)):
        raise ValueError("请选择其他在场交易员私聊")
    return dict(stock=symbol, side=side, public=public, to=to, dm=dm)


def _log(st, kind, text, *, seat="", to="", stock="", side="flat", **extra):
    st["log"].append(dict(day=st["day"], kind=kind, text=text, seat=seat, to=to,
                          stock=stock, side=side, **extra))


def _news(st, moves):
    for s, order in moves.items():
        for field, kind in (("public", "news"), ("dm", "dm")):
            if order[field]:
                _log(st, kind, order[field], seat=s, to=order["to"] if kind == "dm" else "",
                     stock=order["stock"], side=order["side"])
    st["phase"] = "trade"


def _mark(st, player):
    player["equity"] = round(player["cash"] + sum(
        q * st["stocks"][k]["price"] for k, q in player["positions"].items()), 2)


def _shock(stock, flow):
    # Net order value, not the number of headlines, moves the market.
    return .26 * math.tanh(flow * stock["price"] / (4 * CAPITAL))


def _liquidate(st, paths):
    # Each wave removes at least one book. Its forced sells / covers can
    # trigger another margin call at the next mark.
    while True:
        flow = dict.fromkeys(LISTINGS, 0)
        for s in acting(st):
            player = st["players"][s]
            _mark(st, player)
            exposure = _exposure(st, player)
            if player["equity"] > .25 * exposure:
                continue
            for k, qty in player["positions"].items():
                flow[k] -= qty
            player.update(cash=player["equity"], positions=dict.fromkeys(LISTINGS, 0),
                          alive=player["equity"] > 0)
            _log(st, "liquidation", "触发强平，全部仓位清空" if player["alive"] else "爆仓出局", seat=s)
        if not any(flow.values()):
            return
        for k, qty in flow.items():
            stock = st["stocks"][k]
            stock["price"] = max(1, round(stock["price"] * (1 + _shock(stock, qty)), 2))
            paths[k].append(stock["price"])


def _trade(st, moves):
    report = st["report"]
    before = {s: p["equity"] for s, p in st["players"].items()}
    claims = {r["seat"]: r for r in st["log"] if r["kind"] == "news" and r["day"] == st["day"]}
    flow = dict.fromkeys(LISTINGS, 0)
    for order in moves.values():
        flow[order["stock"]] += order["qty"]
    # Every order in a listing clears at the same price, including its own
    # impact. Buying a large block cannot by itself create a paper profit.
    auction = {k: max(1, round(stock["price"] * (1 + _shock(stock, flow[k])), 2))
               for k, stock in st["stocks"].items()}
    for s, order in moves.items():
        k, qty = order["stock"], order["qty"]
        if not qty:
            continue
        player, price = st["players"][s], auction[k]
        player["positions"][k] += qty
        player["cash"] = round(player["cash"] - price * qty, 2)
        _log(st, "fill", f"{'买入' if qty > 0 else '卖出'} {abs(qty):,} 股 · {price:.2f}",
             seat=s, stock=k, qty=qty, price=price)
        claim = claims.get(s)
        if claim and claim["stock"] == k and claim["side"] == ("bear" if qty > 0 else "bull"):
            st["reversals"].append(dict(day=st["day"], seat=s, stock=k, text=claim["text"], qty=qty))

    rng = random.Random(f"tape/{st['seed']}/{st['day']}")
    paths = {}
    for k, stock in st["stocks"].items():
        start = stock["price"]
        news = (1 if report["side"] == "bull" else -1) * rng.uniform(.09, .17) if report["stock"] == k else 0
        stock["price"] = max(1, round(auction[k] * (1 + rng.uniform(-.036, .036) + news), 2))
        paths[k] = [start, auction[k], stock["price"]]
    _log(st, "official", **report)
    _liquidate(st, paths)
    for k, stock in st["stocks"].items():
        stock["history"].append(stock["price"])
        stock["bars"].append(dict(high=max(paths[k]), low=min(paths[k]), net=flow[k], auction=auction[k]))
        change = 100 * (stock["price"] / paths[k][0] - 1)
        _log(st, "market", f"{stock['price']:.2f}  {change:+.2f}%", stock=k,
             side="bull" if change > 0 else "bear" if change < 0 else "flat")
    for s, player in st["players"].items():
        player["change"] = round(player["equity"] - before[s], 2)
    if st["day"] == DAYS or len(acting(st)) <= 1:
        best = max(p["equity"] for p in st["players"].values())
        winners = [s for s, p in st["players"].items() if p["equity"] == best]
        st["phase"] = "end"
        st["winner"] = winners[0] if len(winners) == 1 else ""
        names = "、".join(st["players"][s]["name"] for s in winners)
        st["result"] = f"{names}{'并列第一' if len(winners) > 1 else '夺冠'} · {best:,.2f}"
    else:
        st.update(day=st["day"] + 1, phase="news")
        _opening(st)


def step(state, answers):
    seats = acting(state)
    if not seats or set(answers) != set(seats):
        raise ValueError("请等待所有在场交易员行动")
    moves = {s: action(view(state, s), s, answers[s]) for s in seats}
    st = deepcopy(state)
    (_news if st["phase"] == "news" else _trade)(st, moves)
    st["turn"] += 1
    return st, [row for row in st["log"][len(state["log"]):] if _visible(row, None)]
