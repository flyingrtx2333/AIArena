"""Pure-stdlib isometric voxel snapshot renderer for Wilds vision input."""

import base64
import struct
import zlib

# Top, left, right face base RGB colors per material.
MAT_COLORS = {
    "石": (152, 158, 165),
    "木": (184, 130, 82),
    "灯": (255, 224, 118),
    "瓦": (196, 86, 66),
    "白石": (232, 228, 218),
    "原木": (118, 78, 48),
    "铜瓦": (56, 156, 150),
    "叶": (78, 146, 74),
    "樱花": (236, 166, 190),
}
PLAYER_COLORS = {
    "小栎": (230, 108, 48),
    "阿澈": (26, 138, 162),
    "南星": (158, 86, 182),
}


def _shade(rgb, factor):
    return (
        max(0, min(255, int(rgb[0] * factor))),
        max(0, min(255, int(rgb[1] * factor))),
        max(0, min(255, int(rgb[2] * factor))),
    )


def _chunk(kind, data):
    return (
        struct.pack(">I", len(data))
        + kind
        + data
        + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    )


def _encode_png(width, height, buf):
    raw = bytearray()
    stride = width * 3
    for y in range(height):
        raw.append(0)
        start = y * stride
        raw.extend(buf[start : start + stride])
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + _chunk(b"IHDR", ihdr)
        + _chunk(b"IDAT", zlib.compress(bytes(raw), 6))
        + _chunk(b"IEND", b"")
    )


def _fill_poly(buf, w, h, pts, rgb):
    ys = [p[1] for p in pts]
    min_y = max(0, int(min(ys)))
    max_y = min(h - 1, int(max(ys)))
    r, g, b = rgb
    n = len(pts)
    for y in range(min_y, max_y + 1):
        yf = y + 0.5
        xs = []
        for i in range(n):
            x1, y1 = pts[i]
            x2, y2 = pts[(i + 1) % n]
            if (y1 <= yf < y2) or (y2 <= yf < y1):
                xs.append(x1 + (yf - y1) * (x2 - x1) / (y2 - y1))
        if len(xs) < 2:
            continue
        xs.sort()
        for k in range(0, len(xs) - 1, 2):
            x0 = max(0, int(xs[k]))
            x1 = min(w - 1, int(xs[k + 1]))
            base = y * w * 3
            for x in range(x0, x1 + 1):
                idx = base + x * 3
                buf[idx] = r
                buf[idx + 1] = g
                buf[idx + 2] = b


def render_isometric_png(blocks, players=None, *, size=384):
    """Render a shaded isometric 3D snapshot of the active build area as PNG bytes."""
    players = players or {}
    # Soft daytime sky-to-meadow background.
    buf = bytearray(size * size * 3)
    for y in range(size):
        t = y / max(1, size - 1)
        r = int(166 + (206 - 166) * t)
        g = int(204 + (226 - 204) * t)
        b = int(230 + (236 - 230) * t)
        row = bytes((r, g, b)) * size
        buf[y * size * 3 : (y + 1) * size * 3] = row

    pts_x = [p[0] for p in players.values()]
    pts_z = [p[1] for p in players.values()]
    for bx, bz, _bh, _bm in blocks:
        pts_x.append(bx)
        pts_z.append(bz)
    if not pts_x:
        cx, cz, span = 0.0, 0.0, 12.0
    else:
        min_x, max_x = min(pts_x), max(pts_x)
        min_z, max_z = min(pts_z), max(pts_z)
        cx = (min_x + max_x) * 0.5
        cz = (min_z + max_z) * 0.5
        span = max(10.0, max_x - min_x + 4.0, max_z - min_z + 4.0)

    tile_w = max(8.0, min(28.0, (size * 0.72) / span))
    tile_h = tile_w * 0.5
    box_h = tile_w * 0.65
    ox = size * 0.5
    oy = size * 0.62

    def project(x, z, h):
        dx = x - cx
        dz = z - cz
        sx = ox + (dx - dz) * (tile_w * 0.5)
        sy = oy + (dx + dz) * (tile_h * 0.5) - h * box_h
        return sx, sy

    def draw_cube(x, z, h, rgb, height_scale=1.0):
        bh = box_h * height_scale
        sx, sy = project(x, z, h)
        hw = tile_w * 0.5
        hh = tile_h * 0.5
        top = [(sx, sy - bh - hh), (sx + hw, sy - bh), (sx, sy - bh + hh), (sx - hw, sy - bh)]
        left = [(sx - hw, sy - bh), (sx, sy - bh + hh), (sx, sy + hh), (sx - hw, sy)]
        right = [(sx + hw, sy - bh), (sx, sy - bh + hh), (sx, sy + hh), (sx + hw, sy)]
        _fill_poly(buf, size, size, left, _shade(rgb, 0.80))
        _fill_poly(buf, size, size, right, _shade(rgb, 0.62))
        _fill_poly(buf, size, size, top, _shade(rgb, 1.04))

    # Draw ground plane around center (blue water for z <= -15).
    half = int(min(18, max(6, span * 0.58)))
    gx0, gx1 = int(cx) - half, int(cx) + half
    gz0, gz1 = int(cz) - half, int(cz) + half
    for x in range(gx0, gx1 + 1):
        for z in range(gz0, gz1 + 1):
            sx, sy = project(x, z, 0)
            hw = tile_w * 0.5
            hh = tile_h * 0.5
            if z <= -15:
                color = (62, 132, 184) if (x + z) % 2 == 0 else (56, 124, 174)
            else:
                color = (104, 152, 86) if (x + z) % 2 == 0 else (96, 142, 80)
            diamond = [(sx, sy - hh), (sx + hw, sy), (sx, sy + hh), (sx - hw, sy)]
            _fill_poly(buf, size, size, diamond, color)

    # Painter's algorithm sort: back to front, bottom to top.
    drawables = []
    for bx, bz, bh, bm in blocks:
        drawables.append((bx + bz, bh, 0, bx, bz, bm))
    for name, pos in players.items():
        px, pz = pos[0], pos[1]
        ph = pos[2] if len(pos) > 2 else 1
        drawables.append((px + pz, ph, 1, px, pz, name))
    drawables.sort(key=lambda item: (item[0], item[1], item[2]))

    for _depth, h, kind, x, z, tag in drawables:
        if kind == 0:
            rgb = MAT_COLORS.get(tag, (160, 160, 160))
            draw_cube(x, z, h, rgb)
        else:
            rgb = PLAYER_COLORS.get(tag, (255, 255, 255))
            draw_cube(x, z, h, rgb, height_scale=1.6)
            draw_cube(x, z, h + 1.6, (255, 245, 218), height_scale=0.5)

    return _encode_png(size, size, buf)


def render_isometric_b64(blocks, players=None, *, size=384):
    return base64.b64encode(render_isometric_png(blocks, players, size=size)).decode("ascii")
