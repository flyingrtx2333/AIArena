"""Private stdin/stdout child of general16, isolated from the server's games imports."""
import hashlib
import json
from pathlib import Path
import sys

MANIFEST = "5474c0cb749547a144764d6c03dfb29070ca40b5714349516375a94c8d3acee8"
NATIVE = "e45ef10c8a364cc8f8b68ed78fcc73448547be836d91db9f14410c6fc6fdbabb"


def verified(path, digest):
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != digest:
        raise RuntimeError("1.6L integrity failure: " + path.name)
    return raw


def main():
    root = Path.cwd() / "engine"
    manifest = verified(root / "runtime-L.sha256", MANIFEST)
    for line in manifest.decode().splitlines():
        digest, name = line.split("  ", 1)
        verified(root / name, digest)
    verified(root / "pooled.dylib", NATIVE)
    sys.path[:0] = [str(root), str(root.parent / "cpu")]
    from player_l import Player, torch
    from player_x2 import candidates, g
    import pooled  # Load the native endgame library before accepting requests.

    torch.set_num_threads(2)
    # One forward per already metered parent request, including failures.
    pending = None

    def forward(model, phase, n, turn, infer):
        nonlocal pending
        if model != pending:
            raise ValueError("unexpected inference")
        pending = None
        return infer()

    player = Player(forward, device="cpu")
    print(json.dumps({"ready": "1.6L", "params": player.parameters}))
    for line in sys.stdin.buffer:
        try:
            data = json.loads(line)
            if "view" in data:
                view = data["view"]
                for key in ("tracks", "inactive"):
                    view[key] = {int(i): v for i, v in view[key].items()}
                pending = "g16-l"
                result = player.play(view, data["losses"])
            else:
                seed = data["seed"]
                pool = candidates(seed, data["template"])
                pending = "g15-x2-layout"
                indices = player.arrange_open(pool, data["role"], seed)
                result = [tuple(g.ARMY)[i] for i in indices]
                g.validate(result)
            if pending is not None:
                raise RuntimeError("missing inference")
            print(json.dumps({"result": result}))
        except Exception as exc:
            print(json.dumps({"error": type(exc).__name__}))


if __name__ == "__main__":
    main()
