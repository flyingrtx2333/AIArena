"""Public replay search. Inputs are the same redacted match headers as the lobby."""

import heapq
import json
import re
import time
import unicodedata
from collections import Counter
from datetime import UTC, date, datetime, timedelta
from functools import lru_cache
from html import escape
from itertools import chain, islice, takewhile
from urllib.parse import urlencode
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from aiarena.models.model_names import CAST, PUBLIC_CAST, family
from aiarena.paths import PUBLIC

PAGE_SIZE = 15
CATEGORIES = json.loads((PUBLIC / "shared/game-categories.json").read_text())
STATES = {"live": ("进行中", "Live"), "paused": ("已暂停", "Paused"), "finished": ("已完赛", "Finished"),
          "failed": ("待处理", "On hold"), "waiting": ("待确认", "Pending")}
PERIODS = {"24h": 1, "7d": 7, "30d": 30}


def normalize(text):
    return "".join(
        c for c in unicodedata.normalize("NFKC", text).casefold() if c.isalnum()
    )


@lru_cache(maxsize=2048)
def model_terms(name):
    actor = family(name)
    return " ".join((normalize(name), normalize(actor), CAST["searchAliases"].get(actor, ""),
                     *CAST["variants"].get(actor, ())))


def _dates(params):
    """Keep the sender's calendar days when sharing a date range across time zones."""
    dates = {}
    for key in ("from", "to"):
        value = params.get(key, [""])[0]
        if re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
            try:
                dates[key] = date.fromisoformat(value)
            except ValueError:
                pass
    if not dates:
        return {}, None, None
    if dates.get("from", date.min) > dates.get("to", date.max):
        dates["from"], dates["to"] = dates["to"], dates["from"]
    tz = params.get("tz", ["UTC"])[0]
    try:
        zone = ZoneInfo(tz) if re.fullmatch(r"[A-Za-z0-9_+/-]{1,64}", tz) else UTC
    except (ZoneInfoNotFoundError, ValueError):
        zone = UTC
    values = {k: d.isoformat() for k, d in dates.items()}
    values["tz"] = str(zone)

    def midnight(day):
        return datetime.combine(day, datetime.min.time(), zone).timestamp()

    start = midnight(dates["from"]) if "from" in dates else None
    end = midnight(dates["to"] + timedelta(days=1)) if dates.get("to", date.max) < date.max else None
    return values, start, end


def _mine(row):
    # Only participant-authorized room archives use negative replay IDs.
    return row["id"] < 0


def _order(row):
    return _mine(row), row["created"], row["id"], row["game"]


class Index:
    """Sorted replay headers and model choices for one game."""

    def __init__(self, rows):
        self.groups = (sorted(rows, key=_order, reverse=True),)
        self.models = {p for row in self.groups[0] for p in row["players"] if p and p != "真人"}

    def with_private(self, rows):
        # Only the request owns this combined view. Never append to a cached group.
        if not rows:
            return self
        view = Index(rows)
        view.groups += self.groups
        view.models.update(self.models)
        return view


def _page(groups, start):
    if len(groups) == 1:
        return groups[0][start:start + PAGE_SIZE]
    merged = heapq.merge(*groups, key=_order, reverse=True)
    return islice(merged, start, start + PAGE_SIZE)


def search(rows, query, games, *, status="", model="", start=None, end=None):
    parts = re.split(r"[\s,，、+/]+", unicodedata.normalize("NFKC", query).casefold())
    numbers = {p[1:] for p in parts if re.fullmatch(r"#\d+", p)}
    words = {
        normalize(p)
        for p in parts
        if not p.startswith("#") and p not in ("vs", "vs.", "对战")
    }
    words.discard("")
    if query and not (words or numbers):
        return []
    results = []
    for row in rows:
        if status and row.get("status", "finished") != status:
            continue
        if model and model not in row["players"]:
            continue
        if (start is not None and row["created"] < start) or (end is not None and row["created"] >= end):
            continue
        number = str(abs(row["id"]))
        if numbers and number not in numbers:
            continue
        if words:
            haystack = " ".join((games[row["game"]], *map(model_terms, row["players"])))
            if row.get("cup"):
                haystack += f' 坦克大战锦标赛 坦克锦标赛 坦克錦標賽 tankcup tournament 第{number}届 {normalize(row["name"])}'
            elif row.get("rounds"):
                haystack += " 锦标赛 錦標賽 tournament " + normalize(row.get("cupName", ""))
            if row["id"] < 0:
                haystack += " 真人局"
            if not all(word == number or word in haystack for word in words):
                continue
        results.append(row)
    return sorted(results, key=_order, reverse=True)


