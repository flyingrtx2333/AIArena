"""Mint Tencent CDN Type D URLs only for published AIArena objects."""

import hashlib
import os
from pathlib import Path
import re
import stat
import time

CDN = "https://arena-cdn.flyingrtx.com"
KEY_FILE = Path(os.getenv("ORBIT_CDN_KEY_FILE", "~/.config/star-orbit/arena-cdn.key")).expanduser()
ASSET = re.compile(r"/[a-z0-9]+(?:-[a-z0-9]+)*/[0-9a-f]{20}\.(?:mp4|webp)")


def signed_url(url):
    path = url.removeprefix(CDN)
    if path == url or not ASSET.fullmatch(path):
        raise ValueError("Invalid highlight path")
    with os.fdopen(os.open(KEY_FILE, os.O_RDONLY | os.O_NOFOLLOW), "rb") as f:
        meta = os.fstat(f.fileno())
        if not stat.S_ISREG(meta.st_mode) or meta.st_uid != os.getuid() or meta.st_mode & 0o077:
            raise ValueError("Invalid CDN key permissions")
        key = f.read(64).strip()
    if not re.fullmatch(rb"[a-zA-Z0-9]{32}", key):
        raise ValueError("Invalid CDN signing key")
    # Type D decimal timestamp. The CDN enforces a 600 second lifetime.
    stamp = str(int(time.time()))
    signature = hashlib.sha256(key + (path + stamp).encode("ascii")).hexdigest()
    return f"{url}?sign={signature}&t={stamp}"


def from_lobby(headers, public):
    # Host has already been validated by owner.Access. Do not allow another
    # site to embed our redirect endpoint as an unlimited source of fresh URLs.
    origin = ("https://" if public else "http://") + headers["Host"].lower()
    return (
        headers.get("Referer", "").startswith(origin + "/")
        and headers.get("Sec-Fetch-Site", "same-origin") == "same-origin"
        and headers.get("Origin", origin) == origin
    )
