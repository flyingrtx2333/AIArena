"""Match times and small, public headers for the history page only."""

import json

from games import gallery
from games.model_names import model_id


def track_finishes(game, db):
    """Stamp the transition in the same transaction as the winning frame.

    All engines update matches.result, including Star Orbit which stores JSON
    null until the last turn. Keep the existing replay table format intact.
    """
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
    orbit = game == "starorbit"
    active_sql = "SELECT id FROM current" if orbit else "SELECT value FROM meta WHERE key='active'"
    stamp = "stamp" if orbit else "created"
    rows = db.execute(f"""
        SELECT m.id, m.created, m.latest, json_extract(m.config, '$.models'),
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
             players=[model_id(v) for v in json.loads(models).values()],
             selected=selected, finished=finished, ended=(ended or estimate) if finished else None,
             estimated=estimate is not None)
        for mid, created, turns, models, selected, finished, ended, estimate in rows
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
