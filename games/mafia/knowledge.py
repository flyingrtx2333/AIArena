"""Common rules and evidence labels. Never infer a role from a player's words."""
import json
from pathlib import Path

from games.mafia import engine as e


BOOK = json.loads((Path(__file__).resolve().parents[2] / "public/games/mafia/rules.json").read_text(encoding="utf-8"))


def standard(state):
    return (state.get("dark") and e.modern(state) and state.get("pack_vote")
            and e.win_rule(state) == "edge")


def enabled(state):
    return state.get("dialogue_version", 1) >= 12 and standard(state)


def sections(size, deck, double_save):
    """Same starting-deck predicates as the web rulebook, independent of the viewer."""
    flags = {"all", *deck["specials"], "sheriff" if size == 12 else "no_sheriff",
             "pack" if deck["wolves"] > 1 else "solo"}
    if "witch" in flags:
        flags.add("double_save" if size == 6 and double_save else "no_save")
    for title, clauses in BOOK.items():
        body = "".join(text for when, text in clauses if flags.issuperset(when.split()))
        if body:
            yield title, body


def public_rules(state):
    deck = state.get("lineup") or e.public_lineup(p["role"] for p in state["players"].values())
    roles = "、".join(e.ROLE_META[r]["name"] for r in deck["specials"])
    rules = sections(len(state["seats"]), deck, state.get("double_save"))
    return (f"公共规则（{len(state['seats'])}人，{deck['wolves']}狼、{deck['villagers']}村民、{roles}）"
            + "".join(f"\n【{title}】{body}" for title, body in rules))


def source(kind):
    if kind in ("speech", "farewell"):
        return "玩家说法"
    if kind == "whisper":
        return "私聊说法"
    if kind in ("seer", "witch", "witch_sight", "wolf_chat"):
        return "私人记录"
    if kind in ("system", "death", "hunter", "fool", "badge", "sheriff", "withdraw",
                "signup", "vote", "election_vote", "pass", "direction"):
        return "公开事实"
    return "其他记录"


def evidence(row):
    """Some engine messages append a free-form player note to a resolved action."""
    text = row.get("text", "")
    separator = {"hunter": "：", "wolf_chat": "：", "seer": "（", "witch": "（"}.get(row["type"])
    if not separator:
        return text, {}
    result, _, note = text.partition(separator)
    if separator == "（":
        note = note.removesuffix("）")
    if not note:
        return result, {}
    label = {"hunter": "玩家说法", "wolf_chat": "私聊说法"}.get(row["type"], "个人备注")
    return result, {label: note}


def quiet_days(rows, day):
    """Count completed, publicly uneventful days, never secret decisions or PK rounds."""
    if day < 3:
        return 0
    voted, changed = set(), set()
    for row in rows:
        if row.get("secret"):
            continue
        if row["type"] == "vote":
            voted.add(row["day"])
        elif row["type"] in ("death", "hunter", "fool", "badge") or (row["type"] == "sheriff" and row.get("target")):
            changed.add(row["day"])
    if day in changed:
        return 0
    unchanged = voted - changed
    n = 0
    while day - n - 1 in unchanged:
        n += 1
    return n
