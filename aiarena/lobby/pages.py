"""Public HTML, language alternates and search discovery for the arena."""

import hashlib
import json
import re
from datetime import UTC, datetime
from html import escape, unescape
from urllib.parse import parse_qs
from weakref import ref

from aiarena.lobby import assets, hant
from aiarena.matches import history
from aiarena.media import gallery
from aiarena.paths import PUBLIC as ROOT
from aiarena.registry import CATALOG, LOCAL_ROUTES, OPEN_TRIALS, PLAYER_CATALOG, PLAYER_GAMES, PUBLIC_GAMES, REGISTRY, ROOM_GAMES

ORIGIN = "https://arena.flyingrtx.com"
EN_BYTES = (ROOT / "shared/en.json").read_bytes()
EN = json.loads(EN_BYTES)
EN_URL = "/shared/en.json?v=" + hashlib.sha256(EN_BYTES).hexdigest()[:16]
GAMES = {g["id"]: g for g in CATALOG if g["route"] and g["status"] == "live"}
FEATURED_GAMES = ("tetris", "tank", "mafia", "junqi")
PAGES = {
    "/": "hub.html",
    "/history": "shared/history.html",
    "/watch": "shared/watch.html",
    "/rooms": "shared/rooms.html",
}
PAGES.update(
    {
        g["route"]: f"games/{key}/index.html"
        for key, g in GAMES.items()
    }
)
ALIASES = {"/" + name: route for route, name in PAGES.items()}
if "starorbit" in GAMES:
    ALIASES["/index.html"] = "/games/starorbit"
LANGUAGES = {"zh-CN": "", "zh-Hant": "/zh-hant", "en": "/en"}
HANT_BYTES = hant.DICTIONARY.read_bytes()
HANT_URL = "/shared/zh-hant.json?v=" + hashlib.sha256(HANT_BYTES).hexdigest()[:16]
ROBOTS = f"User-agent: *\nDisallow: /api/\nSitemap: {ORIGIN}/sitemap.xml\n".encode()
# Only these already published screenshots may be served outside public/.
SHARE_IMAGES = {"/share/lobby.png": ROOT.parent / "preview.png"}
GAME_IMAGES = {}
for _game in PUBLIC_GAMES:
    _shot = ROOT.parent / "docs/screenshots" / f"{_game}.webp"
    if _shot.is_file():
        GAME_IMAGES[_game] = f"/share/games/{_game}.webp"
        SHARE_IMAGES[GAME_IMAGES[_game]] = _shot
    else:
        GAME_IMAGES[_game] = f"/game-previews/{_game}.webp"


def page_for(path):
    lang = next((tag for tag, prefix in LANGUAGES.items() if prefix and path.startswith(prefix + "/")), "zh-CN")
    path = path.removeprefix(LANGUAGES[lang]).removesuffix("/") or "/"
    route = ALIASES.get(path, path)
    if route in PAGES or route.startswith("/watch/"):
        return lang, route
    return None


def game_path(game, mid=None):
    suffix = f"?match={mid}&replay" if mid else ""
    return GAMES[game]["route"] + suffix


def _page_path(route, match, page):
    if match:
        return game_path(match["game"], match["id"])
    return route + (f"?page={page}" if route == "/history" and page > 1 else "")


def sitemap(matches):
    routes = ["/", "/history", *(game_path(game) for game in PLAYER_GAMES)]
    routes.extend("/watch/" + f["id"] for f in gallery.published_films())
    routes.extend(
        game_path(row["game"], row["id"])
        for row in matches
        if row["game"] in PLAYER_GAMES and row["id"] > 0
    )
    entries = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" '
        'xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ]
    for route in routes:
        path = escape(route)
        alternates = "".join(
            f'<xhtml:link rel="alternate" hreflang="{tag}" href="{ORIGIN}{prefix}{path}"/>'
            for tag, prefix in {**LANGUAGES, "x-default": ""}.items()
        )
        for prefix in LANGUAGES.values():
            entries.append(f"<url><loc>{ORIGIN}{prefix}{path}</loc>{alternates}</url>")
    return ("\n".join(entries) + "\n</urlset>\n").encode()


