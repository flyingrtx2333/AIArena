"""Each empire sees only its own intelligence. Free speech never executes orders."""

import re
from collections import Counter
from copy import deepcopy

from games.starorbit.ai import agent, cabinet, strategy
from games.starorbit.ai.grammar import spec
from games.starorbit.simulation import campaign, frontier, incidents
from games.starorbit.simulation.engine import resolve, visible
from games.starorbit.simulation.founding import adopt, opening
from games.starorbit.simulation.world import (
    TREATIES,
    active,
    alliance,
    alliance_brief,
    can_address,
    contact_brief,
    diplomatic_peers,
    emit,
    federation_rules,
    fleet,
    order_limit,
    owned,
    stardate,
    victory_rule,
)

PHASES = {
    "战役决策": "command",
    "自主重议": "replan",
    "战略决策": "action",
    "军令纠错": "retry",
    "联合决策": "joint",
    "确认报价": "confirm",
}


def brief(s, c):
    n = s["nations"][c]
    peers = contact_brief(s, c) or "其他国家" + "".join(diplomatic_peers(s, c)) + "。"
    victory = victory_rule(s) if federation_rules(s) else (
        f"{'单独或正式联盟' if len(s['nations']) > 2 and not s.get('joint') else '单独'}占{s.get('target', 17)}星连续3天即胜。"
    )
    return (
        f"你是{c}国{n.get('nick', '')}，{peers}星历{stardate(s['turn'] + 1)}，"
        f"{victory}"
        f"{alliance_brief(s, c)}"
        f"盟友{alliance(s, c) or '无'}，战争{','.join(s['wars']) or '无'}。领土{owned(s, c)}。"
        f"矿能晶库存{n['bank']}。你有{len(fleet(s, c))}艘战舰。上次目标 {n['plan'] or '暂无'}。\n"
        + incidents.brief(s, c)
        + incidents.battle_brief(s, c)
        + strategy.history(n)
    )


def talk_prompt(s, c, concise=False):
    n = s["nations"][c]
    matters = n.get("dossiers") or [x for x in n["report"] if "→" in x]
    issue = "。".join(matters[-5:]) or "尚无接触"
    facts = "。".join(
        x
        for x in n["report"][-12:]
        if not any(w in x for w in ["→", "报价", "格式错误"])
    )[-125:]
    name = opening(n) if not s["turn"] else ""
    if concise:
        return (
            "只写决定，每项一行，空格分隔。计划 一句制胜意图及关键局势依据。可选：信 收件国 中文原话(多国连写或全)；"
            "换 国 付 求(矿能晶星舰报+数字、图+技术名，赠予求无)；盟 国；和 国；互 国(互不侵犯)；通 国(通行)；密 国(秘密同盟)。勿复述情报，同一协议沿用编号。无风险常规军令可另起一行写快决。\n"
            + brief(s, c)
            + strategy.delta(n)
            + campaign.foreign_brief(s, c)
            + f"近况：{facts}\n外交记录(可能有诈)：{issue}\n{name}"
        )
    return (
        "以第一人称用一句话写自己的计划，说明为了赢你准备怎么做，行首写计划。可随时改变主意。\n"
        "是否主动给别国发信由你决定。每封信独占一行，以信开头，接收件方字母和你想说的话。群聊用多个字母，广播用全。用自然中文表达你的意思。\n"
        "也可发出正式报价，写换、国家字母、愿付物品、索取物品，空格分隔。物品是矿能晶、星、舰、报加数字，图加技术名。赠予索取无。提议结盟写盟加国家字母，停战用和。允许不做外交。\n"
        "每行一项，没有新内容就结束，不要抄录报告。\n"
        + brief(s, c)
        + (campaign.foreign_brief(s, c) if campaign.modern(s) else "")
        + f"最近战况：{facts}\n过往外交（可能撒谎）：{issue}\n{name}"
    )


