"""Shared lobby snapshots, navigation and player-specific summaries."""

import gzip
import re
import time
from functools import cached_property
from urllib.parse import parse_qs

from aiarena.billing import budget
from aiarena.lobby import pages as arena_pages
from aiarena.matches import history, history_store
from aiarena.media import gallery
from aiarena.models import connections, model_names
from aiarena.models.catalog import MODELS
from aiarena.registry import CATALOG, PLAYER_CATALOG, PLAYER_GAMES, REGISTRY, ROOM_GAMES, SYNC_GAMES
from aiarena.rooms import service as rooms

from .response import encode_json

RANKED = [{"id": game.key, "title": game.card["title"]} for game in REGISTRY.values() if game.key in PLAYER_GAMES]


def game_catalog(cards):
    """Derive capabilities from the same policies that serve rooms and replays."""
    result = []
    for card in cards:
        key = card["id"]
        room = rooms.GAMES.get(key)
        result.append(dict(
            card, player=key in PLAYER_GAMES, sync=key in SYNC_GAMES,
            roomHistory=REGISTRY[key].room_history,
            sizes=list(room.sizes) if room and card["status"] == "live" else [],
        ))
    return result


def player_games(data):
    return {key: value for key, value in data.items() if key in PLAYER_GAMES}


def public_board(board):
    rows = []
    for index, row in enumerate(board):
        key = row["model_key"]
        name = model_names.model_id(key)
        # Keep distinct rankings for routes serving the same model.
        rows.append(dict(row, label=name, model_key=f"cast-{index}|{name}") if key != "local" else dict(row))
    return rows


class GuestLobby:
    """One public snapshot. No room history or account data is added here."""

    def __init__(self, archives, board, shared):
        self.source_board = board
        self.board = public_board(board)
        self.shared = shared
        self.recent = history_store.recent_matches(player_games(archives))

    @cached_property
    def home(self):
        return arena_pages.guest_home(self.shared, self.recent, self.board)

    @cached_property
    def api(self):
        data = dict(
            self.shared,
            catalog=game_catalog(PLAYER_CATALOG),
            ranked=RANKED,
            leaderboard=self.board,
            recent=self.recent,
            joinedRooms={},
            canCreateRooms=False,
            account=None,
            models={},
            profiles={},
            spectator=True,
        )
        return encode_json(data).encode()


def recent_cups(request, limit=12):
    # Native clients consume recent as ordinary replays only.
    tank = request.app.public_archives.get("tank")
    return tank.cups()[:limit] if tank else []


def lobby_shared(request, role, live):
    if role != "owner":
        live = player_games(live)
    elif "strike" in REGISTRY:
        live = dict(live, strike={"coach": True})
    return dict(
        films=gallery.lobby_films(),
        cups=recent_cups(request) if "tank" in live else [],
        can_login=request.server.access.audience(request) == "login",
        roomGames=list(rooms.GAMES if role == "owner" else player_games(rooms.GAMES)),
        mailReady=bool(request.server.players.mail.config),
        live=live,
    )


def guest_lobby(request, archives, board, shared):
    # Recheck the live state and film catalog even when the board hasn't changed.
    cached = request.server.guest_summary
    if not cached or cached.source_board is not board or cached.shared != shared:
        cached = GuestLobby(archives, board, shared)
        request.server.guest_summary = cached
    return cached


def guest_navigation(request, role, route):
    # No account fields in HTML, including during setup. A session always
    # uses the authenticated API, which validates expiry and suspension.
    access = request.server.access
    if role == "owner" or access.session_id(request)[1]:
        return None
    guest = dict(
        can_login=access.audience(request) == "login", mailReady=bool(request.server.players.mail.config)
    )
    if route == "/rooms" and access.cookie + "_room_" not in request.headers.get("Cookie", ""):
        guest["games"] = rooms.game_options(PLAYER_GAMES)
    return guest


def _gzip_json(data):
    return gzip.compress(encode_json(data).encode(), compresslevel=3, mtime=0)