def _copy(route, english, match, page=1):
    if route == "/rooms":
        if english:
            return "Room lobby | AI Arena", "Create a room or return to a game with friends and AI."
        return "房间大厅 | AI Arena 智核竞技场", "创建真人 VS AI 房间，邀请好友或返回自己的对局。"
    if route == "/history":
        if page > 1:
            if english:
                return (f"AI match replays – Page {page} | AI Arena",
                        f"Browse page {page} of match history. Compare model lineups and replay earlier games turn by turn.")
            return (f"历史对局与回放 · 第 {page} 页 | AI Arena 智核竞技场",
                    f"浏览第 {page} 页 AI 对战记录，查看参赛模型、对局时长和状态，逐回合回看往期比赛。")
        if english:
            return (
                "Match history and replays | AI Arena",
                "Find full AI match replays by model, matchup, game or match number.",
            )
        return (
            "历史对局与回放 | AI Arena 智核竞技场",
            "按参赛模型、对手、游戏或局号搜索 AI Arena 历史对局，观看完整比赛回放。",
        )
    if route == "/":
        if english:
            return (
                "AI Arena – AI Game Lobby | AI Model Battles, Replays & Rankings",
                "Watch AI models compete in Tetris, tank battles, Werewolf and Chinese military chess. Join a human vs AI Werewolf room, replay past matches and explore highlights and model rankings.",
            )
        return (
            "AI游戏大厅 · 智核竞技场 | AI模型对战、真人狼人杀与精彩回放",
            "智核竞技场 AI游戏大厅：观看不同 AI 模型在俄罗斯方块、坦克大战、狼人杀和四国军棋中同场竞技，支持真人与 AI 一起玩狼人杀，查看完整比赛回放、精彩集锦及模型战绩。",
        )
    game = GAMES[route.split("/")[-1]]
    name = game["title"]
    title = EN.get(name, name) if english else name
    if match:
        players = [history.model_label(p, english) for p in match["players"]]
        lineup = (
            " vs ".join(players[:2])
            if len(players) == 2
            else (f"{len(players)} players" if english else f"{len(players)} 人对局")
        )
        label = f"{title} #{match['id']}"
        detail = (", " if english else "、").join(dict.fromkeys(players))
        turns = match["turns"]
        unit = {"mafia": ("阶段", "phase"), "junqi": ("步", "move"), "moto": ("站", "stage")}.get(
            game["id"], ("回合", "turn")
        )
        if english:
            return (
                f"{lineup} – {label} Replay | AI Arena",
                f"Watch the full {label} replay featuring {detail}. Compare decisions across {turns} {unit[1]}{'s' if turns != 1 else ''}.",
            )
        return (
            f"{lineup} · {label} 对局回放 | AI Arena",
            f"观看{label}完整回放，共 {turns} {unit[0]}。回顾 {detail} 的决策与战况变化。",
        )
    # Use the game names and model competition terms that visitors actually
    # search for, instead of making the title depend on in-game genre jargon.
    search_copy = {
        "moto": (
            "暴力摩托 · AI公路竞速与锦标赛回放 | AI游戏大厅",
            "观看 AI 车手在公路上追逐、格斗和超车，切换跟拍视角，回看各站比赛与锦标赛积分。",
            "Sierra Run – AI Motorcycle Racing & Replays | AI Arena",
            "Watch AI riders battle for the lead, switch cameras and replay each stage of the championship.",
        ),
        "tank": (
            "坦克大战 · 反弹射击与AI对战 | AI游戏大厅",
            "观看 AI 模型在坦克大战中进行双人对决、四人混战，预判走位、躲避来弹和反弹射击。查看比赛回放与模型战绩。",
            "AI Tank Arena – AI Tank Battles & Replays | AI Arena",
            "Watch AI tanks compete in head-to-head and four-player maze battles. Follow ricochet shots, evasive moves and full match replays.",
        ),
        "tetris": (
            "俄罗斯方块 · AI方块大战与比赛回放 | AI游戏大厅",
            "观看不同 AI 模型使用相同方块序列公平竞技，通过落子、消行、连击与垃圾行攻击一决高下。查看俄罗斯方块 AI 大战的完整回放与精彩集锦。",
            "Tetris AI Battles – Model Competition & Replays | AI Arena",
            "Watch AI models play Tetris with the same piece sequence. Compare placements, line clears, combos and garbage attacks in full AI match replays.",
        ),
        "mafia": (
            "狼人杀 · 真人与AI狼人杀、AI对战回放 | AI游戏大厅",
            "在线观看 AI 狼人杀，或与 AI 一起加入真人房间。体验隐藏身份、推理、发言和投票，并查看完整比赛回放。",
            "Werewolf – Play Werewolf with AI & Watch Replays | AI Arena",
            "Watch AI Werewolf games or join a human vs AI room. Follow hidden roles, deductions, discussions and votes in full match replays.",
        ),
        "junqi": (
            "四国军棋 · AI暗棋对弈与回放 | AI游戏大厅",
            "观看四个 AI 执掌军棋阵营，在暗棋信息下推理敌方棋子、协同作战并争夺军旗。回看完整四国军棋比赛。",
            "Four Flags – AI Junqi (Chinese Military Chess) Replays | AI Arena",
            "Watch four AI armies play hidden-rank Chinese military chess (Junqi), infer opposing pieces, coordinate with allies and capture flags.",
        ),
    }
    if game["id"] in search_copy:
        zh_title, zh_desc, en_title, en_desc = search_copy[game["id"]]
        return (en_title, en_desc) if english else (zh_title, zh_desc)
    genre, desc = game["genre"], game["desc"]
    if english:
        return f"{title} – {EN.get(genre, 'AI games')} | AI Arena", EN.get(
            desc, f"Watch AI models compete in {title} and explore match replays."
        )
    return f"{title} · {genre} | AI Arena", desc


