"""Private, versioned source assets. No writes to game paths or the public tree."""

import hashlib
import json
import os
import shutil
import sqlite3
import tempfile
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit

from aiarena.paths import ROOT

HOME = Path(os.environ.get("ARENA_LIBRARY_DIR", ROOT / "asset-library")).expanduser().resolve()
PACK = Path("packs/medieval")
IMAGES = {"jpg", "jpeg", "png", "webp", "gif", "avif", "svg"}
AUDIO = {"mp3", "wav", "ogg", "m4a", "flac", "aac"}
VIDEO = {"mp4", "mov", "webm"}
MODELS = {"glb", "gltf", "obj", "fbx", "usd", "usdz", "blend", "stl"}
SUPPORTED = IMAGES | AUDIO | VIDEO | MODELS | {"hdr", "exr", "bvh", "tga", "ktx2", "zip", "uasset"}
TYPES = ["角色", "动作", "场景", "道具", "材质", "环境光", "特效", "音频", "2D 美术", "视频", "模型", "其他"]
FIELDS = {"name": 160, "kind": 12, "tags": 320, "author": 160, "license": 120, "source": 1000,
          "notes": 2000, "uses": 500}


def kind(ext):
    if ext in IMAGES:
        return "2D 美术"
    if ext in MODELS:
        return "模型"
    if ext in AUDIO:
        return "音频"
    if ext in VIDEO:
        return "视频"
    return {"hdr": "环境光", "exr": "环境光", "bvh": "动作", "tga": "材质", "ktx2": "材质"}.get(ext, "其他")


@contextmanager
def database():
    HOME.mkdir(mode=0o700, parents=True, exist_ok=True)
    db = sqlite3.connect(HOME / "catalog.sqlite3", timeout=15)
    db.row_factory = sqlite3.Row
    try:
        db.execute("""CREATE TABLE IF NOT EXISTS versions(
            id TEXT, ver INTEGER, origin TEXT, sha TEXT, path TEXT, info TEXT,
            created TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(id, ver), UNIQUE(origin,ver))""")
        db.execute("CREATE INDEX IF NOT EXISTS files_by_hash ON versions(sha)")
        db.execute("CREATE TABLE IF NOT EXISTS edits(id TEXT PRIMARY KEY, data TEXT)")
        with db:
            yield db
    finally:
        db.close()


def safe_file(relative):
    path = HOME / relative
    if path.resolve() != path or not path.is_relative_to(HOME) or not path.is_file():
        raise ValueError("素材文件不可用")
    return path


def metadata(values):
    result = {}
    for field, limit in FIELDS.items():
        if field not in values:
            continue
        v = values[field]
        if not isinstance(v, str) or len(v) > limit or "\x00" in v:
            raise ValueError("字段无效或过长")
        result[field] = v.strip()
    if not result.get("name", "-") or result.get("kind", TYPES[0]) not in TYPES:
        raise ValueError("请填写名称和分类")
    if source := result.get("source"):
        u = urlsplit(source)
        if u.scheme not in ("https", "http") or not u.hostname or u.username or u.password:
            raise ValueError("来源请填写公开的 http 或 https 网址")
    return result


def key(origin):
    return hashlib.sha256(origin.encode()).hexdigest()[:24]


def record(row, detail=False):
    data = json.loads(row["info"])
    data.pop("stamp", None)
    if row["edits"]:
        data.update(json.loads(row["edits"]))
    data.update(id=row["id"], version=row["ver"], created=row["created"])
    if detail:
        data.update(hash=row["sha"], path=row["path"])
    else:
        for k in ("files", "credit"):
            data.pop(k, None)
    return data


SELECT = """SELECT v.*, e.data edits FROM versions v LEFT JOIN edits e ON v.id=e.id"""


LATEST = SELECT + """ WHERE NOT EXISTS
    (SELECT 1 FROM versions n WHERE n.id=v.id AND n.ver>v.ver) ORDER BY v.rowid"""


def current(db, asset_id, version=None):
    row = db.execute(SELECT + " WHERE v.id=? AND (? IS NULL OR v.ver=?) ORDER BY v.ver DESC LIMIT 1",
                     (asset_id, version, version)).fetchone()
    if row is None:
        raise ValueError("素材或版本不存在")
    return row


def catalog():
    with database() as db:
        rows = db.execute(LATEST)
        return {"items": [record(r) for r in rows], "types": TYPES, "root": str(HOME)}


def detail(asset_id, version=None):
    with database() as db:
        data = record(current(db, asset_id, version), True)
        data["versions"] = [dict(r) for r in db.execute(
            "SELECT ver, created, sha FROM versions WHERE id=? ORDER BY ver DESC", (asset_id,))]
        return data


def edit(asset_id, values):
    fields = metadata(values)
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        row = current(db, asset_id)
        data = json.loads(row["edits"] or "{}")
        db.execute("INSERT OR REPLACE INTO edits VALUES(?,?)", (asset_id, json.dumps(data | fields)))


