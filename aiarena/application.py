"""Application-owned game instances and public read models shared by all listeners."""

import threading
import time
from contextlib import ExitStack
from functools import lru_cache

import games
from aiarena.models import connections
from aiarena.models.catalog import MODELS
from games import history_store, rooms, router_pricing, usage_audit
from games import live as spectator_live
from games import pages as arena_pages
from games.bubble import runner as bubble_runner
from games.junqi import runner as junqi_runner
from games.lobby import GuestSummaries, PublicArchive
from games.mafia import runner as mafia_runner
from games.model_value import ValueBoard
from games.mystery import runner as mystery_runner
from games.sanguo import runner as sanguo_runner
from games.starorbit import runner as orbit_runner
from games.tank import runner as tank_runner
from games.tetris import runner as tetris_runner
from games.tiandao import runner as tiandao_runner
from games.tycoon import runner as tycoon_runner

FACTORIES = {
    "tetris": tetris_runner.create_manager,
    "tank": tank_runner.create_manager,
    "mafia": mafia_runner.create_manager,
    "mystery": mystery_runner.create_manager,
    "bubble": bubble_runner.create_manager,
    "tycoon": tycoon_runner.create_manager,
    "junqi": junqi_runner.create_manager,
    "tiandao": tiandao_runner.create_manager,
    "sanguo": sanguo_runner.create_manager,
}


def usage_rows(db, params, *, orbit=False, owner=False):
    """Batch history pricing without loading responses, thoughts or game frames."""
    ids = list(dict.fromkeys(int(i) for i in params["id"]))
    if not 1 <= len(ids) <= 40 or any(i < 1 or i >= 2**63 for i in ids):
        raise ValueError("无效对局")
    fields = (
        "input,output,cached,stamp,reasoning_tokens"
        if orbit
        else "input_tokens,output_tokens,cached_tokens,created,reasoning_tokens"
    )
    placeholders = ",".join("?" for _ in ids)
    groups = {mid: [] for mid in ids}
    router_rows = []
    for seq, mid, model, inp, out, cached, stamp, reasoning in db.execute(
        f"SELECT seq,match_id,model,{fields} FROM calls WHERE match_id IN ({placeholders})", ids
    ):
        row = {"model": model, "input": inp, "output": out, "cached": cached, "stamp": stamp}
        if orbit:
            row["reasoning"] = reasoning
        if (model or "").startswith("openrouter|"):
            row.update(seq=seq, reasoning=reasoning)
            router_rows.append(row)
        groups[mid].append(row)
    router_pricing.attach(db, router_rows, owner=owner)
    return {"by_match": groups}


def viewer_status(data, role):
    data["spectator"] = role != "owner"
    data["profiles"] = {} if data["spectator"] else connections.public()
    if data["spectator"]:
        used = {k for m in data["matches"] for k in m["config"]["models"].values()}
        data["models"] = {k: label for k, label in data["models"].items() if k in used}
        data["streams"] = {}
        if data.get("recovery") and "ticket" in data["recovery"]:
            data["recovery"] = {k: v for k, v in data["recovery"].items() if k != "ticket"}
        if data.get("error"):
            data["error"] = "对局已中断，等待站主处理"
    return data


def public_calls(db, game, mid, after):
    """Read metering only. Never load or render private dialogue for spectators."""
    if game == "starorbit":
        fields = "seq,match_id,turn,seat,phase,model,input,output,seconds,stamp,cached,reasoning_tokens"
        order = "DESC"
    else:
        fields = (
            "seq,turn,seat,model,seconds,created,input_tokens,output_tokens,reasoning_tokens,cached_tokens"
        )
        order = "ASC"
    bound = ""
    if game == "mafia":
        # Same visibility boundary and retry marker as MafiaManager.calls.
        bound = " AND turn <= (SELECT latest FROM matches WHERE id=?1)"
        fields += ",failed LIKE '%，已重试' OR failed LIKE '%，自动重试' AS retried"
    cursor = db.execute(
        f"SELECT {fields}, coalesce(failed, '') != '' AS failed FROM calls "
        f"WHERE match_id=?1 AND seq>?2{bound} ORDER BY seq {order}",
        (mid, after),
    )
    keys = [column[0] for column in cursor.description]
    rows = [dict(zip(keys, row)) for row in cursor]
    if game == "mafia":
        for row in rows:
            row["retried"] = bool(row["retried"])
    return rows


