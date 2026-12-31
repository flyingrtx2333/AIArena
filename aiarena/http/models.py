"""Owner-only usage audit, provider management and connection tests."""

import gzip
from urllib.parse import parse_qs

from aiarena.billing import pricing
from aiarena.cast import slang, voice
from aiarena.models import catalog, characters, connections, router_pricing, usage_audit
from aiarena.models.catalog import MODELS
from aiarena.registry import REGISTRY


def usage(request, role, url):
    if role != "owner":
        return request.send({"error": "仅限站主"}, 403)
    store = request.app.usage
    replays = request.app.private_rooms.audit_replays()
    params = parse_qs(url.query)
    cursor = params.get("cursor", [""])[0]
    try:
        if params.get("snapshot") != ["1"]:
            return request.send(usage_audit.batch(store.sources, cursor, replays))
        body, tag = store.snapshots.read(cursor, request.headers.get("If-None-Match"), replays)
    except ValueError:
        return request.send({"error": "无效分页参数"}, 400)
    if body is None:
        return request.send(b"", 304, etag=tag, compress=True)
    if request.accepts_gzip():
        return request.send(body, etag=tag, gzipped=True)
    return request.send(gzip.decompress(body), etag=tag, compress=True)


def providers(request, body):
    action = body["action"]
    if action in ("game-options", "set-game-options"):
        # Owner-only route. Apply changes to future requests, never rewrite an in-flight action.
        with request.app.model_lock:
            games = [key for key, g in REGISTRY.items() if g.card["status"] == "live"]
            if "tank" in games:
                games.append("tank-program")
            if action == "set-game-options":
                game = body.get("game")
                if game not in games:
                    raise ValueError("未知游戏")
                values = body.get("values")
                saved = connections.set_game_options(game, body.get("route"), values, body.get("before"))
            else:
                saved = connections.game_options()
            routes = {key: connections.settings(*key.split("|", 1)) for key in connections.labels()}
        return request.send({
            "games": games, "routes": routes, "overrides": saved,
            "budgets": connections.GAME_BUDGETS, "programDefaults": connections.PROGRAM_DEFAULTS,
            "junqiEfforts": connections.EFFORT_OPTIONS,
        })
    if action in ("slang", "set-slang"):
        with request.app.model_lock:
            snapshot = slang.editor()
            if action == "set-slang":
                if snapshot["revision"] != body.get("revision"):
                    raise ValueError("词库已在别处更新，请重新载入后再编辑")
                slang.save(body.get("data"))
                snapshot = slang.editor()
        return request.send(snapshot)
    if action in ("characters", "set-public-character"):
        with request.app.model_lock:
            if action == "set-public-character":
                catalog.set_public_actor(body.get("actor"), body.get("route"), body.get("open"), body.get("before"))
            result = {"overrides": characters.overrides(), "limits": characters.LIMITS,
                      "standins": catalog.standins(), "publicCast": catalog.public_cast(),
                      "tiers": {k: "pro" if pricing.premium(k) else "basic"
                                for k in connections.labels() if pricing.billable(k)}}
        return request.send(result)
    if action == "set-character":
        with request.app.model_lock:
            value = characters.save(body.get("actor"), body.get("profile"), body.get("before"))
        return request.send({"profile": value})
    p = body["platform"] if action not in ("set-priority", "set-standin") else None
    if p == "qwen-tts":
        return voice.manage(request, body)
    key = body.get("key", "")
    if p == "openrouter" and action == "prices":
        return request.send({"prices": router_pricing.catalog_updates()})
    if p == "openrouter" and action == "endpoints":
        return request.send({"endpoints": connections.router_endpoints(body.get("model"))})
    if action == "catalog":
        inputs = {}
        items = connections.catalog(p, key, inputs=inputs)
        result = {"items": items, "inputs": inputs}
        if p == "openrouter":
            result["prices"] = {m: router_pricing.quote(m) for m in items}
        return request.send(result)
    if action == "test":
        preference = body.get("options", {}).get(body["model"])
        preview = {}
        if p == "openrouter":
            if "routing" in body:
                preview["routing"] = body["routing"]
            for name in ("max_price", "provider"):
                if preference and name in preference:
                    preview[name] = preference[name]
        chat = usage_audit.metered(connections.chat, request.app.usage.db, request.app.usage.lock, "test")
        chat(
            p,
            connections.token_for(p, key),
            body["model"],
            "仅回答 OK",
            None,
            preference,
            **({"router_preview": preview} if preview else {}),
        )
        return request.send({"ok": True})
    if action not in ("save", "remove", "set-enabled", "set-priority", "set-standin"):
        raise ValueError("无效操作")
    with request.app.model_lock:
        if any(
            REGISTRY[key].stable_profiles and (m.status["busy"] or m.status["running"])
            for key, m in request.app.sources.items()
        ):
            raise ValueError("请先暂停并等待当日结算")
        old = connections.labels()
        if action == "set-standin":
            catalog.set_standin(body.get("actor"), body.get("route"), body.get("before"))
        elif action == "set-priority":
            connections.set_priority(body["before"], body["ordered"])
        elif action == "set-enabled":
            connections.set_enabled(p, body["model"], body["enabled"])
        else:
            connections.save(
                p,
                key,
                body.get("models"),
                action == "remove",
                body.get("options"),
                routing=body.get("routing"),
            )
        catalog.refresh(old)
        result = {"models": MODELS.copy(), "profiles": connections.public()}
    return request.send(result)
