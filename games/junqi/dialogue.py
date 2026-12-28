"""Spoken player names for Junqi. Board coordinates and move IDs stay internal."""

import re

from aiarena.cast import expressions
from aiarena.models.model_names import speaker_text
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
# Tactics are welcome in the strategy panel, never read them out as small talk.
_DISPATCH = re.compile(
    r"[南西北东][军家边方线路翼境]|中[路线]|[左右]翼|防线|阵脚|步步为营|"
    r"稳扎稳打|稳步推进|迂回穿插|固若金汤|恭候|几时|来犯|虚实|枢纽|要道"
)
# A player describing their own routine move is not conversation. Match
# the opening clause, leaving questions and teasing about another player alone.
_NARRATION = re.compile(
    r"^(?:[左右这那]边|开局|[那我咱再先就来去]|这[回次步]|走这步|走一步|走个|换个|往前){0,5}"
    r"(?:试?探(?:一?探|一?下)?(?:这步|这条|个|一)?(?:路|手|步|那边|这边|口风|虚实|深浅)|"
    r"试(?:试|一下|下)(?:这条路|这步|水|深浅)|"
    r"(?:占|抢|进|入|蹲|躲|守好|稳住?|稳稳占住)(?:一?个|下|进|到)?(?:行?营|铁路口)|"
    r"(?:踩|碰|撞)(?:一脚|一下|下)(?:试试|看看)|"
    r"稳着(?:来|走|推进|调兵)|稳住(?:阵地|防守|局面)|"
    r"(?:往前|继续|向前)?推进(?:探|一|下|[啦呀咯哦，。～~]|$)|"
    r"(?:挪|走|绕)(?:一?[挪走绕下]|[一两]?步)(?:看|试|先|[，。～~]|$))"
)
_ACK = re.compile(
    r"(?:(?:好|嗯|行|知道|放心|收到|稳住?|别慌|没问题)[哈呀啦哒的呢啊了哦，。！、～~,.! ]*)+"
)
_REPOSITION = re.compile(
    r"(?:我|那我|咱)?(?:先|再|就)?(?:挪|换|调|调整)(?:一?下|一?个)?"
    r"(?:位子?|位置|地方|阵型|阵形)[哈呀啦咯啊了哦，。！～~,.! ]*"
)


def narrating(line):
    line = _FACE_START.sub("", line)
    return bool(
        _NARRATION.match(line) or _ACK.fullmatch(line) or _REPOSITION.fullmatch(line)
    )


def spoken(text, speak):
    """Only for newly authored speech. Never rewrite archived quotes or board text."""
    text = _FACE_TAG.sub("", _FACE_START.sub("", text)).strip()
    text = _CALL.sub(lambda m: speak(_DIRECTIONS[m[1]]), text)
    if _DISPATCH.search(text) or narrating(text):
        return ""
    return speak(text)


def _number(match):
    return str(ord(match[0]) - ord("A") + 1)


def dialogue(models):
    actors = {
        seat: key if (key := models.get(seat)) and key != "local" else default
        for seat, default in _LOCAL.items()
    }
    speak = speaker_text(actors)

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
