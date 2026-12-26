"""Stage released MP4 + WebP pairs in COS and publish a verified CDN edition."""

import argparse
import base64
import fcntl
import hashlib
import http.client
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from games.media import CDN, signed_url  # noqa: E402

REFERER = "https://arena.flyingrtx.com/"
BUCKET = "aiarena-media-1304905407"
REGION = "ap-chengdu"
PREFIX = "arena/highlights/"
SSH = os.environ.get("ARENA_COS_SSH", "")
CONTAINER = os.environ.get("ARENA_COS_CONTAINER", "flyingrtx-backend-1")

# The backend also serves other projects. Never inherit its shared COS_BUCKET.
# Only scoped, short-lived PUT and HEAD URLs leave the COS client environment.
SIGN = f"""
import json, os, sys
from qcloud_cos import CosConfig, CosS3Client
def val(name):
    return os.environ["COS_" + name].strip().strip(chr(34)).strip(chr(39))
config = CosConfig(Region={REGION!r}, SecretId=val("SECRET_ID"),
                   SecretKey=val("SECRET_KEY"), Scheme="https")
client = CosS3Client(config)
data = json.load(sys.stdin)
assert data['key'].startswith('arena/highlights/') and '..' not in data['key']
assert data['headers']['x-cos-acl'] == 'private'
print(json.dumps([client.get_presigned_url(Bucket={BUCKET!r}, Key=data['key'],
    Method=method, Expired=1800, Headers=headers, SignHost=True)
    for method, headers in [('PUT', data['headers']), ('HEAD', {{}})]]))
"""


def sign(key, headers):
    if not SSH or SSH.startswith('-') or not re.fullmatch(r'[A-Za-z0-9_.-]+', CONTAINER):
        raise ValueError("Set ARENA_COS_SSH to the site's SSH host alias")
    cmd = shlex.join(["docker", "exec", "-i", CONTAINER, "python", "-c", SIGN])
    r = subprocess.run(["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", SSH, cmd],
                       input=json.dumps({"key": key, "headers": headers}), text=True,
                       stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30)
    if r.returncode:
        raise RuntimeError("The site's COS signer is unavailable")
    urls = [urlsplit(s) for s in json.loads(r.stdout)]
    if len(urls) != 2 or any(
        u.scheme != 'https' or u.hostname != f'{BUCKET}.cos.{REGION}.myqcloud.com'
        or u.path != '/' + key or not u.query for u in urls
    ):
        raise RuntimeError("Unexpected COS endpoint")
    return urls


def upload(path, slug):
    length = path.stat().st_size
    sha, md5 = hashlib.sha256(), hashlib.md5(usedforsecurity=False)
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            sha.update(chunk)
            md5.update(chunk)
    obj = f"{slug}/{sha.hexdigest()[:20]}{path.suffix}"
    headers = {
        "Content-Type": {".mp4": "video/mp4", ".webp": "image/webp"}[path.suffix],
        "Content-MD5": base64.b64encode(md5.digest()).decode(),
        "Cache-Control": "public, max-age=31536000, immutable",
        "x-cos-acl": "private",
        "x-cos-forbid-overwrite": "true",
        "x-cos-meta-sha256": sha.hexdigest(),
    }
    url, check = sign(PREFIX + obj, headers)
    conn = http.client.HTTPSConnection(url.hostname, timeout=180)
    try:
        conn.request("HEAD", check.path + '?' + check.query)
        head = conn.getresponse()
        head.read()
        if head.status == 404:
            with path.open('rb') as f:
                conn.request('PUT', url.path + '?' + url.query, body=f,
                             headers={**headers, 'Content-Length': str(length)})
                res = conn.getresponse()
                error = re.search(rb'<Code>([a-zA-Z0-9.]+)</Code>', res.read())
                if res.status != 200:
                    detail = error[1].decode() if error else 'upload failed'
                    raise RuntimeError(f"COS {res.status} {detail} ({obj})")
            conn.request("HEAD", check.path + '?' + check.query)
            head = conn.getresponse()
            head.read()
        if (head.status != 200 or head.getheader('Content-Length') != str(length)
                or head.getheader('Content-Type') != headers['Content-Type']
                or head.getheader('x-cos-meta-sha256') != sha.hexdigest()
                or head.getheader('ETag', '').strip('"').lower() != md5.hexdigest()):
            raise RuntimeError(f"COS verification failed: HTTP {head.status} ({obj})")
        conn.request("GET", url.path, headers={"Range": "bytes=0-0"})
        if conn.getresponse().status != 403:
            raise RuntimeError(f"COS private access check failed ({obj})")
    finally:
        conn.close()
    print(f"Verified COS  {obj}  {length:,} bytes", flush=True)
    return obj


CATALOG = ROOT / "public/highlights/catalog.json"


def preview(obj, src):
    """Keep a content-addressed copy for non-public listeners only."""
    dst = ROOT / "runs/highlights/preview" / obj.split("/")[-1]
    if not re.fullmatch(r"[a-f0-9]{20}\.(?:webp|mp4)", dst.name):
        raise ValueError("Unexpected preview name")
    dst.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dst.parent) as directory:
        tmp = Path(directory) / dst.name
        shutil.copyfile(src, tmp)
        with tmp.open("rb") as f:
            digest = hashlib.sha256()
            for chunk in iter(lambda: f.read(1024 * 1024), b""):
                digest.update(chunk)
        if not digest.hexdigest().startswith(dst.stem):
            raise ValueError("Preview differs from published content")
        tmp.replace(dst)


