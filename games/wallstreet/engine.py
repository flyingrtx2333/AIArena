"""A sealed news round followed by a simultaneous, single-price virtual market."""

import math
import random
from copy import deepcopy

from aiarena.models import model_names, prompt_guard
from games.wallstreet import catalog

SEATS = tuple("ABCDEFGH")
MIN_SEATS = 4
MAX_SEATS = 8
DEFAULT_SEATS = tuple("ABCDEFG")
DAYS = 12
CAPITAL = 100_000
STOCK_COUNT = 4


def rules():
    return dict(
        days=DAYS,
        capital=CAPITAL,
        stock_count=STOCK_COUNT,
        seat_counts=list(range(MIN_SEATS, MAX_SEATS + 1)),
        leverage=2,
        maintenance=0.25,
    )


def _stock(rng, spec):
    # Synthetic pre-game sessions, anchored at the opening quote. In-game
    # candles below use the actual auction, announcement and liquidation path.
    price = spec["price"]
    vol = spec["vol"]
    swing = vol * 1.15
    prices = [price]
    for _ in range(23):
        prices.insert(0, round(prices[0] * rng.uniform(1 - swing, 1 + swing), 2))
    wick = max(0.012, vol * 0.58)
    bars = [dict(high=round(max(a, b) * rng.uniform(1, 1 + wick), 2),
                 low=round(min(a, b) * rng.uniform(1 - wick, 1), 2))
            for a, b in zip(prices, prices[1:])]
    return dict(
        name=spec["name"],
        sector=spec["sector"],
        profile=spec["profile"],
        sector_key=spec["sector_key"],
        vol=vol,
        depth=spec["depth"],
        impact=list(spec["impact"]),
        price=price,
        history=prices,
        bars=bars,
    )


def _opening(st):
    rng = random.Random(f"{st['seed']}/{st['day']}")
    used = st.setdefault("used_reports", [])
    report = catalog.next_report(rng, st["stocks"], used)
    used.append(report["text"])
    st["report"] = report
    alive = [s for s in st["seats"] if st["players"][s]["alive"]]
    shift = (st["day"] - 1) % len(alive) if alive else 0
    st["queue"] = alive[shift:] + alive[:shift]
    st["insiders"] = rng.sample(alive, min(2, len(alive)))


def create(seed, seats=DEFAULT_SEATS, *, names=None, stock_count=STOCK_COUNT):
    seats = tuple(seats)
    if not (MIN_SEATS <= len(seats) <= MAX_SEATS) or seats != SEATS[:len(seats)]:
        raise ValueError("华尔街支持 4 到 8 个席位")
    rng = random.Random(seed)
    listings = catalog.sample_listings(rng, stock_count)
    names = names or model_names.roster(dict.fromkeys(seats, "local"))
    players = {s: dict(name=names[s], equity=CAPITAL, alive=True, change=0, cash=CAPITAL,
                       positions=dict.fromkeys(listings, 0)) for s in seats}
    st = dict(seed=seed, seats=list(seats), players=players, day=1, days=DAYS, capital=CAPITAL,
              turn=0, phase="news", result="", winner="", log=[], reversals=[], used_reports=[],
              stocks={k: _stock(rng, spec) for k, spec in listings.items()})
    _opening(st)
    return st


def acting(st):
    if st["result"]:
        return []
    if st["phase"] == "news":
        queue = st["queue"] if "queue" in st else st.get("order")
        if queue is not None:
            return [s for s in queue[:1] if st["players"][s]["alive"]]
        return [s for s in st["seats"] if st["players"][s]["alive"]][:1]
    return [s for s in st["seats"] if st["players"][s]["alive"]]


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


