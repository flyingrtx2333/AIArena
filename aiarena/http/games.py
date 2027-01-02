"""Live spectator streams, match status, replay and game operations."""

from urllib.parse import parse_qs

from aiarena.application import public_program_calls, viewer_status
from aiarena.matches import live as spectator_live
from aiarena.models.model_names import public_record
from aiarena.models import connections, program_traces, usage_audit
from aiarena.registry import PRACTICE_POST, REGISTRY
from aiarena.rooms import service as rooms

from . import rooms as rooms_api
from .response import encode_json

LEGACY = {
    f"api/{op}": f"api/games/starorbit/{op}"
    for op in ("status", "frame", "calls", "timeline", "counterplay", "control")
}


def live(request, role, url):
    access = request.server.access
    params = parse_qs(url.query)
    game = params.get("game", [""])[0]
    if game not in request.app.sources:
        return request.send({}, 404)
    if not request.anonymous(role) or (request.headers.get("Origin") and not access.same_origin(request)):
        return request.send({}, 403)
    if "text/event-stream" not in request.headers.get("Accept", ""):
        return request.send({}, 406)
    feed = request.app.spectator_feed(game, game == "junqi" and access.audience(request) == "login")
    return spectator_live.stream(request, feed, delta=params.get("delta") == ["1"])


def replay_part(request, source, mid, turn, *, timeline=False, rail=False, count=None, public=False):
    def build(turn=turn):
        if timeline:
            data = source.timeline(mid, turn)
        else:
            data = source.frame(mid, turn)
        if rail:
            # Public portraits need the actual speakers, timing and failure flags.
            # No prompts, raw responses, thoughts or account-specific prices.
            rows = source.db.execute(
                "SELECT turn,seat,model,seconds,reasoning_tokens,failed != '' FROM calls "
                "WHERE match_id=? AND turn=? ORDER BY seq",
                (mid, turn),
            )
            data["activity"] = [
                dict(
                    turn=t,
                    seat=s,
                    model=m,
                    seconds=seconds,
                    reasoning_tokens=reasoning,
                    failed="推理失败" if failed else "",
                )
                for t, s, m, seconds, reasoning, failed in rows
            ]
            if rail == "portraits":
                public_program_calls(source.db, {mid: data["activity"]})
        if public:
            data = public_record(data)
        return encode_json(data).encode()

    # Do not share cached owner reports with public replays or frame ranges.
    rail_key = ("public", rail) if public else rail
    with source.lock:
        if count is None:
            body, tag = request.server.replays.read(source.db, mid, (turn, timeline, rail_key), build)
        else:
            body, tag = request.server.replays.frames(source.db, mid, turn, count, rail_key, build)
    # Revalidate even public replays. A deletion or replacement must win.
    fresh = tag and request.headers.get("If-None-Match") == tag
    return request.send(
        b"" if fresh else body,
        304 if fresh else 200,
        etag=tag,
        cache="private, no-cache" if tag else None,
        compress=True,
        snapshot=bool(tag),
    )


def status(request, role, game, mgr, spec):
    access = request.server.access
    if request.anonymous(role):
        data = request.app.anonymous_status(game, game == "junqi" and access.audience(request) == "login")
        return request.send(data, compress=True, snapshot=True)
    raw = mgr.status_payload() if role == "owner" else request.app.public_archives[game].status(mgr)
    data = viewer_status(raw, role)
    if game == "tank" and role == "owner":
        program = spec.module("program")
        data["program_models"] = {k: program.policy(k) for k in data["models"] if k != "local"}
    if spec.room_history:
        data["matches"] = sorted(
            data["matches"] + rooms_api.room_records(request, game, role),
            key=lambda m: m["created"],
            reverse=True,
        )
    if data["spectator"] and game in rooms.GAMES:
        member = request.server.players.profile(access, request)
        if game == "junqi":
            data["can_login"] = not member and access.audience(request) == "login"
        data["canCreateRooms"] = bool(member)
        data["joinedRoom"] = None if member else request.app.private_rooms.joined(request, game)
    return request.send(data)


def replay(request, role, game, mgr, spec, action, url):
    try:
        params = parse_qs(url.query)
        mid = int(params["id"][0])
        public = role != "owner" and game in ("junqi", "mafia", "tank", "tetris")
        if action == "timeline" and spec.timeline == "match":
            return replay_part(request, mgr, mid, None, public=public, timeline=True)
        turn = int(params["turn"][0])
        if action == "timeline":
            if mid <= 0:
                return request.send({}, 404)
            return replay_part(request, mgr, mid, turn, public=public, timeline=True)
        rail = spec.rail and params.get("rail") == ["1"]
        if rail and game == "tank" and role != "owner":
            # The replay cache key includes rail. Never reuse owner activity.
            rail = "portraits"
        if action == "frames":
            return replay_part(request, mgr, mid, turn, public=public, rail=rail, count=int(params["count"][0]))
        if spec.room_history and mid < 0:
            return request.send(
                rooms_api.room_records(
                    request, game, role, mid, turn, review=params.get("review") == ["1"]
                ),
                compress=True,
            )
        return replay_part(request, mgr, mid, turn, public=public, rail=rail)
    except (ValueError, KeyError, OverflowError):
        return request.send({}, 404)


