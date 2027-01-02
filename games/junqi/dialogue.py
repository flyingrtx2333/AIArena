"""Spoken player names for Junqi. Board coordinates and move IDs stay internal."""

import re

from aiarena.cast import expressions
from aiarena.models.model_names import roster, seat_text, speaker_text
from games.junqi import engine as g

# Match the local characters in junqi/performance.js.
_LOCAL = dict(zip(g.SEATS, ("deepseek", "grok", "openai", "gemini")))
_PREFIX = re.compile(r"^\s*(?:[A-J]|10|[1-9])\s*[|｜]\s*")
_PARTIAL = re.compile(r"\s*(?:[A-J]|10|[1-9])\s*")
# Older games used letters both for armies and for choices. Resolve explicit
# choices first, so "选项B" isn't attributed to the player on the west side.
_OPTION = re.compile(
    r"((?:候选(?:项|走法)?|选项|方案|选择|选|编号)\s*)"
    r"([A-J](?:\s*(?:[-~至到、]|还是|或)\s*[A-J])*)(?![a-zA-Z0-9])"
)
_ITEM = re.compile(r"(?<![a-zA-Z0-9])([A-J])(?=项|方案|走法)")
_RANGE = re.compile(r"(?<![a-zA-Z0-9])A\s*[-~至到]\s*J(?![a-zA-Z0-9])")
_NUMBERED = re.compile(
    r"第?(10|[1-9一二三四五六七八九十])号(?=走法|方案|候选|选项|路线)"
)
_CALL = re.compile(
    r"(?:^|(?<=[，。！？、…～~,.!? ]))([南西北东])"
    r"(?:[军家边方线路翼](?=[，,！!？?你别还又挺也太吃敢来慢快]|的[子棋旗])|(?=[，,！!？?靠贴冲摸追你别]|的[子棋旗]))"
)
_FACE_TAG = re.compile(
    r"(?<![a-zA-Z])(?:[（(\[]|@)?(?:" + "|".join(expressions.NAMES) + r")(?:[）)\]])?(?=[，。！？…～~,.!?\s]*$)",
    re.IGNORECASE,
)
_FACE_START = re.compile(
    r"^\s*[(（\[@]?(?:" + "|".join(expressions.NAMES) + r")[)）\]]?(?![a-zA-Z0-9])\s*",
    re.IGNORECASE,
)
_DIRECTIONS = {name: seat for seat, name in g.NAMES.items()}
_LOCATION = re.compile(r"[南西北东][军家边方线路翼境]|中[路线]|[左右]翼")


def spoken(text, speak):
    """Only for newly authored speech. Never rewrite archived quotes or board text."""
    text = _FACE_TAG.sub("", _FACE_START.sub("", text)).strip()
    text = _CALL.sub(lambda m: speak(_DIRECTIONS[m[1]]), text)
    if _LOCATION.search(text):
        return ""
    return speak(text)


def _number(match):
    return str(ord(match[0]) - ord("A") + 1)


def room_names(room, desk):
    """Reserve human nicknames just like the nameplates, without sending them to a model."""
    reserved = [member.get("name", "") for member in room["members"].values()]
    bots = roster(desk, reserved=reserved)
    humans = roster({s: "玩家" for s in g.SEATS if s not in desk}, reserved=bots.values())
    return {**bots, **humans}


def dialogue(models, *, names=None):
    actors = {
        seat: key if (key := models.get(seat)) and key != "local" else default
        for seat, default in _LOCAL.items()
    }
    speak = seat_text(names) if names else speaker_text(actors)

    def render(text, *, streaming=False):
        if not text:
            return text
        if streaming and _PARTIAL.fullmatch(text):
            return ""
        if streaming and _PREFIX.match(text):
            # Some providers stream the final answer directly. The optional
            # third field belongs to the landed piece, not the live analysis.
            text = re.split(r"[|｜]", text, maxsplit=2)[1]
        else:
            text = _PREFIX.sub("", text)
        text = _RANGE.sub("1至10", text)
        text = _OPTION.sub(lambda m: m[1] + re.sub("[A-J]", _number, m[2]), text)
        text = _ITEM.sub(_number, text)
        # A standalone "1号" normally means a player. Here "1号走法" is a move.
        text = _NUMBERED.sub(r"第\1种", text)
        text = re.sub(r"((?:选项|候选|方案|编号|选)\s*(?:10|[1-9]))号", r"\1", text)
        return speak(text)

    return render
