"""AI Arena cross-game global leaderboard."""

import sqlite3
from pathlib import Path

from aiarena.matches.replay_cache import PUBLIC_MATCH
from aiarena.models.model_names import route_key
from aiarena.registry import schema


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


def ranked_match_sql(game):
    """The tank rankings share one pool of finished programming matches."""
    if game == "tank":
        return PUBLIC_MATCH + " AND json_extract(config, '$.decision_mode') = 'program'"
    return PUBLIC_MATCH


def sqlite_token_totals(db_path, in_col="input_tokens", out_col="output_tokens", *, game=None):
    """Read cumulative input+output tokens per model from a game SQLite DB (read-only)."""
    def totals(conn):
        scope = ""
        if game == "tank":
            scope = f" AND match_id IN (SELECT id FROM matches WHERE {ranked_match_sql(game)})"
        rows = conn.execute(
            f"SELECT model, SUM(COALESCE({in_col},0)+COALESCE({out_col},0)) FROM calls "
            f"WHERE model IS NOT NULL AND model != ''{scope} GROUP BY model"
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
    """Compatibility with existing analysis scripts. The platform passes a mapping."""
    archives = {k.removesuffix("_matches"): v for k, v in locals().items()
                if k.endswith("_matches") and v is not None}
    return leaderboard(archives, labels, tokens_by_game)


def leaderboard(archives, labels=None, tokens_by_game=None):
    labels = labels or {}
    tokens_by_game = tokens_by_game or {}
    stats = {}
    game_ids = archives.keys()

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

    for game_id, matches in archives.items():
        winner_fn = _extract_starorbit_winners if schema(game_id).json_result else _extract_simple_winners
        for m in matches:
            if not m.get("result") and not m.get("winner"):
                continue
            cfg = m.get("config") or {}
            if cfg.get("demo"):
                continue
            if game_id == "tank" and (
                cfg.get("decision_mode") != "program" or m.get("latest") == 0 or m.get("result") == "null"
            ):
                continue
            models = cfg.get("models") or {}
            if not models:
                continue
            winners = winner_fn(m)
            for seat, model_key in models.items():
                if not model_key:
                    continue
                row = ensure(route_key(model_key))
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