@lru_cache(maxsize=512)
def model_label(name, english):
    if name in PUBLIC_CAST:
        return PUBLIC_CAST[name]
    label = name
    if name == "真人":
        label = "Human" if english else name
    elif name == "local":
        label = "Local AI" if english else "本地引擎"
    else:
        for key, brand in (
            ("gpt-", "GPT-"),
            ("glm-", "GLM-"),
            ("gemini-", "Gemini "),
            ("deepseek-", "DeepSeek-"),
            ("qwen", "Qwen"),
            ("claude-", "Claude "),
        ):
            if name.lower().startswith(key):
                label = brand + name[len(key) :]
                break
        label = re.sub(
            r"-(luna|terra|sol|flash|lite|helium|hydrogen)\b",
            lambda m: " " + m[1].title(),
            label,
        )
    return label


@lru_cache(maxsize=512)
def _player(name, count, english):
    copies = f"<small>×{count}</small>" if count > 1 else ""
    return f'<span class="competitor" data-model="{escape(name)}"><bdi>{escape(model_label(name, english))}</bdi>{copies}</span>'


def _clock(stamp, kind, english, *, estimated=False):
    label = {"start": ("开局", "Start"), "end": ("结束", "End")}[kind][english]
    text = "—"
    if stamp is not None:
        date = datetime.fromtimestamp(stamp, UTC)
        text = f'<time datetime="{date.isoformat()}">{date:%m-%d %H:%M} UTC</time>'
        if estimated:
            hint = "Estimated from the final turn’s last call" if english else "根据最后一回合的末次调用估算"
            text = f'<span class="estimate" title="{hint}" aria-label="{hint}">≈</span>' + text
    return f'<span class="clock {kind}" data-label="{label}">{text}</span>'


def cup_summary(row, english):
    count, maps = len(row["players"]), row["maps"]
    size = f'{count} models · {maps} map{"s" if maps != 1 else ""}' if english else f"{count} 个模型 · {maps} 张地图"
    name = f'<bdi>{escape(row["name"])}</bdi>' if row["name"] else ""
    return f"{name}<small>{size}</small>"


def cup_progress(row, english):
    progress = str(row["total"]) if row["status"] == "finished" else f'{row["done"]}/{row["total"]}'
    return progress + (" games" if english else " 局")


def _cup_row(row, prefix, english):
    cid, status = row["id"], row["status"]
    label = "Tank Cup" if english else "坦克锦标赛"
    players = " / ".join(model_label(p, english) for p in row["players"])
    return f"""<a class="record cup" href="{prefix}/games/tank?cup={cid}" data-created="{row["created"]}">
      <span class="game"><i data-icon="cup"></i>{label} <small>#{cid}</small></span>
      <span class="lineup" title="{escape(players)}">{cup_summary(row, english)}</span>
      <span class="turns">{cup_progress(row, english)}</span>
      {_clock(row["created"], "start", english)}{_clock(None, "end", english)}
      <span class="state" data-status="{status}" data-match="tank-cup-{cid}">{STATES[status][english]}</span>
      <span class="watch">{"Details" if english else "详情"} ↗</span>
    </a>"""


def _row(row, title, prefix, english):
    if row.get("cup"):
        return _cup_row(row, prefix, english)
    game, mid, players = row["game"], row["id"], row["players"]
    badge = f"<small>#{mid}</small>"
    if _mine(row):
        badge = f'<small class="mine" title="{"My room match" if english else "我参与的真人局"}">{"Mine" if english else "我的"}</small>'
    if len(players) == 2:
        lineup = "<em>VS</em>".join(_player(p, 1, english) for p in players)
    else:
        lineup = "".join(_player(p, n, english) for p, n in Counter(players).items())
    if row.get("rounds"):
        label = f'Tournament · {row["rounds"]} rounds' if english else f'锦标赛 · {row["rounds"]} 轮'
        lineup = f'<small class="series-label">{escape(row.get("cupName") or label)}</small>' + lineup
    status = row.get("status", "finished")
    state = STATES[status][english]
    started = _clock(row.get("started", row["created"]), "start", english)
    ended = _clock(row.get("ended"), "end", english, estimated=row.get("estimated", False))
    turns = row["turns"]
    unit = {"mafia": ("阶段", "phase"), "junqi": ("步", "move"), "moto": ("站", "stage")}.get(
        game, ("回合", "turn")
    )
    suffix = unit[1] + ("s" if turns != 1 else "") if english else unit[0]
    watch = ("观战", "Watch")[english] if status == "live" else ("回放", "Replay")[english]
    link = f"{prefix}/games/{game}"
    if status != "live":
        link += f"?match={mid}&amp;replay"
    return f"""<a class="record" href="{link}" data-created="{row["created"]}" data-turns="{turns}">
      <span class="game"><i data-icon="{game}"></i>{escape(title)} {badge}</span>
      <span class="lineup" translate="no">{lineup}</span>
      <span class="turns">{turns} {suffix}</span>
      {started}{ended}
      <span class="state" data-status="{status}" data-match="{game}-{mid}">{state}</span>
      <span class="watch"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 2v12l10-6z"/></svg>{watch}</span>
    </a>"""


