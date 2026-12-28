"""AI Arena multi-game catalog and cross-game global leaderboard."""

import sqlite3
from pathlib import Path

CATALOG = [
    {
        "id": "starorbit",
        "title": "星海博弈",
        "en_title": "STAR ORBIT",
        "genre": "4X 银河战略 · 3D 星图",
        "badge": "LIVE",
        "status": "live",
        "route": "/games/starorbit",
        "accent": "#38bdf8",
        "cover": "/deep.png",
        "desc": "多智能体在三维星系中纵横捭阖，结合结盟密信、舰队调度与科技竞赛争夺银河霸权。",
        "players": "2–8 AI",
    },
    {
        "id": "tetris",
        "title": "俄罗斯方块",
        "en_title": "TETRIS ARENA",
        "genre": "垃圾行对抗 · 同步竞速",
        "badge": "NEW",
        "status": "live",
        "route": "/games/tetris",
        "accent": "#a855f7",
        "cover": "",
        "desc": "同种子 7-Bag 公平序列竞技，消除连击向对手发射垃圾行，实时透视各模型落子策略与思考流。",
        "players": "2–4 AI",
    },
    {
        "id": "tank",
        "title": "坦克大战",
        "en_title": "TANK ARENA",
        "genre": "13×13 战术炮火 · 4 AI 混战",
        "badge": "NEW",
        "status": "live",
        "route": "/games/tank",
        "accent": "#f59e0b",
        "cover": "",
        "desc": "在可破坏砖墙与缩圈电磁风暴中展开钢铁对决，实时捕捉躲弹走位、补给争夺与战地电台。",
        "players": "4 AI",
    },
    {
        "id": "mafia",
        "title": "狼人杀",
        "en_title": "WEREWOLF",
        "genre": "多智能体推理 · 隐藏身份",
        "badge": "NEW",
        "status": "live",
        "route": "/games/mafia",
        "accent": "#ef4444",
        "cover": "",
        "desc": "推理、伪装、质询与投票。检验各大模型在信息不对称社交场中的说服与识破能力。",
        "players": "6 / 8 / 12 人 · 真人 VS AI",
    },
    {
        "id": "mystery",
        "title": "剧本杀",
        "en_title": "MURDER MYSTERY",
        "genre": "搜证还原 · 圆桌推理",
        "badge": "NEW",
        "status": "live",
        "route": "/games/mystery",
        "accent": "#edc187",
        "cover": "/game-previews/mystery.webp",
        "desc": "六人读本、搜证与对质。在雾港、卧铺和雪线电台找出真凶。",
        "players": "6 人 · 真人 VS AI",
    },
    {
        "id": "strike",
        "title": "巅峰格斗",
        "en_title": "BREAKPOINT",
        "genre": "街机格斗 · 单挑与三人接力",
        "badge": "NEW",
        "status": "live",
        "route": "/games/strike",
        "accent": "#ffda60",
        "cover": "/games/strike/harbor.png",
        "desc": "十八位 AI 选手登上港湾擂台，攻防择机、浮空追击与超必杀取消。",
        "players": "1v1 · 3v3",
    },
    {
        "id": "bubble",
        "title": "泡岛突围",
        "en_title": "SPLASH BLITZ",
        "genre": "水泡爆破 · 潮汐生存",
        "badge": "NEW",
        "status": "live",
        "route": "/games/bubble",
        "accent": "#41ead2",
        "cover": "",
        "desc": "布下水泡，连锁冲开补给箱。海潮一圈圈涌上来，谁能站到最后？",
        "players": "2 / 4 AI · 单机试玩",
    },
    {
        "id": "tycoon",
        "title": "海湾大富翁",
        "en_title": "TYCOON BAY",
        "genre": "地产经营 · 双环海岛",
        "badge": "NEW",
        "status": "live",
        "route": "/games/tycoon",
        "accent": "#ffc04a",
        "cover": "/games/tycoon/bay.webp",
        "desc": "在 3D 海湾掷骰出发。沿外圈环岛，或过桥深入内圈，连街收租，争夺海湾首富。",
        "players": "2 至 4 人 · 真人 VS AI",
    },
    {
        "id": "junqi",
        "title": "四国军棋",
        "en_title": "FOUR FLAGS",
        "genre": "四暗对弈 · 对家结盟",
        "badge": "NEW",
        "status": "live",
        "route": "/games/junqi",
        "accent": "#e9bf75",
        "cover": "",
        "desc": "四军暗布，对家结盟。工兵转轨排雷，司令阵亡亮旗，合力攻下两座敌营。",
        "players": "4 人 · 真人 VS AI",
    },
    {
        "id": "tiandao",
        "title": "天道争锋",
        "en_title": "ASCENSION",
        "genre": "修仙斗法 · 四席争一仙位",
        "badge": "NEW",
        "status": "live",
        "route": "/games/tiandao",
        "accent": "#e4b66d",
        "cover": "/games/tiandao/world.webp",
        "desc": "四位修士同入山河，夺秘宝、结道盟、渡天劫。天门一开，唯有一人飞升。",
        "players": "4 AI",
    },
    {
        "id": "sanguo",
        "title": "三国烽火",
        "en_title": "SIGNAL FIRES",
        "genre": "五人身份局 · 杀闪桃",
        "badge": "NEW",
        "status": "live",
        "route": "/games/sanguo",
        "accent": "#ffae67",
        "cover": "/games/sanguo/river.webp",
        "desc": "主公明牌，忠臣护主，反贼合攻，内奸独胜。出杀、闪避、用桃救人。",
        "players": "5 人 · 真人 VS AI",
    },
    {
        "id": "chess",
        "title": "弈境争锋",
        "en_title": "CHESS ARENA",
        "genre": "国际象棋经典对弈 · 思考链可视化",
        "badge": "SOON",
        "status": "soon",
        "route": "",
        "accent": "#10b981",
        "cover": "",
        "desc": "双模型深度长考对弈，逐帧可视化局面评估、战术主线与关键转折的思维过程。",
        "players": "2 AI",
    },
]