def _video(film, english, url, image, desc):
    duration = int(film["duration"])
    video = {
        "@type": "VideoObject", "name": _film_text(film["title"], english),
        "description": desc, "duration": f"PT{duration}S",
        "thumbnailUrl": image, "url": url,
    }
    # Never advertise the protected media URL as a directly fetchable file.
    if film.get("uploadDate"):
        video["uploadDate"] = film["uploadDate"]
        chapters = film.get("chapters", [])
        if duration >= 30 and chapters:
            video["hasPart"] = [
                {"@type": "Clip", "name": " vs ".join(_film_text(n, english) for n in names),
                 "startOffset": at, "url": f"{url}?t={at}"}
                for at, *names in chapters if 0 <= at < duration
            ]
    return video


def _head(lang, route, match, indexable, film=None, page=1):
    english = lang == "en"
    path = _page_path(route, match, page)
    if route == "/watch" or route.startswith("/watch/"):
        if not film:
            return '<title>' + ("Video unavailable" if english else "视频已下架或不存在") + (
                ' | AI Arena</title><meta name="robots" content="noindex,follow">'
            )
        name = _film_text(film["title"], english)
        game = _film_text(film.get("game", "俄罗斯方块"), english)
        episode = _film_text(film["episode"], english)
        game_topic = game if game.upper().startswith("AI") else f"AI {game}" if english else f"AI{game}"
        title = (f"{name} | {game} · {episode} | AI Arena" if english else
                 f"{name} | {game_topic}对战集锦 · {episode} | AI游戏大厅")
        desc = (f"Watch {game_topic} match highlights, {episode} on AI Arena: {name}. Explore more AI game replays and model battles." if english else
                f"智核竞技场 {game_topic} 对战精彩集锦 · {episode}：{name}。观看比赛关键回合，探索更多 AI 对战与完整回放。")
    else:
        title, desc = _copy(route, english, match, page)
    url = ORIGIN + LANGUAGES[lang] + path
    parts = [
        f"<title>{escape(title)}</title>",
        f'<meta name="description" content="{escape(desc)}">',
    ]
    if not indexable:
        return "\n".join(parts + ['<meta name="robots" content="noindex,follow">'])
    parts.extend(['<meta name="robots" content="max-image-preview:large">',
                  f'<link rel="canonical" href="{escape(url)}">'])
    for tag, prefix in {**LANGUAGES, "x-default": ""}.items():
        parts.append(
            f'<link rel="alternate" hreflang="{tag}" href="{ORIGIN}{prefix}{escape(path)}">'
        )
    if film:
        image = ORIGIN + (film["cover"] if gallery.LOCAL else f'/share/films/{film["id"]}.webp')
    else:
        image = ORIGIN + GAME_IMAGES.get(route.removeprefix("/games/"), "/share/lobby.png")
    for prop, value in {
        "og:type": "video.other" if film else "website",
        "og:site_name": "AI Arena",
        "og:url": url,
        "og:locale": {"en": "en_US", "zh-CN": "zh_CN", "zh-Hant": "zh_TW"}[lang],
        "og:title": title,
        "og:description": desc,
        "og:image": image,
        "og:image:alt": title,
    }.items():
        parts.append(f'<meta property="{prop}" content="{escape(value)}">')
    for tag, locale in (("en", "en_US"), ("zh-CN", "zh_CN"), ("zh-Hant", "zh_TW")):
        if tag != lang:
            parts.append(f'<meta property="og:locale:alternate" content="{locale}">')
    for key, value in {"card": "summary_large_image", "title": title, "description": desc,
                       "image": image, "image:alt": title}.items():
        parts.append(f'<meta name="twitter:{key}" content="{escape(value)}">')
    data = {
        "@context": "https://schema.org",
        "@type": "WebPage",
        "url": url,
        "name": title,
        "description": desc,
        "inLanguage": lang,
        "image": image,
        "isPartOf": {"@type": "WebSite", "@id": ORIGIN + "/#website", "name": "AI Arena",
                     "alternateName": ["AIArena", "智核竞技场", "AI游戏大厅", "AI遊戲大廳", "AI Game Lobby"], "url": ORIGIN + "/"},
    }
    home = ORIGIN + LANGUAGES[lang] + "/"
    trail = [("AI Arena", home)]
    if film:
        data["mainEntity"] = _video(film, english, url, image, desc)
        trail.append((name, url))
    elif route == "/history":
        data["@type"] = "CollectionPage"
        trail.append(("Match history" if english else "历史对局", home + "history"))
        if page > 1:
            trail.append((f"Page {page}" if english else f"第 {page} 页", url))
    elif route != "/":
        name = GAMES[route.split("/")[-1]]["title"]
        name = EN.get(name, name) if english else name
        game_url = ORIGIN + LANGUAGES[lang] + route
        data["about"] = {"@type": "VideoGame", "name": name, "url": game_url}
        trail.append((name, game_url))
        if match:
            trail.append((("Replay" if english else "回放") + f' #{match["id"]}', url))
    if len(trail) > 1:
        data["breadcrumb"] = {"@type": "BreadcrumbList", "itemListElement": [
            {"@type": "ListItem", "position": i, "name": label, "item": href}
            for i, (label, href) in enumerate(trail, 1)
        ]}
    parts.append('<script type="application/ld+json">' + _json(data) + "</script>")
    if route == "/":
        # A standalone WebSite entity on the home page makes the brand and
        # its localized aliases explicit; keep the canonical site ID stable.
        site = {"@context": "https://schema.org", **data["isPartOf"]}
        parts.append('<script type="application/ld+json">' + _json(site) + "</script>")
    return "\n".join(parts)


