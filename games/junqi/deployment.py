"""Simultaneous, independent submissions before the first move."""

import logging
import re
import secrets
import time
from concurrent.futures import ThreadPoolExecutor
from random import Random
from unicodedata import normalize

from aiarena.agents import Agent, Limits, Tool
from aiarena.models import connections
from aiarena.models.model_names import route_key
from games.junqi import ai, general, general_layout, memory, orders, player
from games.junqi import engine as g
from games.junqi.formations import LEGACY as FORMATIONS
from games.junqi.formations import OPENINGS, mirror

RANK = g.SYMBOLS
RETRYABLE = {"invalid", "empty", "budget"}
FAILURES = {
    "invalid": "阵型或换位不合法",
    "empty": "模型未返回阵型",
    "budget": "输出超限，未返回阵型",
    "filtered": "布阵回复被拦截",
    "auth": "模型鉴权失败",
    "credit": "模型额度不足",
    "rate": "请求被限流",
    "config": "模型配置无效",
    "service": "模型服务暂不可用",
}


def _layout(command):
    if command.keys() - {
        "formation",
        "mirror",
        "swaps",
        "mines",
        "force",
        "plan",
        "mind",
    }:
        raise ValueError("未知布阵字段")
    name = command.get("formation")
    flip = command.get("mirror", False)
    swaps = command.get("swaps", [])
    if (
        not isinstance(name, str)
        or type(flip) is not bool
        or not isinstance(swaps, list)
    ):
        raise ValueError("布阵格式错误")
    code = OPENINGS[name][0] if name in OPENINGS else name
    if [len(row) for row in code.split("/")] != [5, 3, 4, 3, 5, 5]:
        raise ValueError("请按六排布阵并略过行营")
    if flip:
        code = mirror(code)
    if any(c not in RANK and c != "/" for c in code):
        raise ValueError("未知棋子")
    pieces = [RANK[c] for c in code if c != "/"]
    for pair in swaps:
        if (
            not isinstance(pair, list)
            or len(pair) != 2
            or any(type(i) is not int for i in pair)
        ):
            raise ValueError("换位需提供两个格号")
        i, j = (g.SLOTS.index(slot - 1) for slot in pair)
        pieces[i], pieces[j] = pieces[j], pieces[i]
    g.validate(pieces)
    return pieces


def parse(response):
    """Read a human formation or a sealed legacy command, validating all swaps."""
    data = orders.read(response)
    if data is not None:
        return _layout(data)
    command = normalize("NFKC", response).partition("|")[0].strip(" \n\t`'\"")
    # A model may copy the labels from the prompt. Only strip known labels
    # around one unambiguous choice. Never discard an invalid swap.
    command = re.sub(r"^阵号\s*:?\s*(?=[1-4]\b)", "", command)
    if match := re.fullmatch(r"([1-4])\s*(?:可选换位|不换位|无换位)", command):
        command = match[1]
    command = re.sub(r"^([1-4])\s+(?:可选)?换位\s*:?\s*(?=\d)", r"\1 ", command)
    parts = command.split()
    if parts and parts[0] in ("1", "2", "3", "4"):
        # Human clients and historical numeric commands share the original menu.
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


def deploy_tool(*, correction=False):
    """Recovery permits only a named, prevalidated formation."""
    fields = {"formation": {"type": "string"}}
    if correction:
        fields["formation"]["enum"] = list(OPENINGS)
        help_text = "重选一个阵型名，不换位。"
    else:
        fields.update(
            mirror={"type": "boolean"},
            swaps=player._array(player._array(player._number(30), 2, 2), 0, 25),
            plan={"type": "string", "maxLength": 180},
            mind=player._array({"type": "string", "maxLength": 32}, 0, 3),
            mines={"type": "string", "maxLength": 32},
            force={"type": "string", "maxLength": 32},
        )
        help_text = (
            "formation填阵型名或六排编码。mirror左右镜像，swaps为镜像后的格号交换对。"
            "plan私记首手、接应和变招，mind可记性格或承诺。mines、force分别公开简述布雷和主力配合，勿报格号和旗位。"
        )
    return Tool(
        "deploy", help_text, player._fields(fields, "formation"),
        lambda args: (_layout(args), args), terminal=True,
        advisory=("plan", "mind", "mines", "force") if not correction else (),
    )


