"""Simultaneous, independent submissions before the first move."""

import re
import time
from concurrent.futures import ThreadPoolExecutor
from random import Random
from unicodedata import normalize

import connections
from games.junqi import ai, memory, orders, table
from games.junqi import engine as g
from games.junqi.dialogue import dialogue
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
        "listen",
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


def parse(response, *, correction=False):
    """Choose a base and swaps, or specify every square. Validate after all swaps."""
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
        # A correction refers to its displayed menu, including labelled or
        # full-width digits. Historical numeric orders use the legacy menu.
        index = int(parts[0]) - 1
        code = list(OPENINGS.values())[index][0] if correction else FORMATIONS[index][1]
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


def settings_for(model, *, correction=False):
    platform, name = model.split("|", 1)
    opts = connections.settings(platform, name)
    # WorkBuddy HY can use the whole completion on reasoning even when
    # asked for a single digit. Keep the user's explicit preferences intact.
    route, _, family = name.partition(":")
    if (
        platform == "flyingrtx"
        and opts["mode"] == "auto"
        and opts.get("effort", "low") == "low"
        and (correction or (route.startswith("workbuddy_") and family == "hy4.1-flash"))
    ):
        return dict(opts, mode="off")
    return opts


def prompts(seat, models, first, *, correction=False):
    order = g.SEATS[g.SEATS.index(first) :] + g.SEATS[: g.SEATS.index(first)]
    if correction:
        # The referee already validated all four layouts. Don't invite a
        # second square-by-square reconstruction on the recovery request.
        options = "\n".join(
            f"{i} {name}：{hint}"
            for i, (name, (_, hint)) in enumerate(OPENINGS.items(), 1)
        )
        return [
            {
                "role": "system",
                "content": "四国暗棋，四军同时秘密布阵。四套阵型均合法，按先后手选择。只回一个数字1至4，不换位，不解释。",
            },
            {
                "role": "user",
                "content": f"你是{g.NAMES[seat]}军，行动顺序{'→'.join(g.NAMES[s] for s in order)}。\n{options}",
            },
        ]
    speak = dialogue(models)
    ally = next(s for s in g.team(seat) if s != seat)
    lineup = "，".join(f"{g.NAMES[s]}军是{speak(s)}" for s in g.SEATS)
    idx = g.SEATS.index(seat)
    platform = models.get(seat, "").partition("|")[0]
    names_only = connections.is_lan(platform) or platform == "gemini"
    formation = "只填方案名，不抄棋子编码" if names_only else "写方案名或完整六排编码"
    system = (
        "你指挥四国暗棋一军，和对家协同淘汰左右两敌。四军同时秘密布阵，无法看到他人阵型。"
        "候选原阵和镜像均已校验，无需逐格复算。按先后手判断哪翼先受压，选好接应与反击路线即可。"
        "从己方视角，首排左右角能与相邻敌军直接交锋，首排中点通往中央铁路，工兵能沿铁路转弯。"
        "司令阵亡会亮旗，军长次强，炸弹同灭，工兵能排雷。部署时检查第一轮若一翼失守谁能反击，"
        "主力背后安排炸弹或接应，留出行营调度点和工兵出口。避免大子、工兵、炸弹困在大本营。"
        "军旗左右和正前都可能遇袭，兼顾真假旗、雷阵与机动防守，防敌工兵一线拆雷。"
        f"只输出一个 JSON 对象。formation {formation}，mirror 为是否左右镜像的布尔值，"
        "镜像由裁判自动完成，切勿手工重复镜像。swaps 默认填 []，仅有明确战术目的才填镜像后的局部交换格号对，"
        "每对都必须避开行营7、9、13、17、19。不要随意调动旗或地雷。"
        "必填plan，私下写首手、接应和变招条件，最多180字。必填mines和force，分别公开概述布雷意图、主力配合，各不超32字，不报格号和旗位。"
        'mind 是私有数组，严格按["性格 自定棋风和说话习惯","承诺 自定开局配合"]填写，保留性格、承诺两键和空格，替换其余文字。'
    )
    return orders.messages(
        system
        + table.STYLE
        + table.INTERJECT
        + "只填他人先走时的反应，不超18字，不泄露暗子。expression用英文，intensity为0到1。"
        "JSON键依次为formation,mirror,swaps,plan,mines,force,mind,listen。",
        {
            "口吻参考": table.voice(models[seat]),
            "身份": f"{lineup}。你是{g.NAMES[seat]}军{speak(seat)}，队友是{speak(ally)}",
            "出手顺序": [g.NAMES[s] for s in order],
            "左翼相邻": g.NAMES[g.SEATS[(idx + 1) % 4]],
            "右翼相邻": g.NAMES[g.SEATS[idx - 1]],
            "规则": "从前向后六排，每排左至右五格。行营留空且占营免战，军旗限27或29，大本营内不能移动，雷限后两排，炸弹禁首排。",
            "可布格号": [[i + 1 for i in g.SLOTS if i // 5 == r] for r in range(6)],
            "每种数量": {code: g.ARMY[rank] for code, rank in RANK.items()},
            "编码": "六排用 / 分隔，跳过行营，每排依次5、3、4、3、5、5枚。",
            "方案及取舍": OPENINGS,
        },
    )


def _intent(response):
    # Only the two short, explicitly audience-facing fields go to the initial
    # spectator frame. Never derive a quote from private reasoning or raw commands.
    data = orders.read(response)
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


def submit(
    seat, model, messages, local=None, publish=None, *, correction=False, lineup=None
):
    started = time.monotonic()
    row = {"model": model, "response": "", "failed": ""}
    usage = {}
    effort = "local"
    pieces = None

    def preview(_text):
        # The stream can contain the raw formation, private plan or reasoning.
        publish(seat, "正在推演布阵…")

    if model == "local":
        pieces = local
        g.validate(pieces)
    else:
        platform, name = model.split("|", 1)
        try:
            opts = settings_for(model, correction=correction)
            effort = ai.effort_for(model, opts)
            budget = opts["budget"]
            text, usage = connections.chat(
                platform,
                connections.token_for(platform, ""),
                name,
                "",
                budget,
                opts,
                preview if publish else None,
                messages=messages,
                **orders.format_for(platform, correction=correction),
            )
            row["response"] = text.strip() if isinstance(text, str) else ""
            if not row["response"] or usage.get("_finish") in ("length", "max_tokens"):
                raise connections.EmptyReply(
                    {"finish_reason": usage.get("_finish")}, usage, budget
                )
            pieces = parse(row["response"], correction=correction)
        except (ValueError, OSError, LookupError, TypeError, AttributeError) as exc:
            # Isolate transport and validation failures. Never substitute a random army.
            usage = getattr(exc, "usage", None) or usage
            if isinstance(exc, connections.EmptyReply) and exc.finish in (
                "length",
                "max_tokens",
            ):
                kind = "budget"
            else:
                kind = "invalid" if row["response"] else ai.failure_kind(exc)
            row["failure_kind"] = kind
            row["failed"] = FAILURES[kind]
        ai.record_usage(row, usage)
        if (
            row.get("failure_kind") == "budget"
            and row["output_tokens"]
            and row["reasoning_tokens"] == row["output_tokens"]
        ):
            row["failed"] = "思考耗尽输出上限，未返回阵型"
            # Some streams echo private reasoning as truncated content too.
            if (usage.get("_thought") or "").startswith(row["response"]):
                row["response"] = ""
    # Keep the command, private positions and provider thoughts out of public reports.
    intent = _intent(row["response"]) if pieces else {}
    command = orders.read(row["response"]) if pieces else None
    plan = orders.clean((command or {}).get("plan"), 180)
    row.update(
        thought=usage.get("_thought")
        or " ".join(intent.values())
        or row["failed"]
        or "已完成布阵。",
        seconds=round(time.monotonic() - started, 3),
        action={
            "model": model,
            "pieces": pieces,
            "effort": effort,
            "intent": intent,
            "plan": plan,
            "mind": memory.notes((command or {}).get("mind")),
            "listen": table.branches(command or {}, dialogue(lineup or {seat: model}))[
                1
            ],
        },
    )
    return row


def decide(state, config, publish=None, on_done=None, on_retry=None):
    models = config["models"]
    ready = saved(state, models)

    def prepare(seat, local):
        def request(correction=False):
            return submit(
                seat,
                models[seat],
                prompts(seat, models, state["first"], correction=correction),
                local,
                publish,
                correction=correction,
                lineup=models,
            )

        row = request()
        if on_retry and row.get("failure_kind") in RETRYABLE and on_retry(seat, row):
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
            local = g.layout(rng) if "local" in models.values() else None
            if s not in ready:
                jobs[s] = pool.submit(prepare, s, local)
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
        nxt["plans"][s] = row.get("intent", {})
        memory.store(
            nxt,
            s,
            row["model"],
            row.get("plan"),
            row.get("mind", ()),
            row.get("listen"),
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
