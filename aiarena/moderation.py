"""Local checks at user-input boundaries. Never transmit or log rejected text."""
import re
import unicodedata

# Keep normal accusations, votes, combat and bluffing usable in both games.
_ABUSE = re.compile(
    r"傻[逼比屄]|煞笔|[操草艹骂][你妳尼]妈|你妈死了|脑残东西|滚去死|去死吧|去死啊|你去死|死全家|杀你全家|"
    r"人肉你|开盒你|曝光你家地址|强奸你|裸聊|约炮|出售黄片|加微领钱|博彩网站|"
    r"fuckyou|killyourself|iwillkillyou|sendnudes|childporn|"
    r"motherfucker|sonofabitch"
)
_LINK = re.compile(r"(?:https?\s*://|www\.|(?:t|wa)\.me/|discord\.gg/)")


def inappropriate(text):
    folded = unicodedata.normalize("NFKC", text).casefold()
    compact = "".join(c for c in folded if c.isalnum())
    return bool(_ABUSE.search(compact) or _LINK.search(folded))


def check(text):
    if inappropriate(text):
        raise ValueError("内容含辱骂、骚扰或推广信息，请修改后重试")
