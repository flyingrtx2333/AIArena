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


ACTORS = {
    "actor23": ("general-2.3/A104.pt", "61b263f7e984f56e52d1d0b8bf0a05af135736274f7f9918b5f7864e27762398"),
    "actor24": ("general-2.4/A144.pt", "31e3125803cc55fe0896dd359760aa4eae6182ea8d686697bd0c8b31ca5bcb6b"),
}


def load_actor(path, torch, key):
    import io
    import importlib.util

    weights = verified(path, ACTORS[key][1])
    spec = importlib.util.spec_from_file_location("actor23", Path(__file__).with_name("general23_actor.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    actor = module.Actor()
    actor.load_state_dict(torch.load(io.BytesIO(weights), map_location="cpu", weights_only=True))
    actor.eval().requires_grad_(False)

    @torch.inference_mode()
    def choose(data):
        obs = module.Observation(*(torch.tensor(data[k]) for k in ("board", "meta", "moves", "ranks")))
        scores = actor(obs)[0][0]
        if len(scores) != len(data["moves"][0]) or not torch.isfinite(scores).all():
            raise ValueError("invalid scores")
        return int(scores.argmax())

    return choose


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
    actors = {key: load_actor(Path(path), torch, key)
              for key, path in zip(ACTORS, sys.argv[1:]) if path}
    print(json.dumps({"ready": "1.6L", "params": player.parameters}))
    for line in sys.stdin.buffer:
        try:
            data = json.loads(line)
            key = next((k for k in ACTORS if k in data), None)
            if key:
                # Pinned games can resume after a default-version rollback.
                if key not in actors:
                    actors[key] = load_actor(root.parents[1] / ACTORS[key][0], torch, key)
                result = actors[key](data[key])
            elif "view" in data:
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