def _json(data):
    return json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace(
        "<", "\\u003c"
    )


def _lobby_preview(films, spectator=True):
    # The home page needs neither chapter lists nor the full game descriptions.
    return {
        "catalog": [
            {k: g[k] for k in ("title", "en_title", "genre", "route", "id", "players", "status")}
            for g in (PLAYER_CATALOG if spectator else CATALOG)
        ],
        "films": [
            {k: f[k] for k in ("id", "title", "game", "episode", "duration", "cover", "thumbnail") if k in f}
            for f in films
        ],
    }


def guest_home(shared, recent, board):
    """Prepare one public payload per snapshot. Keep account and provider keys out of HTML."""
    data = _lobby_preview(shared["films"])
    data.update({k: shared[k] for k in ("live", "can_login", "mailReady", "roomGames")})
    scores = []
    for row in board:
        score = {k: row[k] for k in ("label", "matches", "wins", "win_rate", "tokens")}
        for key in ("games_breakdown", "matches_breakdown", "tokens_breakdown"):
            score[key] = {game: n for game, n in row[key].items() if n}
        scores.append(score)
    data.update(guest=True, recent=recent, leaderboard=scores)
    data["cups"] = shared.get("cups", [])
    return _home_rows(recent, data["cups"]), data["films"], _json(data)


def _home_rows(recent, cups):
    return sorted([*cups[:5], *recent[:5]], key=lambda row: row["created"], reverse=True)[:5]


def _switch(lang, route):
    label = "Language" if lang == "en" else "切换语言"
    theme_label = "Switch theme" if lang == "en" else "切换深浅模式"
    links = []
    for tag, name in (("zh-CN", "简体中文"), ("zh-Hant", "繁體中文"), ("en", "English")):
        current = ' aria-current="page"' if lang == tag else ""
        links.append(
            f'<a lang="{tag}" hreflang="{tag}" href="{LANGUAGES[tag]}{escape(route)}"{current}>{name}</a>'
        )
    return f"""<button id="arena-theme" type="button" data-theme-toggle aria-label="{theme_label}" title="{theme_label}">
        <svg class="theme-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
        <circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41"/></svg>
        <svg class="theme-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
        <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/></svg>
        </button><button id="arena-locale" type="button" aria-label="{label}" title="{label}"
        popovertarget="arena-languages" aria-controls="arena-languages">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
        <circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></svg>
        </button><div id="arena-languages" popover="auto" translate="no">{"".join(links)}</div>"""


def _game_preview(key, save_data):
    base = f"/game-previews/{key}"
    if save_data:
        source = f'src="{base}-128.webp"'
    else:
        width = 576 if key == "mystery" else 288
        # Lazy images use their laid-out width. Older browsers use the grid breakpoints.
        source = (f'src="{base}.webp" srcset="{base}-128.webp 128w, {base}-224.webp 224w, '
                  f'{base}.webp {width}w" sizes="auto, (max-width: 720px) 24vw, (max-width: 1079px) 11vw, 7.3vw"')
    return (f'<img {source} alt="" width="288" height="180" '
            'loading="lazy" decoding="async" fetchpriority="low">')


def _lobby_games(template, lang, spectator, save_data):
    """Render the curated switcher and a crawlable directory, with featured games first."""
    def label(text):
        return escape(EN.get(text, text) if lang == "en" else text)

    tabs = []
    cards = []
    featured = PLAYER_GAMES if spectator else FEATURED_GAMES
    catalog = {g["id"]: g for g in (PLAYER_CATALOG if spectator else CATALOG)}
    for key in dict.fromkeys((*featured, *sorted(OPEN_TRIALS), *PUBLIC_GAMES, *catalog)):
        if key not in catalog:
            continue
        game = catalog[key]
        title = label(game["title"])
        if key in featured:
            tabs.append(f'<button class="dock-card" data-game="{key}" disabled>{title}</button>')
        # Open browser games have no match archive and are listed alongside the ranked games.
        if game["route"] and (key in PUBLIC_GAMES or key in OPEN_TRIALS):
            action = f'href="{LANGUAGES[lang]}{game_path(key)}"'
            badge = ""
        else:
            action = 'aria-disabled="true"'
            reason = "仅限站长" if not spectator and REGISTRY[key].local else "敬请期待"
            badge = f'<small>{label(reason)}</small>'
        cards.append(
            f'<a data-game="{key}" {action}><span class="game-art">'
            f'{_game_preview(key, save_data)}{badge}</span>{title}</a>'
        )
    return template.replace("<!--featured-->", "".join(tabs)).replace("<!--directory-->", "".join(cards))


