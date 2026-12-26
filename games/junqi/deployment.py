"""Simultaneous, independent submissions before the first move."""

import re
import time
from concurrent.futures import ThreadPoolExecutor
from random import Random

import connections
from games.junqi import ai
from games.junqi import engine as g
from games.junqi.dialogue import dialogue

RANK = {("雷" if rank == "地雷" else rank[0]): rank for rank in g.ARMY}
# Each row runs from the player's left to right, starting at the front.
FORMATIONS = (
    ("双翼出击", "师工团旅军/炸连司/营旅师炸/工团营/工雷排连雷/雷旗排连排"),
    ("中线强攻", "旅团司工师/连炸军/炸师旅营/团营工/雷连排雷工/排连排旗雷"),
    ("纵深防守", "工营连团旅/师军炸/旅团炸师/营司工/连雷工雷排/雷旗排连排"),
    ("侧翼突袭", "军师工旅营/炸司工/团炸师旅/连营团/工排连雷雷/连排雷旗排"),
)


def parse(response):
    """Choose a base and swaps, or specify every square. Validate after all swaps."""
    command = response.replace("｜", "|").partition("|")[0].strip(" \n\t`'\"")
    parts = command.split()
    if parts and parts[0] in ("1", "2", "3", "4"):
        code = FORMATIONS[int(parts[0]) - 1][1]
        swaps = parts[1:]
    else:
        code, swaps = "".join(parts), []
    if not all(c in RANK or c == "/" for c in code):
        raise ValueError("未知棋子或阵型")
    pieces = [RANK[c] for c in code if c != "/"]
    for pair in swaps:
        if not re.fullmatch(r"\d{1,2}-\d{1,2}", pair):
            raise ValueError("换位格式错误")
        i, j = (g.SLOTS.index(int(x) - 1) for x in pair.split("-"))
        pieces[i], pieces[j] = pieces[j], pieces[i]
    g.validate(pieces)
    return pieces


def prompts(seat, models, first):
    speak = dialogue(models)
    ally = next(s for s in g.team(seat) if s != seat)
    lineup = "，".join(f"{g.NAMES[s]}军是{speak(s)}" for s in g.SEATS)
    options = "\n".join(
        f"{i} {name} {code}" for i, (name, code) in enumerate(FORMATIONS, 1)
    )
    return [
        {
            "role": "system",
            "content": (
                "四国暗棋，四军同时秘密布阵。选适合先后手的阵型，考虑出击、排雷和防守。"
                "只回一行：阵号 可选换位|布雷目的|主力部署目的。换位用格号，如 2 1-5 27-29。"
                "也可用完整25字阵型替代阵号和换位。后两句供观众看，每句限20字。"
                "先说我想用雷封哪条路，再说我希望司令、军长或师长怎样配合。只说目标，不报格号，不提阵号。"
            ),
        },
        {
            "role": "user",
            "content": (
                f"{lineup}。你是{g.NAMES[seat]}军{speak(seat)}，队友是{speak(ally)}，{g.NAMES[first]}军先行。\n"
                "从前线到后方6行，每行从左到右5格，依次编号1至30，阵型略去行营7、9、13、17、19。"
                "旗在27或29，入大本营不能动，雷限后两行，炸不能在第一行。\n" + options
            ),
        },
    ]


def _intent(response):
    # Only the two short, explicitly audience-facing fields go to the initial
    # spectator frame. Never derive a quote from private reasoning or raw commands.
    parts = response.replace("｜", "|").strip().split("|")
    if len(parts) != 3:
        return {}
    return {
        key: text.strip()
        for key, text in zip(("mines", "force"), parts[1:])
        if 2 <= len(text.strip()) <= 32 and not re.search(r"[<>\n\r0-9]", text)
    }


def submit(seat, model, messages, local=None, publish=None, on_done=None):
    started = time.monotonic()
    row = {"model": model, "response": "", "failed": ""}
    usage = {}
    effort = "local"
    pieces = None

    def preview(text):
        # Non-reasoning providers stream the command itself before the intent.
        command, _, intent = text.replace("｜", "|").partition("|")
        if re.fullmatch(r"[\d\s/工排连营团旅师军司旗雷炸-]*", command):
            text = intent
        publish(seat, text.replace("|", " "))

    if model == "local":
        pieces = local
        g.validate(pieces)
    else:
        platform, name = model.split("|", 1)
        try:
            opts = connections.settings(platform, name)
            effort = ai.effort_for(model, opts)
            budget, opts = ai.request_settings(opts, deploy=True)
            text, usage = connections.chat(
                platform,
                connections.token_for(platform, ""),
                name,
                "",
                budget,
                opts,
                preview if publish else None,
                messages=messages,
            )
            row["response"] = text if isinstance(text, str) else ""
            pieces = parse(row["response"])
        except (ValueError, OSError, LookupError, TypeError, AttributeError) as exc:
            # Isolate transport and validation failures. Never substitute a random army.
            usage = getattr(exc, "usage", None) or usage
            row["failure_kind"] = "invalid" if row["response"] else ai.failure_kind(exc)
            row["failed"] = f"{type(exc).__name__} · 布阵未完成"
        ai.record_usage(row, usage)
    # Keep the command, private positions and provider thoughts out of public reports.
    intent = row["response"].replace("｜", "|").partition("|")[2].strip()
    row.update(
        thought=usage.get("_thought")
        or intent.replace("|", " ")
        or row["failed"]
        or "已完成布阵。",
        seconds=round(time.monotonic() - started, 3),
        action={
            "model": model,
            "pieces": pieces,
            "effort": effort,
            "intent": _intent(row["response"]) if pieces else {},
        },
    )
    if on_done:
        on_done(seat, row)
    return row


def decide(state, config, publish=None, on_done=None):
    models = config["models"]
    ready = saved(state, models)
    # Preserve deterministic local practice openings for each seat, including mixed games.
    rng = Random(state["seed"])
    with ThreadPoolExecutor(max_workers=4, thread_name_prefix="junqi-deploy") as pool:
        jobs = {}
        for s in g.SEATS:
            local = g.layout(rng) if "local" in models.values() else None
            if s not in ready:
                jobs[s] = pool.submit(
                    submit,
                    s,
                    models[s],
                    prompts(s, models, state["first"]),
                    local,
                    publish,
                    on_done,
                )
        return {s: job.result() for s, job in jobs.items()}


def saved(state, models):
    return {
        s: row
        for s, row in state.get("pending", {}).items()
        if models[s] == row["model"] and row["pieces"]
    }


def settle(state, actions):
    pending = {**state.get("pending", {}), **actions}
    if any(not pending.get(s, {}).get("pieces") for s in g.SEATS):
        return dict(state, pending=pending), []
    nxt = dict(
        state,
        board=state["board"].copy(),
        players={},
        plans={},
        phase="play",
        active=state["first"],
    )
    for key in ("pending", "seed", "first"):
        nxt.pop(key, None)
    for j, s in enumerate(g.SEATS):
        row = pending[s]
        g.validate(row["pieces"])
        nxt["plans"][s] = row.get("intent", {})
        for i, rank in zip(g.SLOTS, row["pieces"]):
            nxt["board"][30 * j + i] = s + rank
        report = {
            "seat": s,
            "model": row["model"],
            "effort": row["effort"],
            "turn": 0,
            "source": "board",
            "text": "布阵完毕，等待行军。",
        }
        nxt["players"][s] = dict(state["players"][s], report=report)
    return nxt, []