def military(s, c, mail, compact=False, concise=False):
    n = s["nations"][c]
    parts = []
    for i, num in Counter(f["at"] for f in fleet(s, c)).items():

        def dest(j):
            k = n["known"].get(str(j), {})
            v = k.get("owner") or "空"
            enemy = sum(x for d, x in k.get("ships", {}).items() if d != c)
            x = s["stars"][j]
            if compact:
                prod = "/".join(map(str, x["prod"])) if v == "空" else ""
                return f"{j}{'己' if v == c else v}{'敌' + str(enemy) if enemy else ''}{prod}"
            info = (
                f"({x['name']}·{x.get('kind', '')} {','.join(map(str, x['prod']))})"
                if not v or v == "空"
                else ""
            )
            return (
                str(j)
                + ("己" if v == c else v)
                + (f"敌{enemy}" if enemy else "")
                + info
            )

        parts.append(
            f"{i}有{num}艘→" + ",".join(dest(j) for j in s["stars"][i]["links"])
        )
    if compact:
        tech = " ".join(
            k + "".join(map(str, v)) for k, v in list(n["tech"].items())[-8:]
        )
        intel = " ".join(
            f"{k}{v['owner']}:{sum(v['ships'].values())}"
            for k, v in n["known"].items()
            if v["owner"] not in (None, c)
        )
        return (
            f"每行一令≤{order_limit(s, c)}条，不解释。进 起点 终点 艘数；造 星 艘数 可省略舰型或填写已研发舰型(耗属性和矿、2能、超10部分晶)；"
            "建 星 设施名 矿 能 防(0-5)；研 舰名 攻 防 速 距 探(1-5)；探 星；战/解 国；待。\n"
            + brief(s, c)
            + (
                campaign.foreign_brief(s, c) + campaign.military_brief(s, c)
                if campaign.modern(s)
                else ""
            )
            + f"航线(空可占/矿能晶，越境开战){';'.join(parts)}。敌星国:舰{intel}。舰型攻防速距探{tech}。\n"
        )
    seen = " ".join(
        f"{k}{v['owner']}{sum(v['ships'].values())}舰@{stardate(v['turn'])}"
        for k, v in n["known"].items()
        if v["owner"] not in [c, None]
    )
    if concise:
        by_date = {}
        for k, v in n["known"].items():
            if v["owner"] not in [c, None]:
                by_date.setdefault(v["turn"], []).append(
                    f"{k}{v['owner']}{sum(v['ships'].values())}"
                )
        seen = "；".join(
            stardate(day) + ":" + ",".join(items) for day, items in by_date.items()
        )
        tech = " ".join(k + ":" + "".join(map(str, v)) for k, v in n["tech"].items())
        return (
            brief(s, c)
            + campaign.foreign_brief(s, c)
            + campaign.military_brief(s, c)
            + f"共{len(s['stars'])}星，己占{len(owned(s, c))}。只可沿箭头进军，空可占(星名·类型 矿能晶)，越境开战。\n"
            + (";".join(parts) or "无舰")
            + f"。敌情(日期:星号国舰数){seen}\n来信(可能有诈)：{'；'.join(mail) or '无'}\n"
            + f"可造舰型(攻防速距探)：{tech}。每艘耗属性和矿、2能、超10部分晶，航行至少1能。\n"
            f"按优先级最多{order_limit(s, c)}令，每行一令，不解释，不重发外交阶段的信。进 起点 终点 艘数；造 己星 艘数 默认标准，指定舰型追加已有名称，不写括号，新型先研后造；"
            "研 新舰名 攻 防 速 距 探(1-5)；建 己星 新设施名 矿 能 防(0-5)；探 星号；收 报价编号(确认交割或盟约)；战/和/解/盟 国。无令写待。另可写信 国 原话。"
        )
    return (
        brief(s, c)
        + (
            campaign.foreign_brief(s, c) + campaign.military_brief(s, c)
            if campaign.modern(s)
            else ""
        )
        + f"""舰队起点及可达终点（括号为星名、类型和矿能晶产出，空=中立，出兵可占，进他国即开战）：
{";".join(parts) or "没有舰队"}。敌情(星国舰@日期){seen}
可用舰型（攻防速距探）{",".join(k + "".join(str(x) for x in v) for k, v in list(n["tech"].items())[-8:])}。来信可能有诈：{"；".join(mail) or "无"}。
仅收加编号才接受对方交割或盟约。每艘消耗属性和对应的矿、2能及超过10的晶，航行消耗至少1能。
全图{len(s["stars"])}颗星，目前控制{len(owned(s, c))}颗星。每个起点箭头后的星都是可以直接进军的目标。自行下达军令，每行一条，可重复，最多{order_limit(s, c)}条。创造的舰艇和设施需要独特名字。
进 起点 终点 艘数
造 己方星 艘数（默认标准，例：造 1 2。仅可追加已研发的蓝图名，新型先研后造）
建 己方星 设施名 矿 能 防 (各0-5)
研 舰名 攻 防 速 射程 侦测 (各1-5)
探 星号
收 报价编号
战/和/解/盟 对方字母
信 对方字母 回信原话
待
仅写要执行的军令，自主确定战略。如何实际扩大领土并阻止其他国家取胜？"""
    )


def lines(text):
    text = re.sub(r"[*\x60#]", "", text)
    for line in text.splitlines():
        line = re.sub(r"^\s*(?:[-•]|\d+[.、)）])?\s*", "", line).strip(" 「」。，")
        line = re.sub(r"^(?:战略目标|目标)(?=[：: ])", "计划", line)
        line = re.sub(
            r"^(国名|计划|说明|誓言|信|商|换|盟|和|进|建|研|造|探|收|战|解|待|互|通|密|联|编|调|科|治|谍|议)(?=[：: A-H0-9]|$)[：: ]*",
            r"\1 ",
            line,
        )
        if line.strip():
            yield line.strip()


def confirmed_offers(text, allowed):
    """Only an explicit refusal or complete list of addressed offers is a vote."""
    rows = list(lines(text or ""))
    if rows == ["待"]:
        return "待"
    accepted = []
    for row in rows:
        parts = row.split()
        if len(parts) != 2 or parts[0] != "收" or parts[1] not in allowed:
            return ""
        accepted.append("收 " + parts[1])
    return "\n".join(dict.fromkeys(accepted))


