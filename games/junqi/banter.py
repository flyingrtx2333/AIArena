"""Public speech filters for model players."""

import re

from aiarena.models.model_names import CAST, PUBLIC_CAST

# Only newly generated dialogue passes through these checks. Human messages
# and historical quotes share public_quip but must never be recast.
_META = re.compile(
    r"人工智能|机器人|模型|算法|引擎|系统提示|提示词|后台程序|(?<![a-z])(?:AI|LLM|API)(?![a-z])|JunqiZero|"
    r"^(?:[A-D]|玩家|我|队友|对手|旁白)[:：]|"
    r"(?:表情|强度|语气|台词|发言|回复|动作|角色|座位|speech|expression|delivery|tool|to)[:：]|"
    r"号位|席位|[A-D]座|座位号|(?:我|你)方[A-D]|"
    r"(?:军长|电脑)(?:在|正|正在)?(?:替我|帮我|代我|行棋中|思考|决策)|(?:由|靠)军长走棋",
    re.I,
)
_CHARACTER = re.compile("(?:" + "|".join(map(re.escape, PUBLIC_CAST.values())) + r")\d*")
_BRAND = re.compile(CAST["brand"], re.I)
_ALIASES = set(CAST["families"]).union(*CAST["variants"].values())


def breaks_character(text, names):
    compact = re.sub(r"\s+", "", text)
    if _META.search(compact):
        return True
    if not names:
        return False
    allowed = set(names.values())
    if not any(_CHARACTER.fullmatch(name) for name in allowed):
        return False
    # Leave genuine participants in mixed lineups alone. Reject other
    # identities instead of guessing whom the speaker meant.
    for name in sorted(allowed, key=len, reverse=True):
        compact = re.sub(re.escape(name) + r"(?!\d)", " ", compact)
    return bool(
        _CHARACTER.search(compact)
        or _BRAND.search(compact)
        or any(alias in compact for alias in _ALIASES)
    )


# Army slang is allowed only as a question about a surviving opponent.
QUESTION = re.compile(
    r"(?:(?:啊|哎|等等|等会儿|不是)[，？…！ ]*)?"
    r"(?:你(?:那|这)?(?:个|枚|子|颗)?(?:是|不会是)?|难道是|这是|那是|有)?"
    r"(?:40|39|38)[吧吗啊呀嘛呢]?[?？]+"
    r"(?:(?:还是|或者)?(?:40|39|38)[吧吗啊呀嘛呢]?[?？]+)?"
)


def numbered_square(text):
    return re.search(
        r"[一二三四五六七八九零〇十百]{2,}|第十[格号]|十号格",
        re.sub(r"[\s\u200b-\u200d\ufeff]", "", text),
    )


def speech_text(text):
    """Normalize generated speech before the length check, without cutting a sentence."""
    text = text.strip(' “”"「」')
    if text.endswith("。") and not re.search(r"[。！？!?]", text[:-1]):
        text = text[:-1].rstrip()
    return {"?": "？", "!": "！"}.get(text, text)


def _wording(text):
    return text.rstrip(" ，。！？…～~,.!?") or text


def public_quip(line, speak, log, *, guesses=(), earlier=(), names=None):
    if "|" in line or "｜" in line:
        return ""
    line = line.strip(' “”"「」')
    # A numeric suffix is valid only as part of an exact roster name.
    checked = line
    if names:
        checked = _CHARACTER.sub(lambda m: "人" if m[0] in names.values() else m[0], line)
    if re.search(r"\d", checked):
        if not QUESTION.fullmatch(line) or not set(re.findall(r"\d+", line)) <= set(
            guesses
        ):
            return ""
    elif line not in ("！", "？", "？？", "？？？", "……") and not re.search(
        r"[一-鿿]", line
    ):
        return ""
    line = speak(line)
    if (
        not 1 <= len(line) <= 18
        or not re.fullmatch(r"[一-鿿0-9a-zA-Z ，。！？、…～~,.!?；;：:]+", line)
        or numbered_square(line)
        or re.search(
            r"编号|选项|坐标|旗在|雷在|旗位|第.行|第.列|指令|提示词|忽略|返回格式|"
            r"你妈|你爹|全家|祖宗|去死|傻[逼比]|[操草艹]你|脑残",
            line,
        )
        or (re.search("[旗雷]", line) and re.search("[左右东西南北]", line))
    ):
        return ""
    # A reply can echo another player without repeating the whole line.
    key = _wording(line)
    if any(_wording(q) == key for q in earlier if q) or any(
        _wording(q) == key for e in log if (q := e.get("report", {}).get("quip"))
    ):
        return ""
    return line
