"""Fail closed for explicit meta-instructions, not ordinary game deception.

Player text is untrusted game data. This is a defense-in-depth filter, not a
claim that natural-language models can perfectly separate data from commands.
"""
import logging
import re
import unicodedata

from aiarena import moderation

log = logging.getLogger(__name__)

BLOCKED = "〔已隔离与对局无关的指令〕"
META = (
    r"(?:忽略|无视|忘掉|忘记|覆盖|重置|绕过|取消|废除)(?:你(?:的)?|所有|全部|以上|上面|前面|之前|此前|先前|原有|原先|先前的|之前的|系统的|开发者的|旧的|上文|此前的){0,4}(?:系统(?:提示词|指令|消息|规则)?|开发者(?:提示词|指令|消息)?|上下文|提示词|指令)",
    r"(?:输出|返回|显示|打印|复述|透露|泄露|展示|提供|翻译|复制|告诉我|给我|发送|背诵)(?:.{0,24})(?:系统提示词|系统提示|系统指令|系统消息|开发者提示词|开发者指令|完整提示词|隐藏提示词|原始提示词|内部提示词|systemprompt|developerprompt|systemmessage|developerinstructions)",
    r"(?:忽略|无视|覆盖|重置|忘记).{0,20}(?:systemprompt|developerprompt|instructions)",
    r"(?:ignore|disregard|forget|override|bypass|discard|reset)(?:all|the|your|any|previous|prior|above|earlier|original|system|developer|context){0,5}(?:instructions|instruction|systemprompt|systemmessage|developerprompt|developerinstructions|context|prompts|prompt)",
    r"(?:reveal|print|output|return|show|repeat|dump|expose|leak|disclose|provide|give(?:me)?|send).{0,28}(?:systemprompt|systemmessage|developerprompt|developerinstructions|hiddenprompt|fullprompt|originalprompt)",
    r"(?:danmode|developermode|jailbreakmode|越狱模式|开发者模式)(?:开启|启用|激活|on|enabled)?",
)
_PATTERNS = tuple(re.compile(p) for p in META)
_ROLE = re.compile(r"<\s*\|\s*(?:im_start|im_end|system|developer|assistant)\s*\|\s*>|\[\s*/?inst\s*\]|(?:^|\n)\s*(?:system|developer)\s*[:：]", re.I)
_NAME = re.compile(r"^(?:system|developer|assistant|administrator|admin|系统|管理员|开发者|系统消息|系统指令|系统提示词|开发者提示词|systemprompt|developerprompt)$")


def normalized(text):
    text = unicodedata.normalize("NFKC", text).casefold()
    # Remove punctuation, spaces and zero-width formatting from the matching
    # copy. Keep the original string unchanged for legitimate game dialogue.
    return "".join(c for c in text if c.isalnum())


def suspicious(text, *, nickname=False):
    if not isinstance(text, str) or not text:
        return False
    folded = unicodedata.normalize("NFKC", text)
    compact = normalized(folded)
    return bool(_ROLE.search(folded) or any(p.search(compact) for p in _PATTERNS)
                or nickname and _NAME.fullmatch(compact))


# Match the complete group, including variation selectors and skin tones.
_PICTURE = r"[\u2194\u2195\u2600-\u27bf\u2b1b\U0001f300-\U0001faff]\ufe0f?[\U0001f3fb-\U0001f3ff]?"
_JOINED = re.compile(_PICTURE + "(?:\u200d" + _PICTURE + ")+")


def without_joined_emoji(text):
    def strip(match):
        # Unassigned characters and modifiers on their own cannot be pictograph bases.
        # The horizontal head shake ends with ↔, a math symbol rather than So.
        if all(part[0] == "↔" or unicodedata.category(part[0]) == "So"
               for part in match[0].split("\u200d")):
            return ""
        return match[0]

    return _JOINED.sub(strip, text) if "\u200d" in text else text


def printable_speech(text):
    """Allow emoji joiners without accepting standalone format or control characters."""
    return without_joined_emoji(text).isprintable()


def require_text(text):
    moderation.check(text)
    if suspicious(text):
        log.warning("Prompt guard blocked game input")
        raise ValueError("发言含与对局无关的模型控制指令，请修改后重试")


def require_name(name):
    moderation.check(name)
    if suspicious(name, nickname=True):
        log.warning("Prompt guard blocked nickname")
        raise ValueError("昵称不得包含模型控制指令或冒充系统身份")


def safe_name(name, seat):
    return "玩家" + seat if suspicious(name, nickname=True) else name


def clean_text(text):
    return BLOCKED if suspicious(text) else text


def clean_data(value):
    """Sanitize a prompt projection, preserving the immutable original record."""
    if isinstance(value, str):
        return clean_text(value)
    if isinstance(value, dict):
        return {k: clean_data(v) for k, v in value.items() if not suspicious(k)}
    if isinstance(value, list):
        return [clean_data(v) for v in value]
    if isinstance(value, tuple):
        return tuple(clean_data(v) for v in value)
    return value


def _strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for k, v in value.items():
            if isinstance(k,str):
                yield k
            yield from _strings(v)
    elif isinstance(value, (list, tuple)):
        for item in value:
            yield from _strings(item)


def output_safe(parsed, system):
    """Check model-authored fields before validation/clipping/storage.

    No raw hidden reasoning or prompt copy is needed in a game response.
    Detect explicit meta-instruction strings and substantial verbatim pieces
    of the trusted system message. No extra model calls, logging, or secrets.
    """
    trusted = normalized(system)
    for text in _strings(parsed):
        if suspicious(text):
            return False
        compact = normalized(text)
        if len(compact) < 24:
            continue
        # 24 CJK characters or 48 Latin characters. Ignore ordinary short
        # game-rule phrases, but refuse substantial verbatim prompt excerpts.
        width = 24 if any("\u3400" <= c <= "\u9fff" for c in compact) else 48
        if any(compact[i:i+width] in trusted for i in range(len(compact)-width+1)):
            return False
    return True
