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
    """Regular match archives only. Tank cups have their own schedule."""
    if game == "tank":
        return PUBLIC_MATCH + " AND json_extract(config, '$.decision_mode') = 'program'"
    if game == "moto":
        return PUBLIC_MATCH + " AND NOT COALESCE(json_extract(config, '$.archive_only'), 0)"
    return PUBLIC_MATCH


def ranked_cup_sql(db):
    """One row per entrant with a settled duel, keyed like their strategy receipts."""
    if not db.execute("SELECT 1 FROM sqlite_master WHERE name='cup_games'").fetchone():
        return None  # Archives created before tournaments.
    # Aggregate before joining calls: the same script plays both sides on every map.
    # An execution forfeit is a result even if the first turn never completed.
    return """
        SELECT -p.cup AS match_id, cast(p.player + 1 AS TEXT) AS seat, p.model, wins, played
        FROM (
            SELECT cup, player, sum(won) AS wins, count(*) AS played FROM (
                SELECT cup, a AS player, winner='A' AS won FROM cup_games WHERE result NOT IN ('', 'null')
                UNION ALL
                SELECT cup, b AS player, winner='B' AS won FROM cup_games WHERE result NOT IN ('', 'null')
            ) GROUP BY cup, player
        ) JOIN cup_players p USING(cup, player)
    """


def tank_cup_scores(db):
    entries = ranked_cup_sql(db)
    if not entries:
        return ()
    return tuple(db.execute(f"""
        SELECT model, wins, played, (
            SELECT sum(coalesce(input_tokens,0) + coalesce(output_tokens,0))
            FROM calls WHERE match_id=e.match_id AND seat=e.seat AND model=e.model
        ) FROM ({entries}) e
    """))


def sqlite_token_totals(db_path, in_col="input_tokens", out_col="output_tokens", *, game=None, cup_scores=None):
    """Read cumulative input+output tokens per model from a game SQLite DB (read-only)."""
    def totals(conn):
        scope = ""
        if game == "tank":
            scope = f" AND match_id IN (SELECT id FROM matches WHERE {ranked_match_sql(game)})"
        rows = conn.execute(
            f"SELECT model, SUM(COALESCE({in_col},0)+COALESCE({out_col},0)) FROM calls "
            f"WHERE model IS NOT NULL AND model != ''{scope} GROUP BY model"
        )
        result = {m: int(total) for m, total in rows if total}
        if game == "tank":
            scores = tank_cup_scores(conn) if cup_scores is None else cup_scores
            for model, _, _, tokens in scores:
                if tokens:
                    result[model] = result.get(model, 0) + tokens
        return result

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
    mystery_matches=None,
):
    """Compatibility with existing analysis scripts. The platform passes a mapping."""
    archives = {k.removesuffix("_matches"): v for k, v in locals().items()
                if k.endswith("_matches") and v is not None}
    return leaderboard(archives, labels, tokens_by_game)


def leaderboard(archives, labels=None, tokens_by_game=None, *, cup_scores=()):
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

    def record(game, model, wins, played):
        row = ensure(route_key(model))
        row["matches"] += played
        row["matches_breakdown"][game] += played
        row["wins"] += wins
        row["games_breakdown"][game] += wins

    for game_id, matches in archives.items():
        if game_id == "tank":
            for model, wins, played, _ in cup_scores:
                record(game_id, model, wins, played)
        winner_fn = _extract_starorbit_winners if schema(game_id).json_result else _extract_simple_winners
        for m in matches:
            if not m.get("result") and not m.get("winner"):
                continue
            cfg = m.get("config") or {}
            if cfg.get("demo") or cfg.get("archive_only"):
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
                if model_key:
                    record(game_id, model_key, int(seat in winners), 1)

    def rate(row):
        return row["wins"] / row["matches"] if row["matches"] else 0.0

    rows = list(stats.values())
    for row in rows:
        mk = row["model_key"]
        for gid in game_ids:
            row["tokens_breakdown"][gid] = int((tokens_by_game.get(gid) or {}).get(mk, 0))
        row["tokens"] = sum(row["tokens_breakdown"].values())
        row["win_rate"] = round(rate(row), 4)
    rows.sort(key=lambda r: (-rate(r), -r["wins"], -r["matches"], r["model_key"]))
    return rows
