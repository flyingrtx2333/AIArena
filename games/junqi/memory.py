"""Personal notes are model-authored. Battle evidence belongs to the referee."""

import re

from aiarena.cast import expressions
from games.junqi import engine as g
from games.junqi import intelligence, marks, protocol, table
from games.junqi.orders import private_text

TRAITS = ("性格", "心情", "承诺", "信心", "压力", "对家信任", *g.NAMES.values())


def notes(raw):
    """Small patches, never an arbitrary model-supplied state object."""
    if not isinstance(raw, list):
        return []
    result = []
    for item in raw[:5]:
        line = private_text(item, 58).strip("「」")
        parts = re.split(r"[：:=\s]+", line, maxsplit=1)
        if len(parts) == 2 and parts[0] in (*TRAITS, "记", "标") and parts[1]:
            result.append(tuple(parts))
        elif re.match(r"[\d一-鿿]", line) and re.search(r"[一-鿿]", line):
            # Unprefixed board observations can only append text. They cannot
            # write arbitrary keys or change a piece's identity.
            result.append(("记", line))
    return result


def _owner(state, seat, book):
    # Legacy frames may predate notebooks but still name the last occupant.
    return book.get("owner") or state["players"].get(seat, {}).get("report", {}).get(
        "model"
    )


def store(state, seat, model, plan, patch=(), listen=None):
    books = state.get("_books", {})
    book = books.get(seat, {})
    # Replacing a player does not transfer that player's private intentions.
    if _owner(state, seat, book) not in (None, model):
        book = {}
        for key in ("_plans", "_orders", "_marks"):
            state[key] = {s: p for s, p in state.get(key, {}).items() if s != seat}
    book = {**book, "owner": model}
    # A response can wait through a few quiet shuffles, but never follows
    # a replacement player. Pre-upgrade one-round entries expire on this move.
    move = state["log"][0] if state.get("log") else {}
    gate = move.get("seat") == seat and move.get("hq") == "gate"
    pending = {
        key: take
        for key, take in book.pop("listen", {}).items()
        if not gate and "gate" not in take and take.get("until", -1) > state["turn"]
    }
    if listen and "静默" in listen:
        pending.clear()
    elif listen:
        for key, take in listen.items():
            if gate:
                if key in table.DEFENSE.values():
                    pending[key] = dict(
                        take, gate=move["path"][-1], until=state["turn"] + 3
                    )
            else:
                pending[key] = dict(take, until=state["turn"] + 12)
    if pending:
        book["listen"] = pending
    for key, value in patch:
        if key == "记":
            events = book.get("events", [])
            if not any(line == value for _, line in events):
                book["events"] = [*events[-15:], [state["turn"], value]]
        elif key in TRAITS:
            book[key] = value
    state["_books"] = {**books, seat: book}
    g.remember(state, seat, plan)


def follow_piece(board, journal, turn, link):
    """Follow the actual survivor from the quoted ply, even after a square is reused."""
    i, side = link["square"], link["side"]
    if len(journal) < turn - link["turn"]:
        return None
    for t, actor, src, dst, _, result, *_ in journal:
        if t <= link["turn"]:
            continue
        if i == src:
            if actor != side or result in ("失利", "同归于尽"):
                return None
            i = dst
        elif i == dst and result != "失利":
            return None
    return i if board[i].startswith(side) else None


def project(state, seat, model):
    view = g.command_view(state, seat)
    book = state.get("_books", {}).get(seat, {})
    guesses = state.get("_marks", {}).get(seat, {})
    if _owner(state, seat, book) not in (None, model):
        book = {}
        guesses = {}
        view.update(plan="", orders=[])
    intelligence.attach(
        view, state.get("_journal", ()), state.get("_losses", {}).get(seat, ()), seat
    )
    view["marks"] = marks.project(view, guesses, automatic=True)
    view["notes"] = {
        k: v for k, v in book.items() if k not in ("owner", "listen", "audit", "social")
    }
    audit = book.get("audit")
    if audit and audit.get("owner") == model:
        last = audit["turn"]
        x = audit["dst"]
        gone = audit["result"] in ("失利", "同归于尽") or any(
            r[0] > last and r[3] == x and r[5] in ("攻克", "同归于尽", "夺旗")
            for r in state.get("_journal", ())
        )
        view["task"] = {
            "时间": last,
            "行动": audit["route"],
            "战果": audit["result"],
            "执行子": "已折损，取消该子后续任务"
            if gone or not view["board"][x].startswith(seat)
            else "困于本部，不能再动"
            if x in g.HQ
            else "仍在",
            "此后己损": [
                [t, r] for t, r in state.get("_losses", {}).get(seat, []) if t >= last
            ],
        }
        changed = False
        if not gone and (path := audit.get("follow")) and path[0] == x + 1:
            target = path[-1] - 1
            journal = state.get("_journal", ())
            change = next(
                (
                    r
                    for r in journal
                    if r[0] > last
                    and (r[2] == target or r[3] == target and r[5] != "失利")
                ),
                None,
            )
            if not change:
                view["follow_path"] = path
            else:
                changed = True
                view["task"]["原目标已变化，重算"] = target + 1
                if change[2] == target:
                    link = {"turn": last, "square": target, "side": change[1]}
                    now = follow_piece(view["board"], journal, state["turn"], link)
                    if now is not None:
                        view["task"]["原目标棋子现格"] = now + 1
        if not audit.get("renewed", True):
            view["plan"] = ""
        elif (gone or changed or x in g.HQ) and view["plan"]:
            view["task"]["原计划待重估"] = view.pop("plan")
            view["plan"] = ""
    view["ready_reactions"] = [
        key
        for key, take in book.get("listen", {}).items()
        if take.get("until", -1) > state["turn"]
    ]
    # A protocol rejection only affects this seat and model for this match.
    view["json_only"] = bool(
        audit and audit.get("json_only") and audit.get("tool_spec") == protocol.VERSION
    )
    view["journal"] = state.get("_journal", [])
    view["losses"] = dict(state.get("_losses", {}).get(seat, []))
    return view


