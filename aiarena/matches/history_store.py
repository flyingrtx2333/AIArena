"""Match times, history headers and the public match index for web and iOS."""

import json

from aiarena.media import gallery
from aiarena.models.model_names import model_id, public_models
from aiarena.registry import schema


def track_finishes(game, db):
    """Stamp the transition in the same transaction as the winning frame.

    All engines update matches.result, including Star Orbit which stores JSON
    null until the last turn. Keep the existing replay table format intact.
    """
    if db.in_transaction:
        return _finish_schema(game, db)
    with db:
        db.execute("BEGIN")
        _finish_schema(game, db)


def _finish_schema(game, db):
    # Other games already index calls by match and turn. Avoid walking every
    # speech in older Werewolf games to look up the final timestamp.
    if game == "mafia":
        db.execute("CREATE INDEX IF NOT EXISTS calls_match_turn ON calls(match_id, turn, created)")
    db.execute("CREATE TABLE IF NOT EXISTS match_finishes (match_id INTEGER PRIMARY KEY, ended INTEGER NOT NULL)")
    db.execute("""
        CREATE TRIGGER IF NOT EXISTS history_finish AFTER UPDATE OF result ON matches
        WHEN COALESCE(OLD.result, '') IN ('', 'null') AND NEW.result NOT IN ('', 'null')
        BEGIN
            INSERT OR REPLACE INTO match_finishes VALUES (NEW.id, CAST(strftime('%s','now') AS INTEGER));
        END
    """)
    db.execute("""
        CREATE TRIGGER IF NOT EXISTS history_delete AFTER DELETE ON matches
        BEGIN
            DELETE FROM match_finishes WHERE match_id = OLD.id;
        END
    """)


def headers(game, db):
    """One statement per changed game. Never read calls' text or game frames."""
    active_sql, stamp = schema(game).active, schema(game).stamp
    rows = db.execute(f"""
        SELECT m.id, m.created, m.latest, json_extract(m.config, '$.models'),
               json_extract(m.config, '$.decision_mode'),
               m.id = ({active_sql}), m.result NOT IN ('', 'null'), f.ended,
               CASE WHEN f.ended IS NULL AND m.result NOT IN ('', 'null') THEN
                   (SELECT MAX(c.{stamp}) FROM calls c
                    WHERE c.match_id=m.id AND c.turn=m.latest AND c.{stamp} >= m.created)
               END
        FROM matches m LEFT JOIN match_finishes f ON f.match_id=m.id
        WHERE NOT COALESCE(json_extract(m.config, '$.demo'), 0)
          AND (m.latest > 0 OR (m.id = ({active_sql}) AND COALESCE(m.result, '') IN ('', 'null')))
    """)
    return [
        dict(game=game, id=mid, created=created, turns=turns,
             players=[model_id(v) for v in public_models(dict(models=json.loads(models), decision_mode=mode)).values()],
             selected=selected, finished=finished, ended=(ended or estimate) if finished else None,
             estimated=estimate is not None)
        for mid, created, turns, models, mode, selected, finished, ended, estimate in rows
        if models
    ]


def current(headers, flags):
    """Pause/resume can change without a commit. Never edit the cached rows."""
    active = flags["running"] or flags["busy"]
    rows = []
    for row in headers:
        if row["finished"]:
            rows.append(row)
        elif row["selected"] and active:
            rows.append(dict(row, status="live"))
        elif row["turns"]:
            rows.append(dict(row, status="paused"))
    return rows


def private_matches(game, records):
    # Private replay headers have always used created for the time of archival.
    # Older rooms cannot tell us when the game actually started.
    starts = {m["id"]: m.get("started_at") for m in records}
    rows = gallery.recent_matches({game: records}, limit=None)
    for row in rows:
        row["ended"] = row["created"]
        row["started"] = starts[row["id"]]
        row["created"] = row["started"] or row["ended"]
    return rows


def _scorecard(row):
    fields = ("id", "created", "latest", "winner", "result", "summary")
    match = {key: row[key] for key in fields if key in row}
    config = row["config"]
    match["config"] = {k: config[k] for k in ("models", "seats") if k in config}
    if config.get("decision_mode") == "program":
        match["config"]["models"] = public_models(config)
    return match


def _match_details(row):
    # Additional fields used by the native history list.
    match = _scorecard(row)
    match.update({k: row[k] for k in ("seed", "day", "names", "seats") if k in row})
    config = row["config"]
    match["config"].update({k: config[k] for k in ("limit", "max_turns", "max_days") if k in config})
    usage = row.get("usage") or {}
    match["usage"] = {k: usage[k] for k in ("tokens", "failed", "missing") if k in usage}
    return match


def public_results(app, selected):
    """Read only the public games on the page. No account or room lookup."""
    games = {}
    for game, ids in selected.items():
        status = app.public_archives[game].status(app.sources[game])
        games[game] = {"matches": [
            _scorecard(m) for m in status["matches"]
            if m["id"] in ids and m["id"] > 0 and "roomSeats" not in m
            and not m["config"].get("demo") and m.get("result") and m["result"] != "null"
        ]}
    return {"games": games}


def public_index(app, games, *, details=False):
    """Batch the same public rows as the per-game spectator endpoints.

    Never use the signed-in status endpoint here. It can include private room
    replays, account configuration and pending actions.
    """
    result = {"matches": []}
    if details:
        result["games"] = {}
    for game in games:
        archive = app.public_archives[game]
        source = app.sources[game]
        result["matches"].extend(
            dict(row, finished=bool(row.get("finished"))) for row in archive.history(source.status)
        )
        if details:
            status = archive.status(source)
            result["games"][game] = {
                "id": status.get("id"),
                "running": status["running"],
                "busy": status["busy"],
                "matches": [_match_details(m) for m in status["matches"]
                            if m["id"] > 0 and "roomSeats" not in m],
            }
    return result
