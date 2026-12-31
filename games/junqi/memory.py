"""Personal notes are model-authored. Battle evidence belongs to the referee."""

import re

from aiarena.agents import intent
from aiarena.cast import expressions
from games.junqi import engine as g
from games.junqi import intelligence, marks, table
from games.junqi.orders import private_text


def directions(seat, players):
    return ["中路", "防守"] + [
        "攻" + g.NAMES[s] for s in g.SEATS if s not in g.team(seat) and players[s]["alive"]
    ]


TRAITS = ("性格", "心情", "承诺", "信心", "压力", "对家信任", *g.NAMES.values())


def notes(raw):
    """Small patches, never an arbitrary model-supplied state object."""
    if not isinstance(raw, list):
        return []
    result = []
    for item in raw[:3]:
        line = private_text(item, 58).strip("「」")
        parts = re.split(r"[：:=\s]+", line, maxsplit=1)
        if len(parts) == 2 and parts[0] in (*TRAITS, "记", "标") and parts[1]:
            result.append(tuple(parts))
        elif line:
            # Unprefixed board observations can only append text. They cannot
            # write arbitrary keys or change a piece's identity.
            result.append(("记", line))
    return result


def _owner(state, seat, book):
    # Legacy frames may predate notebooks but still name the last occupant.
    return book.get("owner") or state["players"].get(seat, {}).get("report", {}).get(
        "model"
    )


def store(state, seat, model, plan, patch=()):
    books = state.get("_books", {})
    book = books.get(seat, {})
    # Replacing a player does not transfer that player's private intentions.
    if _owner(state, seat, book) not in (None, model):
        book = {}
        for key in ("_plans", "_orders", "_marks"):
            state[key] = {s: p for s, p in state.get(key, {}).items() if s != seat}
    book = {**book, "owner": model}
    for key, value in patch:
        if key == "记":
            events = book.get("events", [])
            if not any(line == value for _, line in events):
                book["events"] = [*events[-15:], [state["turn"], value]]
        elif key in TRAITS:
            book[key] = value
    state["_books"] = {**books, seat: book}
    if plan:
        book["plan_as_of"] = state["turn"]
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


def objectives(state, seat, model):
    book = state.get("_books", {}).get(seat, {})
    return book.get("intent", {}) if book.get("owner") == model else {}


def update_intent(previous, patch, observed):
    """Rephrasing punctuation does not start a new objective."""
    current = intent.update(previous, patch, observed)
    if patch.get("goal") and (old := previous.get("goal")):
        def normalized(text):
            return re.sub(r"[\W_]+", "", text)

        if normalized(old["value"]) == normalized(patch["goal"]):
            current["goal"].update(as_of=old["as_of"], confirmed=observed)
    return current


def _position_change(state, seat):
    """Private objectives date from the board seen BEFORE the deciding move."""
    knockout = max((p.get("ko_turn") or 0 for p in state["players"].values()), default=0)
    loss = max((n for n, rank in state.get("_losses", {}).get(seat, ()) if rank in g.RANKS[-4:]), default=0)
    return max(knockout, loss)


def objective_cutoff(state, seat):
    turns = [r[0] for r in state.get("_journal", ()) if r[1] == seat]
    # Reposting the same goal does not extend the four-turn window.
    return max(_position_change(state, seat), turns[-4] if len(turns) >= 4 else 0)


