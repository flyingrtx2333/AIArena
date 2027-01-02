"""Anonymous, per-route execution statistics for finished games and rooms."""

import json
import shutil
import subprocess
import threading
import time

from aiarena.lobby.leaderboard import ranked_cup_sql, ranked_match_sql
from aiarena.matches.replay_cache import revision
from aiarena.models import router_pricing
from aiarena.models.model_names import model_id
from aiarena.paths import PUBLIC
from aiarena.registry import schema

WEEK = 7 * 86400


def totals(game, db, now):
    return _window(game, db, now)[0]


def verdict_sql(game):
    """NULL skips non-attempts. Keep the expression identical in queries and indexes."""
    if schema(game).json_result:
        reject = """CASE WHEN json_valid(diagnostics) THEN
            json_extract(diagnostics, '$.finish') IN ('length','max_tokens','content_filter') END"""
    elif game == "tank":
        # Match the supervisor's resume check, including legacy corrected orders.
        reject = """CASE WHEN json_valid(response) THEN
            coalesce(json_extract(response, '$.adjusted'), 0) OR json_extract(response, '$.rejected') END"""
    else:
        reject = "0"
    include = {
        "mafia": "coalesce(failed, '') != '展示结束，保留未读'",
        "junqi": "coalesce(thought, '') != '棋桌反应'",
        # No legal placement: the engine records an empty move without calling a model.
        "tetris": """NOT (seconds=0 AND response='' AND failed=''
                          AND input_tokens IS NULL AND output_tokens IS NULL)""",
    }.get(game, "1")
    return f"CASE WHEN {include} THEN coalesce(failed, '') = '' AND NOT coalesce(({reject}), 0) END"


def _window(game, db, now):
    """One ledger row is an attempt. A failed attempt and its retry both cost resources."""
    columns = schema(game)
    stamp, prompt, completion, cache = columns.stamp, columns.prompt, columns.completion, columns.cache
    reasoning = "reasoning_tokens"
    if columns.json_result and reasoning not in {r[1] for r in db.execute("PRAGMA table_info(calls)")}:
        reasoning = "NULL"

    fields = f"""? AS game, model, match_id, {stamp} AS recorded, seconds,
               {prompt} AS inp, {completion} AS outp, {cache} AS hits, {reasoning} AS reasoning,
               {verdict_sql(game)} AS ok"""
    source = f"""
        SELECT {fields}, 0 AS extra_games
        FROM calls
        WHERE match_id IN (SELECT id FROM matches WHERE {ranked_match_sql(game)})
          AND {stamp} > ?
    """
    params = (game, now - WEEK)
    if game == "tank" and (entries := ranked_cup_sql(db)):
        # DISTINCT match_id counts a cup once. Credit its other completed duels
        # on just one receipt per entrant, keeping retries and future calls separate.
        source += f"""
            UNION ALL
            SELECT {fields}, CASE WHEN row_number() OVER (
                PARTITION BY match_id, seat, {stamp} > ?
            ) = 1 THEN played - 1 ELSE 0 END
            FROM calls JOIN ({entries}) USING(match_id, seat, model)
            WHERE {stamp} > ?
        """
        params += (game, now, now - WEEK)
    return _aggregate(db, source, params, now)


def _aggregate(db, source, params, now):
    # Only fixed schema expressions are interpolated. Private identifiers
    # and individual receipts stay inside the database.
    rows = db.execute(f"""
        WITH source AS ({source}), attempts AS (
            SELECT *, CASE WHEN typeof(seconds) IN ('integer','real') AND seconds > 0
                           THEN seconds END AS elapsed,
                   inp >= 0 AND outp >= 0 AND inp + outp > 0 AS metered
            FROM source
            WHERE ok IS NOT NULL AND instr(model, '|') > 1 AND model NOT LIKE 'lan|%' AND model NOT LIKE 'lan-%'
              AND model NOT LIKE 'local|%'
        )
        SELECT game, model, count(DISTINCT match_id) + sum(extra_games), count(*), sum(ok),
               count(*) FILTER (WHERE metered), count(*) FILTER (WHERE metered AND ok),
               sum(inp) FILTER (WHERE metered), sum(outp) FILTER (WHERE metered),
               sum(hits) FILTER (WHERE metered AND hits BETWEEN 0 AND inp),
               sum(reasoning) FILTER (WHERE metered AND reasoning BETWEEN 0 AND outp),
               count(elapsed) FILTER (WHERE ok), sum(elapsed) FILTER (WHERE ok), min(recorded)
        FROM attempts GROUP BY game, model, recorded > ?
    """, (*params, now))
    result = []
    # Track the next window change in this same scan, including clock-skewed
    # future calls. No individual call timestamps are sent to the client.
    expires = now + WEEK
    for game, model, matches, calls, ok, metered, metered_ok, inp, out, hits, reasoning, timed, seconds, first in rows:
        if first > now:
            expires = min(expires, first)
            continue
        expires = min(expires, first + WEEK)
        result.append(dict(game=game, model=model, matches=matches, calls=calls, ok=ok,
                           metered=metered, meteredOk=metered_ok, input=inp or 0, output=out or 0,
                           cached=hits or 0, reasoning=reasoning or 0, timed=timed, seconds=seconds or 0))
    return result, expires


