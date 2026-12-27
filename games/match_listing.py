"""Reuse only the committed match list, never the live or viewer-specific status."""

from copy import deepcopy

from games.replay_cache import revision


class MatchListing:
    def __init__(self):
        self._snapshot = None

    def read(self, db, listing):
        """Called under the same game lock as listing and SQLite writes."""
        if db.in_transaction:
            return listing()
        version = (db, revision(db))
        if not self._snapshot or self._snapshot[0] != version:
            rows = listing()
            self._snapshot = (version, rows)
        # A caller may annotate summaries or append room matches for one viewer.
        return deepcopy(self._snapshot[1])