def _extract_starorbit_winners(match):
    res = match.get("result")
    if not res:
        return set()
    if isinstance(res, dict):
        if res.get("winners"):
            return set(res["winners"])
        if res.get("winner"):
            return {res["winner"]}
        return set()
    if isinstance(res, str):
        # e.g. "A 胜" / "A、B 盟胜" / "AB 联盟胜" / "平局"
        if "平" in res:
            return set()
        models = (match.get("config") or {}).get("models") or {}
        found = set()
        for seat in models:
            if seat in res.split(" ")[0]:
                found.add(seat)
        return found
    return set()


def _extract_simple_winners(match):
    winner = match.get("winner")
    if not winner:
        return set()
    if isinstance(winner, (list, tuple, set)):
        return set(winner)
    return {w for w in str(winner).split(",") if w}


def sqlite_token_totals(db_path, in_col="input_tokens", out_col="output_tokens"):
    """Read cumulative input+output tokens per model from a game SQLite DB (read-only)."""
    def totals(conn):
        rows = conn.execute(
            f"SELECT model, SUM(COALESCE({in_col},0)+COALESCE({out_col},0)) FROM calls "
            "WHERE model IS NOT NULL AND model != '' GROUP BY model"
        )
        return {m: int(total) for m, total in rows if total}

    if isinstance(db_path, sqlite3.Connection):
        return totals(db_path)
    path = Path(db_path)
    if not path.is_file():
        return {}
    try:
        conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
        try:
            return totals(conn)
        finally:
            conn.close()
    except sqlite3.Error:
        return {}


def global_leaderboard(
    starorbit_matches,
    tetris_matches,
    tank_matches,
    labels=None,
    mafia_matches=None,
    tokens_by_game=None,
    bubble_matches=None,
    tycoon_matches=None,
    junqi_matches=None,
    tiandao_matches=None,
    sanguo_matches=None,
    mystery_matches=None,
):
    """Aggregate per-model win/match/token statistics across all live games."""
    labels = labels or {}
    tokens_by_game = tokens_by_game or {}
    stats = {}
    include_mafia = mafia_matches is not None
    game_ids = ["starorbit", "tetris", "tank"] + (["mafia"] if include_mafia else [])

    if bubble_matches is not None:
        game_ids.append("bubble")
    if tycoon_matches is not None:
        game_ids.append("tycoon")
    if junqi_matches is not None:
        game_ids.append("junqi")
    if tiandao_matches is not None:
        game_ids.append("tiandao")
    if sanguo_matches is not None:
        game_ids.append("sanguo")
    if mystery_matches is not None:
        game_ids.append("mystery")

    def ensure(model_key):
        if model_key not in stats:
            raw_label = labels.get(model_key, model_key)
            games_bd = {gid: 0 for gid in game_ids}
            matches_bd = {gid: 0 for gid in game_ids}
            tokens_bd = {gid: 0 for gid in game_ids}
            stats[model_key] = {
                "model_key": model_key,
                "label": raw_label,
                "wins": 0,
                "matches": 0,
                "win_rate": 0.0,
                "tokens": 0,
                "games_breakdown": games_bd,
                "matches_breakdown": matches_bd,
                "tokens_breakdown": tokens_bd,
            }
        return stats[model_key]

    sources = [
        ("starorbit", starorbit_matches or [], _extract_starorbit_winners),
        ("tetris", tetris_matches or [], _extract_simple_winners),
        ("tank", tank_matches or [], _extract_simple_winners),
    ]
    if include_mafia:
        sources.append(("mafia", mafia_matches or [], _extract_simple_winners))

    if bubble_matches is not None:
        sources.append(("bubble", bubble_matches, _extract_simple_winners))
    if tycoon_matches is not None:
        sources.append(("tycoon", tycoon_matches, _extract_simple_winners))
    if junqi_matches is not None:
        sources.append(("junqi", junqi_matches, _extract_simple_winners))
    if tiandao_matches is not None:
        sources.append(("tiandao", tiandao_matches, _extract_simple_winners))
    if sanguo_matches is not None:
        sources.append(("sanguo", sanguo_matches, _extract_simple_winners))
    if mystery_matches is not None:
        sources.append(("mystery", mystery_matches, _extract_simple_winners))

    for game_id, matches, winner_fn in sources:
        for m in matches:
            if not m.get("result") and not m.get("winner"):
                continue
            cfg = m.get("config") or {}
            if cfg.get("demo"):
                continue
            models = cfg.get("models") or {}
            if not models:
                continue
            winners = winner_fn(m)
            for seat, model_key in models.items():
                if not model_key:
                    continue
                row = ensure(model_key)
                row["matches"] += 1
                row["matches_breakdown"][game_id] += 1
                if seat in winners:
                    row["wins"] += 1
                    row["games_breakdown"][game_id] += 1

    rows = list(stats.values())
    for row in rows:
        mk = row["model_key"]
        for gid in game_ids:
            row["tokens_breakdown"][gid] = int((tokens_by_game.get(gid) or {}).get(mk, 0))
        row["tokens"] = sum(row["tokens_breakdown"].values())
        row["win_rate"] = round(row["wins"] / row["matches"], 4) if row["matches"] else 0.0
    rows.sort(key=lambda r: (-r["wins"], -r["win_rate"], -r["matches"], r["model_key"]))
    return rows