def settle(state, seat, order, report, models=None, *, scene=None):
    """Commit public performances after adjudication. The draft is never archived."""
    event = state["log"][0]
    if isinstance(order, dict):
        listen = order.get("listen")
        # Drafts for a next-turn counter are moot if the attacking piece
        # never survived to threaten the headquarters.
        if order.get("gate_attempt") and event.get("hq") != "gate":
            listen = {"静默": {}}
        store(
            state,
            seat,
            order["model"],
            order.get("plan"),
            order.get("mind", ()),
            listen,
        )
        if audit := order.get("audit"):
            state["_books"][seat]["audit"] = dict(
                audit,
                owner=order["model"],
                turn=state["turn"],
                dst=event["path"][-1],
                result=event["outcome"],
                renewed=bool(order.get("plan")),
            )
        marks.apply_orders(state, seat, order.get("mind", ()))
        report = table.landed(event, order, report, table.previous(state, seat))
    else:
        g.remember(state, seat, order)
        if seat in state.get("_books", {}) and state["_books"][seat].get("listen"):
            state["_books"] = {
                **state["_books"],
                seat: {k: v for k, v in state["_books"][seat].items() if k != "listen"},
            }
    if isinstance(order, dict) and "scene" in order:
        scene = order["scene"]
        models = order["lineup"]
    return _publish(state, event, report, models, scene)


def attach_scene(state, event, lineup, scene):
    """A room can receive dialogue after later moves. Never settle a move twice."""
    report = _publish(state, event, event.get("report", {}), lineup, scene, late=True)
    if report:
        event["report"] = report


def _publish(state, event, report, models, scene, *, late=False):
    seat = event["seat"]
    if scene is not None:
        lineup = models
        # Never inherit a previous occupant's social impressions or pending lines.
        books = {
            s: {k: v for k, v in b.items() if late or k != "listen"}
            for s, b in state.get("_books", {}).items()
        }
        state["_books"] = books
        for speaker, snapshot in scene["updates"].items():
            if late:
                previous = books.get(speaker, {}).get("social", {})
                if previous.get("through", 0) > event["turn"]:
                    continue
                snapshot = dict(snapshot, through=event["turn"])
            if _owner(state, speaker, books.get(speaker, {})) not in (
                None,
                lineup[speaker],
            ):
                if late:
                    continue
                store(state, speaker, lineup[speaker], None)
            prior = state["_books"].get(speaker, {})
            state["_books"][speaker] = dict(
                prior, owner=lineup[speaker], social=snapshot
            )
        replies = []
        for line in scene["lines"]:
            if line["seat"] == seat:
                report = {
                    **report,
                    **({"spoke_last": True} if replies else {}),
                    **{k: v for k, v in line.items() if k not in ("turn", "seat")},
                }
            else:
                replies.append(line)
    else:
        replies = table.interjections(state, report, models)
    if replies:
        event["replies"] = replies
    if report.get("quip") or replies:
        if state.get("_journal"):
            index = event["turn"] - state["turn"] - 1 if late else -1
            state["_journal"][index] = [
                *state["_journal"][index][:6],
                report.get("quip", ""),
                report.get("to"),
                {
                    **expressions.public(report),
                    **({"spoke_last": True} if report.get("spoke_last") else {}),
                    **(
                        {"reply_to": report["reply_to"]}
                        if report.get("reply_to")
                        else {}
                    ),
                },
                *([replies] if replies else []),
            ]
            if late:
                # The human's own line was already visible on submission.
                state["_quips"] = [
                    x["quip"] for row in state["_journal"] for x in table.journal_chat(row)
                ]
                return report
        speech = [
            item["report"]["quip"]
            for item in reversed(list(table.voices({**event, "report": report})))
            if item["report"].get("quip")
        ]
        if speech:
            state["_quips"] = [*state.get("_quips", []), *speech]
    return report


def order(row):
    return {
        k: row[k]
        for k in (
            "model",
            "audit",
            "plan",
            "mind",
            "when",
            "probe",
            "combat",
            "listen",
            "gate_attempt",
        )
        if k in row
    }
