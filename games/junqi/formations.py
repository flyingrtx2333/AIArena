"""Layouts are always viewed from the owner's side, front to back."""

# The old numeric commands are also used by saved games and human room clients.
LEGACY = (
    ("双翼出击", "师工团旅军/炸连司/营旅师炸/工团营/工雷排连雷/雷旗排连排"),
    ("中线强攻", "旅团司工师/连炸军/炸师旅营/团营工/雷连排雷工/排连排旗雷"),
    ("纵深防守", "工营连团旅/师军炸/旅团炸师/营司工/连雷工雷排/雷旗排连排"),
    ("侧翼突袭", "军师工旅营/炸司工/团炸师旅/连营团/工排连雷雷/连排雷旗排"),
)

# The descriptions are tradeoffs for the planner, not secret knowledge about an opponent.
OPENINGS = {
    "左翼接力": (
        "军排师工旅/炸司团/师工旅炸/营团连/连雷工连营/雷旗雷排排",
        "左翼军长后有炸弹，司令可经行营转向。三雷围旗，需防工兵沿铁路连拆。",
    ),
    "中线牵制": (
        "师工军团旅/司炸工/连师营炸/团工旅/营连雷雷排/排连排旗雷",
        "军长争中，左侧大子能接应。右后两道雷，留意旗内侧缺口。",
    ),
    "双线伏击": (
        "旅团工师军/工连炸/炸师团司/旅工营/营雷连排雷/雷旗连排排",
        "中路工兵探路，右翼军长与炸弹互保，司令在二线。首轮左翼偏弱。",
    ),
    "中央突击": (
        "师旅司工师/炸工军/团营连炸/旅工团/雷连营雷排/排连雷旗排",
        "司令能直取中枢，军长走右路接应。避免司令盲撞或被炸后暴露军旗。",
    ),
}


def mirror(code):
    return "/".join(row[::-1] for row in code.split("/"))


def local_layout(rng, ranks):
    """Vary both sides, reserve officers and probes without breaking the structure."""
    code, _ = rng.choice(tuple(OPENINGS.values()))
    if rng.randrange(2):
        code = mirror(code)
    pieces = [ranks[c] for c in code if c != "/"]
    for group in (("排长", "连长", "营长"), ("旅长", "团长"), ("师长", "军长")):
        slots = [i for i, rank in enumerate(pieces) if rank in group]
        values = [pieces[i] for i in slots]
        rng.shuffle(values)
        for i, rank in zip(slots, values):
            pieces[i] = rank
    return pieces
