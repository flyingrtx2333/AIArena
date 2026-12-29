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

from aiarena.lobby import assets, pages

ROOT = assets.ROOT
PACK = ROOT.parent / "tools/web/pack.cjs"
SCRIPT = re.compile(r'<script type="module" src="(/[\w./-]+\.js)"')
STYLE = re.compile(r'<link rel="stylesheet" href="(/[\w./-]+\.css)"\s*/?>')
NAV_DIALOGS = ("/shared/arena-controls.css", "/shared/account.css")


@dataclass(frozen=True)
class Group:
    files: dict[str, bytes]
    templates: dict[str, tuple[str, str]]
    inputs: set[Path]


def _mtime(path):
    try:
        return path.stat().st_mtime_ns
    except FileNotFoundError:
        return None


class Build:
    """A complete release. Unchanged groups can be carried over by reference."""

    def __init__(self, groups, stamps):
        self.groups = groups
        self.files = {url: body for group in groups.values() for url, body in group.files.items()}
        self.templates = {route: page for group in groups.values() for route, page in group.templates.items()}
        # Keep the timestamps observed before compilation. A concurrent edit
        # to a known input must still be picked up on the next check.
        sources = set().union(*(group.inputs for group in groups.values()))
        self.inputs = {path: stamps.get(path) or path.stat().st_mtime_ns for path in sources}


def prepare_page(template, data, sheets):
    entries = data["entries"]
    scripts = SCRIPT.findall(template)
    pending = [entries[src] for src in scripts]
    # Fetch the navigation graph in parallel, after the list's own preloads.
    # It need not delay the history module's execution.
    if "/shared/history.js" in scripts and "/shared/navigation.js" in entries:
        pending.insert(0, entries["/shared/navigation.js"])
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
    early = ""
    if "/shared/history.js" in scripts or "/shared/rooms.js" in scripts:
        # Queue list modules before the dialog stylesheet. Leave the image
        # hints and inert templates after the shared script.
        early = "".join(links)
        links.clear()
    # Only warm immutable code on intent. Keep each destination's private
    # document and APIs out of the current page, even on authenticated visits.
    if 'id="btn-leaderboard"' in template:
        for name in ("rooms", "history", "leaderboard"):
            entry = entries.get(f"/shared/{name}.js")
            if not entry or entry in seen:
                continue
            # The leaderboard import itself starts on hover. History also has
            # an independent navigation module loaded in parallel with the list.
            urls = list(data["imports"][entry])
            if name != "leaderboard":
                urls.insert(0, entry)
            if name == "history" and "/shared/navigation.js" in entries:
                urls.append(entries["/shared/navigation.js"])
            missing = "".join(
                f'<link rel="modulepreload" href="{url}">' for url in urls if url not in seen
            )
            if missing:
                links.append(f'<template id="{name}-imports">{missing}</template>')
    template = SCRIPT.sub(lambda m: m[0].replace(m[1], entries[m[1]]), template)
    groups = style_groups(template)
    if groups[0] == NAV_DIALOGS:
        css = sheets[NAV_DIALOGS]
        # Paint the navigation and first screen without waiting for the
        # account dialogs and model editor.
        critical = data["files"][sheets[groups[1]]]
        style = (f'<link rel="stylesheet" href="{css}" media="print" id="arena-dialogs">'
                 f'<style>{critical}</style>')
    else:
        style = "".join(f'<link rel="stylesheet" href="{sheets[group]}">' for group in groups)
    first = iter([early + style])
    template = STYLE.sub(lambda _: next(first, ""), template)
    return template, "".join(links)


def style_groups(template):
    styles = tuple(STYLE.findall(template))
    if "/shared/navigation.css" in styles:
        critical = tuple(path for path in styles if path not in NAV_DIALOGS)
        return NAV_DIALOGS, critical
    # Keep the shared game shell cacheable when switching games.
    if styles[:1] == ("/shared/arena.css",) and len(styles) > 1:
        return styles[:1], styles[1:]
    return (styles,)


def _entries(templates):
    return {
        "scripts": sorted({src for html in templates.values() for src in SCRIPT.findall(html)}),
        "styles": sorted({group for html in templates.values() for group in style_groups(html)}),
    }


