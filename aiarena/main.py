"""Launch one game runtime, with separate owner and spectator listeners."""

import os
import threading
from contextlib import ExitStack
from functools import partial
from http.server import ThreadingHTTPServer

from aiarena import network, performance
from aiarena.application import Application
from aiarena.http import HTTP
from aiarena.identity import members, owner
from aiarena.lobby import delivery, prepack


class ArenaServer(ThreadingHTTPServer):
    request_queue_size = 64

    def __init__(self, addr, access, app, bundles):
        self.app = app
        self.bundles = bundles
        self.guest_summary = None
        self.replays = app.replays
        self.access = access
        if not hasattr(access.account, "players"):
            access.account.players = members.Members(access.account.path.with_suffix(""))
        self.players = access.account.players
        super().__init__(addr, HTTP)

    def background(self):
        self.worker = threading.Thread(target=self.serve_forever, daemon=True)
        self.worker.start()


def _share(listen, stop):
    def bind(ip):
        try:
            listen(ip)
        except OSError as exc:
            print("Interface unavailable", ip, exc, flush=True)
            return False
        print("Listening on", ip, flush=True)
        return True

    for ip in network.lan_addresses():
        bind(ip)
    # Bind any already-present local tailnet interface right away, and warm peer cache.
    bound = {ip for ip in network.tailnet_addresses() if bind(ip)}
    if bound:
        threading.Thread(target=network.tailnet, daemon=True).start()
        return
    # launchd can start us before Tailscale can report or bind its address.
    # Only retry our own tailnet listener, never a wildcard or a peer address.
    delay = 2
    while not stop.is_set():
        local = network.tailnet_addresses() or network.tailnet()[0]
        if any(bind(ip) for ip in local) or stop.wait(delay):
            return
        delay = min(10, delay * 2)


def main():
    port = int(os.environ.get("ORBIT_PORT", "8770"))
    account = owner.Account()
    host = os.getenv("ORBIT_PUBLIC_HOST", "")
    edge_port = os.getenv("ORBIT_EDGE_PORT")
    packed = os.getenv("ORBIT_PACK", "1" if edge_port else "0") == "1"
    bundles = None
    if packed:
        # Local development keeps the incremental builder and source watching.
        release = prepack.load() if edge_port else None
        bundles = delivery.Bundles(background=True, release=release)
    access = owner.Access(account, port, "" if edge_port else host)
    with ExitStack() as resources:
        app = Application(defer_games=True)
        resources.callback(app.close)
        app.performance = performance.Monitor()
        app.performance.start()
        resources.callback(app.performance.close)

        def listen(ip, listener_port, audience):
            server = resources.enter_context(ArenaServer((ip, listener_port), audience, app, bundles))
            server.background()
            resources.callback(server.shutdown)
            return server

        server = listen("127.0.0.1", port, access)
        if edge_port:
            edge_key = owner.private_key(os.environ["ORBIT_EDGE_FILE"])
            edge = owner.Access(account, int(edge_port), host, edge_key=edge_key)
            listen("127.0.0.1", int(edge_port), edge)
        sharing = None
        if not access.host and port == 8770 and os.getenv("ORBIT_SHARE") == "1":
            stop = threading.Event()
            bind = partial(listen, listener_port=port, audience=access)
            sharing = threading.Thread(target=_share, args=(bind, stop), daemon=True)
            sharing.start()
        try:
            # Keep SQLite initialization off the HTTP workers. Preserve the
            # existing ready signal for launchers waiting for the URL.
            print(f"Lobby listening on port {port}, loading games", flush=True)
            app.start()
            print(f"http://127.0.0.1:{port}", flush=True)
            server.worker.join()
        finally:
            if sharing:
                # Stop registering listeners before unwinding the shared ExitStack.
                stop.set()
                sharing.join()
