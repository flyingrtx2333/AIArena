"""Public replay search. Inputs are the same redacted match headers as the lobby."""

import re
import unicodedata
from collections import Counter
from datetime import UTC, datetime
from functools import lru_cache
from html import escape
from urllib.parse import urlencode

PAGE_SIZE = 15
ALIASES = {
    "gpt": "openai chatgpt",
    "gemini": "google 谷歌 双子座",
    "glm": "智谱 zhipu",
    "qwen": "通义千问 阿里",
    "hunyuan": "混元 腾讯",
    "hy": "混元 腾讯 hunyuan",
    "deepseek": "深度求索",
    "claude": "anthropic",
    "local": "本地引擎 localai",
    "kimi": "月之暗面 moonshot",
    "doubao": "豆包",
    "nemotron": "nvidia",
}


def normalize(text):
    return "".join(
        c for c in unicodedata.normalize("NFKC", text).casefold() if c.isalnum()
    )


@lru_cache(maxsize=2048)
def model_terms(name):
    key = normalize(name)
    return key + " " + " ".join(v for k, v in ALIASES.items() if key.startswith(k))


def search(rows, query, games):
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
        number = str(abs(row["id"]))
        if numbers and number not in numbers:
            continue
        if words:
            haystack = " ".join((games[row["game"]], *map(model_terms, row["players"])))
            if row["id"] < 0:
                haystack += " 真人局"
            if not all(word == number or word in haystack for word in words):
                continue
        results.append(row)
    return sorted(
        results, key=lambda r: (r["created"], r["id"], r["game"]), reverse=True
    )


@lru_cache(maxsize=512)
def _player(name, count, english):
    label = name
    if name == "local":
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
    copies = f"<small>×{count}</small>" if count > 1 else ""
    return f'<span class="competitor" data-model="{escape(name)}"><bdi>{escape(label)}</bdi>{copies}</span>'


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


def _row(row, title, prefix, english):
    game, mid, players = row["game"], row["id"], row["players"]
    badge = f"#{mid}" if mid > 0 else ("Private" if english else "真人局")
    if len(players) == 2:
        lineup = "<em>VS</em>".join(_player(p, 1, english) for p in players)
    else:
        lineup = "".join(_player(p, n, english) for p, n in Counter(players).items())
    status = row.get("status", "finished")
    state = {"finished": ("已完赛", "Finished"), "paused": ("已暂停", "Paused"),
             "live": ("进行中", "Live")}[status][english]
    started = _clock(row.get("started", row["created"]), "start", english)
    ended = _clock(row.get("ended"), "end", english, estimated=row.get("estimated", False))
    turns = row["turns"]
    unit = {"mafia": ("阶段", "phase"), "junqi": ("步", "move"), "sanguo": ("步", "move")}.get(
        game, ("回合", "turn")
    )
    suffix = unit[1] + ("s" if turns != 1 else "") if english else unit[0]
    watch = ("观战", "Watch")[english] if status == "live" else ("回放", "Replay")[english]
    link = f"{prefix}/games/{game}"
    if status != "live":
        link += f"?match={mid}&amp;replay"
    return f"""<a class="record" href="{link}">
      <span class="game"><i data-icon="{game}"></i>{escape(title)} <small>{badge}</small></span>
      <span class="lineup" translate="no">{lineup}</span>
      <span class="turns">{turns} {suffix}</span>
      {started}{ended}
      <span class="state" data-status="{status}" data-match="{game}-{mid}">{state}</span>
      <span class="watch"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 2v12l10-6z"/></svg>{watch}</span>
    </a>"""


def render(params, catalog, translations, prefix, fetch, *, fragment=False):
    english = prefix == "/en"

    def tr(zh, en):
        return en if english else zh

    query = params.get("q", [""])[0][:120].strip()
    game = params.get("game", [""])[0]
    if game not in catalog:
        game = ""
    path = prefix + "/history"

    def url(selected, page=1):
        values = {"q": query, "game": selected, "page": page if page > 1 else ""}
        args = urlencode({k: v for k, v in values.items() if v})
        return escape(path + ("?" + args if args else ""))

    names = {g: tr(name, translations.get(name, name)) for g, name in catalog.items()}
    terms = {
        g: " ".join(map(normalize, (g, name, translations.get(name, ""))))
        for g, name in catalog.items()
    }
    terms["tank"] += " 钢铁防线"
    terms["mafia"] += " 暗影议会 shadowcouncil"
    terms["junqi"] += " 四国军棋"
    rows = (row for g in ([game] if game else catalog) for row in fetch(g, limit=None))
    results = search(rows, query, terms)
    total = len(results)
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
        for row in results[start : start + PAGE_SIZE]
    )
    if not total:
        filtered = query or game
        message = (
            tr("没有找到匹配的对局", "No matches found")
            if filtered
            else tr("还没有对局", "No matches yet")
        )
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
    return f"""{title}
    <div id="results">
      <nav class="filters" aria-label="{tr("筛选游戏", "Filter by game")}">{"".join(tabs)}</nav>
      <div class="columns">
        <span role="status">{count}</span><span>{tr("参赛模型", "Models")}</span><span>{tr("对局长度", "Length")}</span>
        <span>{tr("开局时间", "Started")} ↓</span><span>{tr("结束时间", "Ended")}</span>
        <span>{tr("当前状态", "Status")}</span>
      </div>
      {listing}{pager}
    </div>"""