def viewer_calls(rows, role):
    if role != "owner":
        public_fields = {
            "seq",
            "match_id",
            "turn",
            "seat",
            "phase",
            "model",
            "seconds",
            "stamp",
            "input",
            "output",
            "cached",
            "created",
            "input_tokens",
            "output_tokens",
            "reasoning_tokens",
            "cached_tokens",
            "billing",
            "retried",
        }
        rows = [
            {k: v for k, v in row.items() if k in public_fields}
            | {"failed": "推理失败" if row.get("failed") else ""}
            for row in rows
        ]
    return {"rows": rows}


class Application:
    def __init__(self):
        with ExitStack() as resources:
            self._initialize(resources)
            self._resources = resources.pop_all()

    def _initialize(self, resources):
        # Release already-open stores even if a later game fails to initialize.
        self.orbit = orbit_runner.create_manager()
        resources.callback(self.orbit.close)
        self.arenas = {}
        for name, create in FACTORIES.items():
            manager = create()
            resources.callback(manager.close)
            self.arenas[name] = manager
        self.controls = {f"/api/games/{name}/control": game for name, game in self.arenas.items()}
        self.sources = {"starorbit": self.orbit, **self.arenas}
        self.public_archives = {}
        for game, source in self.sources.items():
            history_store.track_finishes(game, source.db)
            reader = PublicArchive(game, source.db, source.lock)
            if reader.db is not source.db:
                resources.callback(reader.db.close)
            self.public_archives[game] = reader
        self.private_rooms = rooms.Rooms(rooms.path(), self.meter_room)
        resources.callback(self.private_rooms.close)
        self.guest_summaries = GuestSummaries(self.public_archives)
        resources.callback(self.guest_summaries.worker.shutdown)
        self.value_board = ValueBoard(self.public_archives)
        self._leaders = None
        self._warmup = None
        self.spectator_feed = lru_cache(maxsize=24)(self._make_feed)
        resources.callback(self.spectator_feed.cache_clear)

    def start(self):
        for game in self.sources.values():
            game.start()
        if self._warmup is None:
            self._warmup = threading.Thread(target=self.warm_lobby, name="warm-lobby", daemon=True)
            self._warmup.start()
            self._resources.callback(self._warmup.join)

    def close(self):
        self._resources.close()

    def meter_room(self, game, model, record):
        usage = record.get("usage") or {}
        counts = {
            key + "_tokens": usage.get(key, record.get(key + "_tokens"))
            for key in ("input", "output", "cached", "reasoning")
        }
        usage_audit.record_extra(
            self.orbit.db,
            self.orbit.lock,
            game,
            model,
            counts,
            record["seconds"],
            bool(record["failed"]),
            billing=usage.get("billing", record.get("billing")),
        )

    def guest_status(self, game, can_login):
        """The stream and initial GET use the same projection without a user or room."""
        reader = self.public_archives[game]
        raw = self.orbit.status_payload(reader) if game == "starorbit" else reader.status(self.arenas[game])
        data = viewer_status(raw, "spectator")
        data["cloudReplay"] = False
        if game in ("junqi", "mafia"):
            data["matches"] = sorted(data["matches"], key=lambda m: m["created"], reverse=True)
        if game in rooms.GAMES:
            data.update(canCreateRooms=False, joinedRoom=None)
            if game == "junqi":
                data["can_login"] = can_login
        if data["running"] or data["busy"]:
            data["liveFeed"] = game
        return data

    def _make_feed(self, game, can_login):
        interval = {"bubble": 0.15, "tiandao": 0.18, "tetris": 0.45, "tank": 0.3}.get(game, 0.2)
        return spectator_live.Feed(lambda: self.guest_status(game, can_login), interval)

    def anonymous_status(self, game, can_login):
        # Keep the public projection separate from owner, member and room status.
        current = self.sources[game].status
        active = bool(current["running"] or current["busy"])
        return self.spectator_feed(game, can_login).current(active=active)[0]

    def call_data(self, game, params, role):
        orbit = game == "starorbit"
        reader = self.public_archives[game]
        if params.get("usage") == ["1"]:
            with reader.snapshot():
                return usage_rows(reader.db, params, orbit=orbit, owner=role == "owner")
        mid = int(params["id"][0])
        after = int(params.get("after", ["0"])[0])
        if role == "owner":
            source = self.sources[game]
            with source.lock:
                rows = source.calls(mid, after)
                router_pricing.attach(source.db, rows, owner=True)
        else:
            with reader.snapshot():
                rows = public_calls(reader.db, game, mid, after)
                router_pricing.attach(reader.db, rows, owner=False)
        return viewer_calls(rows, role)

    def lobby_summary(self, *, overview=False, guest=False):
        """Public data only. Never put room history, identity or provider settings in this cache."""
        archives, tokens, live = {}, {}, {}
        waiting = 0
        start = time.monotonic()
        snapshots = self.guest_summaries.read() if guest else None
        for game, source in self.sources.items():
            if snapshots is None:
                (archives[game], tokens[game], latest), waited = self.public_archives[game].summary()
                waiting += waited
            else:
                archives[game], tokens[game], latest = snapshots[game]
            # These flags change even when SQLite has no new commits. Never reuse
            # an idle flag from a previous request while a game is in progress.
            data = source.status
            live[game] = {
                "running": data["running"],
                "busy": data["busy"],
                "matches": len(archives[game]),
                "latest": latest,
            }
        if overview:
            return live
        loaded = time.monotonic()
        # LobbyStats replaces the entire per-game snapshot after a DB change.
        # Retain references rather than numeric ids, which Python could reuse.
        snapshots = tuple(archives.values())
        cached = self._leaders
        if (
            cached
            and cached[1] == MODELS
            and all(a is b for a, b in zip(cached[0], snapshots, strict=True))
        ):
            board = cached[2]
        else:
            board = games.global_leaderboard(
                archives["starorbit"],
                archives["tetris"],
                archives["tank"],
                MODELS,
                mafia_matches=archives["mafia"],
                bubble_matches=archives["bubble"],
                tycoon_matches=archives["tycoon"],
                junqi_matches=archives["junqi"],
                tiandao_matches=archives["tiandao"],
                sanguo_matches=archives["sanguo"],
                mystery_matches=archives["mystery"],
                tokens_by_game=tokens,
            )
            self._leaders = (snapshots, MODELS.copy(), board)
        timings = {"locks": waiting, "db": loaded - start - waiting, "board": time.monotonic() - loaded}
        return archives, live, board, timings

    def active_cast(self, game):
        """Best-effort hint for a public game. Never wait for the engine or query rooms."""
        manager = self.arenas[game]
        if not manager.lock.acquire(blocking=False):
            return ()
        try:
            mid = manager.active_id()
            if mid:
                return tuple(manager.match_info(mid)["config"]["models"].values())
        except (KeyError, ValueError):
            pass
        finally:
            manager.lock.release()
        return ()

    def page_matches(self, game, **filters):
        return self.public_archives[game].matches(**filters)

    def warm_lobby(self):
        # The first visitor need not wait for cold SQLite pages on external disks.
        try:
            self.lobby_summary()
            for game in arena_pages.PUBLIC_GAMES:
                self.page_matches(game, limit=5)
                self.public_archives[game].history(self.sources[game].status)
        except Exception as exc:
            print(f"Lobby warmup skipped ({type(exc).__name__})", flush=True)
