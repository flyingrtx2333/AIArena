"""Index verified packs, game assets, published films and local imports."""

import json
import re
from collections import Counter
from pathlib import Path

from aiarena.paths import PUBLIC
from aiarena.registry import REGISTRY
from . import gallery, library as lib

GROUPS = {"rigs": "角色", "figures": "角色", "actors": "动作", "arms": "道具", "camp": "道具",
          "keep": "场景", "ruins": "场景", "wild": "场景", "surfaces": "材质", "skies": "环境光"}


def pack_items():
    root = lib.HOME / lib.PACK
    if not (root / "sha256.json").is_file():
        return
    hashes = json.loads((root / "sha256.json").read_text())
    for x in json.loads((root / "catalog.json").read_text()):
        file = Path(x["file"])
        linked = []
        if file.parts[0] in ("motion", "actors", "library", "rigs"):
            prefix = "/".join(file.parts[:3 if file.parts[0] == "library" else 2]) + "/"
            linked = [k for k in hashes if k.startswith(prefix) and k not in (str(file), x["preview"])]
        if x.get("file_alt") and x["file_alt"] not in linked:
            linked.insert(0, x["file_alt"])
        if x["license"].startswith("CC BY"):
            linked.append("CREDITS.md")
        for k in [str(file), x["preview"], *linked]:
            if k not in hashes:
                raise ValueError("素材包缺少清单项")
        path = lib.PACK / file
        info = dict(name=x["label"], kind=GROUPS[x["group"]], tags=x["name"] + " " + x["detail"],
                    collection="中世纪", preview=str(lib.PACK / x["preview"]), filename=file.name,
                    ext=file.suffix[1:].lower(), size=lib.safe_file(path).stat().st_size,
                    files=[str(lib.PACK / k) for k in linked], viewer=x["id"] if x.get("viewer") else "",
                    **{k: x[k] for k in ("author", "source", "license", "notes", "ue", "clips", "triangles",
                                         "credit", "license_url") if k in x})
        yield "medieval/" + x["id"], hashes[str(file)], path, info


def game_files():
    # Track game-owned paths plus explicit references in game code, not speculative dynamic uses.
    titles = {k: game.card["title"] for k, game in REGISTRY.items()}
    refs = {}
    for folder in (PUBLIC / "games").iterdir():
        if folder.is_dir() and not folder.is_symlink():
            refs[folder.name] = "\n".join(
                p.read_text(errors="replace") for p in folder.rglob("*")
                if p.suffix in (".js", ".css", ".html", ".json") and not p.is_symlink()
                and p.resolve().is_relative_to(folder.resolve()))
    for p in sorted(PUBLIC.rglob("*")):
        ext = p.suffix[1:].lower()
        if ext not in lib.SUPPORTED or not p.is_file() or p.resolve() != p:
            continue
        rel = p.relative_to(PUBLIC).as_posix()
        parts = rel.split("/")
        games = {k for k, text in refs.items() if "/" + rel in text}
        if parts[0] in ("games", "game-previews"):
            games.add(re.sub(r"-(128|224)$", "", Path(parts[1]).stem))
        group = lib.kind(ext)
        if rel.startswith("shared/actors/"):
            group = "角色"
        if rel.startswith("games/windbell/") and ext == "webp" and (
                p.stem.endswith(("-arm", "-n")) or p.with_name(p.stem + "-arm.webp").is_file()):
            group = "材质"
        yield "public/" + rel, p, dict(name=p.stem, kind=group, collection="Arena",
                                     location="public/" + rel, tags="/".join(parts[:-1]),
                                     games=[titles.get(k, k) for k in sorted(games)])


def sources():
    yield from game_files()
    if not gallery.LOCAL:
        titles = {k: game.card["title"] for k, game in REGISTRY.items()}
        for film in gallery.published_films():
            movie = gallery.ASSETS / film["src"]
            cover = gallery.ASSETS / film["cover"]
            if not movie.is_file() or movie.resolve() != movie:
                continue
            yield "film/" + film["id"], movie, dict(
                name=film["title"], kind="视频", collection="精彩集锦", tags=film.get("episode", ""),
                games=[titles.get(film["id"].split("-")[0], film["game"])], cover=cover if cover.is_file() and cover.resolve() == cover else None)
    inbox = lib.HOME / "inbox"
    inbox.mkdir(exist_ok=True)
    for p in sorted(inbox.rglob("*")):
        if (p.suffix[1:].lower() in lib.SUPPORTED and p.is_file() and p.resolve() == p
                and not any(s.startswith(".") for s in p.relative_to(inbox).parts)):
            rel = p.relative_to(lib.HOME).as_posix()
            yield rel, p, dict(name=p.stem, collection="收件箱", location=rel)


def scan():
    counts = Counter()
    with lib.database() as db:
        prior = {r["origin"]: r for r in db.execute(lib.SELECT + " ORDER BY v.ver")}
        entries = list(pack_items())
        for origin, path, info in sources():
            ext = path.suffix[1:].lower()
            stat = path.stat()
            last = prior.get(origin)
            old = json.loads(last["info"]) if last else {}
            stamp = [stat.st_mtime_ns, stat.st_size, stat.st_ino]
            if old.get("stamp") == stamp and (lib.HOME / last["path"]).is_file():
                rel, digest = last["path"], last["sha"]
            else:
                rel, digest = lib.snapshot(path)
            if cover := info.pop("cover", None):
                info["preview"] = lib.snapshot(cover)[0]
            info.setdefault("kind", lib.kind(ext))
            info.update(license="待核实", size=stat.st_size, filename=path.name, ext=ext, stamp=stamp)
            entries.append((origin, digest, rel, info))
        for entry in entries:
            counts[lib.put(db, *entry)] += 1
    return dict(counts)


if __name__ == "__main__":
    print(scan())