def get(request, role, game, action, url):
    spec = REGISTRY[game]
    mgr = request.app.sources[game]
    if game == "wilds" and action == "continuity":
        if role != "owner":
            return request.send({}, 403, cache="private, no-store")
        try:
            after = int(parse_qs(url.query).get("after", ["0"])[0])
            data = spec.module("stream").read(after)
        except (ValueError, OverflowError):
            return request.send({}, 400, cache="private, no-store")
        return request.send(data, compress=True, cache="private, no-store")
    if game == "moto" and action == "cups":
        if role != "owner":
            return request.send({}, 403, cache="private, no-store")
        try:
            params = parse_qs(url.query, keep_blank_values=True)
            if params.get("export") == ["zip"]:
                from games.moto.cups import stage_archive

                cup = mgr.cups.detail(int(params["id"][0]))
                turn = int(params["turn"][0]) if "turn" in params else None
                return request.send(stage_archive(cup, mgr.frame, turn), mime="application/zip",
                                    cache="private, no-store")
            data = mgr.cups.detail(int(params["id"][0])) if "id" in params else mgr.cups.listing()
        except (ValueError, OverflowError, KeyError):
            return request.send({}, 404, cache="private, no-store")
        return request.send(data, cache="private, no-store", compress=True)
    if game == "moto" and action == "strategies":
        if role != "owner":
            return request.send({}, 403, cache="private, no-store")
        try:
            mid = int(parse_qs(url.query)["id"][0])
            return request.send(mgr.strategies(mid), cache="private, no-store", compress=True)
        except (KeyError, ValueError, OverflowError):
            return request.send({}, 404, cache="private, no-store")
    if game == "tank" and action == "cups":
        params = parse_qs(url.query, keep_blank_values=True)
        owner = role == "owner"
        try:
            if "id" not in params:
                data = mgr.cups.listing(owner)
            else:
                cid = int(params["id"][0])
                if "duel" not in params:
                    after = int(params["after"][0]) if "after" in params else None
                    data = mgr.cups.detail(cid, owner, after)
                elif "turn" in params:
                    data = mgr.cups.frame(cid, int(params["duel"][0]), int(params["turn"][0]))
                else:
                    data = mgr.cups.duel(cid, int(params["duel"][0]), owner)
        except (ValueError, OverflowError):
            return request.send({}, 404)
        return request.send(data, compress=True, cache="private, no-store")
    if game in ("tank", "moto", "hideseek", "island") and action == "traces":
        if role != "owner":
            return request.send({}, 403, cache="private, no-store")
        try:
            params = parse_qs(url.query)
            data = program_traces.read(mgr, int(params["id"][0]), int(params["seq"][0]))
        except (KeyError, ValueError, OverflowError):
            return request.send({}, 404, cache="private, no-store")
        return request.send(data, compress=True, cache="private, no-store")
    if game == "mafia" and action == "traces":
        params = parse_qs(url.query)
        if params == {"access": ["1"]}:
            return request.send({"available": role == "owner", "rooms": role == "owner"}, cache="private, no-store")
        if role != "owner":
            return request.send({}, 403, cache="private, no-store")
        try:
            room_id = params["room"][0] if "room" in params else None
            match = params["match"][0] if room_id else None
            mid = None if room_id else int(params["id"][0])
            seq = int(params["seq"][0]) if "seq" in params else None
            store = request.app.private_rooms if room_id or mid < 0 else mgr

            def participant(audience):
                identity = store._identity(request, audience, role)
                return rooms._seat(audience, identity)

            data = spec.module("traces").read(store, mid, seq, participant=participant,
                                              room_id=room_id, match=match)
        except (KeyError, ValueError, OverflowError):
            return request.send({}, 404, cache="private, no-store")
        return request.send(data, compress=True, cache="private, no-store")
    if game == "tank" and action == "opening":
        if role != "owner":
            return request.send({}, 403, cache="private, no-store")
        try:
            params = parse_qs(url.query)
            seed, count = int(params["seed"][0]), int(params["count"][0])
            team = params.get("team_mode", ["0"])[0]
            if team not in ("0", "1") or (team == "1" and count != 8):
                raise ValueError
            if count not in (2, 4, 8) or not -(2**63) <= seed < 2**63:
                raise ValueError
        except (KeyError, ValueError):
            return request.send({"error": "无效的开局参数"}, 400)
        # Same initial board as create(), without a new match or any model calls.
        state = mgr.new_state(seed, mgr.seat_ids[:count], mgr.default_turns, team_mode=team == "1")
        return request.send(state, cache="private, no-store")
    if action == "counterplay" and spec.counterplay:
        try:
            params = parse_qs(url.query)
            mid, day, index, dest = (int(params[k][0]) for k in ("id", "turn", "order", "dest"))
            return request.send(
                mgr.variants(mid, day, params["seat"][0], index, dest, params.get("tactic", [""])[0])
            )
        except (ValueError, KeyError) as e:
            return request.send({"error": str(e)}, 400)
    if action in ("rules", "map") and spec.info == action:
        return request.send(spec.module("runner").public_rules(), compress=True, snapshot=True, edge_ttl=60)
    if action == "practice" and spec.practice == "GET":
        try:
            params = parse_qs(url.query)
            return request.send(
                spec.module("ai").practice(
                    int(params["seed"][0]),
                    params.get("moves", [""])[0],
                    classic=params.get("map") == ["classic"],
                ),
                compress=True,
            )
        except (ValueError, KeyError):
            return request.send({"error": "无效的试玩种子或记录"}, 400)
    if action == "status":
        return status(request, role, game, mgr, spec)
    if action in ("frame", "frames") or (spec.timeline and action == "timeline"):
        return replay(request, role, game, mgr, spec, action, url)
    if action != "calls":
        return request.send({}, 404)
    try:
        params = parse_qs(url.query)
        data = request.app.call_data(game, params, role)
        return request.send(data, compress=True)
    except (ValueError, KeyError):
        return request.send({}, 400)


