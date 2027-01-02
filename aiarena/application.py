"""Application-owned game instances and public read models shared by all listeners."""

import json
import threading
import time
from contextlib import ExitStack
from functools import lru_cache

from aiarena.contracts import GameRuntime
from aiarena.lobby import pages as arena_pages
from aiarena.lobby.leaderboard import leaderboard
from aiarena.lobby.summaries import GuestSummaries, PublicArchive
from aiarena.matches import history_store
from aiarena.matches.match_listing import RETRIED
from aiarena.matches import live as spectator_live
from aiarena.matches.replay_cache import ReplayCache
from aiarena.models import connections, router_pricing, usage_audit
from aiarena.models.catalog import MODELS
from aiarena.models.model_names import family, program_cast, public_model, public_models, public_record
from aiarena.models.model_value import ValueBoard
from aiarena.models.usage import UsageStore
from aiarena.registry import PLAYER_GAMES, PUBLIC_GAMES, REGISTRY, schema
from aiarena.rooms import service as rooms


# Only the outcome crosses the public boundary. Never return the error text.
_DEGRADED = "CASE WHEN failed != '' THEN failed LIKE '% · 本地接管' ELSE 0 END"


def usage_rows(db, params, *, orbit=False, owner=False, game=None):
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
    bound = ""
    if game == "mafia" and not owner:
        # No new model/status choices for a turn still hidden in public_calls.
        bound = " AND turn <= (SELECT latest FROM matches WHERE id=calls.match_id)"
    groups = {mid: [] for mid in ids}
    router_rows = []
    for seq, mid, model, inp, out, cached, stamp, reasoning, seconds, failed, degraded in db.execute(
        f"SELECT seq,match_id,model,{fields},seconds,failed != '',{_DEGRADED} "
        f"FROM calls WHERE match_id IN ({placeholders}){bound} ORDER BY match_id,seq", ids
    ):
        row = {"model": model, "input": inp, "output": out, "cached": cached, "stamp": stamp}
        row.update(seconds=seconds, failed=bool(failed))
        if degraded:
            row["degraded"] = True
        if orbit or reasoning is not None:
            row["reasoning"] = reasoning
        if (model or "").startswith("openrouter|"):
            row.update(seq=seq, reasoning=reasoning)
            router_rows.append(row)
        groups[mid].append(row)
    router_pricing.attach(db, router_rows, owner=owner)
    return {"by_match": groups}


def viewer_status(data, role):
    public_error = data.pop("public_error", "")
    data["spectator"] = role != "owner"
    data["profiles"] = {} if data["spectator"] else connections.public()
    if data["spectator"]:
        # In-memory archives use the writer's listing. Never edit shared rows.
        labels = {}
        matches = []
        for match in data["matches"]:
            config = match["config"]
            models = public_models(config)
            for key in models.values():
                if key != "local":
                    labels[key] = family(key) if config.get("decision_mode") == "program" else key
            matches.append(public_record(dict(match, config=dict(config, models=models))))
        data["matches"] = matches
        if "local" in data["models"]:
            labels["local"] = data["models"]["local"]
        data["models"] = labels
        data["streams"] = {}
        if data.get("recovery") and "ticket" in data["recovery"]:
            data["recovery"] = {k: v for k, v in data["recovery"].items() if k != "ticket"}
        if data.get("error"):
            data["error"] = public_error or "对局已中断，等待站主处理"
    return data


def public_program_calls(db, groups):
    """Mask identifiers after computing usage. Never include old or swapped routes."""
    if not groups:
        return
    marks = ",".join("?" for _ in groups)
    for mid, raw in db.execute(
        f"SELECT id,config FROM matches WHERE id IN ({marks}) "
        "AND json_extract(config, '$.decision_mode')='program'", tuple(groups)
    ):
        _, aliases = program_cast(json.loads(raw)["models"])
        for row in groups[mid]:
            if row["model"] != "local":
                row["model"] = aliases.get(row["model"], "玩家")


def public_calls(db, game, mid, after):
    """Read metering only. Never load or render private dialogue for spectators."""
    if game == "tank" and mid < 1:
        # Tournament generation receipts use the private negative ID namespace.
        return []
    if schema(game).json_result:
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
        fields += f",{RETRIED} AS retried"
    cursor = db.execute(
        f"SELECT {fields}, coalesce(failed != '', 0) AS failed, {_DEGRADED} AS degraded FROM calls "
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
            "retried",
            "degraded",
        }
        rows = [
            {k: v for k, v in row.items() if k in public_fields}
            | {"model": public_model(row["model"]), "failed": "推理失败" if row.get("failed") else ""}
            for row in rows
        ]
    return {"rows": rows}


