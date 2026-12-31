"""Delivery hints for the one public/ tree shared by local and public listeners."""

from aiarena.paths import PUBLIC as ROOT
import gzip
import posixpath
import re
from functools import lru_cache

from aiarena.models import model_names
from aiarena.registry import LOCAL_ROUTES, OPEN_TRIALS


CODE = {".js", ".css", ".vert", ".frag"}
MEDIA = {".webp", ".svg", ".png", ".jpg", ".jpeg", ".avif", ".mp3", ".ogg", ".woff2"}
MANIFESTS = {ROOT / "shared/en.json", ROOT / "shared/actors/cast.json", ROOT / "games/mafia/reactions.json",
             ROOT / "games/mafia/rules.json",
             ROOT / "shared/model-names.json", ROOT / "shared/voice-presets.json",
             ROOT / "shared/openrouter-rates.json"}


@lru_cache(maxsize=96)
def gzip_code(data):
    """Only public code, never personalized HTML, responses or private assets."""
    return gzip.compress(data, compresslevel=5, mtime=0)


# Existing tabs and previously cached HTML may still request the original paths.
_ORBIT = frozenset("""app.js battle.js cosmos.js director.js galaxy.js orbits.js realm-colors.js
reports.js routes.js shipyard.js system.js command.css skin.css thoughts.css system.css spiral.webp""".split())


def static_name(name):
    if name in _ORBIT or name.startswith("planets/"):
        return "games/starorbit/" + name
    if name.startswith("games/tetris/"):
        relative = name.removeprefix("games/tetris/")
        if relative.startswith("actors/"):
            return "shared/" + relative
        if relative.startswith("faces/"):
            return "shared/actors/" + relative
        if "/" not in relative and relative.endswith(".webp"):
            return "shared/actors/poses/" + relative
    return name


def lifetime(path):
    """Opt in only static files after the server has checked access and resolved the path."""
    if any(path.is_relative_to(ROOT / "games" / key) for key in OPEN_TRIALS):
        if path.suffix in MEDIA or path.suffix in {".hdr", ".glb"}:
            return 3600
        return 30 if path.suffix in CODE else None
    if any(path.is_relative_to(ROOT / route[1:]) for route in LOCAL_ROUTES):
        return None
    if path.suffix in CODE or path in MANIFESTS:
        return 30
    if path.suffix in MEDIA:
        return 3600
    return None


# Follow literal ES module imports only. Lazy import() scenes, workers and
# computed assets must not be fetched just because a visitor opens the lobby.
_IMPORTS = re.compile(
    r"""^\s*(?:import|export)\s*(?:(?:[\w$*, \t]+\s*)?(?:\{[^}]*\}\s*)?from\s*)?["']([./][\w./-]+\.js)["']""",
    re.MULTILINE,
)


@lru_cache(maxsize=256)
def _dependencies(path, mtime, size):
    return tuple(_IMPORTS.findall(path.read_text(encoding="utf-8")))


def preload_modules(template):
    """Send discovery hints, never transform JS or build a separate bundle."""
    entries = re.findall(r'<script type="module" src="(/[\w./-]+\.js)"', template)
    existing = set(re.findall(r'<link rel="modulepreload" href="([^"]+)"', template))
    pending = list(entries)
    links = []
    scanned = set()
    while pending:
        url = pending.pop()
        if url in scanned:
            continue
        scanned.add(url)
        path = ROOT / url.lstrip("/")
        try:
            stat = path.stat()
            imports = _dependencies(path, stat.st_mtime_ns, stat.st_size)
        except OSError:
            continue
        if url not in existing and url != "/shared/locale.js":
            links.append(f'<link rel="modulepreload" href="{url}">')
        for specifier in imports:
            pending.append(posixpath.normpath(posixpath.join(posixpath.dirname(url), specifier)))
    if "/games/mafia/reactions.js" in scanned:
        links.append('<link rel="modulepreload" as="json" href="/games/mafia/reactions.json">')
    if "/games/mafia/rules.js" in scanned:
        links.append('<link rel="modulepreload" as="json" href="/games/mafia/rules.json">')
    if "/shared/pricing.js" in scanned:
        links.append('<link rel="modulepreload" as="json" href="/shared/openrouter-rates.json">')
    if "/shared/voice.js" in scanned:
        links.append('<link rel="modulepreload" as="json" href="/shared/voice-presets.json">')
    if "/shared/model-names.js" in scanned:
        links.append('<link rel="modulepreload" as="json" href="/shared/model-names.json">')
    if "/shared/actors/renderer.js" in scanned:
        links.append(actor_hints())
    return "".join(links)


def actor_hints():
    return "".join(
        f'<link rel="preload" as="fetch" crossorigin media="(prefers-reduced-motion: no-preference)" '
        f'href="/shared/actors/{name}">'
        for name in ("cast.json", "actor.vert", "actor.frag")
    )


def portrait_hints(players):
    """Only emit known image names, never a model ID or a user-supplied path."""
    selected = {}
    for key, local in zip(players, model_names.CAST["portraits"]):
        name = local if not key or key == "local" else model_names.character(key)
        if name:
            selected[name] = None
    return "".join(
        f'<link rel="preload" as="image" fetchpriority="low" '
        f'media="(prefers-reduced-motion: no-preference) and ({condition})" '
        f'href="/shared/actors/{prefix}{name}.webp">'
        for name in selected
        for prefix, condition in ((("faces/", "min-width: 0px"),) if name in model_names.PUBLIC_CAST
                                  else (("compact/", "width < 1800px"), ("", "width >= 1800px")))
    )