def recognized_decision(phase, text, seat):
    """Reject non-decisions before caching. Legality stays with the simulation."""
    if phase == "talk":
        return bool(text.strip())
    for raw in lines(text):
        line = cabinet.canonical(raw, seat) if phase in ("command", "replan") else raw
        if line == "待" or (phase == "command" and line == "重议"):
            return True
        op, _, args = line.partition(" ")
        if not args:
            continue
        if op == "收":
            return True
        if phase == "confirm":
            continue
        if op in campaign.SPECIAL or op in TREATIES or op in (
            "进", "守", "造", "研", "建", "探", "联", "解", "战", "信", "换", "商"
        ):
            return True
    return False


def normalize(line, s, c):
    op, *args = line.split()
    if frontier.single_orders(s):
        if op == "进":
            line = re.sub(r"^进 (\d+)(?:>|→|->)(\d+) ", r"进 \1 \2 ", line)
        if op == "造":
            if len(args) == 2 and s.get("ruleset", 1) >= 19 and not args[1].endswith("艘"):
                # A missing space is recoverable only with one exact, known blueprint.
                joined = args[1]
                splits = [(joined[:i], joined[i:]) for i in (1, 2)
                          if joined[:i].isdecimal() and joined[i:] in s["nations"][c]["tech"]]
                if len(splits) == 1 and not joined.isdecimal():
                    args[1:] = splits[0]
            if len(args) == 4 and args[0] == "己星" and args[1].isdecimal():
                args = args[1:]
            if len(args) == 3 and args[2].isdecimal() and not args[1].isdecimal():
                args[1], args[2] = args[2], args[1]
            if (
                len(args) == 3
                and args[2] == "标准舰"
                and args[2] not in s["nations"][c]["tech"]
            ):
                args[2] = "标准"
    if frontier.ports_enabled(s) and op == "进":
        # Explicit labels from e.g. “进 2 起 5 7 突击”. Keep every supplied numeral.
        move = re.fullmatch(
            r"进 (?:起 )?(\d+) (?:起 |至 |终 )?(\d+) (\d+)(?: (突击|集火|防御|侦察|撤退))?",
            line,
        )
        if move:
            args = [a for a in move.groups() if a]
    if op in ("造", "进", "探", "建", "研"):
        land = owned(s, c)
        for j, v in enumerate(args):
            if v in ("己方星", "本星", "己星", "星号") and j == 0 and len(land) == 1:
                args[j] = str(land[0])
            elif re.fullmatch(r"(?:星|星系|矿|能|防|攻|速|射程|侦测)?\d+[星艘]?", v):
                args[j] = re.search(r"\d+", v)[0]
    if op == "造" and len(args) == 3:
        tech = s["nations"][c]["tech"]
        key = args[2]
        if (
            key not in tech
            and (key[0], key[-1]) in (("[", "]"), ("【", "】"), ("「", "」"))
            and key[1:-1] in tech
        ):
            args[2] = key[1:-1]
    if (
        op in ("战", "盟", "解", "和", "互", "通", "密", "联", "信", "商", "换")
        and args
    ):
        args[0] = args[0].strip("国，:：").upper()
    return " ".join([op] + args)


def letter(s, c, line, events):
    parts = line.split(maxsplit=2)
    if len(parts) != 3:
        return False
    _, dest, words = parts
    public = dest in ("全", "全部", "所有", "ALL", "公开", "全体")
    if not public and s.get("ruleset", 1) >= 20 and not set(dest) <= set(diplomatic_peers(s, c)):
        return False
    dest = "".join(
        d for d in s["nations"] if d != c and (public or d in dest) and active(s, d)
    )
    if not dest or words in ["原话", "发言", "回信原话"]:
        return False
    if any(
        e.get("to") == dest and e["c"] == c and e.get("body") == words[:300]
        for e in events
    ):
        return True
    head = f"{c} → {'全体' if public else dest}"
    events.append(
        {
            "kind": "broadcast" if public else "mail",
            "c": c,
            "private": "" if public else c + dest,
            "at": None,
            "to": dest,
            "body": words[:300],
            "text": head + "　" + words[:300],
        }
    )
    return True