def probe(video, cover):
    def inspect(path):
        out = subprocess.check_output([
            "ffprobe", "-v", "error", "-show_chapters", "-show_format", "-show_streams",
            "-of", "json", str(path),
        ])
        return json.loads(out)

    data, picture = inspect(video), inspect(cover)["streams"][0]
    if (picture["codec_name"] not in {"webp", "png", "mjpeg"}
            or picture["width"] * 9 != picture["height"] * 16):
        raise ValueError("A 16:9 PNG, JPEG or WebP cover is required")
    codecs = {s["codec_name"] for s in data["streams"]}
    if video.suffix != ".mp4" or not {"h264", "aac"} <= codecs:
        raise ValueError("An MP4 with H.264 and AAC is required")
    duration = float(data["format"]["duration"])
    chapters = []
    for section in data["chapters"]:
        start = float(section["start_time"])
        text = section.get("tags", {}).get("title", "").strip()
        if not text or start >= duration or (chapters and start <= chapters[-1][0]):
            raise ValueError("Invalid MP4 chapter")
        duel = re.fullmatch(r"ROUND\s+\d+\s+(.+?)\s+VS\s+(.+)", text, re.I)
        chapters.append([start, *duel.groups()] if duel else [start, text])
    if not chapters or chapters[0][0] != 0:
        raise ValueError("MP4 chapter markers must start at zero")
    return round(duration), chapters


def verify(base, obj, path):
    # Check a cold start and a seek near the end, including actual payload bytes.
    canonical = base + "/" + obj
    url = urlsplit(signed_url(canonical))
    target = url.path + "?" + url.query
    size = path.stat().st_size
    conn = http.client.HTTPSConnection(url.hostname, timeout=30)
    try:
        if obj.endswith(".mp4"):
            for offset in (0, size - 4096):
                end = offset + 4095
                conn.request("GET", target, headers={"Range": f"bytes={offset}-{end}", "Referer": REFERER})
                res = conn.getresponse()
                with path.open("rb") as src:
                    src.seek(offset)
                    if (res.status != 206 or res.getheader("Content-Type") != "video/mp4"
                            or res.getheader("Content-Range") != f"bytes {offset}-{end}/{size}"
                            or res.read(4097) != src.read(4096)):
                        raise RuntimeError(f"Video range check failed at {offset} for {obj}")
        else:
            conn.request("GET", target, headers={"Referer": REFERER})
            res = conn.getresponse()
            if (res.status != 200 or res.getheader("Content-Type") != "image/webp"
                    or res.read(size+1) != path.read_bytes()):
                raise RuntimeError(f"Cover check failed for {obj}")
    finally:
        conn.close()
    print(f"Verified HTTPS  {url.hostname}/{obj}", flush=True)
    return canonical


def publish(args):
    slug = args.id
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", slug):
        raise ValueError("Use a lowercase episode ID with hyphens")
    if not all(field.strip() for field in (args.game, args.episode, args.title)):
        raise ValueError("Missing game, episode or title")
    duration, chapters = probe(args.video, args.cover)
    with tempfile.TemporaryDirectory() as work:
        picture = args.cover
        if picture.suffix != ".webp":
            picture = Path(work) / "cover.webp"
            subprocess.run(["cwebp", "-quiet", "-resize", "640", "360", "-q", "90",
                            str(args.cover.resolve()), "-o", str(picture)], check=True)
        video = upload(args.video, slug)
        cover = upload(picture, slug)
        if args.stage:
            return
        entry = dict(id=slug, game=args.game, episode=args.episode, title=args.title,
                     duration=duration, chapters=chapters, src=verify(CDN, video, args.video),
                     cover=verify(CDN, cover, picture))
        preview(video, args.video)
        preview(cover, picture)
    # Lock the directory because the catalog inode changes on each atomic publish.
    fd = os.open(CATALOG.parent, os.O_RDONLY)
    tmp = None
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        items = json.loads(CATALOG.read_text()) if CATALOG.exists() else []
        for i, old in enumerate(items):
            if old["id"] == slug:
                if old == entry:
                    print(f"Already published {args.episode} {args.title}")
                    return
                items[i] = entry
                break
        else:
            items.insert(0, entry)
        with tempfile.NamedTemporaryFile("w", dir=CATALOG.parent, delete=False) as f:
            tmp = Path(f.name)
            json.dump(items, f, indent=2, ensure_ascii=False)
            f.write("\n")
            f.flush()
            os.fsync(f.fileno())
        tmp.chmod(0o644)
        tmp.replace(CATALOG)
    finally:
        if tmp is not None:
            tmp.unlink(missing_ok=True)
        os.close(fd)
    print(f"Published {args.episode} {args.title}")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--game", default="俄罗斯方块")
    for name in ("id", "episode", "title"):
        p.add_argument("--" + name, required=True)
    p.add_argument("--video", type=Path, required=True)
    p.add_argument("--cover", type=Path, required=True)
    p.add_argument("--stage", action="store_true", help="Upload only, without listing")
    try:
        publish(p.parse_args())
    except (ValueError, RuntimeError, OSError, subprocess.SubprocessError, http.client.HTTPException) as exc:
        sys.exit(f"Publish stopped before activation: {exc}")
