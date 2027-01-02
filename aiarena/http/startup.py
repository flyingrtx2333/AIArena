"""Cold-start HTTP responses. No access to partially constructed game stores."""

from aiarena.http.lobby import game_catalog
from aiarena.lobby import pages
from aiarena.registry import CATALOG, PLAYER_CATALOG


def unavailable(request):
    request.send({"starting": True, "error": "游戏正在启动，请稍后重试"}, 503, cache="no-store")


def serve(request, role, url):
    """Return False for assets handled by the normal access-checked routes."""
    path = url.path
    spectator = role != "owner"
    page = pages.page_for(path)
    if path == "/api/hub/summary":
        # Never publish partial rankings, identities or room records. In
        # particular, don't turn an incomplete snapshot into an idle report.
        catalog = game_catalog(PLAYER_CATALOG if spectator else CATALOG)
        live = {g["id"]: {"running": False, "busy": True, "starting": True}
                for g in catalog if g["status"] == "live"}
        data = dict(starting=True, catalog=catalog, spectator=spectator, recent=[], leaderboard=[],
                    live=live, models={}, profiles={}, films=[], cups=[], joinedRooms={}, roomGames=[],
                    account=None, canCreateRooms=False, can_login=False)
        request.send(data, cache="no-store", compress=True)
    elif page and page[1] == "/":
        shell = pages.render(*page, url.query, lambda *args, **kwargs: (),
                             delivery=request.server.bundles, spectator=spectator,
                             save_data=request.headers.get("Save-Data") == "on")
        request.send(shell, mime="text/html; charset=utf-8", cache="no-store", compress=True)
    elif path.startswith(("/api/", "/share/")) or path == "/sitemap.xml":
        unavailable(request)
    elif page:
        # Preserve the original game URL and query on a direct visit.
        label = "Loading games…" if path.startswith("/en/") else "游戏启动中…"
        html = ('<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="2">'
                '<meta name="viewport" content="width=device-width,initial-scale=1">'
                '<style>body{background:#0c1018;color:#eef3fb;display:grid;place-items:center;'
                'height:95vh;font:16px system-ui}</style><p role="status">' + label + '</p>')
        request.send(html.encode(), 503, mime="text/html; charset=utf-8", cache="no-store")
    else:
        return False
    return True