def open_round(snapshot, answers):
    s = deepcopy(snapshot)
    events = []
    offers = {}
    for c, ans in answers.items():
        n = s["nations"][c]
        for raw in lines(ans.get("complete", ans["text"])):
            line = normalize(raw, s, c)
            op, *a = line.split()
            if not a:
                continue
            if (op == "换" or op in TREATIES) and not can_address(s, c, a[0]):
                emit({"events": events}, "invalid", f"{line} · 尚未接触该国，不能定向外交", c, private=c)
                continue
            if op == "商" and frontier.commerce(s) and len(a) == 3:
                if not frontier.valid_goods(a[1], a[2]) or not frontier.contacted(
                    s, c, a[0]
                ):
                    emit(
                        {"events": events},
                        "invalid",
                        f"{line} · 商约条款无效或未探明对方星系",
                        c,
                        private=c,
                    )
                    continue
                op = "换"
                a = [a[0], "商" + a[1], "商" + a[2]]
            if (
                (op == "国名" or (op in (c, c + "国") and len(a) == 3))
                and s["turn"] == 0
                and a[0] not in ["中文国号", "名称"]
            ):
                if "choices" in n or "prefix" not in n:
                    adopt(n, c, a)
            elif op == "誓言" and frontier.commerce(s) and not s["turn"]:
                n.setdefault("motto", " ".join(a)[:24])
            elif op == "计划" and any("\u4e00" <= ch <= "\u9fff" for ch in "".join(a)):
                n["plan"] = " ".join(a)[:140]
            elif op == "说明" and a and campaign.modern(s):
                n["rationale"] = {"day": s["turn"] + 1, "text": " ".join(a)[:160]}
            elif op == "信":
                if not letter(s, c, line, events) and s.get("ruleset", 1) >= 20:
                    emit({"events": events}, "invalid", "私信未送达 · 请检查内容和已接触国名单", c, private=c)
            elif (
                (op == "换" and len(a) == 3 or op in TREATIES and len(a) == 1)
                and active(s, a[0])
                and a[0] != c
            ):
                d = a[0]
                give, take = a[1:] if op == "换" else [op, op]
                if (give == take and op == "换") or [
                    c,
                    d,
                    give,
                    take,
                ] in offers.values():
                    continue
                oid = c + str(1 + sum(1 for k in offers if k.startswith(c)))
                offers[oid] = [c, d, give, take]
                desc = (
                    f"三日商约，每日给{give[1:]}换{take[1:]}"
                    if give.startswith("商")
                    and take.startswith("商")
                    and frontier.commerce(s)
                    else f"给{give}换{take}"
                    if op == "换"
                    else ("提议结盟" if op == "盟" else "请求" + TREATIES[op])
                )
                events.append(
                    {
                        "kind": "offer",
                        "c": c,
                        "to": d,
                        "at": None,
                        "private": c + d,
                        "offer": oid,
                        "text": f"{c} → {d}　{desc} · 报价{oid}",
                    }
                )
    for c, n in s["nations"].items():
        if "choices" in n:
            adopt(n, c, [])
    return s, events, offers


def parse(s, c, answer, *, trace=None):
    seq = []
    letters = []
    bad = []
    for raw in lines(answer.get("complete", answer["text"])):
        line = normalize(raw, s, c)
        op = line.split()[0]
        if op == "说明" and campaign.modern(s):
            continue
        if op == "信":
            if not letter(s, c, line, letters):
                bad.append(raw)
        elif (
            op in campaign.SPECIAL
            or (op == "守" and s.get("ruleset", 1) >= 8)
            or op in TREATIES
            or op in ("进", "造", "研", "建", "探", "收", "联", "解", "战", "待")
        ):
            seq.append(line)
        else:
            bad.append(raw)
    if answer.get("cut"):
        bad.append("预算用尽，末行未执行")
    # Waiting has no side effects. Keep it only as an explicit stand-alone order.
    if seq:
        seq = [x for x in seq if x.split()[0] != "待"] or ["待"]
    limit = order_limit(s, c)
    if trace is not None and s.get("ruleset", 1) >= 15 and len(seq) > limit:
        # A policy already in effect is a no-op, not a reason to lose the last
        # real order. Let preflight handle subsequent changes at the same colony.
        policies = {str(i): s["stars"][i].get("focus") for i in owned(s, c)}
        retained = []
        for line in seq:
            parts = line.split()
            if len(parts) == 3 and parts[0] == "治":
                _, site, policy = parts
                if policies.get(site) == policy:
                    trace.setdefault("unchanged", []).append(line)
                    continue
                policies.pop(site, None)
            retained.append(line)
        seq = retained
    if trace is not None and s.get("ruleset", 1) >= 14 and len(seq) > limit:
        trace["overflow"] = seq[limit:]
        return seq[:limit], letters, bad
    return seq[:limit], letters, bad + seq[limit:]


def joint_prompt(s, c):
    n = s["nations"][c]
    facts = "；".join(x for x in n["report"][-12:] if "→" not in x and "报价" not in x)[
        -110:
    ]
    history = "；".join(n.get("dossiers", [])[-5:])[-220:]
    return (
        military(s, c, [], compact=True)
        + f"近况{facts}。外交记录(可能有诈){history}。\n"
        + (opening(n) if not s["turn"] else "")
        + "计划 一句短目标及局势依据。外交可选：信 国(多国连写或全) 原话；盟/和 国；换 国 付 求(矿能晶星舰报+数字、图+名或无)。"
        "军令和外交一并输出，空格分隔，每项另起一行，直接写决定。"
    )


