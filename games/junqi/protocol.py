"""Format private replay reasons and read archived responses, including old drafts."""

import json
import re
import unicodedata

from games.junqi import orders


REASON_LIMIT = 80


def replay_reason(value):
    text = "" if value is None else str(value)
    text = re.sub(r"[\r\n]+", " ", text)
    text = "".join(c for c in text if unicodedata.category(c) not in ("Cc", "Cs"))
    text = re.sub(r"(?<=\d) *[>＞] *(?=\d)", "→", text)
    text = text.strip()
    limit = REASON_LIMIT
    if len(text) <= limit:
        return text
    # Some JSON transports do not enforce maxLength. Keep complete thoughts
    # when possible, without rejecting an otherwise legal move.
    prefix = text[:limit]
    end = max(prefix.rfind(c) for c in "。！？!?")
    if end >= 0:
        return prefix[: end + 1]
    split = max(prefix.rfind(c) for c in "，,；;")
    return prefix[:split].rstrip() + "…" if split > 0 else prefix


def live_response(text):
    """Only the settled journal can publish a line. A raw draft may have failed validation."""
    if not isinstance(text, str) or not text:
        return text, ""
    try:
        command = orders.read(text)
    except ValueError:
        command = None
    if command is None:
        return ("" if "reason" in text or "say" in text else text), ""
    if "reason" not in command and "say" not in command:
        return text, ""
    command.pop("say", None)
    reason = replay_reason(command.pop("reason", ""))
    return json.dumps(command, ensure_ascii=False), reason
