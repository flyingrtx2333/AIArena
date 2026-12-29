"""Build the public web bundle once in the final release directory."""

import json
import os
from pathlib import Path
import re
import sys
import tempfile
import time
from zipfile import BadZipFile, ZipFile

from aiarena.lobby import assets, delivery, pages

ROOT = delivery.ROOT.parent
ARCHIVE = ROOT / "build/arena-web.zip"
ASSET = re.compile(r"/_assets/[A-Za-z0-9_-]+\.(?:css|js)")


def _stamp(path):
    stat = path.stat()
    return [stat.st_size, stat.st_mtime_ns]


def _read(path):
    # Read only named members, never extract paths or deserialize Python objects.
    with ZipFile(path) as archive:
        manifest = json.loads(archive.read("manifest.json"))
        if manifest["version"] != 1 or not manifest["sources"]:
            raise ValueError("unsupported web bundle")
        for name, stamp in manifest["sources"].items():
            if Path(name).is_absolute() or ".." in Path(name).parts or _stamp(ROOT / name) != stamp:
                raise ValueError("web bundle inputs changed")
        entries = manifest["templates"]
        if entries.keys() != pages.PAGES.keys() - pages.LOCAL_ROUTES or not all(
            isinstance(pair, list) and len(pair) == 2 and all(isinstance(item, str) for item in pair)
            for pair in entries.values()
        ):
            raise ValueError("incomplete web templates")
        templates = {route: tuple(pair) for route, pair in entries.items()}
        urls = manifest["files"]
        if not urls or not all(ASSET.fullmatch(url) for url in urls):
            raise ValueError("invalid web assets")
        files = {url: archive.read(url[1:]) for url in urls}
    return delivery.Group(files, templates, set())


def load(path=ARCHIVE):
    if not path.is_file():
        return None
    try:
        return _read(path)
    except (OSError, BadZipFile, ValueError, KeyError, TypeError, AttributeError) as exc:
        # Keep both listeners available on a stale or damaged deployment.
        print(f"Ignoring prebuilt web bundle ({type(exc).__name__})", file=sys.stderr, flush=True)
        return None


def publish(path=ARCHIVE):
    started = time.time_ns()
    build = delivery.build()
    inputs = set(build.inputs) | {
        Path(module.__file__) for module in (assets, pages, delivery)
    }
    inputs.add(delivery.PACK.with_name("package-lock.json"))
    sources = {str(p.relative_to(ROOT)): _stamp(p) for p in inputs}
    if any(stamp > started for _, stamp in sources.values()):
        raise ValueError("web sources changed during build")
    manifest = dict(version=1, sources=sources, templates=build.templates, files=sorted(build.files))
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=path.parent) as folder:
        staged = Path(folder) / path.name
        with ZipFile(staged, "w") as archive:
            archive.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False))
            for url, data in build.files.items():
                archive.writestr(url[1:], data)
        verified = _read(staged)
        if verified.files != build.files or verified.templates != build.templates:
            raise ValueError("web bundle verification failed")
        os.replace(staged, path)
    return verified


if __name__ == "__main__":
    result = publish()
    print(f"Prepared {len(result.templates)} templates and {len(result.files)} assets in {ARCHIVE}")