def joint_orders(
    snapshot, countries, models, complete, progress, limit, use_agent=None
):
    progress("联合决策")
    use_agent = use_agent or (lambda c: False)
    replies = complete(
        "joint",
        {
            c: (
                agent.build_request(snapshot, c, "joint", concise=True)
                if use_agent(c)
                else joint_prompt(snapshot, c)
            )
            for c in countries
        },
        models,
        limit,
        dict.fromkeys(countries),
    )
    s, events, offers = open_round(snapshot, replies)
    trace, orders, checks = {}, {}, {}
    for c, reply in replies.items():
        # Only genuine orders go to the simulator. Letters and offers were parsed above.
        raw = reply.get("complete", reply["text"])
        commands = [
            line
            for line in lines(raw)
            if line.split()[0]
            not in (
                "国名",
                "计划",
                "说明",
                "信",
                "换",
                "盟",
                "和",
                "互",
                "通",
                "密",
                "收",
            )
        ]
        seq, _, bad = parse(s, c, {"text": "\n".join(commands)})
        orders[c] = seq
        trace[c] = {"model": models[c], "joint": reply, "bad": bad}
        incoming = [e["text"] for e in events if e["kind"] == "offer" and e["to"] == c]
        if incoming and len(seq) < order_limit(s, c):
            checks[c] = (
                agent.build_request(
                    s,
                    c,
                    "confirm",
                    offers=offers,
                    extra={"your_decision": raw, "incoming_offers": incoming},
                )
                if use_agent(c)
                else (
                    brief(s, c)
                    + "你的决定："
                    + raw
                    + "\n对方报价："
                    + "；".join(incoming)
                    + "\n只写接受的报价，每行 收 编号；全部拒绝写待。"
                )
            )
    if checks:
        progress("确认报价")
        for c, answer in complete(
            "confirm", checks, models, limit, dict.fromkeys(checks)
        ).items():
            trace[c]["confirm"] = answer
            for line in lines(answer.get("complete", answer["text"])):
                args = line.split()
                if (
                    len(args) == 2
                    and args[0] == "收"
                    and offers.get(args[1], [None, None])[1] == c
                    and len(orders[c]) < order_limit(s, c)
                ):
                    orders[c].append(line)
    return s, events, offers, trace, orders


def unique_commands(s, c, reply, trace):
    """Deduplicate identical orders per date before applying the order cap."""
    kept, seen, skipped = [], set(), []
    rows = list(lines(reply["text"]))
    explicit = {}
    if s.get("ruleset", 1) >= 15:
        for row in rows:
            if row.startswith("进 "):
                move = normalize(row, s, c)
                explicit.setdefault(move.split()[1], set()).add(move)
    for raw in rows:
        # A typed route in moves outranks a free-text echo from the same yard.
        # Never infer a target or change a quantity to resolve conflicting orders.
        if s.get("ruleset", 1) >= 15 and re.fullmatch(
            r"移 [0-9]+ [0-9]+ [0-9]+(?: 突击| 集火| 防御| 侦察| 撤退)?", raw
        ):
            move = "进" + raw[1:]
            routes = explicit.get(move.split()[1])
            if routes:
                if move in routes:
                    skipped.append(raw)
                else:
                    trace.setdefault("conflicts", []).append(raw)
                continue
            raw = move
        prefix, _, tail = raw.partition(" ")
        day = {"tomorrow": "明日", "after": "后日", "明日": "明日", "后日": "后日"}.get(
            prefix
        )
        command = tail if day else raw
        if day:
            raw = day + " " + command
        research = s.get("ruleset", 1) >= 19 and command.startswith("科 ")
        if research or command.startswith(("进 ", "造 ")):
            normalized = normalize(command, s, c)
            if normalized.startswith("造 ") and len(normalized.split()) == 3:
                normalized += " 标准"
            key = (day, normalized)
            if key in seen:
                skipped.append(raw)
                continue
            seen.add(key)
        kept.append(raw)
    if skipped:
        trace["duplicates"] = skipped
    return {"text": "\n".join(kept)}