def project(state, seat, model):
    view = g.command_view(state, seat)
    if model != "local":
        # Use only our own deployment slot. A surviving token carries its
        # origin through a move or a successful defence, even after reload.
        tracks = state.get("_tracks", {})
        view["piece_tags"] = {
            i: chr(65 + g.SLOTS.index(origin % 30))
            for i, piece in enumerate(view["board"])
            if piece.startswith(seat)
            and g.ARMY[piece[1:]] > 1
            and (origin := tracks.get(str(i), {}).get("origin", i)) // 30
            == g.SEATS.index(seat)
            and origin % 30 in g.SLOTS
        }
    book = state.get("_books", {}).get(seat, {})
    guesses = state.get("_marks", {}).get(seat, {})
    if _owner(state, seat, book) not in (None, model):
        book = {}
        guesses = {}
        view["plan"] = ""
    intelligence.attach(
        view, state.get("_journal", ()), state.get("_losses", {}).get(seat, ()), seat
    )
    view["marks"] = marks.project(view, guesses, automatic=True)
    view["notes"] = {k: v for k, v in book.items() if k in TRAITS or k == "events"}
    if history := book.get("decisions"):
        view["decisions"] = history
        if (
            book.get("owner") == model
            and book.get("study")
            and history[-1]["步"] == state["turn"] - 1
        ):
            view["study"] = book["study"]
    if current := objectives(state, seat, model):
        view["intent"] = current
    audit = book.get("audit") or {}
    if audit.get("owner") == model and {"turn", "dst", "result"} <= audit.keys():
        last = audit["turn"]
        x = audit["dst"]
        gone = audit["result"] in ("失利", "同归于尽") or any(
            r[0] > last and r[3] == x and r[5] in ("攻克", "同归于尽", "夺旗")
            for r in state.get("_journal", ())
        )
        status = (
            "已折损"
            if gone or not view["board"][x].startswith(seat)
            else ("困于本部，不能再动" if x in g.HQ else "仍在")
        )
        view["last_execution"] = [last, audit["result"], status]
        if not audit.get("renewed", True):
            view["plan"] = ""
    view["journal"] = state.get("_journal", [])
    view["losses"] = dict(state.get("_losses", {}).get(seat, []))
    # Local practice consumes the historical record, not an agent prompt.
    if model == "local":
        return view
    cutoff = objective_cutoff(state, seat)
    if cutoff:
        current = view.get("intent", {})
        archived = {k: v for k, v in current.items()
                    if k in ("goal", "concern") and v["as_of"] < cutoff}
        # A reaffirmed objective survives only while our side is still fighting.
        # Never revive plans written before an elimination or a major loss.
        goal = archived.get("goal")
        if (goal and goal.get("confirmed", -1) >= cutoff
                and goal["as_of"] >= _position_change(state, seat)
                and any(r[0] >= cutoff and r[4] and seat in (r[1], r[4])
                        for r in view["journal"])):
            del archived["goal"]
        if archived:
            view["archived"] = archived
            view["intent"] = {k: v for k, v in current.items() if k not in archived}
        observed = (view["last_execution"][0] - 1 if "last_execution" in view
                    else book.get("plan_as_of", 0))
        if observed < cutoff:
            view["plan"] = ""
        if history and history[-1]["步"] <= cutoff:
            view.pop("study", None)
            view["prior_obsolete"] = True
    return view


def settle(state, seat, order, report, models=None, *, scene=None):
    """Commit public performances after adjudication. The draft is never archived."""
    event = state["log"][0]
    if isinstance(order, dict):
        store(state, seat, order["model"], order.get("plan"), order.get("mind", ()))
        if order.get("agent"):
            # The journal is tied to the seated model and to settled actions.
            # A tool draft or a rejected move must never create a commitment.
            book = state["_books"][seat]
            # This is a one-turn question, independent of long-lived goals.
            book["study"] = order.get("study", "")
            book.pop("focus", None)
            if order.get("focus") in directions(seat, state["players"]):
                book["focus"] = order["focus"]
            if patch := order.get("intent"):
                book["intent"] = update_intent(
                    book.get("intent", {}), patch, event["turn"] - 1
                )
            entry = {
                "步": event["turn"],
                "实际走法": [event["path"][0] + 1, event["path"][-1] + 1],
                "实际结果": event["outcome"],
            }
            if piece := order.get("piece"):
                entry["行动子"] = piece
            if reason := order.get("reason"):
                entry["当时理由"] = reason
            if order.get("plan"):
                entry["当时计划"] = order["plan"]
            if continuation := order.get("continuation"):
                entry["预想下一手"] = continuation
                entry["起格有我子"] = state["board"][continuation[0] - 1].startswith(
                    seat
                )
                src, dst = (n - 1 for n in continuation)
                if entry["起格有我子"]:
                    board = g.view(state, seat)["board"]
                    entry["当时可达"] = dst in g.destinations(board, src)
            book["decisions"] = [*book.get("decisions", [])[-11:], entry]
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
    else:
        g.remember(state, seat, order)
    if isinstance(order, dict) and "scene" in order:
        scene = order["scene"]
        models = order["lineup"]
    # Pending orders from an older game may still carry local dialogue.
    if report.get("model") == "local" or (
        isinstance(order, dict) and order.get("model") == "local"
    ):
        report = {k: v for k, v in report.items() if k not in table.PUBLIC}
    return _publish(state, event, report, models, scene)


def attach_scene(state, event, lineup, scene):
    """A room can receive dialogue after later moves. Never settle a move twice."""
    report = _publish(state, event, event.get("report", {}), lineup, scene, late=True)
    if report:
        event["report"] = report


def _publish(state, event, report, models, scene, *, late=False):
    seat = event["seat"]
    replies = []
    if scene is not None:
        lineup = models
        books = state.get("_books", {}).copy()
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
        for line in scene["lines"]:
            if lineup.get(line["seat"]) == "local":
                continue
            line = table.publish_line(state, line)
            if line["seat"] == seat:
                report = {
                    **report,
                    **({"spoke_last": True} if replies else {}),
                    **{k: v for k, v in line.items() if k not in ("turn", "seat")},
                }
            else:
                replies.append(line)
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
                    x["quip"]
                    for row in state["_journal"]
                    for x in table.journal_chat(row)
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
    fields = (
        "model",
        "audit",
        "plan",
        "mind",
        "agent",
        "focus",
        "continuation",
        "intent",
        "study",
    )
    if row.get("agent"):
        fields += ("piece", "reason")
    return {k: row[k] for k in fields if k in row}
