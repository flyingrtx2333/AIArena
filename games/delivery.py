"""Optional in-memory bundles shared by both HTTP listeners."""

import base64
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from dataclasses import dataclass
from pathlib import Path

from games import assets, pages

ROOT = assets.ROOT
PACK = ROOT.parent / "tools/web/pack.cjs"
SCRIPT = re.compile(r'<script type="module" src="(/[\w./-]+\.js)"')
STYLE = re.compile(r'<link rel="stylesheet" href="(/[\w./-]+\.css)"\s*/?>')


@dataclass(frozen=True)
class Build:
    files: dict[str, bytes]
    templates: dict[str, tuple[str, str]]
    inputs: dict[Path, int]

    def changed(self):
        try:
            return any(path.stat().st_mtime_ns != stamp for path, stamp in self.inputs.items())
        except OSError:
            return True


def prepare_page(template, data, sheets):
    entries = data["entries"]
    pending = [entries[src] for src in SCRIPT.findall(template)]
    links = []
    seen = set()
    # Only follow static imports. Keep account dialogs and 3D previews lazy.
    while pending:
        item = pending.pop()
        if item in seen:
            continue
        seen.add(item)
        pending.extend(data["imports"].get(item, ()))
        if item != entries["/shared/locale.js"] and f'rel="modulepreload" href="{item}"' not in template:
            links.append(f'<link rel="modulepreload" href="{item}">')
    if seen.intersection(data["renderers"]):
        links.append(assets.actor_hints())
    template = SCRIPT.sub(lambda m: m[0].replace(m[1], entries[m[1]]), template)
    css = sheets[tuple(STYLE.findall(template))]
    first = iter([f'<link rel="stylesheet" href="{css}">'])
    template = STYLE.sub(lambda _: next(first, ""), template)
    return template, "".join(links)


def build():
    templates = {route: pages.shell(route) for route in pages.PAGES if route != "/games/strike"}
    scripts = sorted({src for html in templates.values() for src in SCRIPT.findall(html)})
    styles = sorted({tuple(STYLE.findall(html)) for html in templates.values()})
    node = shutil.which("node") or "/opt/homebrew/bin/node"
    run = subprocess.run(
        [node, str(PACK)], cwd=ROOT, timeout=10, check=True, capture_output=True,
        env={key: os.environ[key] for key in ("PATH", "HOME") if key in os.environ},
        input=json.dumps(dict(scripts=scripts, styles=styles)).encode(),
    )
    data = json.loads(run.stdout)
    entries = data["entries"]
    files = {url: text.encode() for url, text in data["files"].items()}
    sheets = {group: entries[f"style:{i}"] for i, group in enumerate(styles)}
    if not all(entries[src] in files for src in scripts) or not all(p in files for p in sheets.values()):
        raise ValueError("incomplete assets")
    inputs = [PACK, ROOT / "shared/navigation.html", ROOT / "mark.svg"]
    inputs.extend(ROOT / name for name in data["inputs"] + list(pages.PAGES.values()))
    # The browser otherwise discovers this 300-byte icon after the load event.
    icon = "data:image/svg+xml;base64," + base64.b64encode((ROOT / "mark.svg").read_bytes()).decode()
    prepared = {}
    for route, html in templates.items():
        page, links = prepare_page(html, data, sheets)
        prepared[route] = (page.replace('"/mark.svg"', f'"{icon}"'), links)
    return Build(files, prepared, {p: p.stat().st_mtime_ns for p in inputs})


class Bundles:
    def __init__(self):
        self.current = None
        self.previous = {}
        self.check_after = 0
        self.lock = threading.Lock()
        self.refresh()

    def refresh(self):
        try:
            next_build = build()
        except (OSError, subprocess.SubprocessError, ValueError, KeyError) as error:
            # A file may still be mid-edit. Never replace a working release
            # with an incomplete one. Source modules cover a first run without Node.
            fallback = "previous assets" if self.current else "source modules"
            print(f"Serving {fallback} ({type(error).__name__})", file=sys.stderr, flush=True)
            self.check_after = time.monotonic() + (5 if self.current else 60)
            return
        if self.current:
            self.previous = self.current.files
        self.current = next_build
        self.check_after = time.monotonic() + 2

    def lookup(self, url):
        current = self.current
        return (current and current.files.get(url)) or self.previous.get(url)

    def check_sources(self):
        try:
            if not self.current or self.current.changed():
                self.refresh()
            else:
                self.check_after = time.monotonic() + 2
        finally:
            self.lock.release()

    def prepare(self, route):
        current = self.current
        # Checking hundreds of source mtimes on a busy external disk must
        # never block a page request. Serve one complete revision throughout.
        if time.monotonic() >= self.check_after and self.lock.acquire(blocking=False):
            threading.Thread(target=self.check_sources, daemon=True).start()
        return current.templates.get(route) if current else None