def public_values(data):
    # Reuse the exact web tariffs before discarding routes and keyed quotes.
    # Only numeric aggregates leave the pricing process. Never guess by model name.
    rows = data["rows"]
    amounts = [None] * len(rows)
    if rows:
        try:
            result = subprocess.run(
                [shutil.which("node") or "/opt/homebrew/bin/node", "--input-type=module", "-e",
                 "import {estimate} from './value-data.js'; import {readFileSync} from 'node:fs';"
                 "const data=JSON.parse(readFileSync(0,'utf8'));"
                 "process.stdout.write(JSON.stringify(data.rows.map(row=>estimate(row,data))))"],
                cwd=PUBLIC / "shared", input=json.dumps(data), text=True, capture_output=True,
                check=True, timeout=5,
            )
            values = json.loads(result.stdout)
            if len(values) == len(rows):
                amounts = values
        except (OSError, subprocess.SubprocessError, ValueError):
            pass  # Unavailable estimates must not fall back to a private payload.
    aliases = {}
    visible = []
    for row, amount in zip(rows, amounts):
        key = row["model"]
        alias = aliases.setdefault(key, f"cast-{len(aliases)}|{model_id(key)}")
        visible.append(dict(row, model=alias, amount=amount))
    return dict(asOf=data["asOf"], rows=visible, public=True)


class ValueBoard:
    """Single-flight refresh with a rolling window per public archive."""

    def __init__(self, archives, rooms=None, *, games=None):
        self.rooms = rooms
        self.games = games
        self.archives = {k: v for k, v in archives.items() if games is None or k in games}
        self.lock = threading.Lock()
        self.data = None
        self.windows = {}
        self.public_lock = threading.Lock()
        self.public_snapshot = None

    def public(self):
        with self.public_lock:
            data = self.read()
            if not self.public_snapshot or self.public_snapshot[0] is not data:
                self.public_snapshot = (data, public_values(data))
            return self.public_snapshot[1]

    def read(self):
        with self.lock:
            now = int(time.time())
            if self.data and 0 <= now - self.data["asOf"] < 60:
                return self.data
            rows = []
            for game, archive in self.archives.items():
                with archive.snapshot():
                    version = revision(archive.db)
                    cached = self.windows.get(game)
                    if not cached or cached[0] != version or not cached[1] <= now < cached[2]:
                        parts, expires = _window(game, archive.db, now)
                        cached = self.windows[game] = (version, now, expires, parts)
                    rows.extend(cached[3])
            if self.rooms:
                with self.rooms.lock:
                    room_rows, _ = _aggregate(self.rooms.db,
                        "SELECT *, 0 AS extra_games FROM room_attempts WHERE finished=1 AND recorded > ?",
                        (now - WEEK,), now)
                # One row per game and route before the frontend computes
                # medians, thresholds, pricing and call-weighted averages.
                combined = {(r["game"], r["model"]): r for r in rows}
                for room in room_rows:
                    if self.games is not None and room["game"] not in self.games:
                        continue
                    key = (room["game"], room["model"])
                    if key in combined:
                        public = combined[key]
                        room = {k: v if k in ("game", "model") else v + public[k] for k, v in room.items()}
                    combined[key] = room
                rows = list(combined.values())
            quotes = {r["model"]: router_pricing.quote(r["model"].split("|", 1)[1], now)
                      for r in rows if r["model"].startswith("openrouter|")}
            self.data = dict(asOf=now, rows=rows, quotes=quotes)
            return self.data