def _hidden(values, owner=""):
    return "".join(f'<input type="hidden" name="{key}" value="{escape(value)}"{owner}>'
                   for key, value in values.items() if value)


def _toolbar(path, values, models, english):
    def tr(zh, en):
        return en if english else zh

    def menu(key, label, glyph, choices, extra="", custom=""):
        active = values.get(key, "")
        current = custom or choices.get(active) or escape(active) or label
        icon = f'<svg aria-hidden="true" viewBox="0 0 24 24"><path d="{glyph}"/></svg>'
        selected = ' class="selected"' if active or custom else ""
        options = []
        for value, title in [("", label), *choices.items()]:
            checked = ' aria-current="true"' if value == active and not custom else ""
            attrs = ""
            if key == "model" and value:
                attrs = f' data-model="{escape(value)}" data-terms="{escape(model_terms(value))}"'
            if key == "status" and value:
                attrs = f' data-state="{value}"'
            options.append(f'<button name="{key}" value="{escape(value)}"{checked}{attrs}><bdi>{title}</bdi></button>')
        omit = {"period", "from", "to", "tz"} if key == "period" else {key}
        carry = _hidden({k: v for k, v in values.items() if k not in omit})
        find = ""
        if key == "model":
            hint = tr("搜索参赛模型", "Search models")
            find = f'<input type="search" placeholder="{hint}" aria-label="{hint}" autocomplete="off" maxlength="120">'
            extra = f'<span class="no-model" hidden>{tr("没有匹配的模型", "No matching models")}</span>'
        return f"""<details name="history-filters" data-key="{key}"{selected}>
          <summary title="{current}">{icon}<span>{current}</span></summary>
          <div class="choices">{find}
            <form method="get" action="{path}">{carry}{"".join(options)}</form>{extra}
          </div></details>"""

    first, last = values.get("from", ""), values.get("to", "")
    range_label = ""
    if first or last:
        range_label = first if first == last else f'{first or "…"} – {last or "…"}'
    carry = _hidden({k: v for k, v in values.items() if k not in ("period", "from", "to", "tz")})
    calendar = f"""<form class="dates" method="get" action="{path}">{carry}
      <input type="hidden" name="tz" value="{values.get('tz', '')}">
      <label>{tr("起始日期", "From")}<input type="date" name="from" value="{first}"></label>
      <label>{tr("截止日期", "To")}<input type="date" name="to" value="{last}"></label>
      <button>{tr("应用日期", "Apply dates")}</button>
    </form>"""
    menus = [
        menu("status", tr("全部状态", "Status"), "M2 12h5l3-8 4 16 3-8h5",
             {key: names[english] for key, names in STATES.items()}),
        menu("period", tr("全部时间", "Time"), "M4 5h16v16H4zM8 3v4m8-4v4M4 10h16",
             {"24h": tr("近 24 小时", "Past 24 hours"), "7d": tr("近 7 天", "Past 7 days"),
              "30d": tr("近 30 天", "Past 30 days")}, calendar, range_label),
        menu("model", tr("全部模型", "Model"), "m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10",
             {name: escape(model_label(name, english)) for name in models}),
        menu("category", tr("全部类型", "Genre"), "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
             {"strategy": tr("策略", "Strategy"), "action": tr("动作", "Action"),
              "casual": tr("休闲", "Casual"), "deduction": tr("推理", "Deduction")}),
    ]
    reset = ""
    if any(values.values()):
        reset = (f'<a class="reset" href="{path}" title="{tr("清除筛选", "Clear filters")}" '
                 f'aria-label="{tr("清除筛选", "Clear filters")}">'
                 '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 11a8 8 0 1 1 2 7M4 5v6h6"/></svg></a>')
    return f'<div class="refine" role="group" aria-label="{tr("筛选对局", "Filter matches")}">{"".join(menus)}{reset}</div>'


