"""Participant-only postgame thread, separate from the immutable action journal."""
import json
import re

from aiarena.models import prompt_guard
from games.mafia import identity


def initialize(db):
    db.execute("""CREATE TABLE IF NOT EXISTS mafia_discussion (
        replay INTEGER, seq INTEGER, message TEXT, PRIMARY KEY(replay, seq))""")


def read(db, mid):
    return [json.loads(row[0]) for row in db.execute(
        "SELECT message FROM mafia_discussion WHERE replay=? ORDER BY seq", (mid,))]


def append(db, mid, message):
    with db:
        db.execute("""INSERT INTO mafia_discussion
            SELECT ?,coalesce(max(seq),0)+1,? FROM mafia_discussion WHERE replay=?""",
            (mid, json.dumps(message, ensure_ascii=False), mid))


def question(state, seat, body, history):
    text = body.get("text")
    if not isinstance(text, str) or not text.strip() or len(text) > 260 or not prompt_guard.printable_speech(text):
        raise ValueError("请输入 1 至 260 字")
    prompt_guard.require_text(text)
    if len(history) >= 120:
        raise ValueError("本局讨论已满")
    row = {"seat": seat, "text": text.strip()}
    identity.annotate(state, row)
    target = body.get("to", "")
    if not isinstance(target, str) or target and (target == seat or target not in state["seats"]):
        raise ValueError("请选择本局其他玩家")
    if target:
        row["to"] = target
    return row


MAX_REPLIES = 12
MAX_PER_MESSAGE = 2


def reply_count(history, seat, models, pending):
    """Charge delivered AI replies, reserving the current wave for its author."""
    def remote(s):
        return "|" in models.get(s, "")

    used = sum(1 for row in history if row.get("to") == seat and remote(row["seat"])
               and not row.get("local") and not row.get("error"))
    if pending:
        author = next((row["seat"] for row in reversed(history) if row["seat"] not in models), None)
        if author == seat:
            used += sum(remote(s) for s in pending)
    return used


def respondents(state, row, models, history):
    """Cheap deterministic routing: no extra model call and no AI-to-AI loop."""
    if row.get("to"):
        return [row["to"]] if row["to"] in models else []
    named = [s for s in row.get("mentions", ()) if s != row["seat"]]
    if named:
        return [s for s in named if s in models][:MAX_PER_MESSAGE]
    text, author = row["text"], row["seat"]
    opening = bool(re.search(r"开局|首[夜轮日]|第一[天夜轮]|一开始", text))
    attack = bool(re.search(r"打我|刀我|杀我|投我|针对我|踩我|怀疑我|攻击我|出我", text))
    day = re.search(r"第\s*(\d+)\s*[天夜轮]", text)
    def affinity(seat):
        score = 0
        for event in state["log"]:
            if event.get("seat") != seat:
                continue
            if opening and event.get("day") != 1 or day and str(event.get("day")) != day[1]:
                continue
            if event.get("secret") and event["type"] != "wolf_chat":
                continue
            if event.get("target") == author:
                score = max(score, 12 if event["type"] in ("wolf_chat", "vote", "hunter") else 4)
            elif not event.get("secret") and author in event.get("mentions", ()):
                score = max(score, 5)
        return score
    eligible = [s for s in state["seats"] if s != author and "|" in models.get(s, "")]
    if attack:
        relevant = [s for s in eligible if affinity(s)]
        if relevant:
            return sorted(relevant, key=affinity, reverse=True)[:MAX_PER_MESSAGE]
    # A short follow-up should stay with the last model that answered; otherwise
    # rotate the conversational floor rather than summon the whole table.
    last = next((m["seat"] for m in reversed(history) if m.get("seat") in eligible
                 and not m.get("error")), None)
    if last and re.search(r"那|所以|但是|可是|刚才|继续|说的", text):
        return [last]
    if not eligible:
        return []
    recent = [m["seat"] for m in history[-8:] if m.get("seat") in eligible and not m.get("error")]
    return [max(eligible, key=lambda s: (-recent.count(s), affinity(s)))]
