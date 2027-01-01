"""Public match headers and standings, independent of the simulation writers."""

import json
import sqlite3
import threading
import time
from concurrent.futures import ThreadPoolExecutor, wait
from contextlib import contextmanager
from copy import copy
from pathlib import Path
from typing import NamedTuple

from aiarena.lobby.leaderboard import sqlite_token_totals, tank_cup_scores
from aiarena.matches import history, history_store
from aiarena.matches.match_listing import MatchListing
from aiarena.matches.replay_cache import revision
from aiarena.registry import schema


class GameSummary(NamedTuple):
    matches: list
    tokens: dict
    latest: int
    cup_scores: tuple = ()


class PublicArchive:
    """One read-only WAL connection per game, shared by both HTTP listeners."""

    # Combine a burst of requests. A slow refresh must not queue all readers.
    CHECK_INTERVAL = 0.15
    MAX_BUSY_AGE = 15

    def __init__(self, game, writer, guard):
        # Capture the path during startup, before any simulation threads start.
        path = writer.execute("PRAGMA database_list").fetchone()[2]
        if path:
            self.db = sqlite3.connect(Path(path).as_uri() + "?mode=ro", uri=True,
                                      timeout=0.1, check_same_thread=False)
            # Last frames can exceed 1 MiB. Map clean pages on demand rather
            # than churn the small per-game page cache on each committed call.
            self.db.execute("PRAGMA mmap_size=33554432")
            self.db.execute("PRAGMA cache_size=-256")
            self.lock = threading.RLock()
        else:
            # An isolated :memory: test database cannot be reopened by path.
            self.db, self.lock = writer, guard
        self.listing = MatchListing(read_only=bool(path))
        self.game = game
        self.entries = {}
        self._history_index = None

    @contextmanager
    def snapshot(self):
        # Keep the selected ID, match list and opening frame on one WAL snapshot.
        # A memory-only database belongs to the caller; never commit its transaction.
        with self.lock:
            if not self.listing.read_only:
                yield
                return
            with self.db:
                self.db.execute("BEGIN")
                yield

    def status(self, manager):
        if schema(self.game).json_result:
            return manager.status_payload(self)
        if self.db is manager.db:
            return manager.status_payload()
        with self.snapshot():
            # Reuse each game's read-only status projection (including subclasses'
            # opening-frame lookups). Never run a manager constructor or scheduler.
            view = copy(manager)
            view.db, view.lock, view._match_listing = self.db, self.lock, self.listing
            view.status = manager.status.copy()
            return view.status_payload()

    def history_revision(self):
        with self.lock:
            return None if self.db.in_transaction else revision(self.db)

    def _read(self, key, load, *, fresh=False):
        now = time.monotonic()
        last = self.entries.get(key)
        if not fresh and last and now - last[0] < self.CHECK_INTERVAL:
            return last[2], 0.0
        if not self.lock.acquire(blocking=fresh):
            if last and now - last[0] < self.MAX_BUSY_AGE:
                return last[2], 0.0
            self.lock.acquire()
        try:
            wait = time.monotonic() - now
            last = self.entries.get(key)
            if not fresh and last and time.monotonic() - last[0] < self.CHECK_INTERVAL:
                return last[2], wait
            if self.db.in_transaction:
                return load(), wait
            version = revision(self.db)
            value = last[2] if last and last[1] == version else load()
            self.entries[key] = time.monotonic(), version, value
            return value, wait
        except sqlite3.OperationalError as exc:
            if (not fresh and exc.sqlite_errorcode in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED)
                    and last and time.monotonic() - last[0] < self.MAX_BUSY_AGE):
                return last[2], wait
            raise
        finally:
            self.lock.release()

    def _summary(self):
        # _read already checks the committed revision under the archive lock.
        # Project only public standings fields, never frames or transcripts.
        game = schema(self.game)
        winner = "NULL" if game.json_result else "winner"
        extra = ("json_extract(config, '$.rounds'), json_extract(config, '$.cup_name'), "
                 "json_extract(config, '$.archive_only')" if self.game == "moto" else "NULL, NULL, NULL")
        rows = self.db.execute(
            f"SELECT id, created, latest, result, {winner}, json_extract(config, '$.models'), "
            "json_extract(config, '$.demo'), json_extract(config, '$.decision_mode'), "
            f"{extra} FROM matches ORDER BY id DESC"
        )
        matches = [
            dict(id=mid, created=created, latest=latest, result=json.loads(result) if game.json_result else result,
                 winner=won, config=dict(models=json.loads(models) if models else {}, demo=demo,
                                         **(dict(rounds=rounds, cup_name=name, archive_only=archive) if rounds else {}),
                                         **({"decision_mode": decision} if decision else {})))
            for mid, created, latest, result, won, models, demo, decision, rounds, name, archive in rows
        ]
        # Cup duels have a separate replay namespace. Keep them out of recent matches.
        cups = tank_cup_scores(self.db) if self.game == "tank" else ()
        totals = sqlite_token_totals(self.db, game.prompt, game.completion, game=self.game, cup_scores=cups)
        row = self.db.execute(game.active).fetchone()
        mid = int(row[0]) if row else None
        latest = next((m["latest"] for m in matches if m["id"] == mid), 0)
        return GameSummary(matches, totals, latest, cups)

    def summary(self):
        return self._read("summary", self._summary)

    def _headers(self, *, fresh=False):
        return self._read("history", lambda: history_store.headers(self.game, self.db), fresh=fresh)[0]

    def history(self, flags):
        # A new native response must not pair old headers with a newer DB revision.
        return history_store.current(self._headers(fresh=True), flags)

    def cups(self):
        return self._read("cups", lambda: history_store.cup_headers(self.db))[0]

    def history_index(self, flags):
        headers = self._headers()
        cups = self.cups() if self.game == "tank" else ()
        # A commit replaces the headers. Pause/resume can also change visibility
        # without touching SQLite. Publish the key and its view together.
        flags = flags.copy()
        active = bool(flags["running"] or flags["busy"])
        cached = self._history_index
        if cached is not None and cached[0] is headers and cached[1] is cups and cached[2] == active:
            return cached[3]
        rows = history_store.current(headers, flags)
        rows.extend(cups)
        index = history.Index(rows)
        self._history_index = headers, cups, active, index
        return index

    def matches(self, *, mid=None, limit=12):
        if mid is not None:
            # A direct replay link must see deletions and unpublishing immediately.
            with self.lock:
                return history_store.public_matches(self.game, self.db, mid=mid)
        rows, _ = self._read(limit, lambda: history_store.public_matches(self.game, self.db, limit=limit))
        return rows


class GuestSummaries:
    """One revalidation at a time for the entire guest lobby, only on demand."""

    WAIT = .004
    MAX_AGE = 2

    def __init__(self, archives):
        self.archives = archives
        self.lock = threading.Lock()
        self.worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="lobby")
        self.pending = None

    def _refresh(self):
        return {key: archive.summary()[0] for key, archive in self.archives.items()}

    def read(self):
        # Reuse only committed public headers. Running flags, accounts and room
        # history are always assembled by the request handler after this call.
        now = time.monotonic()
        entries = {key: archive.entries.get("summary") for key, archive in self.archives.items()}
        if any(not entry or now - entry[0] >= self.MAX_AGE for entry in entries.values()):
            return None  # Cold/expired: use the normal per-game reads.
        if any(now - entry[0] >= PublicArchive.CHECK_INTERVAL for entry in entries.values()):
            with self.lock:
                if self.pending is None or self.pending.done():
                    self.pending = self.worker.submit(self._refresh)
                pending = self.pending
            if wait([pending], timeout=self.WAIT).done:
                return pending.result()
        return {key: entry[2] for key, entry in entries.items()}
