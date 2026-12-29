"""Private, offline preview. Only the current observer's tab holds the town."""

import argparse
import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from aiarena import network

ROOT = Path(__file__).resolve().parents[2]
WEB = Path(__file__).parent / "web"
FILES = {"/" + p.name: p for p in WEB.iterdir() if p.suffix in (".js", ".css", ".webp", ".html")}
FILES["/"] = FILES["/index.html"]
for name in ("three.module.min.js", "three.core.min.js", "shared/scrollbars.css"):
    FILES["/" + name] = ROOT / "public" / name
ACTORS = ROOT / "public/shared/actors"
for path in [
    *ACTORS.glob("faces/*.webp"),
    ACTORS / "cast.json",
    *(
        ACTORS / "studio" / f"{key}.js"
        for key in ("mesh", "designs", "arms", "hair", "face", "wardrobe")
    ),
]:
    FILES["/shared/actors/" + path.relative_to(ACTORS).as_posix()] = path
MIME = {
    ".html": "text/html",
    ".js": "text/javascript",
    ".css": "text/css",
    ".webp": "image/webp",
    ".json": "application/json",
}


class Brain:
    """Serialize independent prompts into one MLX model. Release it when idle."""

    def __init__(self):
        self.lock = threading.Lock()
        self.loaded = None
        self.timer = None
        self.queue = threading.BoundedSemaphore(8)

    def unload(self):
        with self.lock:
            if self.timer is threading.current_thread():
                self.loaded = None
                import mlx.core as mx

                mx.clear_cache()

    def choose(self, context, options, cues):
        os.environ["HF_HUB_OFFLINE"] = "1"
        os.environ["TOKENIZERS_PARALLELISM"] = "false"
        import mlx.core as mx
        from mlx_lm import load, stream_generate
        from mlx_lm.sample_utils import make_sampler

        if not self.loaded:
            mx.set_cache_limit(64 * 1024**2)
            self.loaded = load(str(ROOT / "model"))
        model, tokenizer = self.loaded
        if self.timer:
            self.timer.cancel()
        self.timer = threading.Timer(100, self.unload)
        self.timer.daemon = True
        self.timer.start()

        def prompt(system, question):
            return tokenizer.apply_chat_template(
                [{"role": "system", "content": system}, {"role": "user", "content": question}],
                tokenize=True,
                add_generation_prompt=True,
                enable_thinking=False,
            )

        # Sample only legal letters. Free text must never determine an action,
        # and the line is generated separately for the chosen action only.
        letters = "ABCDEF"[: len(options)]
        choices = "\n".join(f"{k}. {s}" for k, s in zip(letters, options))
        tokens = prompt(
            "你是晴汐镇的一位居民。根据你的愿望、记忆、约定和需求决定下一步。只回答一个选项字母。",
            f"{context}\n可选行动\n{choices}",
        )
        ids = [tokenizer.encode(letter, add_special_tokens=False)[0] for letter in letters]
        logits = model(mx.array([tokens]))[0, -1, mx.array(ids)]
        index = int(mx.random.categorical(logits / 0.89).item())
        line = ""
        if cues[index]:
            dialogue = prompt(
                "你在演一部轻松的日常动画。只说角色当面讲的原话，像熟人聊天一样简短自然。"
                "用你我称呼，禁止旁白、动作、人物名和引号，只要一句话。",
                f"{context.splitlines()[0]}\n{cues[index]}你会说什么？20字以内。",
            )
            for token in stream_generate(
                model, tokenizer, dialogue, max_tokens=34, sampler=make_sampler(temp=0.83, top_p=0.9)
            ):
                line += token.text
                if "\n" in line.strip() or line.endswith(("。", "！", "？")):
                    break
            line = line.strip('“”" \t\n')
            if len(line) > 30 or line.startswith(("（", "(", "我选择")):
                line = ""
        return {"index": index, "line": line}


class Preview(BaseHTTPRequestHandler):
    timeout = 15

    def log_message(self, *args):
        pass

    def reply(self, data, status=200, mime="application/json"):
        if isinstance(data, dict):
            data = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime + ("" if mime.startswith("image") else "; charset=utf-8"))
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; img-src 'self' data:; "
            "style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
        )
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def allowed(self):
        bind, port = self.server.server_address
        host = self.headers.get("Host", "").lower()
        return (
            host in {f"{name}:{port}" for name in (bind, "localhost", "macmini", "macmini.local")}
            and network.access(bind, self.client_address[0]) == "owner"
        )

    def do_GET(self):
        if not self.allowed():
            return self.reply({}, 403)
        url = self.path.partition("?")[0]
        if url == "/api/mind":
            return self.reply({"model": "Qwen3 1.7B" if self.server.brain else None})
        path = FILES.get(url)
        if not path:
            return self.reply({}, 404)
        self.reply(path.read_bytes(), mime=MIME[path.suffix])

    do_HEAD = do_GET

    def do_POST(self):
        if (
            not self.allowed()
            or self.path != "/api/mind"
            or self.headers.get("Origin") != "http://" + self.headers["Host"]
            or self.headers.get_content_type() != "application/json"
        ):
            return self.reply({}, 403)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 6144:
                raise ValueError
            body = json.loads(self.rfile.read(length))
            ctx, options, cues = body["context"], body["options"], body["cues"]
            if (
                not isinstance(ctx, str)
                or not 0 < len(ctx) <= 800
                or not isinstance(options, list)
                or not 2 <= len(options) <= 6
                or not isinstance(cues, list)
                or len(cues) != len(options)
                or not all(isinstance(x, str) and len(x) <= 140 for x in cues)
                or not all(isinstance(x, str) and 0 < len(x) <= 72 for x in options)
            ):
                raise ValueError
        except (ValueError, TypeError, KeyError):
            return self.reply({}, 400)
        brain = self.server.brain
        if not brain or not brain.queue.acquire(blocking=False):
            return self.reply({}, 503)
        try:
            start = time.monotonic()
            with brain.lock:
                result = brain.choose(ctx, options, cues)
            result["seconds"] = round(time.monotonic() - start, 2)
        except (ImportError, OSError, RuntimeError, ValueError, KeyError, MemoryError) as exc:
            print("Decision unavailable", type(exc).__name__, flush=True)
            return self.reply({}, 503)
        finally:
            brain.queue.release()
        self.reply(result)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8797)
    parser.add_argument("--tailnet", action="store_true", help="also serve your own Tailscale devices")
    parser.add_argument("--rules", action="store_true")
    args = parser.parse_args()
    brain = Brain() if not args.rules and (ROOT / "model/model.safetensors").exists() else None
    addresses = ["127.0.0.1"]
    if args.tailnet:
        addresses.extend(network.tailnet()[0])
    servers = []
    for address in addresses:
        server = ThreadingHTTPServer((address, args.port), Preview)
        server.brain = brain
        servers.append(server)
        print(f"http://{address}:{args.port}/", flush=True)
    for server in servers[1:]:
        threading.Thread(target=server.serve_forever, daemon=True).start()
    servers[0].serve_forever()


if __name__ == "__main__":
    main()