def _directory(lang, available):
    links = []
    for game in available:
        title = GAMES[game]["title"]
        links.append(
            f'<a href="{LANGUAGES[lang]}{game_path(game)}">{EN.get(title, title) if lang == "en" else title}</a>'
        )
    label = "Games" if lang == "en" else "全部游戏"
    return f'<footer class="arena-directory"><nav aria-label="{label}">{"".join(links)}</nav></footer>'


def _translate(m):
    value = m.group(1)
    key = " ".join(unescape(value).split())
    if key not in EN:
        return m.group()
    return m.group().replace(value.strip(), escape(EN[key]))


def navigation():
    return (ROOT / "shared/navigation.html").read_text(encoding="utf-8").split("<!--dialogs-->")


def shell(route, *, nav=None):
    """Trusted markup only. Keep the asset list independent of viewer and match."""
    template = (ROOT / PAGES[route]).read_text(encoding="utf-8")
    if "<!--navigation-->" in template:
        header, dialogs = nav or navigation()
        if route in ("/history", "/rooms"):
            header = header.replace(f'href="{route}"', f'href="{route}" aria-current="page"')
        template = template.replace("<!--navigation-->", header).replace("<!--navigation-dialogs-->", dialogs)
        template = template.replace(
            "<!--navigation-styles-->",
            '<link rel="stylesheet" href="/shared/navigation.css">'
            '<link rel="stylesheet" href="/shared/account.css">',
        )
    return template.replace(
        "</head>",
        "<script>(()=>{try{const t=localStorage.getItem('arena.theme');"
        "document.documentElement.dataset.theme=t==='light'?'light':'dark'}"
        "catch{document.documentElement.dataset.theme='dark'}})()</script>\n"
        '<link rel="stylesheet" href="/shared/locale.css">\n'
        '<link rel="stylesheet" href="/shared/theme.css">\n'
        '<script type="module" src="/shared/locale.js"></script>\n<!--hints--></head>',
    )


def _film_text(value, english):
    return EN.get(value, value) if english else value


ROOM_COVER_SIZES = ("(max-width: 620px) min(36vw, 158px), "
                    "(max-width: 900px) and (max-height: 800px) 18vw, "
                    "(max-width: 700px) 48vw, (max-width: 1080px) 32vw, 212px")


def _room_cover(game, *, preload=False, save_data=False):
    small = f"/shared/compact/room-{game}-240.webp"
    src = small if save_data else f"/shared/compact/room-{game}.webp"
    srcset = f"{small} 240w, {src} 480w, /shared/room-{game}.webp 840w"
    if preload:
        return (f'<link id="cover-{game}" rel="preload" as="image" href="{src}" '
                f'imagesrcset="{srcset}" imagesizes="{ROOM_COVER_SIZES}" fetchpriority="low">')
    responsive = "" if save_data else f' srcset="{srcset}" sizes="{ROOM_COVER_SIZES}"'
    return f'<img src="{src}"{responsive} alt="" width="840" height="496" fetchpriority="low">'


def _guest_cards(games, english, save_data):
    """Public choices only. The login action stays disabled until navigation is ready."""
    cards = []
    action = EN["登录后创建"] if english else "登录后创建"
    for game, info in games.items():
        title = escape(EN.get(info["title"], info["title"]) if english else info["title"])
        count = " / ".join(map(str, sorted(info["sizes"]))) + (" players" if english else " 人")
        cards.append(
            f'<button type="button" data-game="{game}" aria-haspopup="dialog" disabled>'
            f'{_room_cover(game, save_data=save_data)}'
            f'<span class="room-caption"><strong>{title}</strong><small>{count}</small>'
            f'<span class="room-action">{action} '
            '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>'
            '</span></span></button>'
        )
    return "".join(cards)


def _episodes(films, lang):
    """Render the same first page as the interactive gallery, before scripts load."""
    links = []
    for film in films[:2]:
        title, game, episode = [escape(_film_text(s, lang == "en")) for s in (
            film["title"], film.get("game", "俄罗斯方块"), film["episode"])]
        minutes, seconds = divmod(int(film["duration"]), 60)
        cover = escape(film.get("thumbnail") or film["cover"])
        links.append(
            f'<a class="episode" href="{LANGUAGES[lang]}/watch/{film["id"]}" title="{title}">'
            f'<span class="cover"><img loading="lazy" decoding="async" fetchpriority="low" '
            f'src="{cover}" width="640" height="360" alt=""></span>'
            f'<span class="caption"><small>{game} <span>·</span> {episode}</small><b>{title}</b>'
            '<span class="movie-play"><svg viewBox="0 0 24 24" aria-hidden="true">'
            '<path d="M6 4v16l14-8Z"/></svg>'
            f'<time>{minutes:02}:{seconds:02}</time></span></span></a>'
        )
    if len(films) > 2:
        rest = "".join(
            f'<li><a href="{LANGUAGES[lang]}/watch/{f["id"]}">{escape(_film_text(f["title"], lang == "en"))}</a></li>'
            for f in films[2:]
        )
        links.append(f'<noscript><ul>{rest}</ul></noscript>')
    return "".join(links)