def command_turn(
    snapshot,
    countries,
    models,
    complete,
    progress,
    limit,
    saved,
    target=None,
    pace=2000,
):
    """One simultaneous order packet per active commander, then targeted follow-ups."""
    reasons = {c: strategy.wake(snapshot, c) for c in countries}
    held = {
        c
        for c in countries
        if snapshot["nations"][c].get("standing")
        and not reasons[c]
        and c not in saved.get("command", {})
    }
    prompts = {
        c: cabinet.dispatch(snapshot, c, target)
        if cabinet.use_dispatch(snapshot, c, target, pace)
        else cabinet.request(snapshot, c, reasons[c], target=target)
        for c in countries
        if c not in held
    }
    if target and snapshot.get("ruleset", 1) >= 15:
        for seat, prompt in prompts.items():
            if not prompt.get("dispatch"):
                # Generate only if needed, before any country opens today's mail.
                prompt["retry_menu"] = lambda seat=seat: cabinet.plan_menu(snapshot, seat)
    progress("战役决策")
    replies = complete("command", prompts, models, limit, dict.fromkeys(prompts))
    # Reopen once, before opening ANY mail. The initial response is separately
    # accounted for and recoverable even if the new request hits a budget stop.
    reconsider = {
        c: cabinet.request(snapshot, c, reasons[c], target=target)
        for c, reply in replies.items()
        if snapshot.get("ruleset", 1) >= 15
        and reply["text"] == "重议"
        and (prompts[c].get("reopen") or reply.get("diagnostics", {}).get("dispatch")
             or c in saved.get("command", {}))
    }
    replans = {}
    if reconsider:
        progress("自主重议")
        replans = complete("replan", reconsider, models, limit, dict.fromkeys(reconsider))
    # Never treat free text, proposed terms or future orders as executable today.
    clean = {
        c: {
            "text": "\n".join(
                cabinet.canonical(x, c) for x in lines(r.get("complete", r["text"]))
            )
        }
        for c, r in (replies | replans).items()
    }
    s, events, offers = open_round(snapshot, clean)
    trace, orders, checks = {}, {}, {}
    for c in countries:
        n = s["nations"][c]
        t = trace[c] = {"model": models[c], "bad": []}
        if c in held:
            plan = n["standing"]
            orders[c], _ = strategy.scheduled(snapshot, c)
            plan["days"].pop(0)
            plan["done"] = plan.get("done", 0) + 1
            t["executed"] = plan["issued"]
            if not plan["days"]:
                del n["standing"]
        else:
            t["command"] = replies[c]
            if c in replans:
                t["replan"] = replans[c]
            reply = clean[c]
            if frontier.single_orders(s):
                reply = unique_commands(s, c, reply, t)
            if reasons[c]:
                t["wake"] = reasons[c]
            today, plan = strategy.split(reply, lines, normalize, s, c)
            n.pop("standing", None)
            if plan:
                if target and s.get("ruleset", 1) >= 10:
                    plan["delegated"] = True
                n["standing"] = plan
            commands = [
                line
                for line in lines(today["text"])
                if line.split()[0]
                not in (
                    "国名",
                    "计划",
                    "说明",
                    "誓言",
                    "商",
                    "信",
                    "换",
                    "盟",
                    "密",
                    "互",
                    "通",
                    "和",
                    "收",
                )
            ]
            orders[c], _, t["bad"] = parse(s, c, {"text": "\n".join(commands)}, trace=t)
            if not orders[c]:
                orders[c] = ["待"]
        if any(d == c for _, d, _, _ in offers.values()) and len(
            orders[c]
        ) < order_limit(s, c):
            mail = [e["body"][:80] for e in events if c in e.get("to", "") and "body" in e][:4]
            checks[c] = cabinet.review_request(s, c, orders[c], offers, mail)
    if checks:
        progress("确认报价")
        for c, answer in complete(
            "confirm", checks, models, limit, dict.fromkeys(checks)
        ).items():
            t = trace[c]
            t["confirm"] = answer
            if "executed" in t:
                t["scheduled"] = t.pop("executed")
            for line in lines(answer.get("complete", answer["text"])):
                args = line.split()
                if (
                    len(args) == 2
                    and args[0] == "收"
                    and offers.get(args[1], [None, None])[1] == c
                    and line not in orders[c]
                    and len(orders[c]) < order_limit(s, c)
                ):
                    orders[c].append(line)
    fixes = {}
    for c in countries:
        seq = orders[c]
        errors = strategy.preflight(s, c, seq, offers)
        redundant = {
            i
            for i, e in errors.items()
            if e == "殖民地已采用该政策"
            or (
                e == "重复科技或缺少前置科技"
                and seq[i].split()[-1] in s["nations"][c].get("branches", [])
            )
        }
        if redundant:
            trace[c].setdefault("unchanged", []).extend(seq[i] for i in sorted(redundant))
            seq = orders[c] = [
                line for i, line in enumerate(seq) if i not in redundant
            ] or ["待"]
            errors = strategy.preflight(s, c, seq, offers)
        if not errors:
            continue
        diag = "；".join(f"{seq[i]} · {why}" for i, why in errors.items())
        routine = (
            not s["streak"]
            and not any(n.get("progress") for n in s["nations"].values())
            and s["turn"] < s["deadline"] - 3
        )
        if (
            target
            and s.get("ruleset", 1) >= 10
            and c not in saved.get("retry", {})
            and (
                routine or (
                    s.get("ruleset", 1) >= 14
                    and all(seq[i].split()[0] in ("造", "研", "建", "治", "探") for i in errors)
                )
            )
        ):
            valid = strategy.valid_subset(s, c, seq, errors, offers)
            if valid:
                orders[c] = valid
                trace[c]["local_check"] = diag
                continue
        if not strategy.needs_correction(s, seq, errors) and c not in saved.get(
            "retry", {}
        ):
            trace[c]["local_check"] = diag
            continue
        trace[c]["preflight"] = diag
        free = strategy.available(s, c, seq, errors)
        fixes[c] = (
            errors,
            strategy.correction_prompt(free, c, seq, errors)
            + f" 舰队剩余建造上限{free['_room']}。若库存不足用待，勿拆小攻击。",
        )
    if fixes:
        progress("军令纠错")
        retry = {c: q for c, (_, q) in fixes.items()}
        for c, reply in complete(
            "retry", retry, models, limit, dict.fromkeys(retry)
        ).items():
            alternatives = [
                normalize(line, s, c)
                for line in lines(reply.get("complete", reply["text"]))
            ]
            original = orders[c]
            orders[c] = strategy.repair(s, c, original, fixes[c][0], alternatives)
            trace[c].update(retry=reply, repaired=orders[c] != original)
            if target and s.get("ruleset", 1) >= 14 and not trace[c]["repaired"]:
                valid = strategy.valid_subset(s, c, original, fixes[c][0], offers)
                if valid:
                    orders[c] = valid
                    trace[c]["kept_valid"] = True
            if len(orders[c]) > 1:
                orders[c] = [line for line in orders[c] if line != "待"] or ["待"]
    return settle(s, countries, events, offers, trace, orders)


