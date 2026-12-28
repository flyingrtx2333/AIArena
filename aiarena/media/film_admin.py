"""Owner catalog operations and anonymous, per-opening playback counts."""
import fcntl
import hashlib
import json
import os
import re
import sqlite3
import tempfile
import time
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

from aiarena.media import gallery


def metrics():
    gallery.ASSETS.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(gallery.ASSETS / "plays.sqlite")
    db.execute("CREATE TABLE IF NOT EXISTS plays (film TEXT, opening TEXT, at INTEGER, PRIMARY KEY(film,opening))")
    return db


def record(body):
    slug, opening = body.get("id"), body.get("opening")
    if not isinstance(opening, str) or not re.fullmatch("[a-f0-9]{32}", opening):
        raise ValueError("无效播放记录")
    if not any(f["id"] == slug for f in gallery.published_films()):
        raise ValueError("集锦未上架")
    with closing(metrics()) as db, db:
        db.execute("INSERT OR IGNORE INTO plays VALUES (?,?,?)", (slug, opening, int(time.time())))
        return {"ok": True, "plays": db.execute("SELECT count(*) FROM plays WHERE film=?", (slug,)).fetchone()[0]}


def _write(path, data):
    path.parent.mkdir(exist_ok=True, parents=True)
    with tempfile.NamedTemporaryFile("w", dir=path.parent, delete=False) as f:
        tmp = Path(f.name)
        try:
            json.dump(data, f, ensure_ascii=False, indent=2)
            f.write("\n")
            f.flush()
            os.fsync(f.fileno())
            tmp.chmod(0o644)
            tmp.replace(path)
        finally:
            tmp.unlink(missing_ok=True)


def _version(items):
    return hashlib.sha256(json.dumps(items, sort_keys=True).encode()).hexdigest()[:20]


def _check_assets(film):
    for field, ext in (("src", "mp4"), ("cover", "webp")):
        key = film[field]
        if not re.fullmatch(r"[a-f0-9]{20}\." + ext, key) or not (gallery.ASSETS / key).is_file():
            raise ValueError("视频或封面缺失，请重新准备素材")


def preview_cover(key):
    """Only the owner can preview a staged or unlisted cover by its asset key."""
    if not re.fullmatch(r"[a-f0-9]{20}\.webp", key):
        return None
    path = gallery.ASSETS / key
    if path.is_symlink() or not path.is_file():
        return None
    try:
        return path.read_bytes()
    except OSError:
        return None


def manage(body):
    catalog = gallery.CATALOG
    library = gallery.ASSETS / "library"
    lock = os.open(catalog.parent, os.O_RDONLY)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX)
        items = json.loads(catalog.read_text())
        action = body.get("action", "list")
        if action != "list":
            if gallery.LOCAL or _version(items) != body.get("version"):
                raise ValueError("目录已变化或为离线预览，请刷新")
            slug = body["id"]
            if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", slug):
                raise ValueError("无效集锦编号")
            film = next((f for f in items if f["id"] == slug), None)
            source = library / (slug + ".json")
            if action == "add":
                if film or not source.is_file():
                    raise ValueError("素材不存在或已添加")
                film = json.loads(source.read_text())
                if film["id"] != slug:
                    raise ValueError("素材编号不一致")
                _check_assets(film)
                film.pop("hidden", None)
                items.insert(0, film)
            elif not film:
                raise ValueError("找不到集锦")
            elif action == "hide":
                film["hidden"] = True
            elif action == "publish":
                _check_assets(film)
                film.pop("hidden", None)
            elif action == "delete":
                _write(source, film)
                items.remove(film)
            elif action != "edit":
                raise ValueError("无效操作")
            if action in ("add", "publish"):
                film.setdefault("uploadDate", datetime.now(UTC).isoformat(timespec="seconds"))
            if action in ("edit", "add"):
                for field, limit in (("title", 100), ("episode", 30), ("game", 40)):
                    value = body[field].strip()
                    if not 0 < len(value) <= limit:
                        raise ValueError("请填写标题、期数和游戏名，并检查长度")
                    film[field] = value
            _write(catalog, items)
        ids = {f["id"] for f in items}
        available = [json.loads(p.read_text()) for p in sorted(library.glob("*.json")) if p.stem not in ids]
        with closing(metrics()) as db:
            counts = {slug: (total, recent) for slug, total, recent in db.execute(
                "SELECT film,count(*),sum(at>=?) FROM plays GROUP BY film", (int(time.time()) - 86400,)
            )}
        return dict(version=_version(items), available=available, films=[
            dict(f, plays=counts.get(f["id"], (0, 0))[0], day=counts.get(f["id"], (0, 0))[1])
            for f in items
        ])
    finally:
        os.close(lock)