def _watch(template, film, films, lang, discussion):
    if not film:
        return re.sub(r"<main\b.*?</main>", lambda _: (
            '<main class="watch-missing"><h1>Video unavailable</h1><a href="/en/">Back to lobby</a></main>'
            if lang == "en" else
            f'<main class="watch-missing"><h1>视频已下架或不存在</h1><a href="{LANGUAGES[lang]}/">返回大厅</a></main>'
        ), template, flags=re.S)
    english = lang == "en"
    initial = (
        f'<script type="application/json" id="initial-discussion">{_json(discussion)}</script>'
        if discussion is not None else
        f'<link rel="preload" as="fetch" crossorigin href="/api/films/discussion?id={escape(film["id"])}">'
    )
    template = template.replace("</head>", initial + "</head>")
    others = [f for f in films if f["id"] != film["id"]]
    others.sort(key=lambda f: f.get("game") != film.get("game"))
    recommendations = []
    for row in others[:5]:
        minutes, seconds = divmod(int(row["duration"]), 60)
        recommendations.append(
            f'<a href="{LANGUAGES[lang]}/watch/{row["id"]}">'
            f'<span class="thumb"><img src="{escape(row.get("thumbnail") or row["cover"])}" alt="" width="320" height="180" loading="lazy" fetchpriority="low">'
            f'<time>{minutes:02}:{seconds:02}</time></span>'
            f'<span><b>{escape(_film_text(row["title"], english))}</b>'
            f'<small>{escape(_film_text(row.get("game", "俄罗斯方块"), english))} · '
            f'{escape(_film_text(row["episode"], english))}</small></span></a>'
        )
    title = escape(_film_text(film["title"], english))
    src = film["src"] + ("?v=" + film["revision"] if film.get("revision") else "")
    player = (
        f'<video id="film" controls playsinline preload="none" aria-label="{title}" '
        f'poster="{escape(film["cover"])}" src="{escape(src)}"></video>'
        f'<script type="application/json" id="film-data">{_json(film)}</script>'
    )
    if film.get("vertical"):
        template = template.replace('class="screen"', 'class="screen vertical"')
    return (template.replace("<!--player-->", player).replace("<!--title-->", title)
            .replace("<!--recommendations-->", "".join(recommendations)))


def _history_page(lang, params, fetch, *, fragment=False, spectator=True):
    catalog = {g: GAMES[g]["title"] for g in (PLAYER_GAMES if spectator else PUBLIC_GAMES)}
    return history.render_page(params, catalog, EN, LANGUAGES[lang], fetch, fragment=fragment)


def history_content(lang, query, fetch, *, fragment=False, spectator=True):
    content = _history_page(lang, parse_qs(query, keep_blank_values=True), fetch,
                            fragment=fragment, spectator=spectator)[0]
    return hant.markup(content) if lang == "zh-Hant" else content


def _replay_reads(game, match, params, spectator):
    """Mirror the first reads of a published replay, without speculating on private games."""
    turns = params.get("turn", ["0"])
    if (len(turns) != 1 or not re.fullmatch(r"[0-9]{1,9}", turns[0])
            or {"room", "play", "demo"}.intersection(params)):
        return []
    mid, last, turn = match["id"], match["turns"], int(turns[0])
    if turn > last:
        return []
    rail = "&amp;rail=1" if turn and spectator and REGISTRY[game].rail else ""
    paths = [f"frame?id={mid}&amp;turn={turn}{rail}"]
    if REGISTRY[game].timeline == "match":
        paths.append(f"timeline?id={mid}")
    elif REGISTRY[game].timeline == "turn" and turn != last:
        paths.append(f"timeline?id={mid}&amp;turn={last}")
    return paths