def render_page(params, catalog, translations, prefix, fetch, *, fragment=False):
    english = prefix == "/en"

    def tr(zh, en):
        return en if english else zh

    def param(key):
        return params.get(key, [""])[0].strip()

    query = param("q")[:120]
    category = param("category") if param("category") in CATEGORIES else ""
    game = param("game")
    available = {k: v for k, v in catalog.items() if not category or k in CATEGORIES[category]}
    if game not in available:
        game = ""
    status = param("status") if param("status") in STATES else ""
    period = param("period") if param("period") in PERIODS else ""
    model = param("model")[:256]
    if period:
        dates, after, before = {}, time.time() - PERIODS[period] * 86400, None
    else:
        dates, after, before = _dates(params)
    mine = "1" if param("mine") == "1" else ""
    selected = dict(game=game, status=status, period=period, model=model, category=category, mine=mine, **dates)
    filters = dict(q=query, **selected)
    path = prefix + "/history"

    def url(tab, page=1, **changes):
        values = dict(filters, game=tab, page=page if page > 1 else "", **changes)
        args = urlencode({k: v for k, v in values.items() if v})
        return escape(path + ("?" + args if args else ""))

    names = {g: tr(name, translations.get(name, name)) for g, name in available.items()}
    terms = {
        g: " ".join(map(normalize, (g, name, translations.get(name, ""))))
        for g, name in catalog.items()
    }
    for key, aliases in (("tank", "钢铁防线"), ("mafia", "暗影议会 shadowcouncil"), ("junqi", "四国军棋")):
        if key in terms:
            terms[key] += " " + aliases
    # Use only headers visible to this viewer, once per game, before paging or narrowing by model.
    groups = []
    models = set()
    for g in ([game] if game else available):
        rows = fetch(g, limit=None)
        index = rows if isinstance(rows, Index) else Index(rows)
        if mine:
            # The private prefix of each sorted group ends at the first public row.
            for group in index.groups:
                own = list(takewhile(_mine, group))
                if own:
                    groups.append(own)
                    models.update(p for row in own for p in row["players"] if p and p != "真人")
        else:
            groups.extend(group for group in index.groups if group)
            models.update(index.models)
    toolbar = _toolbar(path, filters, sorted(models, key=str.casefold), english)
    if query or model or status or after is not None or before is not None:
        groups = [search(chain.from_iterable(groups), query, terms, status=status,
                         model=model, start=after, end=before)]
    total = sum(map(len, groups))
    pages = max(1, (total + PAGE_SIZE - 1) // PAGE_SIZE)
    requested = params.get("page", ["1"])[0]
    page = (
        min(pages, max(1, int(requested)))
        if re.fullmatch(r"[0-9]{1,8}", requested)
        else 1
    )
    start = (page - 1) * PAGE_SIZE
    count = tr(
        f"{total:,} 场", f"{total:,} match" if total == 1 else f"{total:,} matches"
    )

    tabs = []
    for key, name in {"": tr("全部游戏", "All games"), **names}.items():
        current = ' aria-current="page"' if game == key else ""
        icon = f'<i data-icon="{key}"></i>' if key else ""
        tabs.append(
            f'<a href="{url(key)}" data-filter="{key}"{current}>{icon}{escape(name)}</a>'
        )

    listing = "".join(
        _row(row, names[row["game"]], prefix, english)
        for row in _page(groups, start)
    )
    if not total:
        filtered = any(filters.values())
        if mine and not any(v for k, v in filters.items() if k != "mine"):
            message = tr("还没有参与的对局", "No matches played yet")
        elif filtered:
            message = tr("没有找到匹配的对局", "No matches found")
        else:
            message = tr("还没有对局", "No matches yet")
        reset = (
            f'<a href="{path}">{tr("清除筛选", "Clear filters")}</a>'
            if filtered
            else ""
        )
        listing = f'<div class="empty"><strong>{message}</strong>{reset}</div>'
    pager = ""
    if pages > 1:
        prev = (
            f'<a rel="prev" href="{url(game, page - 1)}">← {tr("上一页", "Previous")}</a>'
            if page > 1
            else "<span></span>"
        )
        nxt = (
            f'<a rel="next" href="{url(game, page + 1)}">{tr("下一页", "Next")} →</a>'
            if page < pages
            else "<span></span>"
        )
        pager = f'<nav class="pager" aria-label="{tr("翻页", "Pages")}">{prev}<span>{page} / {pages}</span>{nxt}</nav>'

    title = "" if fragment else f"""<div class="tools">
      <h1>{tr("历史对局", "Match history")}</h1>
    </div>"""
    hidden = _hidden(selected, ' form="history-query"')
    return f"""{title}
    <div id="results">
      {hidden}{toolbar}
      <div class="history-scope">
        <a class="mine-filter" href="{url(game, mine="" if mine else "1")}" aria-current="{"true" if mine else "false"}">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>{tr("只看我的", "Mine only")}
        </a>
        <nav class="filters" aria-label="{tr("筛选游戏", "Filter by game")}">{"".join(tabs)}</nav>
      </div>
      <div class="columns">
        <span role="status">{count}</span><span>{tr("参赛模型", "Models")}</span><span>{tr("对局长度", "Length")}</span>
        <span>{tr("开局时间", "Started")} ↓</span><span>{tr("结束时间", "Ended")}</span>
        <span>{tr("当前状态", "Status")}</span>
      </div>
      {listing}{pager}
    </div>""", page
