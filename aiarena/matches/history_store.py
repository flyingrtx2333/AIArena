"""Match times, history headers and the public match index for web and iOS."""

import json
import threading
from collections import OrderedDict
from functools import lru_cache
from heapq import nlargest
from operator import itemgetter

from aiarena.matches.replay_cache import PUBLIC_MATCH
from aiarena.models.model_names import model_id, public_models, public_record
from aiarena.registry import PUBLIC_GAMES, schema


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


def _header_builder():
    # Repeated seats often share the same model. Keep the original provider
    # keys only for this batch, including when reading a private room.
    public_id = lru_cache(maxsize=128)(model_id)

    def header(game, mid, created, turns, models, rounds=None, name=None):
        row = {"game": game, "id": mid, "created": created, "turns": turns,
                "players": [public_id(v) for v in models.values()]}

        if game == "moto" and type(rounds) is int and rounds > 1:
            row["cupName"] = name or f"摩托锦标赛 #{mid}"
        return row

    return header


def public_matches(game, db, *, mid=None, limit=12):
    """Only read public match headers. Don't load gameplay, usage or model calls."""
    if game not in PUBLIC_GAMES:
        return []
    sql = f"SELECT id, created, latest, json_extract(config, '$.models'), json_extract(config, '$.decision_mode'), json_extract(config, '$.rounds'), json_extract(config, '$.cup_name') FROM matches WHERE {PUBLIC_MATCH}"
    if mid is not None:
        sql += " AND id = ?"
    sql += " ORDER BY id DESC"
    args = (mid,) if mid is not None else ()
    if limit is not None:
        sql += " LIMIT ?"
        args += (limit,)
    # SQL already excluded unfinished matches and demos. Preserve the ID
    # limit before sorting by creation time, with decreasing IDs on ties.
    header = _header_builder()
    rows = [header(game, mid, created, turns, public_models(dict(models=json.loads(models), decision_mode=mode)), rounds, name)
            for mid, created, turns, models, mode, rounds, name in db.execute(sql, args) if models]
    rows.sort(key=itemgetter("created"), reverse=True)
    return rows


def _finished(matches, limit):
    played = (m for m in matches if m["latest"] and m["result"] and not m["config"].get("demo"))
    order = itemgetter("created", "id")
    if limit is None:
        return sorted(played, key=order, reverse=True)
    return nlargest(limit, played, key=order)


def recent_matches(archives, limit=12):
    """Keep a few finished matches per game, even when another game dominates."""
    header = _header_builder()
    rows = [header(game, m["id"], m["created"], m["latest"], public_models(m["config"]),
                   m["config"].get("rounds"), m["config"].get("cup_name"))
            for game, matches in archives.items() for m in _finished(matches, limit)]
    rows.sort(key=itemgetter("created"), reverse=True)
    return rows


def cup_headers(db):
    """One public entry per tournament. Cup IDs and replay IDs can coincide."""
    columns = {r[1] for r in db.execute("PRAGMA table_info(cup_players)")}
    if not columns:
        return []  # Pre-tournament archives.
    model = "coalesce(cast_model, model)" if "cast_model" in columns else "model"
    # Read the schedule counts from the primary and pending indexes. No frames,
    # strategy code, errors or model call records are needed for either list.
    rows = db.execute(f"""
        SELECT id, name, created, status, json_array_length(seeds),
               (SELECT count(*) FROM cup_games WHERE cup=c.id),
               (SELECT count(*) FROM cup_games WHERE cup=c.id AND result=''),
               (SELECT json_group_array(entry) FROM (
                   SELECT {model} AS entry FROM cup_players
                   WHERE cup=c.id AND phase!='skipped' ORDER BY player))
        FROM tank_cups c ORDER BY created DESC, id DESC
    """)
    cups = []
    for cid, name, created, status, maps, total, pending, entries in rows:
        models = {str(i): key for i, key in enumerate(json.loads(entries), 1)}
        cast = public_models(dict(models=models, decision_mode="program"))
        cups.append(dict(game="tank", cup=True, id=cid, name=name, created=created,
                         status="live" if status == "running" else status,
                         maps=maps, total=total, done=total - pending,
                         players=[model_id(key) for key in cast.values()]))
    return cups