def render(lang, route, query, fetch, *, delivery=None, active=None, save_data=False, spectator=True,
           films=None, guest=None, discussion=None, home=None, cups=(), public_history=True):
    """Localize trusted static templates before adding any match-derived text."""
    english = lang == "en"
    shell_route = "/watch" if route.startswith("/watch/") else route
    film = None
    if shell_route == "/watch":
        if films is None:
            films = gallery.lobby_films()
        film = next((f for f in films if route == "/watch/" + f["id"]), None)
    packed = delivery.prepare(shell_route) if delivery else None
    if packed:
        template, hints = packed
    else:
        template = shell(shell_route)
        hints = assets.preload_modules(template)
    # Only plain public snapshots qualify. Each language and data-saving
    # variant keeps at most one body, never an account or a private archive.
    revision = None
    if packed and spectator and not query:
        if route == "/" and home is not None:
            # GuestLobby replaces this public packet on changes to live flags,
            # standings, films or sign-in options. Session previews have no packet.
            revision = packed, home
        elif guest and route == "/rooms" and "games" in guest:
            revision = packed, _json(guest)
        elif guest and route == "/history" and public_history:
            indexes = {game: fetch(game, limit=None) for game in PLAYER_GAMES}
            if all(isinstance(index, history.Index) for index in indexes.values()):
                revision = packed, _json(guest), tuple(ref(index) for index in indexes.values())
            fetch = lambda game, **kw: indexes[game]

    if revision is not None:
        slot = lang, route, save_data
        cached = delivery.guest_pages.get(slot)
        if cached and cached[0] == revision:
            return cached[1]

    def finish(markup):
        body = (hant.markup(markup) if lang == "zh-Hant" else markup).encode("utf-8")
        if revision is not None and len(body) <= 128 * 1024:
            delivery.guest_pages[slot] = revision, body
        return body

    params = parse_qs(query, keep_blank_values=True)
    match = None
    if route.startswith("/games/") and "replay" in params and route not in LOCAL_ROUTES:
        ids = params.get("match", [])
        if len(ids) == 1 and re.fullmatch(r"[1-9][0-9]{0,17}", ids[0]):
            rows = fetch(route.split("/")[-1], mid=int(ids[0]))
            match = rows[0] if rows else None
    reserved = {
        "login",
        "account",
        "admin",
        "providers",
        "usage",
        "new",
        "play",
        "room",
        "invite",
        "demo",
        "missing-replay",
        "replays",
    }
    indexable = route not in LOCAL_ROUTES and route != "/rooms" and not reserved.intersection(params)
    page = 1
    if route == "/history":
        content, page = _history_page(lang, params, fetch, spectator=spectator)
        # Only a real, unfiltered public page can be indexed. Out-of-range
        # requests are clamped for the UI, but must not create duplicates.
        indexable = public_history and (not params or params == {"page": [str(page)]})
    if {"replay", "match"}.intersection(params) and not match:
        indexable = False
    if english:
        template = template.replace('lang="zh-CN"', 'lang="en"', 1)
        template = template.replace('action="/history"', 'action="/en/history"')
        # Only page navigation is localized. Styles, preloads and modules
        # share the same asset URLs in all languages.
        template = re.sub(
            r'(<a\s[^>]*?\bhref=")(/|/history|/rooms|/games/\w+/?)"', r'\1/en\2"', template
        )
        template = re.sub(r"(?<=>)([^<>]*[一-鿿][^<>]*)(?=<)", _translate, template)
        template = re.sub(
            r'(?:aria-label|placeholder|title|alt)="([^"]*[一-鿿][^"]*)"',
            _translate,
            template,
        )
    if lang == "zh-Hant":
        template = template.replace('lang="zh-CN"', 'lang="zh-Hant"', 1)
        template = template.replace('action="/history"', 'action="/zh-hant/history"')
        template = re.sub(
            r'(<a\s[^>]*?\bhref=")(/|/history|/rooms|/games/\w+/?)"', r'\1/zh-hant\2"', template
        )
    head = _head(lang, route, match, indexable, film, page)
    if english:
        head += f'<link id="arena-copy" rel="preload" as="fetch" href="{EN_URL}" crossorigin>'
    if lang == "zh-Hant":
        head += f'<link id="arena-copy" rel="preload" as="fetch" href="{HANT_URL}" crossorigin>'
    template = re.sub(r"<title>.*?</title>", lambda _: head, template, count=1)
    if route.startswith("/games/") and route[7:] in PUBLIC_GAMES and not (
        route in ("/games/mafia", "/games/tycoon") and {"play", "room"}.intersection(params)
    ):
        # Preload the page's own authenticated fetch. No account data in HTML.
        # Mafia and Tycoon go straight to their table in room mode.
        game = route[7:]
        api = "/api" + route
        endpoints = ["status"]
        if REGISTRY[game].info in ("rules", "map"):
            endpoints.append(REGISTRY[game].info)
        # Reserve the first connections for small boot requests. Large script
        # chunks and optional replay frames can otherwise queue the status.
        def preload(paths):
            return "".join(f'<link rel="preload" as="fetch" crossorigin href="{api}/{path}">' for path in paths)

        hints = preload(endpoints) + hints
        if match and not save_data:
            hints += preload(_replay_reads(game, match, params, spectator))
        if game in ("tetris", "tank", "mafia") and not save_data and not {"room", "play"}.intersection(params):
            players = ()
            if match:
                players = match["players"]
            elif active and route != "/games/mafia" and not {"match", "replay", "demo", "new"}.intersection(params):
                players = active(route.split("/")[-1])
            # A full council's textures would compete with its stage and core scripts.
            # Larger casts start via warmPortraits as soon as the status arrives.
            if len(players) <= 2 and params.get("portraits", [""])[0] != "3d":
                hints += assets.portrait_hints(players)
    hall = route == "/rooms" and not {"id", "game"}.intersection(params)
    if not save_data and (hall or route in ("/", "/history")):
        # Invitations and direct creates normally skip the hall. On other
        # pages only a sustained hover on the hall link activates the hints.
        covers = "".join(
            _room_cover(game, preload=True)
            for game in ROOM_GAMES if not spectator or game in PLAYER_GAMES
        )
        hints += covers if hall else f'<template id="rooms-covers">{covers}</template>'
    if hall and guest and guest.get("games"):
        cards = _guest_cards(guest["games"], english, save_data)
        template = template.replace('class="room-loading"', 'class="room-loading" hidden')
        template = template.replace("<!--room-cards-->", cards)
    template = template.replace("<!--hints-->", hints)
    template = template.replace(
        "<!--locale-->", _switch(lang, _page_path(route, match, page))
    )
    if "<!--navigation-data-->" in template:
        if route == "/rooms" and "id" not in params and not (guest and "games" in guest):
            nav = '<link id="room-index" rel="preload" as="fetch" crossorigin href="/api/rooms/index?navigation=1">'
        elif guest is not None:
            if route == "/history" and not public_history:
                guest = dict(guest, privateRooms=True)
            nav = f'<script type="application/json" id="guest-navigation">{_json(guest)}</script>'
        else:
            nav = '<link rel="preload" as="fetch" crossorigin href="/api/hub/navigation">'
        template = template.replace("<!--navigation-data-->", nav)
    if shell_route == "/watch":
        return finish(_watch(template, film, films, lang, discussion))
    if route == "/history":
        term = escape(params.get("q", [""])[0][:120].strip())
        template = template.replace('value=""', f'value="{term}"', 1)
        template = template.replace('class="hub-search"', 'class="hub-search" id="history-query"', 1)
        return finish(template.replace("<!--history-->", content))
    if route == "/":
        # Keep the game carousel's dynamic heading, but give the permanent
        # game directory a searchable, visible name in both languages.
        template = re.sub(r'(<h2 id="all-games-title">).*?(</h2>)',
                          lambda m: m[1] + ("AI Game Lobby" if english else "AI游戏大厅") + m[2],
                          template, count=1)
        template = _lobby_games(template, lang, spectator, save_data)
        if home is not None:
            rows, films, payload = home
            template = template.replace("<!--summary-->", "")
        else:
            template = template.replace("<!--summary-->", '<link rel="preload" as="fetch" crossorigin href="/api/hub/summary">')
            rows = sorted(
                (m for g in (PLAYER_GAMES if spectator else PUBLIC_GAMES) for m in fetch(g, limit=5)),
                key=lambda m: m["created"],
                reverse=True,
            )[:5]
            films = gallery.lobby_films()
            preview = _lobby_preview(films, spectator)
            if rows or cups:
                preview["recent"] = rows
            if cups:
                preview["cups"] = cups
                rows = _home_rows(rows, cups)
            payload = _json(preview)
        covers = "".join(
            f'<link rel="preload" as="image" fetchpriority="low" href="{escape(film.get("thumbnail") or film["cover"])}">'
            for film in films[:1] if not save_data
        )
        template = template.replace(
            "</head>", f'{covers}<script type="application/json" id="arena-public">{payload}</script>\n</head>'
        )
        if films:
            template = re.sub(r"<!--episodes-->.*?<!--/episodes-->", lambda _: _episodes(films, lang),
                              template, count=1, flags=re.S)
            template = template.replace('aria-labelledby="highlights-title" aria-busy="true"',
                                        'aria-labelledby="highlights-title"')
        if rows or films:
            template = template.replace('id="gallery" hidden', 'id="gallery"')
        if rows:
            links = []
            for row in rows:
                if row.get("cup"):
                    href = f'{LANGUAGES[lang]}/games/tank?cup={row["id"]}'
                    label = "Tank Cup" if english else "坦克锦标赛"
                    stamp = datetime.fromtimestamp(row["created"], UTC)
                    links.append(
                        f'<a class="match cup" href="{href}">'
                        f'<span class="game">{label}<small>#{row["id"]}</small></span>'
                        f'<span class="pair">{history.cup_summary(row, english)}</span>'
                        f'<span class="turns">{history.cup_progress(row, english)}</span>'
                        f'<time datetime="{stamp.isoformat()}">{stamp:%m/%d}</time>'
                        f'<span class="watch">{history.STATES[row["status"]][english]} ↗</span></a>'
                    )
                    continue
                href = LANGUAGES[lang] + game_path(row["game"], row["id"])
                title = GAMES[row["game"]]["title"]
                local = "Local AI" if english else "本地引擎"
                players = " vs ".join(
                    local if p == "local" else p for p in row["players"][:2]
                )
                if row.get("cupName"):
                    players = row["cupName"]
                    href = f'{LANGUAGES[lang]}/games/moto?cup={row["id"]}'
                links.append(
                    f'<a class="match" href="{escape(href)}">'
                    f'<span class="game">{EN.get(title, title) if english else title}<small>#{row["id"]}</small></span>'
                    f'<span class="pair"><span class="entrant">{escape(players)}</span></span>'
                    f'<span class="watch">{"Replay" if english else "回放"}</span></a>'
                )
            template = template.replace(
                '<div id="recent"></div>',
                '<div id="recent">' + "".join(links) + "</div>",
            )
    elif route != "/rooms":
        title, desc = _copy(route, english, match)
        directory = _directory(lang, PLAYER_GAMES if spectator else PUBLIC_GAMES)
        fallback = f'<noscript><section class="arena-fallback"><h1>{escape(title)}</h1><p>{escape(desc)}</p>{directory}</section></noscript>'
        template = re.sub(
            r"<body[^>]*>", lambda m: m.group() + fallback, template, count=1
        )
    return finish(template)
