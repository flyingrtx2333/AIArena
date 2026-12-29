"""Reuse only the committed match list, never the live or viewer-specific status."""

import json
from copy import deepcopy

from aiarena.matches.replay_cache import revision
from aiarena.models.model_names import public_models
from aiarena.models.model_value import verdict_sql
from aiarena.registry import schema


class MatchListing:
    def __init__(self, *, read_only=False):
        self._snapshot = None
        self._frames = {}
        self.read_only = read_only

    def read(self, db, listing):
        """Call under the writer lock or inside the public WAL read transaction."""
        if db.in_transaction and not self.read_only:
            return listing()
        version = (db, revision(db))
        if not self._snapshot or self._snapshot[0] != version:
            rows = listing()
            self._snapshot = (version, rows)
        # Only the public serializer borrows these rows, and never edits them.
        if self.read_only:
            return self._snapshot[1]
        # A caller may annotate summaries or append room matches for one viewer.
        return deepcopy(self._snapshot[1])

    def matches(self, db, project, *, include_total=False):
        """Keep only small projections. The same turn can be rewritten in place."""
        usage = _usage(db, include_total)
        frames, rows = {}, []
        # SQLite tests the small set once per match. It only visits frames for
        # new or changed matches, even when a call invalidates the whole list.
        known = json.dumps([key for key, _ in self._frames.values()])
        for mid, seed, cfg, latest, winner, result, created, rev, raw in db.execute("""
            SELECT id, seed, config, latest, winner, result, created, frame_revision,
                   CASE WHEN (id, latest, frame_revision) IN (
                       SELECT json_extract(value,'$[0]'), json_extract(value,'$[1]'),
                              json_extract(value,'$[2]') FROM json_each(?)
                   ) THEN NULL ELSE (SELECT CAST(state AS BLOB) FROM frames
                                     WHERE match_id=m.id AND turn=m.latest) END
            FROM matches m ORDER BY id DESC
        """, (known,)):
            key = mid, latest, rev
            cached = self._frames.get(mid)
            if cached is None or cached[0] != key:
                cached = key, project(json.loads(raw) if raw else None)
            frames[mid] = cached
            totals = usage.get(mid) or _totals(include_total)
            details = cached[1] if self.read_only else deepcopy(cached[1])
            config = json.loads(cfg)
            # Keep public rows immutable and reusable across idle spectator polls.
            if self.read_only and config.get("decision_mode") == "program":
                config["models"] = public_models(config)
            rows.append(dict(id=mid, seed=seed, config=config, latest=latest,
                             winner=winner, result=result, created=created, **details, usage=totals))
        # A rolled-back revision can be used again by a future commit.
        if self.read_only or not db.in_transaction:
            self._frames = frames
        return rows


RETRIED = "failed LIKE '%，已重试' OR failed LIKE '%，自动重试'"


def index_usage(db, game):
    """Share one ordered index across history prices, public calls, match totals and model value."""
    columns = schema(game)
    extra = "phase" if columns.json_result else (
        "model != 'local' AND (input_tokens IS NULL OR output_tokens IS NULL)"
    )
    if game == "mafia":
        extra += ", " + RETRIED
    # Store boolean flags, never thoughts, responses, errors or diagnostics.
    # Keep seq second to preserve call order and per-match elapsed sums.
    db.execute(f"""
        CREATE INDEX IF NOT EXISTS calls_match_meter ON calls(
            match_id, seq, turn, seat, model, {columns.stamp}, seconds,
            {columns.prompt}, {columns.completion}, {columns.cache}, reasoning_tokens,
            failed != '', {extra}, {verdict_sql(game)}
        )
    """)
    db.execute("DROP INDEX IF EXISTS calls_match_usage")


def _totals(include_total, n=0, failed=0, inp=0, out=0, reasoning=0, cached=0, missing=0, seconds=0):
    usage = dict(count=n, failed=failed, input=inp, output=out, reasoning=reasoning, cached=cached)
    if include_total:  # Werewolf also exposes the legacy total field.
        usage["total"] = inp + out
        seconds = float(seconds)
    usage.update(tokens=inp + out, missing=missing, seconds=round(seconds, 2))
    return usage


def _usage(db, include_total):
    rows = db.execute("""
        SELECT match_id, COUNT(*), SUM(failed != ''),
               COALESCE(SUM(input_tokens), 0), COALESCE(SUM(output_tokens), 0),
               COALESCE(SUM(reasoning_tokens), 0), COALESCE(SUM(cached_tokens), 0),
               SUM(model != 'local' AND (input_tokens IS NULL OR output_tokens IS NULL)),
               COALESCE(SUM(seconds), 0)
        FROM calls GROUP BY match_id
    """)
    return {mid: _totals(include_total, *counts) for mid, *counts in rows}