def headers(game, db):
    """One statement per changed game. Never read calls' text or game frames."""
    spec = schema(game)
    active_sql, stamp = spec.active, spec.stamp
    rows = db.execute(f"""
        SELECT m.id, m.created, m.latest, json_extract(m.config, '$.models'),
               json_extract(m.config, '$.decision_mode'), json_extract(m.config, '$.rounds'), json_extract(m.config, '$.cup_name'),
               m.id = ({active_sql}), m.result NOT IN ('', 'null'), f.ended,
               CASE WHEN f.ended IS NULL AND m.result NOT IN ('', 'null') THEN
                   (SELECT MAX(c.{stamp}) FROM calls c
                    WHERE c.match_id=m.id AND c.turn=m.latest AND c.{stamp} >= m.created)
               END
        FROM matches m LEFT JOIN match_finishes f ON f.match_id=m.id
        WHERE NOT COALESCE(json_extract(m.config, '$.demo'), 0)
          AND (m.latest > 0 OR (m.id = ({active_sql}) AND COALESCE(m.result, '') IN ('', 'null')))
    """)
    header = _header_builder()
    matches = []
    for mid, created, turns, models, mode, rounds, name, selected, finished, ended, estimate in rows:
        if models:
            row = header(game, mid, created, turns, public_models(dict(models=json.loads(models), decision_mode=mode)), rounds, name)
            if mode == "program" and type(rounds) is int and rounds > 1:
                # A series has one continuous replay. Only Tank Cups use the separate cup URL.
                row["rounds"] = rounds
            row.update(selected=selected, finished=finished, ended=(ended or estimate) if finished else None,
                       estimated=estimate is not None)
            matches.append(row)
    return matches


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
    header = _header_builder()
    rows = []
    for m in _finished(records, None):
        started, ended = m.get("started_at"), m["created"]
        row = header(game, m["id"], started or ended, m["latest"], m["config"]["models"])
        row["started"] = started
        row["ended"] = ended
        rows.append(row)
    return rows


def _scorecard(row):
    fields = ("id", "created", "latest", "winner", "result", "summary")
    match = {key: row[key] for key in fields if key in row}
    config = row["config"]
    match["config"] = {k: config[k] for k in ("models", "seats") if k in config}
    if "models" in config:
        match["config"]["models"] = public_models(config)
    return public_record(match)


def _match_details(row):
    # Additional fields used by the native history list.
    match = _scorecard(row)
    match.update({k: row[k] for k in ("seed", "day", "names", "seats") if k in row})
    config = row["config"]
    match["config"].update({k: config[k] for k in ("limit", "max_turns", "max_days", "cup_name") if k in config})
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


class PublicIndex:
    """Bounded compressed indexes across all listeners. Never retain rows or private views."""

    MAX_BYTES = 2 * 1024 * 1024

    def __init__(self):
        self.lock = threading.Lock()
        self.entries = OrderedDict()
        self.size = 0

    @staticmethod
    def _state(app, games):
        versions, flags = [], {}
        for game in games:
            version = app.public_archives[game].history_revision()
            if version is None:
                return None
            versions.append(version)
            current = app.sources[game].status
            flags[game] = dict(running=current["running"], busy=current["busy"])
        return versions, flags

    def compressed(self, app, games, details, encode):
        # Serialize concurrent misses once, without keeping a DB lock while compressing.
        games = tuple(games)
        key = games, details
        with self.lock:
            state = self._state(app, games)
            entry = self.entries.get(key)
            if entry and state == entry[0]:
                self.entries.move_to_end(key)
                return entry[1]
            if entry:
                self.size -= len(self.entries.pop(key)[1])
            # Use the same live flags for both projections, even if play toggles
            # twice during a long read. Discard the cache fill on any revision change.
            flags = state[1] if state else None
            body = encode(public_index(app, games, details=details, flags=flags))
            if state is not None and len(body) <= self.MAX_BYTES and self._state(app, games) == state:
                self.entries[key] = state, body
                self.size += len(body)
                while self.size > self.MAX_BYTES:
                    self.size -= len(self.entries.popitem(last=False)[1][1])
            return body


def public_index(app, games, *, details=False, flags=None):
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
        live = source.status.copy() if flags is None else flags[game]
        result["matches"].extend(
            dict(row, finished=bool(row.get("finished"))) for row in archive.history(live)
        )
        if details:
            status = archive.status(source)
            result["games"][game] = {
                "id": status.get("id"),
                "running": live["running"],
                "busy": live["busy"],
                "matches": [_match_details(m) for m in status["matches"]
                            if m["id"] > 0 and "roomSeats" not in m],
            }
    return result