def post(request, control, body):
    if request.path == "/api/games/junqi/formations":
        access = request.server.access
        store = request.server.players
        owner = access.role(request) == "owner"
        with store.lock:
            member = None if owner else store.profile(access, request)
            actor = "owner" if owner else member["id"] if member else None
            data = REGISTRY["junqi"].module("saved_formations").handle(store, actor, body)
        return request.send(data, cache="private, no-store")
    if request.path in PRACTICE_POST:
        spec = PRACTICE_POST[request.path]
        if spec.key == "junqi":
            return request.send(spec.module("practice").play(body, meter=request.app.meter_room), compress=True)
        return request.send(spec.module("practice").play(body), compress=True)
    if request.path == "/api/games/strike/plan" and "strike" in REGISTRY:
        chat = usage_audit.metered(connections.chat, request.app.usage.db, request.app.usage.lock, "strike")
        return request.send(REGISTRY["strike"].module("coach").advise(body, chat=chat))
    if request.path == "/api/games/windbell/plan" and "windbell" in REGISTRY:
        # A fresh site may not have recorded any platform usage yet.
        with request.app.usage.lock, request.app.usage.db:
            usage_audit.initialize_usage_extra(request.app.usage.db)
        return request.send(REGISTRY["windbell"].module("guide").choose(body), cache="no-store")
    if request.path == "/api/games/crown/start" and "crown" in REGISTRY:
        return request.send(REGISTRY["crown"].module("service").table.start(body), cache="no-store", compress=True)
    if request.path == "/api/games/newworld/plan" and "newworld" in REGISTRY:
        chat = usage_audit.metered(connections.chat, request.app.usage.db, request.app.usage.lock, "newworld")
        return request.send(REGISTRY["newworld"].module("guide").choose(body, chat=chat), cache="no-store")
    if request.path == "/api/games/life/plan" and "life" in REGISTRY:
        chat = usage_audit.metered(connections.chat, request.app.usage.db, request.app.usage.lock, "life")
        return request.send(REGISTRY["life"].module("guide").choose(body, chat=chat), cache="no-store")
    if request.path == "/api/games/wilds/plan" and "wilds" in REGISTRY:
        chat = usage_audit.metered(connections.chat, request.app.usage.db, request.app.usage.lock, "wilds")
        return request.send(REGISTRY["wilds"].module("guide").choose(body, chat=chat), cache="no-store")
    if request.path == "/api/games/moto/duel" and "/api/games/moto/control" in request.app.controls:
        if not str(body.get("action", "")).startswith("duel_"):
            raise ValueError("无效的对战指令")
        player = "玩家"
        if body.get("action") == "duel_save":
            access = request.server.access
            profile = access.profile(request)
            if profile:
                if not profile.get("setup"):
                    profile = {**profile, **(request.server.players.owner_profile(include_backup=True) or {})}
                player = str(profile.get("name") or "站主")
            else:
                member = request.server.players.profile(access, request)
                if member and member.get("name"):
                    player = str(member["name"])
        return request.send(
            request.app.controls["/api/games/moto/control"].duels.command(
                body, player=player, public=request.server.access.role(request) != "owner"
            ),
            compress=True,
            cache="no-store",
        )
    if control == "/api/games/moto/control" and str(body.get("action")).startswith("duel_"):
        # Owner control authorization already ran. A driving tick must not lock model configuration.
        return request.send(request.app.controls[control].duels.command(body), compress=True, cache="no-store")
    if control in request.app.controls:
        result = {"ok": True}
        with request.app.model_lock:
            manager = request.app.controls[control]
            if control == "/api/games/moto/control" and str(body.get("action")).startswith("cup_"):
                result["cup"] = manager.control(body)
            elif control == "/api/games/tank/control" and body.get("action") in (
                "cup_new", "cup_pause", "cup_resume", "cup_retry", "cup_skip",
                "cup_trial", "cup_revise", "cup_start", "cup_rewrite",
            ):
                result["cup"] = manager.cups.control(body)
            else:
                manager.control(body)
        return request.send(result)
    return request.send({}, 404)