class Application:
    def __init__(self, *, defer_games=False):
        self.starting = defer_games
        self.replays = ReplayCache()
        self._resources = ExitStack()
        if not defer_games:
            self._open_games()

    def _open_games(self):
        with ExitStack() as resources:
            self._initialize(resources)
            self._resources = resources.pop_all()

    def _initialize(self, resources):
        # Release already-open stores even if a later game fails to initialize.
        self.sources: dict[str, GameRuntime] = {}
        for name in PUBLIC_GAMES:
            manager = REGISTRY[name].create()
            resources.callback(manager.close)
            self.sources[name] = manager
        self.controls = {f"/api/games/{name}/control": game for name, game in self.sources.items()}
        self.model_lock = threading.Lock()
        self.public_archives = {}
        for game, source in self.sources.items():
            history_store.track_finishes(game, source.db)
            reader = PublicArchive(game, source.db, source.lock)
            if reader.db is not source.db:
                resources.callback(reader.db.close)
            self.public_archives[game] = reader
        # Read committed usage from the WAL readers without holding simulation locks.
        self.usage = UsageStore(self.public_archives)
        resources.callback(self.usage.close)
        self.private_rooms = rooms.Rooms(rooms.path(), self.meter_room)
        resources.callback(self.private_rooms.close)
        # Both the edge and all local addresses read the same public archives.
        self.history_responses = history_store.PublicIndex()
        self.guest_summaries = GuestSummaries(self.public_archives)
        resources.callback(self.guest_summaries.worker.shutdown)
        self.value_board = ValueBoard(self.public_archives, self.private_rooms, games=PLAYER_GAMES)
        self._leaders = None
        self._warmup = None
        self.spectator_feed = lru_cache(maxsize=24)(self._make_feed)
        resources.callback(self.spectator_feed.cache_clear)

    def start(self):
        # HTTP workers only serve the lobby shell until this entire set is
        # ready. A failed constructor unwinds the stack and fails the launch.
        if self.starting:
            self._open_games()
        for game in self.sources.values():
            game.start()
        self.starting = False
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
            self.usage.db,
            self.usage.lock,
            game,
            model,
            counts,
            record["seconds"],
            bool(record["failed"]),
            billing=usage.get("billing", record.get("billing")),
            match_key=usage_audit.room_match.get(),
        )

    def guest_status(self, game, can_login):
        """The stream and initial GET use the same projection without a user or room."""
        reader = self.public_archives[game]
        raw = reader.status(self.sources[game])
        data = viewer_status(raw, "spectator")
        data["cloudReplay"] = False
        if REGISTRY[game].room_history:
            data["matches"] = sorted(data["matches"], key=lambda m: m["created"], reverse=True)
        if game in rooms.GAMES:
            data.update(canCreateRooms=False, joinedRoom=None)
            if game == "junqi":
                data["can_login"] = can_login
        if data["running"] or data["busy"]:
            data["liveFeed"] = game
        return data

    def _make_feed(self, game, can_login):
        interval = {"bubble": 0.15, "tetris": 0.45, "tank": 0.3}.get(game, 0.2)
        return spectator_live.Feed(
            lambda: self.guest_status(game, can_login), interval,
            immutable_matches=self.public_archives[game].listing.read_only,
        )

    def anonymous_status(self, game, can_login):
        # Keep the public projection separate from owner, member and room status.
        current = self.sources[game].status
        active = bool(current["running"] or current["busy"])
        return self.spectator_feed(game, can_login).current(active=active)[0]

    def call_data(self, game, params, role):
        orbit = schema(game).json_result
        reader = self.public_archives[game]
        if params.get("usage") == ["1"]:
            with reader.snapshot():
                result = usage_rows(reader.db, params, orbit=orbit, owner=role == "owner", game=game)
                if game in ("tank", "moto", "hideseek", "island") and role != "owner":
                    public_program_calls(reader.db, result["by_match"])
                if role != "owner":
                    for rows in result["by_match"].values():
                        for row in rows:
                            row["model"] = public_model(row["model"])
                            row.pop("billing", None)
                return result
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
                if game in ("tank", "moto", "hideseek", "island") and rows:
                    public_program_calls(reader.db, {mid: rows})
        return viewer_calls(rows, role)

    def lobby_summary(self, *, overview=False, guest=False):
        """Public data only. Never put room history, identity or provider settings in this cache."""
        archives, tokens, live = {}, {}, {}
        cup_scores = ()
        waiting = 0
        start = time.monotonic()
        snapshots = self.guest_summaries.read() if guest else None
        for game, source in self.sources.items():
            if snapshots is None:
                summary, waited = self.public_archives[game].summary()
                waiting += waited
            else:
                summary = snapshots[game]
            archives[game], tokens[game] = summary.matches, summary.tokens
            if game == "tank":
                cup_scores = summary.cup_scores
            # These flags change even when SQLite has no new commits. Never reuse
            # an idle flag from a previous request while a game is in progress.
            data = source.status
            live[game] = {
                "running": data["running"],
                "busy": data["busy"],
                "matches": len(archives[game]),
                "latest": summary.latest,
            }
        if overview:
            return live
        loaded = time.monotonic()
        # PublicArchive replaces the entire per-game snapshot after a DB change.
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
            # Owner previews stay in history but never contribute to the shared standings.
            ranked = {game: matches for game, matches in archives.items() if game in PLAYER_GAMES}
            board = leaderboard(ranked, MODELS, tokens, cup_scores=cup_scores)
            self._leaders = (snapshots, MODELS.copy(), board)
        timings = {"locks": waiting, "db": loaded - start - waiting, "board": time.monotonic() - loaded}
        return archives, live, board, timings

    def active_cast(self, game):
        """Best-effort hint for a public game. Never wait for the engine or query rooms."""
        manager = self.sources[game]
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
                self.public_archives[game].history_index(self.sources[game].status)
            self.value_board.read()
            # Populate the shared public match listings after the lightweight
            # lobby. First visits to a game and the native history reuse them.
            for game, archive in self.public_archives.items():
                archive.status(self.sources[game])
        except Exception as exc:
            print(f"Lobby warmup skipped ({type(exc).__name__})", flush=True)
