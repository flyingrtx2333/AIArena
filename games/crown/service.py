"""Owner-only replay assets and a single, explicitly requested six-seat match."""

import json
import secrets
import threading
from urllib.parse import parse_qs

from aiarena.http.library import send_bytes
from aiarena.media import library
from aiarena.models import debug_usage, usage
from aiarena.paths import RUNS

from . import agents
from .record import play

STORE = RUNS / "crown"
PRIVATE = "private, no-store"
ASSETS = (
    *(f"Seat{i}" for i in (0, 1, 2, 3, 4, 5, 7, 8)),
    "Paving",
    "Sanctum",
    "Offering",
    "Vigil",
    "armored_knight",
    "female_knight",
    "hooded_rogue",
    "leather_armor_warrior",
    "skeleton_warrior",
    "grab3d-arctic-wolf",
    "castle-gatehouse",
    "stone-round-tower",
    "ruined-gothic-abbey",
    "stone-archway",
)


class Table:
    def __init__(self):
        self.lock = threading.Lock()
        self.state = {"status": "idle"}

    def update(self, **values):
        with self.lock:
            self.state = {**self.state, **values}

    def status(self):
        with self.lock:
            if self.state["status"] == "idle":
                previous = max(
                    (
                        p
                        for p in STORE.glob("*.json")
                        if p.stem.isdecimal() and not p.is_symlink()
                    ),
                    key=lambda p: p.stat().st_mtime_ns,
                    default=None,
                )
                if previous:
                    replay = json.loads(previous.read_text())
                    self.state = {
                        "status": "finished",
                        "seed": replay["seed"],
                        "replay": replay,
                    }
            return self.state

    def start(self, body):
        if body == {"mode": "local"}:
            return play(secrets.randbelow(1_000_000_000))
        if body != {"mode": "models", "confirm": True} or body["confirm"] is not True:
            raise ValueError("请确认六模型开局")
        with self.lock:
            if self.state["status"] == "playing":
                return self.state
            path = usage.locations()[1]
            with debug_usage.ledger(path):
                pass
            seed = secrets.randbelow(1_000_000_000)
            while (STORE / f"{seed}.json").exists():
                seed = secrets.randbelow(1_000_000_000)
            self.state = {"status": "playing", "seed": seed, "beat": 0}
            threading.Thread(target=self.worker, args=(seed, path), daemon=True).start()
            return self.state

    def worker(self, seed, path):
        turn = 0

        def chat(*args, **kw):
            return debug_usage.chat(
                *args,
                source="众生纪调试 · 恶灵同行 v1 · " + str(seed),
                phase="站长试局 v1",
                turn=turn,
                path=path,
                **kw,
            )

        def progress(hunt):
            nonlocal turn
            turn = hunt.beat
            if not any(row["ok"] for row in hunt.records):
                raise ValueError("六个席位全部失败")
            # Take a deep snapshot, never serialize a mutating simulation.
            if hunt.frames:
                snapshot = json.loads(json.dumps(hunt.replay()))
                snapshot["models"] = list(agents.MODELS)
                self.update(beat=turn, replay=snapshot)
            else:
                self.update(beat=turn)

        try:
            replay = play(seed, chat, progress)
            STORE.mkdir(exist_ok=True, parents=True)
            temp = STORE / f"{seed}.part"
            temp.write_text(json.dumps(replay, ensure_ascii=False))
            temp.replace(STORE / f"{seed}.json")
            self.update(status="finished", replay=replay)
        except Exception:  # noqa: BLE001 - worker must leave playing state even on unexpected errors
            self.update(
                status="error", error="本局中止，请检查模型连接、用量审计和回放目录"
            )


table = Table()


def get(request, role, action, query):
    if role != "owner":
        return request.send({}, 403)
    if action == "status":
        return request.send(table.status(), cache=PRIVATE, compress=True)
    if action == "premiere":
        path = STORE / "premiere.json"
        if not path.is_file():
            return request.send(play(31), cache=PRIVATE, compress=True)
        replay = json.loads(path.read_text())
        replay["movie"] = (STORE / "premiere.mp4").is_file()
        return request.send(replay, cache=PRIVATE, compress=True)
    if action == "movie":
        path = STORE / "premiere.mp4"
        mime = "video/mp4"
    elif action == "asset":
        name = parse_qs(query).get("name", [""])[0]
        if name in ASSETS:
            path = library.HOME / "games/crown" / (name + ".glb")
            mime = "model/gltf-binary"
        elif name == "ground":
            path = (
                library.HOME
                / library.PACK
                / "library/surfaces/grassy_cobblestone/grassy_cobblestone_diff_2k.jpg"
            )
            mime = "image/jpeg"
        else:
            return request.send({}, 404)
        if path.resolve() != path:
            return request.send({}, 404)
    else:
        return request.send({}, 404)
    if not path.is_file():
        return request.send({}, 404)
    with path.open("rb") as f:
        try:
            return send_bytes(request, f, path.name, mime)
        except (BrokenPipeError, ConnectionResetError):
            return