def get(request, role, name, url):
    if name == "api/hub/performance":
        if role != "owner":
            return request.send({}, 403, cache="no-store")
        from aiarena.performance import SPANS
        from games.junqi import general

        span = parse_qs(url.query).get("span", ["300"])[0]
        if span not in {str(s) for s in SPANS}:
            return request.send({}, 400, cache="no-store")
        data = request.app.performance.snapshot(int(span))
        if not data:
            return request.send({}, 503, cache="no-store")
        data["stale"] = time.time() - data["at"] > 20
        data["policy"] = general.performance()
        return request.send(data, cache="no-store", compress=True)
    if name == "api/hub/history":
        params = parse_qs(url.query, keep_blank_values=True)
        game = params.get("game", [None])[0]
        available = arena_pages.PUBLIC_GAMES if role == "owner" else PLAYER_GAMES
        if game and game not in available:
            return request.send({}, 404)
        games = [game] if game else available
        if "match" in params:
            if len(params["match"]) > history.PAGE_SIZE or params.get("details") != ["1"]:
                return request.send({}, 400)
            selected = {}
            for key in params["match"]:
                match = re.fullmatch(r"([a-z0-9]+)-([1-9][0-9]{0,17})", key)
                if not match or match[1] not in games:
                    return request.send({}, 400)
                selected.setdefault(match[1], set()).add(int(match[2]))
            return request.send(history_store.public_results(request.app, selected), compress=True)
        details = params.get("details") == ["1"]
        if request.accepts_gzip():
            body = request.app.history_responses.compressed(request.app, games, details, _gzip_json)
            return request.send(body, gzipped=True, cache="no-store")
        return request.send(history_store.public_index(request.app, games, details=details),
                            compress=True, cache="no-store")
    if name == "api/hub/model-value":
        if role == "owner":
            return request.send(request.app.value_board.read(), compress=True, cache="private, no-store")
        return request.send(request.app.value_board.public(), compress=True, edge_ttl=30)
    if name == "api/hub/leaderboard":
        _, _, board, timings = request.app.lobby_summary()
        return request.send({"leaderboard": board if role == "owner" else public_board(board), "ranked": RANKED}, timing=timings, compress=True)
    if name == "api/hub/overview":
        if role != "owner":
            return request.send({}, 403)
        private = request.app.private_rooms
        with private.lock:
            daily = budget.activity(private.db, int(time.time()))
        return request.send(
            dict(
                daily=daily,
                live=request.app.lobby_summary(overview=True),
                spectator=False,
                modelCount=sum("|" in key and not model_names.stand_in(key) for key in MODELS.copy()),
                mailReady=bool(request.server.players.mail.config),
            ),
            compress=True,
        )
    if name in ("api/hub/summary", "api/hub/navigation"):
        return summary(request, role, name)
    return request.send({}, 404)


def viewer(request, anonymous):
    """Resolve the private membership and its public-facing account together."""
    if anonymous:
        return None, None
    access = request.server.access
    account = access.profile(request)
    member = None if account else request.server.players.profile(access, request)
    if member:
        account = {k: v for k, v in member.items() if k != "id"} | {"member": True}
    elif account and not account["setup"]:
        account.update(request.server.players.owner_profile(include_backup=True) or {})
    return account, member


def navigation(request, role, account):
    # No game locks, archives, leaderboards, film catalog or room history.
    catalog = CATALOG if role == "owner" else PLAYER_CATALOG
    return dict(
        account=account,
        spectator=role != "owner",
        can_login=request.server.access.audience(request) == "login",
        canCreateRooms=role == "owner" or bool(account and account.get("member")),
        roomGames=list(rooms.GAMES if role == "owner" else player_games(rooms.GAMES)),
        mailReady=bool(request.server.players.mail.config),
        catalog=[
            {k: g[k] for k in ("id", "title", "route", "status") if k in g}
            for g in catalog
            if g["id"] in request.app.sources
        ],
        models=MODELS.copy() if role == "owner" else {},
        profiles=connections.public() if role == "owner" else {},
    )


def summary(request, role, name):
    anonymous = request.anonymous(role)
    account, member = viewer(request, anonymous)
    if name == "api/hub/navigation":
        return request.send(navigation(request, role, account), compress=True)
    can_host = role == "owner" or bool(member)
    catalog = CATALOG if role == "owner" else PLAYER_CATALOG
    archives, live, board, timings = request.app.lobby_summary(guest=anonymous)
    started = time.monotonic()
    shared = lobby_shared(request, role, live)
    if anonymous:
        cached = guest_lobby(request, archives, board, shared)
        return request.send(
            cached.api,
            compress=True,
            snapshot=True,
            timing=timings | {"viewer": time.monotonic() - started},
        )
    # Personal games are visible here, never in the public leaderboard.
    actor = "owner" if role == "owner" else member["id"] if member else None
    archives = archives.copy() if role == "owner" else player_games(archives)
    for game in ROOM_GAMES:
        if game not in archives:
            continue
        if not REGISTRY[game].room_history:
            continue
        archives[game] = archives[game] + request.app.private_rooms.room_history(game, request, actor)
    return request.send(
        {
            "catalog": game_catalog(catalog),
            "ranked": RANKED,
            "recent": history_store.recent_matches(archives),
            **shared,
            "joinedRooms": {} if can_host else player_games(request.app.private_rooms.joined_rooms(request)),
            "canCreateRooms": can_host,
            "account": account,
            "models": MODELS.copy() if role == "owner" else {},
            "profiles": connections.public() if role == "owner" else {},
            "spectator": role != "owner",
            "leaderboard": board if role == "owner" else public_board(board),
        },
        timing=timings | {"viewer": time.monotonic() - started},
        compress=True,
    )
