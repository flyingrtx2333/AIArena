"""Rotationally identical terrain. Real star names are landmarks on a fictional map."""

import math
import random

from .founding import SLOTS

# Every template slot has identical production and stellar type across all sectors.
CATALOG = {
    "黄矮星": (
        "太阳系 南门二甲 天仓五 轩辕增十九 鲸鱼座九 波江座八十二 飞马座五十一 天龙座十八",
        [7, 7, 2],
    ),
    "蓝白超巨星": (
        "天津四 参宿七 海石二 明增七 天鹅座P 参宿二 参宿三 参宿一",
        [2, 7, 1],
    ),
    "白矮星": ("天狼星B 南河三B 范马南星 波江座40B 格利泽440", [3, 2, 3]),
    "红巨星": ("大角星 毕宿五 北河三 天枢 西上将", [6, 2, 1]),
    "中子星": ("蟹状星云脉冲星 船帆座脉冲星 杰明伽", [2, 3, 3]),
    "红矮星": ("比邻星 巴纳德星 沃尔夫359 罗丝128 格利泽581 特拉普斯特一", [5, 2, 2]),
    "蓝白主序星": (
        "织女星 牛郎星 北落师门 天狼星A 北河二 轩辕十四 摇光 天璇 天玑",
        [2, 6, 2],
    ),
    "红超巨星": ("参宿四 心宿二 造父四 仙王座VV", [7, 1, 2]),
}
KINDS = list(CATALOG)


SHAPES = ("盘状", "双旋臂", "四旋臂", "椭圆", "星环", "星团")
SIZES = (29, 65, 129, 257, 513, 1025)


def layout(seed, count, width, *, size=None, shape="盘状"):
    """Best-candidate sampling within a wedge, then rotate the whole connected sector."""
    if shape not in SHAPES:
        raise ValueError("未知星图形态")
    if size is not None:
        if type(size) is not int or size not in SIZES or not 4 <= (size-1)//count <= 128:
            raise ValueError("星图规模与帝国数量不匹配")
        width=(size-1)//count
    elif type(width) is not int or not 4 <= width <= 16:
        raise ValueError("每个星区须有 4 至 16 个星系")
    rng = random.Random(seed)
    angle = math.tau / count
    coords = [(12.3, 0.0)]

    def distance(a, b):
        r, t = a
        v, u = b
        return math.hypot(
            r * math.cos(t) - v * math.cos(u), r * math.sin(t) - v * math.sin(u)
        )

    for _ in range(1, width):
        candidates = [
            (math.sqrt(rng.uniform(8, 213)), rng.uniform(-0.49, 0.49) * angle)
            for _ in range(110)
        ]

        def clearance(q):
            r, t = q
            return min(
                2 * r * math.sin(angle / 2 - abs(t)),
                r * 1.28,
                *(distance(q, u) for u in coords),
            )

        coords.append(max(candidates, key=clearance))
    coords.sort(key=lambda q: distance(q, (12.3, 0.0)))
    # Minimal spanning tree inside each sector plus short bypasses.
    edges = set()
    reached = {0}
    while len(reached) < width:
        _, a, b = min(
            (distance(coords[a], coords[b]), a, b)
            for a in reached
            for b in range(width)
            if b not in reached
        )
        edges.add(tuple(sorted((a, b))))
        reached.add(b)
    for a, x in enumerate(coords):
        for b in sorted(
            (b for b in range(width) if b != a), key=lambda b: distance(x, coords[b])
        )[:2]:
            edges.add(tuple(sorted((a, b))))
    across = sorted(
        (distance(x, (r, t + angle)), a, b)
        for a, x in enumerate(coords)
        for b, (r, t) in enumerate(coords)
    )
    bridges = []
    for _, a, b in across:
        if not any(a == u or b == v for u, v in bridges):
            bridges.append((a, b))
        if len(bridges) == 1 + width // 6:
            break
    core = min(range(width), key=lambda j: coords[j][0])
    heights = [rng.uniform(-0.28, 0.28) for _ in coords]
    sky = [
        {
            "id": 0,
            "name": "人马座 A*",
            "kind": "黑洞",
            "p": [0, 0, 0],
            "prod": [7, 7, 5],
            "owner": None,
            "links": [],
            "works": [],
            "guard": 0,
            "linked": False,
        }
    ]
    kinds = KINDS[1:] + rng.choices(KINDS, k=width)
    index = {k: 0 for k in KINDS}
    # Fictional names supplement the fixed landmarks, without changing terrain RNG.
    extra_names = [
        a + b
        for a in "苍玄霜云璇离清岚青紫望晓沧月飞微"
        for b in "辰烬渊庭海屿澜墟川岸泽阙"
    ]
    if width * count > len(extra_names):
        extra_names += [a+b+c for a in "星海北东方极天云" for b in "苍玄霜云璇离清岚青紫望晓沧月飞微" for c in "辰烬渊庭海屿澜墟川岸泽阙"]
    random.Random(seed ^ 0x7A40).shuffle(extra_names)
    # Distribute landmarks over the galaxy rather than concentrating them in one sector.
    starts = {k: rng.randrange(count) for k in KINDS}
    for j, (r, t) in enumerate(coords):
        kind = "黄矮星" if j == 0 else kinds[j - 1]
        names, prod = CATALOG[kind]
        names = names.split()
        for a in range(count):
            i = (a + starts[kind]) % count
            slot = i * width + j + 1
            phi = -math.pi * 0.75 + i * angle + t
            radius = r
            if shape in ("双旋臂", "四旋臂"):
                arms=2 if shape=="双旋臂" else 4
                twist=r*.24
                phi += twist - .76 * math.sin(arms*phi)/arms
            elif shape=="星环":
                radius=7+r*.56
            elif shape=="星团":
                radius=9+(r-9)*.58 + (j%3-1)*2.8
                phi-=t*.42
            name = names[index[kind]] if index[kind] < len(names) else extra_names.pop()
            index[kind] += 1
            sky.append(
                {
                    "id": slot,
                    "name": name,
                    "kind": kind,
                    "p": [
                        round(radius * math.cos(phi), 3),
                        round(heights[j], 3),
                        round(radius * math.sin(phi) * (0.62 if shape=="椭圆" else 1), 3),
                    ],
                    "prod": prod[:],
                    "owner": SLOTS[i] if j == 0 else None,
                    "links": [],
                    "works": [],
                    "guard": 7 if j == 0 else 0,
                    "linked": j == 0,
                }
            )
    sky.sort(key=lambda x: x["id"])

    def link(a, b):
        if b not in sky[a]["links"]:
            sky[a]["links"].append(b)
            sky[b]["links"].append(a)

    for i in range(count):
        start = 1 + i * width
        for a, b in sorted(edges):
            link(start + a, start + b)
        for a, b in bridges:
            link(start + a, 1 + ((i + 1) % count) * width + b)
        link(0, start + core)
    # Equal starting wedges. Non-divisible leftovers are contested core systems.
    extra=(size or len(sky))-len(sky)
    for i in range(extra):
        a=math.tau*i/extra
        slot=len(sky)
        sky.append(dict(id=slot,name=f"核心回廊 {i+1}",kind="白矮星",p=[round(1.8*math.cos(a),3),0,round(1.8*math.sin(a),3)],prod=[3,2,3],owner=None,links=[],works=[],guard=0,linked=False))
        link(0,slot)
        for offset in (0,1):
            link(slot,1+((i*count//extra+offset)%count)*width+core)
    for x in sky:
        x["links"].sort()
    return sky