def turn(snapshot, config, ai, progress=lambda x: None, saved_talk=None, saved=None):
    if "age" in snapshot:
        from games.starorbit.ai.sovereign import govern
        return govern(snapshot, config, ai, progress, (saved or {}).get("command") or {})
    models = config["models"]
    limit = config["limit"]
    countries = [c for c in snapshot["nations"] if active(snapshot, c)]
    progress("帝国命名与外交" if not snapshot["turn"] else "外交磋商")

    def complete(phase, prompts, models, limit, specs):
        cached = saved_talk if phase == "talk" else (saved or {}).get(phase)
        replies = dict(cached or {})
        missing = {c: p for c, p in prompts.items() if c not in replies}
        if missing:
            replies.update(
                ai.batch(missing, models, limit, {c: specs[c] for c in missing})
            )
        return {c: replies[c] for c in prompts}

    def use_agent(c):
        if getattr(ai, "constrained_lan", lambda key: False)(models[c]) is True:
            return False
        return bool(getattr(ai, "structured", False)) and agent.use_tools(models[c])

    # A partially billed day must finish with the same decision protocol.
    pending = saved or {}
    if pending.get("command") or (
        cabinet.eligible(snapshot, config)
        and not saved_talk
        and not pending.get("joint")
        and not pending.get("action")
    ):
        return command_turn(
            snapshot,
            countries,
            models,
            complete,
            progress,
            limit,
            pending,
            config.get("targetTokens"),
            getattr(ai, "pace", 2000) if config.get("targetTokens") else 2000,
        )
    joint = (saved or {}).get("joint") or (
        config.get("style") == "eco"
        and not saved_talk
        and all(models[c] != "local" for c in countries)
    )
    if joint:
        s, events, offers, trace, orders = joint_orders(
            snapshot, countries, models, complete, progress, limit, use_agent
        )
        return settle(s, countries, events, offers, trace, orders)

    def concise(c):
        return config.get("style") == "quality" and models[c] != "local"

    reasons = {c: strategy.wake(snapshot, c) for c in countries if concise(c)}
    held = {
        c
        for c in reasons
        if not reasons[c]
        and snapshot["nations"][c].get("standing")
        and c not in (saved_talk or {})
    }
    talk = complete(
        "talk",
        {
            c: (
                agent.build_request(
                    snapshot,
                    c,
                    "talk",
                    reason=reasons.get(c, ""),
                    concise=concise(c),
                )
                if use_agent(c)
                else talk_prompt(snapshot, c, concise(c))
                + (strategy.context(snapshot, c, reasons[c]) if concise(c) else "")
                + (
                    "\n无需快决。不外交时只写计划。收件国只写字母，禁止写占位符。"
                    if models[c].partition("|")[0].split("-")[0] == "lan"
                    else ""
                )
            )
            for c in countries
            if c not in held
        },
        models,
        limit,
        {c: spec(snapshot, c, "talk") for c in countries},
    )
    s, events, offers = open_round(snapshot, talk)
    prompts = {}
    orders = {}
    trace = {}
    retry = {}
    corrections = {}
    retry_specs = {}
    for c in countries:
        n = s["nations"][c]
        inbox = [e["text"] for e in events if c in e.get("to", "")]
        trace[c] = {"model": models[c], "bad": []}
        if c in talk:
            trace[c]["talk"] = talk[c]
        if c in held and not inbox:
            plan = n["standing"]
            orders[c], _ = strategy.scheduled(snapshot, c)
            plan["days"].pop(0)
            plan["done"] = plan.get("done", 0) + 1
            trace[c]["executed"] = plan["issued"]
            if not plan["days"]:
                del n["standing"]
            continue
        reason = "收到新来信或报价" if c in held else reasons.get(c, "")
        if reason:
            trace[c]["wake"] = reason
        if use_agent(c):
            prompts[c] = agent.build_request(
                s,
                c,
                "action",
                mail=inbox,
                offers=offers,
                reason=reason,
                concise=concise(c),
            )
        else:
            prompts[c] = military(s, c, inbox, concise=concise(c))
            if concise(c):
                prompts[c] += (
                    "\n"
                    + strategy.context(s, c, reason)
                    + strategy.logistics(s, c)
                    + "\n"
                    + strategy.HELP
                )
            if models[c].partition("|")[0].split("-")[0] == "lan" and concise(c):
                prompts[c] += (
                    "\n严格只输出军令，空格分隔。进军必须写三个整数，造标准舰只写两个整数。"
                    "不用方括号，禁止自编舰型。若有后续计划，另起一行以明日开头。"
                )
        n.pop("standing", None)
    if prompts:
        progress("战略决策")
        if hasattr(ai, "quick"):
            ai.quick = {
                c
                for c in prompts
                if concise(c)
                and c in talk
                and "快决" in lines(talk[c]["text"])
                and not reasons[c]
                and not any(c in e.get("to", "") for e in events)
                and not any(c in pair for pair in s["wars"])
                and not s["streak"]
                and s["turn"] > 0
                and not any(
                    visible(s, c, e)
                    and e["kind"]
                    in (
                        "battle",
                        "war",
                        "pact",
                        "claim",
                        "fall",
                        "trade",
                        "cede",
                        "mail",
                        "broadcast",
                    )
                    for e in snapshot["events"]
                )
            }

    actions = complete(
        "action",
        prompts,
        models,
        limit,
        {c: spec(s, c, "orders", offers) for c in prompts},
    )

    def decode(c, reply):
        n = s["nations"][c]
        if concise(c):
            reply, plan = strategy.split(reply, lines, normalize, s, c)
            n.pop("standing", None)
            if plan:
                n["standing"] = plan
        return parse(s, c, reply)

    for c, prompt in prompts.items():
        seq, letters, bad = decode(c, actions[c])
        trace[c].update(action=actions[c], bad=bad)
        if campaign.modern(s):
            for text in lines(actions[c].get("complete", actions[c]["text"])):
                if text.startswith("说明 "):
                    trace[c]["explanation"] = text[3:163]
                    break
        events.extend(letters)
        orders[c] = seq
        # Accepted trades may alter resources, ownership or technology before issue().
        if seq and (models[c] == "local" or config.get("style") != "eco"):
            errors = strategy.preflight(s, c, seq, offers)
            if errors:
                corrections[c] = errors
                detail = "；".join(
                    f"第{i + 1}条 {seq[i]}：{why}" for i, why in errors.items()
                )
                trace[c]["preflight"] = detail
                free = strategy.available(s, c, seq, errors)
                retry[c] = (
                    agent.build_request(
                        free,
                        c,
                        "retry",
                        offers=offers,
                        reason=detail,
                        concise=concise(c),
                        extra={
                            "previous_orders": list(seq),
                            "errors": {str(i): why for i, why in errors.items()},
                        },
                    )
                    if use_agent(c)
                    else strategy.correction_prompt(free, c, seq, errors)
                )
                retry_specs[c] = {
                    **spec(free, c, "orders", offers),
                    "repairs": len(errors),
                }
        if (
            not seq
            and not letters
            and (models[c] == "local" or config.get("style") != "eco")
        ):
            retry[c] = (
                agent.build_request(
                    s,
                    c,
                    "retry",
                    offers=offers,
                    reason="上一条未包含可执行工具调用，请调用对应工具下令或调用 hold。",
                    concise=concise(c),
                )
                if use_agent(c)
                else prompt + "\n上一条输出无法解析。请用指定动词与数字下令，或仅写待。"
            )
    if retry:
        progress("军令纠错")
        for c, reply in complete(
            "retry",
            retry,
            models,
            limit,
            {c: retry_specs.get(c) or spec(s, c, "orders", offers) for c in retry},
        ).items():
            if c in corrections:
                raw = reply.get("complete", reply["text"])
                replacements = [normalize(line, s, c) for line in lines(raw)]
                original = orders[c]
                orders[c] = strategy.repair(
                    s, c, original, corrections[c], replacements
                )
                trace[c].update(retry=reply, repaired=orders[c] != original)
                continue
            seq, letters, bad = decode(c, reply)
            orders[c] = seq
            events.extend(letters)
            trace[c].update(retry=reply, bad=bad)
            if not seq and not letters:
                trace[c]["bad"].append("没有可执行的指令")
    return settle(s, countries, events, offers, trace, orders)


