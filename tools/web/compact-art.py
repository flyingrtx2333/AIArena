"""Regenerate compact WebP variants of game art and room covers with libwebp."""
from pathlib import Path
from subprocess import check_output, run
import re


def encode(source, target, size, quality):
    target.parent.mkdir(exist_ok=True)
    run(["cwebp", "-quiet", "-m", "6", "-q", str(quality), "-resize", *map(str, size),
         str(source), "-o", str(target)], check=True)


def encode_previews(folder):
    for source in sorted(folder.glob("*.webp")):
        if source.stem.endswith(("-128", "-224")):
            continue
        for width in (128, 224):
            encode(source, source.with_stem(f"{source.stem}-{width}"), (width, 0), 84)


def encode_sprites(folder):
    for source in sorted(folder.glob("*.webp")):
        info = check_output(["webpinfo", str(source)], text=True)
        size = [int(re.search(key + r": (\d+)", info)[1]) // 2 for key in ("Width", "Height")]
        encode(source, folder / "compact" / source.name, size, 88)


if __name__ == "__main__":
    games = Path(__file__).resolve().parents[2] / "public/games"
    encode_previews(games.parent / "game-previews")
    for source in sorted((games.parent / "shared").glob("room-*.webp")):
        compact = source.parent / "compact"
        encode(source, compact / f"{source.stem}-240.webp", (240, 0), 84)
        encode(source, compact / source.name, (480, 0), 84)
    encode_sprites(games / "bubble/cast")
    encode(games / "strike/harbor.png", games / "strike/harbor.webp", (0, 810), 89)
    encode(games / "tycoon/tiles.webp", games / "tycoon/compact/tiles.webp", (768, 768), 88)
    for name in ("materials", "grove", "cast-1", "cast-2", "cast-3"):
        size = (768, 512) if name.startswith("cast-") else (896, 896)
        encode(games / f"tiandao/{name}.webp", games / f"tiandao/compact/{name}.webp", size, 86)
    for source in sorted((games.parent / "shared/actors").glob("*.webp")):
        encode(source, source.parent / "compact" / source.name, (960, 640), 87)