def _pack(groups, icon):
    node = shutil.which("node") or "/opt/homebrew/bin/node"
    run = subprocess.run(
        [node, str(PACK)], cwd=ROOT, timeout=10, check=True, capture_output=True,
        env={key: os.environ[key] for key in ("PATH", "HOME") if key in os.environ},
        input=json.dumps(dict(groups=groups, icon=icon)).encode(),
    )
    results = json.loads(run.stdout)
    if not isinstance(results, list) or len(results) != len(groups):
        raise ValueError("incomplete asset groups")
    return results


def _prepare(templates, spec, data, icon):
    entries = data["entries"]
    files = {url: text.encode() for url, text in data["files"].items()}
    sheets = {group: entries[f"style:{i}"] for i, group in enumerate(spec["styles"])}
    if not all(entries[src] in files for src in spec["scripts"]) or not all(p in files for p in sheets.values()):
        raise ValueError("incomplete assets")
    prepared = {}
    for route, html in templates.items():
        page, links = prepare_page(html, data, sheets)
        prepared[route] = (page.replace('"/mark.svg"', f'"{icon}"'), links)
    return files, prepared


def build(previous=None):
    # Keep separate graphs to avoid fragmenting games into tiny shared chunks.
    # Publish together, even when only one graph needs recompiling.
    groups, stamps = {}, {}
    if previous:
        stamps = {path: _mtime(path) for path in previous.inputs}
        changed = {path for path, stamp in stamps.items() if stamp != previous.inputs[path]}
        if not changed:
            return previous
        groups = {name: group for name, group in previous.groups.items() if changed.isdisjoint(group.inputs)}

    nav = pages.navigation() if "lobby" not in groups else None
    pending = {}
    for route in pages.PAGES:
        name = "games" if route.startswith("/games/") else "lobby"
        if route not in pages.LOCAL_ROUTES and name not in groups:
            pending.setdefault(name, {})[route] = pages.shell(route, nav=nav)
    icon = "data:image/svg+xml;base64," + base64.b64encode((ROOT / "mark.svg").read_bytes()).decode()
    specs = [_entries(templates) for templates in pending.values()]
    results = _pack(specs, icon)
    for (name, templates), spec, data in zip(pending.items(), specs, results, strict=True):
        files, prepared = _prepare(templates, spec, data, icon)
        inputs = {PACK, ROOT / "mark.svg"}
        if name == "lobby":
            inputs.add(ROOT / "shared/navigation.html")
        inputs.update(ROOT / pages.PAGES[route] for route in templates)
        inputs.update(ROOT / path for path in data["inputs"])
        groups[name] = Group(files, prepared, inputs)
    return Build(groups, stamps)


class Bundles:
    def __init__(self, *, background=False, release=None):
        self.current = release
        self.previous = {}
        self.guest_pages = {}
        # Published trees are immutable. Only development builds poll sources.
        self.check_after = None if release is not None else 0
        self.lock = threading.Lock()
        if release is not None:
            return
        if background:
            self.schedule_check()
        else:
            self.refresh()

    def refresh(self):
        try:
            next_build = build(self.current)
        except (OSError, subprocess.SubprocessError, ValueError, KeyError) as error:
            # A file may still be mid-edit. Never replace a working release
            # with an incomplete one. Source modules cover a first run without Node.
            fallback = "previous assets" if self.current else "source modules"
            print(f"Serving {fallback} ({type(error).__name__})", file=sys.stderr, flush=True)
            self.check_after = time.monotonic() + (5 if self.current else 60)
            return
        if self.current and next_build is not self.current:
            self.previous = self.current.files
        self.current = next_build
        self.check_after = time.monotonic() + 2

    def lookup(self, url):
        current = self.current
        return (current and current.files.get(url)) or self.previous.get(url)

    def check_sources(self):
        try:
            self.refresh()
        finally:
            self.lock.release()

    def schedule_check(self):
        # Checking hundreds of source mtimes on a busy external disk must
        # never block a page request. Serve one complete revision throughout.
        if self.check_after is None or time.monotonic() < self.check_after:
            return
        if self.lock.acquire(blocking=False):
            threading.Thread(target=self.check_sources, daemon=True).start()

    def prepare(self, route):
        self.schedule_check()
        current = self.current
        return current.templates.get(route) if current else None
