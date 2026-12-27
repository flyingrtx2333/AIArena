"""Tank radio and faces use only events visible on the last completed frame."""

import math


RADIO_GAP = 3
SPEAKER_GAP = 5

# In descending radio priority. A nearby, still incoming shell only cues a face.
MOMENTS = {
    "kill": ("你刚击毁了一辆敌方坦克", ("smug", "wink", "laugh", "cackle")),
    "self": ("自己的反弹炮弹刚擦身飞过", ("dizzy", "blank", "bashful", "sigh")),
    "hit": ("你刚中了一炮", ("grit", "fury", "pout", "startle")),
    "bank": ("敌人的反弹炮弹刚擦身飞过", ("squeeze", "doubt", "star", "wink")),
    "dodge": ("你刚躲过一发擦身炮弹", ("startle", "wink", "smug", "squeeze", "laugh")),
    "shield_hit": ("护盾刚替你挡了一炮", ("wink", "smug", "sweat", "startle")),
    "close": ("你和敌人刚冲到近身距离", ("grit", "fury", "doubt", "smug")),
    "pickup": ("你刚捡到补给", ("laugh", "wink", "love", "smug")),
    "danger": ("有炮弹贴近", ("squeeze", "sweat", "grit")),
}

TOPICS = {
    "self": "自嘲自己的准头",
    "bank": "点评对手这记反弹的角度",
    "dodge": "打趣没打中你的对手",
    "close": "向近在眼前的对手叫阵",
}


def moment(state, seat):
    tank = state["tanks"][seat]
    if not tank["alive"] or state.get("result"):
        return None
    events = state.get("events", ())
    if any(e["type"] == "kill" and e.get("owner") == seat and e["seat"] != seat for e in events):
        return "kill"
    if state.get("mode") != "ricochet":
        # Periodic storm damage isn't an opponent's shot.
        own = {e["type"] for e in events if e.get("seat") == seat and e.get("cause") != "storm"}
        return next((kind for kind in ("hit", "shield_hit", "pickup") if kind in own), None)
    miss = tank.get("near_miss")
    if miss:
        if miss["owner"] == seat:
            return "self"
        return "bank" if miss["bounces"] else "dodge"
    # Crossing the threshold is an event. Staying close is not.
    if state.get("motion"):
        start = state["motion"][0][1]
        for s, other in state["tanks"].items():
            if s == seat or not other["alive"] or seat not in start or s not in start:
                continue
            gap = math.hypot(tank["x"] - other["x"], tank["y"] - other["y"])
            if gap <= 2 < math.dist(start[seat], start[s]):
                return "close"
    if any(
        (b["owner"] != seat or b.get("bounces"))
        and math.hypot(b["x"] - tank["x"], b["y"] - tank["y"]) < .75
        for b in state["shells"]
    ):
        return "danger"
    return None


def speaker(state):
    """At most one voice. Count actual lines, not unused invitations."""
    turn = state["turn"] + 1
    last = {
        s: t.get("last_radio_turn", state["turn"] if t.get("radio") else -SPEAKER_GAP)
        for s, t in state["tanks"].items()
    }
    if any(turn - prev < RADIO_GAP for prev in last.values()):
        return None
    candidates = []
    for seat in state["seats"]:
        kind = moment(state, seat)
        if kind and kind != "danger" and turn - last[seat] >= SPEAKER_GAP:
            candidates.append((tuple(MOMENTS).index(kind), last[seat], seat))
    return min(candidates)[2] if candidates else None