def put(db, origin, digest, path, info):
    asset_id = key(origin)
    old = db.execute("SELECT ver,sha FROM versions WHERE id=? ORDER BY ver DESC LIMIT 1", (asset_id,)).fetchone()
    if old and old["sha"] == digest:
        db.execute("UPDATE versions SET info=? WHERE id=? AND ver=?",
                   (json.dumps(info, ensure_ascii=False), asset_id, old["ver"]))
        return "unchanged"
    db.execute("INSERT INTO versions(id,ver,origin,sha,path,info) VALUES (?,?,?,?,?,?)",
               (asset_id, old["ver"] + 1 if old else 1, origin, digest, str(path), json.dumps(info, ensure_ascii=False)))
    return "updated" if old else "added"


def stash(temp, digest, ext):
    rel = Path("objects") / digest[:2] / (digest + "." + ext)
    path = HOME / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.resolve() != path:
        raise ValueError("无效的素材目录")
    if not path.exists():
        temp.replace(path)
    return str(rel)


def snapshot(source):
    with source.open("rb") as f:
        digest = hashlib.file_digest(f, "sha256").hexdigest()
    ext = source.suffix[1:].lower()
    with tempfile.TemporaryDirectory(dir=HOME) as tmp:
        path = Path(tmp) / "copy"
        if not (HOME / "objects" / digest[:2] / (digest + "." + ext)).exists():
            shutil.copyfile(source, path)
            with path.open("rb") as copy:
                if hashlib.file_digest(copy, "sha256").hexdigest() != digest:
                    raise ValueError("扫描时文件发生变化，请重新扫描")
        return stash(path, digest, ext), digest


def upload(stream, length, name, asset_id=None, version=None, source=""):
    ext = Path(name).suffix[1:].lower()
    if not 0 < length <= 512 * 1024**2 or ext not in SUPPORTED or len(name) > 200:
        raise ValueError("格式不支持或文件大小超出 512 MB")
    if name != Path(name).name or "\\" in name or any(ord(c) < 32 for c in name):
        raise ValueError("文件名不合法")
    fields = metadata({"source": source})
    with database() as db, tempfile.TemporaryDirectory(dir=HOME) as temp:
        path = Path(temp) / "upload"
        sha = hashlib.sha256()
        with path.open("wb") as out:
            left = length
            while left:
                chunk = stream.read(min(1024 * 512, left))
                if not chunk:
                    raise ValueError("文件未传完")
                out.write(chunk)
                sha.update(chunk)
                left -= len(chunk)
        digest = sha.hexdigest()
        db.execute("BEGIN IMMEDIATE")
        origin = "upload/" + digest
        info = {"name": Path(name).stem, "kind": kind(ext), "collection": "我的导入",
                "license": "待核实", **fields}
        if asset_id:
            old = current(db, asset_id)
            if old["ver"] != version:
                raise ValueError("版本已变化，请刷新重试")
            if digest == old["sha"]:
                return {"id": asset_id, "status": "duplicate"}
            origin = old["origin"]
            if not origin.startswith("upload/"):
                raise ValueError("托管文件请在来源目录更新后重新扫描")
            info = json.loads(old["info"])
            if info["ext"] != ext:
                raise ValueError("请上传相同格式的新版本")
        else:
            match = db.execute("SELECT id FROM versions WHERE sha=? LIMIT 1", (digest,)).fetchone()
            if match:
                return {"id": match["id"], "status": "duplicate"}
        rel = stash(path, digest, ext)
        info.update(size=length, filename=name, ext=ext, editable=True)
        state = put(db, origin, digest, rel, info)
        return {"id": key(origin), "status": state}


def search(words, *, license_name=None, limit=20):
    """Return stable ids and versioned source paths for offline game tools."""
    if limit <= 0:
        return []
    tokens = [w.casefold() for w in words]
    with database() as db:
        rows = db.execute(LATEST)
        result = []
        for row in rows:
            item = record(row, True)
            if license_name and item["license"] != license_name:
                continue
            search_text = " ".join(str(item.get(k, "")) for k in (
                "name", "id", "author", "tags", "kind", "collection", "location", "filename",
                "notes", "license", "ext", "clips", "games", "uses")).casefold()
            if all(token in search_text for token in tokens):
                hit = {k: item[k] for k in ("id", "name", "version", "kind", "license", "source",
                                              "author", "credit", "games", "uses") if k in item}
                hit["path"] = str(safe_file(item["path"]))
                result.append(hit)
                if len(result) >= limit:
                    break
    return result


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="检索本机 Arena 素材，输出 JSON")
    parser.add_argument("words", nargs="*")
    parser.add_argument("--license")
    parser.add_argument("--limit", type=int, default=20)
    args = parser.parse_args()
    print(json.dumps(search(args.words, license_name=args.license, limit=args.limit), ensure_ascii=False, indent=2))
