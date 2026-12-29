"""Launch one game runtime, with separate owner and spectator listeners."""

import os
import threading
from contextlib import ExitStack
from http.server import ThreadingHTTPServer

from aiarena import network
from aiarena.application import Application
from aiarena.http import HTTP
from aiarena.identity import members, owner
from aiarena.lobby import delivery
from aiarena.matches.replay_cache import ReplayCache


class ArenaServer(ThreadingHTTPServer):
    request_queue_size = 64

    def __init__(self, addr, access, app, bundles):
        self.app = app
        self.bundles = bundles
        self.guest_summary = None
        self.replays = ReplayCache()
        self.access = access
        if not hasattr(access.account, "players"):
            access.account.players = members.Members(access.account.path.with_suffix(""))
        self.players = access.account.players
        super().__init__(addr, HTTP)

    def background(self):
        threading.Thread(target=self.serve_forever, daemon=True).start()


def main():
    port = int(os.environ.get("ORBIT_PORT", "8770"))
    account = owner.Account()
    host = os.getenv("ORBIT_PUBLIC_HOST", "")
    edge_port = os.getenv("ORBIT_EDGE_PORT")
    packed = os.getenv("ORBIT_PACK", "1" if edge_port else "0") == "1"
    # Serve source modules while the first packed revision is building.
    # Both listeners can accept API requests without waiting for Node.
    bundles = delivery.Bundles(background=True) if packed else None
    access = owner.Access(account, port, "" if edge_port else host)
    with ExitStack() as resources:
        app = Application()
        resources.callback(app.close)

        def listen(ip, listener_port, audience, *, background=False):
            server = resources.enter_context(ArenaServer((ip, listener_port), audience, app, bundles))
            if background:
                server.background()
                resources.callback(server.shutdown)
            return server

        server = listen("127.0.0.1", port, access)
        app.start()
        if edge_port:
            edge_key = owner.private_key(os.environ["ORBIT_EDGE_FILE"])
            edge = owner.Access(account, int(edge_port), host, edge_key=edge_key)
            listen("127.0.0.1", int(edge_port), edge, background=True)
        if not access.host and port == 8770 and os.getenv("ORBIT_SHARE") == "1":
            for ip in network.addresses():
                try:
                    listen(ip, port, access, background=True)
                    print("Listening on", ip, flush=True)
                except OSError as exc:
                    print("Interface unavailable", ip, exc, flush=True)
        print(f"http://127.0.0.1:{port}", flush=True)
        server.serve_forever()