def settle(s, countries, events, offers, trace, orders):
    for c in countries:
        trace[c]["orders"] = orders[c]
        for line in trace[c].get("overflow", [])[:3]:
            events.append(dict(
                kind="invalid", c=c, private=c, at=None,
                text=f"超出当日军令上限{order_limit(s, c)} · {line[:100]}",
            ))
        for text in trace[c]["bad"][:3]:
            events.append(
                {
                    "kind": "invalid",
                    "c": c,
                    "at": None,
                    "private": c,
                    "text": "格式错误 · " + text[:100],
                }
            )
    result = resolve(s, orders, offers, events)
    for c, n in result["nations"].items():
        if n["dead"] or c not in trace or "joint" in trace[c]:
            n.pop("standing", None)
        if "standing" in n:
            reason = strategy.wake(result, c)
            if reason:
                trace[c]["alert"] = reason
        if c in trace:
            strategy.remember(result, c)
            prior = s["nations"][c]
            n["delta"] = [
                len(owned(result, c)) - len(owned(s, c)),
                len(fleet(result, c)) - len(fleet(s, c)),
            ] + [a - b for a, b in zip(n["bank"], prior["bank"])]

        n["letters"] = (
            n.get("letters", [])
            + [
                e["text"]
                for e in result["events"]
                if e["kind"] in ["offer", "mail", "trade", "pact", "broadcast", "war"]
                and visible(result, c, e)
            ]
        )[-24:]
        # Keep conversations attributable even after a long round of military traffic.
        memory = n.get("dossiers", [])
        for e in result["events"]:
            if not visible(result, c, e):
                continue
            if e["kind"] in ("war", "trade", "pact", "cede"):
                memory.append(e["text"])
            elif e["kind"] in ("mail", "broadcast"):
                memory.append(
                    (("我对" + e["to"]) if e["c"] == c else (e["c"] + "对我"))
                    + "说「"
                    + e["body"][:70]
                    + "」"
                )
        n["dossiers"] = list(dict.fromkeys(reversed(memory)))[:28][::-1]
    return result, trace
