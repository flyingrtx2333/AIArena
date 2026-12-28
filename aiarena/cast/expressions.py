"""Public acting cues. A face is presentation metadata, never a gameplay action."""

import math
import re

NAMES = {
    "fierce": "认真", "doubt": "质疑", "smug": "得意", "wink": "眨眼",
    "sweat": "心虚", "pout": "委屈", "startle": "吃惊", "laugh": "开怀",
    "sigh": "无奈", "fury": "炸毛", "squeeze": "憋气", "grit": "咬牙",
    "cackle": "笑出泪", "star": "佩服", "blank": "石化", "cry": "泪目",
    "bashful": "害羞", "dizzy": "晕", "love": "心动", "neutral": "平静",
}
MENU = " ".join(k + v for k, v in NAMES.items())
JSON_HINT = "公开台词另填expression选英文名，intensity填0到1。只演台词语气，不暗示隐藏信息。" + MENU
SHORT_HINT = "有对白才在行末追加|@英文名:强度(0到1)，按语气选 " + MENU


def public(data, *, names=NAMES):
    if not isinstance(data, dict):
        return {}
    name = data.get("expression")
    if not isinstance(name, str) or name not in names:
        return {}
    result = {"expression": name}
    value = data.get("intensity")
    if type(value) in (int, float) and 0 <= value <= 1 and math.isfinite(value):
        result["intensity"] = round(value, 2)
    return result


def split(line):
    """Strip only an explicit final |@ tag, never consume an extra move column."""
    tag = re.search(r"[|｜][ \t]*[@＠]([^\r\n|｜]*)$", line.rstrip())
    if not tag:
        return line, {}
    name, _, level = tag[1].replace("：", ":").partition(":")
    try:
        value = float(level)
    except ValueError:
        value = None
    return line[:tag.start()].rstrip(), public({"expression": name.strip(), "intensity": value})


def refresh(player, action):
    """One turn only. Do not retain a previous speaker's expression on silence."""
    player.pop("expression", None)
    player.pop("intensity", None)
    player.update(public(action))
