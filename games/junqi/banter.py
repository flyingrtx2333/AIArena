"""Public speech filters for model players."""

import re

from games.junqi import engine as g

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


def public_quip(line, speak, log, *, guesses=(), earlier=(), human=False):
    if "|" in line or "｜" in line:
        return ""
    line = line.strip(' “”"「」')
    if re.search(r"\d", line):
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
        # People may discuss ranks. Models must never volunteer hidden identities.
        or (not human and any(rank in line for rank in g.ARMY if rank != "旗"))
    ):
        return ""
    # A reply can echo another player without repeating the whole line.
    key = _wording(line)
    if any(_wording(q) == key for q in earlier if q) or any(
        _wording(q) == key for e in log if (q := e.get("report", {}).get("quip"))
    ):
        return ""
    return line
