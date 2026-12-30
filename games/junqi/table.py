"""Read settled public conversation in live games and archived frames."""

import re

from aiarena.cast import expressions
from aiarena.models import characters, model_names, prompt_guard
from games.junqi import engine as g

PUBLIC = ("quip", "to", "reply_to", "expression", "intensity")


_VOICES = {
    "openai": "话少，平时干练，急起来语速会变快",
    "deepseek": "嘴上说着摸鱼，爱替队友解围",
    "qwen": "好胜，输了也说差一点",
    "zhipu": "爱装无辜，心虚时话少",
    "hunyuan": "爱喊队友跟上，遇险就喊支援",
    "nvidia": "惜字如金，两个字就能噎住对手",
    "claude": "笑眯眯地损对手，护着队友",
    "gemini": "嘴快爱抢话，护短爱给对手上压力",
    "kimi": "慢半拍，偶尔冒句冷幽默",
    "minimax": "反应夸张，输了也替队友找补",
    "grok": "爱逗对手，队友急了就帮腔",
    "inkling": "眼尖嘴快，说话总带点笑",
    "solar": "憋着笑，等对手吹完再拆台",
    "meta": "自来熟，起哄时老把自己卖了",
    "mistral": "输了秒认，扭头就要再来",
    "doubao": "嘴甜会哄人，队友急了就安慰",
    "stepfun": "脾气急，翻车了爱自嘲",
    "baichuan": "护短，队友闯祸也帮着找补",
    "yi": "能发个问号就懒得多打字",
    "cohere": "爱拿对手刚说过的话反呛",
    "mimo": "藏不住事，得意全写在嘴上",
}


def voice(model):
    """Keep owner-written personality overrides, never send character lore."""
    actor = model_names.character(model)
    trait = characters.personality(model)
    if trait != characters.DEFAULTS.get(actor):
        return trait[:20]
    return _VOICES.get(actor, trait[:20])


def direct_voice(line, cmd):
    """Keep performance notes separate from words and private tactical facts."""
    note = cmd.get("delivery")
    if (
        isinstance(note, str)
        and re.fullmatch(r"[一-鿿 ，、。！？…；]{2,32}", note)
        and not prompt_guard.suspicious(note)
        and not re.search(r"台词|指令|复述|念出|棋|格号|坐标|本部|军衔|暗子", note)
        and not any(rank in note for rank in g.ARMY)
    ):
        line["_delivery"] = {"delivery": note.strip()}
        strength = cmd.get("intensity")
        if type(strength) in (int, float) and 0 <= strength <= 1:
            line["_delivery"]["intensity"] = round(strength, 2)


def publish_line(state, line):
    """Only the authenticated voice endpoint reads the last few directions."""
    if "_delivery" not in line:
        return line
    public = line.copy()
    note = public.pop("_delivery")
    if note["delivery"] and public.get("quip"):
        key = public.get("id") or f"{public['turn']}:{public['seat']}"
        recent = dict(state.get("_delivery", {}))
        recent[key] = note
        state["_delivery"] = dict(list(recent.items())[-32:])
    return public


def voices(event):
    """Most recent first within a ply. All entries here have already landed."""
    # The actor's line is stored in report even if another speaker
    # addressed them first. This also restores order in older replays.
    report = event.get("report") or {}
    answers = event.get("replies", ())
    actor_last = (
        report.get("spoke_last")
        or report.get("reply_to") == event["turn"]
        and any(r["seat"] == report.get("to") and r.get("quip") for r in answers)
    )
    if actor_last:
        yield event
    for reply in reversed(answers):
        yield {"turn": event["turn"], "seat": reply["seat"], "report": reply}
    if not actor_last:
        yield event


def journal_chat(row):
    if len(row) < 8:
        return
    event = {
        "turn": row[0],
        "seat": row[1],
        "report": {**(row[8] if len(row) > 8 else {}), "quip": row[6], "to": row[7]},
        "replies": row[9] if len(row) > 9 else (),
    }
    for item in reversed(list(voices(event))):
        if (r := item["report"]).get("quip"):
            yield dict(
                turn=row[0],
                seat=item["seat"],
                quip=r["quip"],
                to=r.get("to"),
                **expressions.public(r),
            )


def timeline(state):
    return merge_chat(
        [line for row in state.get("_journal", ()) for line in journal_chat(row)],
        state.get("_talk", ()),
    )


def labels_for(seat):
    return {
        s: ("我" if s == seat else "队友" if s in g.team(seat) else "对手") + g.NAMES[s]
        for s in g.SEATS
    }


def exchanges(state, seat, history=None):
    labels = labels_for(seat)
    for msg in timeline(state) if history is None else history:
        sender, target = msg["seat"], msg.get("to")
        if target and seat not in (sender, target):
            continue
        text = msg.get("quip")
        if isinstance(text, str) and text.strip() and not prompt_guard.suspicious(text):
            yield msg["turn"], labels[sender], labels.get(target, "全桌"), text[:18]


def ally_mention(row):
    return row[1].startswith("队友") and row[2].startswith("我")


def highlight(lines):
    return [
        {"队友点名": row} if ally_mention(row) else row
        for row in lines
    ]


def at_turn(state, visible=None):
    """Reuse the seat's filtered agent history. Refresh from live data between queries."""
    seat = state["active"]
    me = labels_for(seat)[seat]
    lines, earlier = [], []
    addressed_by = set()
    for turn, sender, target, text in exchanges(state, seat) if visible is None else visible:
        age = state["turn"] - turn
        if not 0 <= age <= 2 * len(g.SEATS):
            continue
        row = [turn, sender, target, text]
        if age <= len(g.SEATS):
            lines.append(row)
            if target == me:
                addressed_by.add(sender)
        elif target != "全桌":
            earlier.append((target if sender == me else sender, row))
    # Keep the previous exchange only for a renewed mention. Old requests
    # shouldn't look like fresh invitations, or displace more recent lines.
    thread = [row for other, row in earlier if other in addressed_by]
    recent = (thread[-2:] + lines)[-6:]
    # An addressed teammate may have spoken before a burst of table talk.
    # Keep the latest such line independently of topic classification.
    for row in reversed(lines):
        if ally_mention(row):
            if row not in recent:
                recent = [row, *recent[-5:]]
            break
    return recent


def merge_chat(moves, messages):
    # A late reaction can arrive between two messages on the same turn.
    # Preserve the number of voices already visible when each was sent.
    if not messages:
        return moves
    result = []
    cursor = 0
    for msg in messages:
        while cursor < len(moves) and moves[cursor]["turn"] < msg["turn"]:
            result.append(moves[cursor])
            cursor += 1
        while (
            cursor < len(moves)
            and moves[cursor]["turn"] == msg["turn"]
            and moves[cursor]["seat"] in msg.get("after", "")
        ):
            result.append(moves[cursor])
            cursor += 1
        result.append(msg)
    return result + moves[cursor:]