def _deploy(seat, models, first, correction, send, trace):
    order = g.SEATS[g.SEATS.index(first):] + g.SEATS[:g.SEATS.index(first)]
    agent = Agent(player.identity(seat, models, voice=not correction), {})
    event = {"出手顺序": [g.NAMES[s] for s in order]}
    if correction:
        event["可选阵型"] = {name: hint for name, (_, hint) in OPENINGS.items()}
    else:
        idx = g.SEATS.index(seat)
        event.update({
            "左翼相邻": g.NAMES[g.SEATS[(idx + 1) % 4]],
            "右翼相邻": g.NAMES[g.SEATS[idx - 1]],
            "规则": "首排两角直面两敌，中点通中央铁路。司亡亮旗，军长次强，炸同灭，工可转弯排雷。旗限27或29，本部不动，雷限后两排，炸禁首排。",
            "可布格号": [[i + 1 for i in g.SLOTS if i // 5 == r] for r in range(6)],
            "每种数量": {code: g.ARMY[rank] for code, rank in RANK.items()},
            "编码": "前到后逐排从左向右，跳过行营，用 / 分隔。",
            "方案及取舍": OPENINGS,
        })
    return agent.act(
        event, [deploy_tool(correction=correction)], send,
        instructions="四国暗棋，对家结盟，四军同时秘密布阵。只能提交自己的阵型。",
        limits=Limits(rounds=1), trace=trace, deadline=connections.request_deadline.get(),
    )


def _intent(response):
    # Only the two short, explicitly audience-facing fields go to the initial
    # spectator frame. Never derive a quote from private reasoning or raw commands.
    data = response if isinstance(response, dict) else orders.read(response)
    if data is not None:
        parts = ["", *(orders.clean(data.get(k), 32) for k in ("mines", "force"))]
    else:
        parts = response.replace("｜", "|").strip().split("|")
    if len(parts) != 3:
        return {}
    return {
        key: text.strip()
        for key, text in zip(("mines", "force"), parts[1:])
        if 2 <= len(text.strip()) <= 32
        and not re.search(r"[<>\n\r0-9]|旗在|旗位|左旗|右旗", text)
        and not (key == "mines" and re.search(r"首排|第一排|前排", text))
    }


def submit(seat, lineup, first, local=None, publish=None, *, correction=False, seed=None, policy=None):
    started = time.monotonic()
    model = lineup[seat]
    row = {"model": model, "response": "", "failed": ""}
    usage = {}
    effort = "local"
    pieces = None
    command = {}

    if general.enabled():
        policy = policy or general.current()
        effort = general_layout.LABEL
        row["decision_model"] = policy.model + "-x2"
        try:
            arrange = general.general16.arrange if policy != general.LEGACY else general_layout.arrange
            pieces = arrange(seat, first, secrets.randbits(128) if seed is None else seed)
            row["response"] = "已提交阵型"
        except Exception as exc:
            logging.getLogger(__name__).error("X2 failed (%s)", type(exc).__name__)
            row.update(failure_kind="policy", failed=f"{policy.label} 布阵暂不可用")
    elif model == "local":
        pieces = local
        g.validate(pieces)
    else:
        actual = route_key(model)
        trace = row["requests"] = []

        def send(**params):
            nonlocal usage
            if publish:
                publish(seat, "正在推演布阵…")
            text, usage = ai.agent_chat(actual, opts, opts["budget"], **params)
            return text, usage

        try:
            opts = ai.settings_for(actual)
            effort = ai.effort_for(actual, opts)
            pieces, command = _deploy(seat, lineup, first, correction, send, trace)
            row["response"] = "已提交阵型"
        except (ValueError, OSError, LookupError, TypeError, AttributeError) as exc:
            usage = getattr(exc, "usage", None) or usage
            finish = getattr(exc, "finish", None) or usage.get("_finish")
            if finish in ("length", "max_tokens"):
                kind = "budget"
            elif finish == "content_filter":
                kind = "filtered"
            elif trace and trace[-1].get("error") not in ("transport", "empty"):
                kind = "invalid"
            else:
                kind = ai.failure_kind(exc)
            row.update(failure_kind=kind, failed=FAILURES[kind])
        ai.record_usage(row, usage)
        if (row.get("failure_kind") == "budget" and row["output_tokens"]
                and row["reasoning_tokens"] == row["output_tokens"]):
            row["failed"] = "思考耗尽输出上限，未返回阵型"
    # Keep the command, private positions and provider thoughts out of public reports.
    intent = _intent(command)
    plan = orders.private_text(command.get("plan"), 180)
    row.update(
        thought=" ".join(intent.values()) or row["failed"] or "已完成布阵。",
        seconds=round(time.monotonic() - started, 3),
        action={
            "model": model,
            "pieces": pieces,
            "effort": effort,
            "intent": intent,
            "plan": plan,
            "mind": memory.notes(command.get("mind")),
        },
    )
    return row


def decide(state, config, publish=None, on_done=None, on_retry=None):
    models = config["models"]
    ready = saved(state, models)

    def prepare(seat, local, seed):
        def request(correction=False):
            return submit(seat, models, state["first"], local, publish,
                          correction=correction, seed=seed, policy=general.bound(config))

        row = request()
        if (
            on_retry
            and row.get("failure_kind") == "service"
            and not row.get("input_tokens")
            and not row.get("output_tokens")
            and on_retry(seat, row)
        ):
            # Reuse all sealed formations when just one worker is busy.
            time.sleep(4)
            row = request()
        elif on_retry and row.get("failure_kind") in RETRYABLE and on_retry(seat, row):
            if publish:
                publish(seat, "正在重选阵型…")
            row = request(correction=True)
        if on_done:
            on_done(seat, dict(row, thought=row["failed"] or "已完成布阵。"))
        return row

    # Preserve deterministic local practice openings for each seat, including mixed games.
    rng = Random(state["seed"])
    with ThreadPoolExecutor(max_workers=4, thread_name_prefix="junqi-deploy") as pool:
        jobs = {}
        for s in g.SEATS:
            # Advance even for saved seats so retries keep their original pool.
            seed = rng.getrandbits(128) if general.enabled() else None
            local = g.layout(rng) if seed is None and "local" in models.values() else None
            if s not in ready:
                jobs[s] = pool.submit(prepare, s, local, seed)
        return {s: job.result() for s, job in jobs.items()}


def progress(ready, failed, activity):
    """Shared public projection for live matches and mixed tables. Never expose streams."""
    data = {"ready": ready, "failed": failed}
    if activity:
        pending = {
            s: row for s, row in activity.items() if s not in ready and s not in failed
        }
        data["started"] = {
            s: row["started"] for s, row in pending.items() if "started" in row
        }
        data["retrying"] = [s for s, row in pending.items() if row.get("retrying")]
        data["seconds"] = {
            s: row["seconds"]
            for s, row in activity.items()
            if row.get("seconds") is not None
        }
    return data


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
        if row["effort"] == general_layout.LABEL:
            nxt.setdefault("layoutEngines", {})[s] = row["effort"]
        nxt["plans"][s] = row.get("intent", {})
        memory.store(
            nxt,
            s,
            row["model"],
            row.get("plan"),
            row.get("mind", ()),
        )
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