def view(st, seat=None, *, god=False):
    data = {k: st[k] for k in ("phase", "turn", "day", "days", "capital", "stocks", "seats", "result", "winner")}
    queue = st.get("queue", [])
    data["order"] = list(queue) if st["phase"] == "news" else []
    data["speaker"] = queue[0] if st["phase"] == "news" and queue and not st["result"] else ""
    player_keys = ("name", "equity", "alive", "change", "positions") if god else ("name", "equity", "alive", "change")
    data["players"] = {s: {k: p[k] for k in player_keys}
                       for s, p in st["players"].items()}
    data["log"] = list(st["log"]) if god else [row for row in st["log"] if _visible(row, seat)]
    if god:
        data["insiders"] = list(st.get("insiders", []))
        if not st["result"]:
            data["report"] = st.get("report")
        data["reversals"] = st["reversals"]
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
    if not isinstance(symbol, str) or symbol not in visible["stocks"]:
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
    if dm and (to == seat or to not in [s for s in visible["seats"] if visible["players"][s]["alive"]]):
        raise ValueError("请选择其他在场交易员私聊")
    return dict(stock=symbol, side=side, public=public, to=to, dm=dm)


def _log(st, kind, text, *, seat="", to="", stock="", side="flat", **extra):
    st["log"].append(dict(day=st["day"], kind=kind, text=text, seat=seat, to=to,
                          stock=stock, side=side, **extra))


def _news(st, moves):
    queue = st.setdefault("queue", [s for s in st["seats"] if st["players"][s]["alive"]])
    for s, order in moves.items():
        for field, kind in (("public", "news"), ("dm", "dm")):
            if order[field]:
                _log(st, kind, order[field], seat=s, to=order["to"] if kind == "dm" else "",
                     stock=order["stock"], side=order["side"])
        if s in queue:
            queue.remove(s)
    st["queue"] = [s for s in queue if st["players"][s]["alive"]]
    if not st["queue"]:
        st["phase"] = "trade"


def _mark(st, player):
    player["equity"] = round(player["cash"] + sum(
        q * st["stocks"][k]["price"] for k, q in player["positions"].items()), 2)


def _shock(stock, flow):
    # Net order value, scaled by the stock's liquidity depth, moves the market.
    depth = stock.get("depth", 4) * CAPITAL
    return .26 * math.tanh(flow * stock["price"] / depth)


def _liquidate(st, paths):
    # Each wave removes at least one book. Its forced sells / covers can
    # trigger another margin call at the next mark.
    while True:
        flow = dict.fromkeys(st["stocks"], 0)
        for s in [s for s in st["seats"] if st["players"][s]["alive"]]:
            player = st["players"][s]
            _mark(st, player)
            exposure = _exposure(st, player)
            if player["equity"] > .25 * exposure:
                continue
            for k, qty in player["positions"].items():
                flow[k] -= qty
            player.update(cash=player["equity"], positions=dict.fromkeys(st["stocks"], 0),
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
    flow = dict.fromkeys(st["stocks"], 0)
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
        lo, hi = stock.get("impact", (0.09, 0.17))
        vol = stock.get("vol", 0.036)
        news = (1 if report["side"] == "bull" else -1) * rng.uniform(lo, hi) if report["stock"] == k else 0
        stock["price"] = max(1, round(auction[k] * (1 + rng.uniform(-vol, vol) + news), 2))
        paths[k] = [start, auction[k], stock["price"]]
    _log(st, "official", **report)
    _liquidate(st, paths)
    for k, stock in st["stocks"].items():
        stock["history"].append(stock["price"])
        stock["bars"].append(dict(high=max(paths[k]), low=min(paths[k]), net=flow[k], auction=auction[k]))
        start_price = paths[k][0]
        auction_pct = round(100 * (auction[k] / start_price - 1), 2)
        change = 100 * (stock["price"] / start_price - 1)
        _log(st, "market", f"{stock['price']:.2f}  {change:+.2f}%", stock=k,
             side="bull" if change > 0 else "bear" if change < 0 else "flat",
             open=start_price, auction=auction[k], close=stock["price"], net=flow[k],
             auction_pct=auction_pct, total_pct=round(change, 2))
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
