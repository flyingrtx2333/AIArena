"""Start a separate FRP session for media using the site's existing private profile."""

import os
from pathlib import Path
import sys
import tomllib


def main(binary, profile):
    settings = tomllib.loads(Path(profile).read_text())
    origin, = settings["proxies"]
    if (origin["localIP"] != "127.0.0.1" or origin["type"] != "http"
            or not settings["transport"]["tls"]["enable"] or settings["auth"]["method"] != "token"):
        raise ValueError("Expected the private loopback HTTP profile with FRP TLS enabled")
    # frpc expands these in memory. No second credential file or secret in argv.
    env = {
        "HOME": str(Path.home()),
        "ARENA_FRP_HOST": settings["serverAddr"],
        "ARENA_FRP_PORT": str(settings["serverPort"]),
        "ARENA_FRP_TOKEN": settings["auth"]["token"],
        "ARENA_EDGE_PORT": str(origin["localPort"]),
    }
    os.execve(binary, [binary, "-c", str(Path(__file__).with_suffix(".toml"))], env)


if __name__ == "__main__":
    main(*sys.argv[1:])
