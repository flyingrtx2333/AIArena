"""Anonymous, per-route execution statistics for finished public games."""

import threading
import time

from aiarena.matches.replay_cache import PUBLIC_MATCH
from aiarena.models import router_pricing
from aiarena.registry import schema

WEEK = 7 * 86400


def totals(game, db, now):
    """One ledger row is an attempt. A failed attempt and its retry both cost resources."""
    columns = schema(game)
    stamp, prompt, completion, cache = columns.stamp, columns.prompt, columns.completion, columns.cache
    reasoning = "reasoning_tokens"
    reject = "0"
    include = "1"
    if columns.json_result:
        if reasoning not in {r[1] for r in db.execute("PRAGMA table_info(calls)")}:
            reasoning = "NULL"
        reject = """CASE WHEN json_valid(diagnostics) THEN
            json_extract(diagnostics, '$.finish') IN ('length','max_tokens','content_filter') END"""
    elif game == "tank":
        # Match the supervisor's resume check, including legacy corrected orders.
        reject = """CASE WHEN json_valid(response) THEN
            coalesce(json_extract(response, '$.adjusted'), 0) OR json_extract(response, '$.rejected') END"""
    elif game == "mafia":
        # An optional listener cancelled by the display timer got no verdict.
        include = "coalesce(failed, '') != '展示结束，保留未读'"
    elif game == "junqi":
        # Separate cosmetic reactions recorded in the same ledger as moves.
        include = "coalesce(thought, '') != '棋桌反应'"
    elif game == "tetris":
        # No legal placement: the engine records an empty move without asking the model.
        include = """NOT (seconds=0 AND response='' AND failed=''
                         AND input_tokens IS NULL AND output_tokens IS NULL)"""

    # Only fixed schema expressions above are interpolated. No text, match IDs,
    # room calls, provider receipts or per-player data leave SQLite.
    rows = db.execute(f"""
        WITH attempts AS (
            SELECT model, match_id, {prompt} AS inp, {completion} AS outp,
                   {cache} AS hits, {reasoning} AS reasoning,
                   coalesce(failed, '') = '' AND NOT coalesce(({reject}), 0) AS ok,
                   {prompt} >= 0 AND {completion} >= 0 AND {prompt} + {completion} > 0 AS metered
            FROM calls
            WHERE match_id IN (SELECT id FROM matches WHERE {PUBLIC_MATCH})
              AND {stamp} > ? AND {stamp} <= ? AND ({include})
              AND instr(model, '|') > 1 AND model NOT LIKE 'lan|%' AND model NOT LIKE 'lan-%'
              AND model NOT LIKE 'local|%'
        )
        SELECT model, count(DISTINCT match_id), count(*), sum(ok),
               count(*) FILTER (WHERE metered), count(*) FILTER (WHERE metered AND ok),
               sum(inp) FILTER (WHERE metered), sum(outp) FILTER (WHERE metered),
               sum(hits) FILTER (WHERE metered AND hits BETWEEN 0 AND inp),
               sum(reasoning) FILTER (WHERE metered AND reasoning BETWEEN 0 AND outp)
        FROM attempts GROUP BY model
    """, (now - WEEK, now))
    return [
        dict(game=game, model=model, matches=matches, calls=calls, ok=ok,
             metered=metered, meteredOk=metered_ok, input=inp or 0, output=out or 0,
             cached=hits or 0, reasoning=reasoning or 0)
        for model, matches, calls, ok, metered, metered_ok, inp, out, hits, reasoning in rows
    ]


class ValueBoard:
    """Lazy, single-flight refresh. Keep scans off the lobby and game writer connections."""

    def __init__(self, archives):
        self.archives = archives
        self.lock = threading.Lock()
        self.data = None

    def read(self):
        with self.lock:
            now = int(time.time())
            if self.data and now - self.data["asOf"] < 60:
                return self.data
            rows = []
            for game, archive in self.archives.items():
                with archive.snapshot():
                    rows.extend(totals(game, archive.db, now))
            quotes = {r["model"]: router_pricing.quote(r["model"].split("|", 1)[1], now)
                      for r in rows if r["model"].startswith("openrouter|")}
            self.data = dict(asOf=now, rows=rows, quotes=quotes)
            return self.data
