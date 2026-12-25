"""Each empire sees only its own intelligence. Free speech never executes orders."""

import re
from collections import Counter
from copy import deepcopy

from engine import resolve, visible
from founding import adopt, opening
from grammar import spec
from world import active, alliance, fleet, owned, stardate


def brief(s, c):
    n = s["nations"][c]
    alive = "".join(d for d in s["nations"] if d != c and active(s, d))
    return (
        f"你是{c}国{n.get('nick', '')}，其他国家{alive}。星历{stardate(s['turn'] + 1)}，"
        f"{'单独或两国结盟' if len(s['nations']) > 2 else '仅单独'}占{s.get('target', 17)}星连续3天即胜。"
        f"盟友{alliance(s, c) or '无'}，战争{','.join(s['wars']) or '无'}。领土{owned(s, c)}。"
        f"矿能晶库存{n['bank']}。你有{len(fleet(s, c))}艘战舰。上次目标 {n['plan'] or '暂无'}。\n"
    )


def talk_prompt(s, c):
    n = s["nations"][c]
    matters = n.get("dossiers") or [x for x in n["report"] if "→" in x]
    issue = "。".join(matters[-5:]) or "尚无接触"
    facts = "。".join(
        x
        for x in n["report"][-12:]
        if not any(w in x for w in ["→", "报价", "格式错误"])
    )[-125:]
    name = opening(n) if not s["turn"] else ""
    return (
        brief(s, c)
        + f"""最近战况：{facts}
过往外交（可能撒谎）：{issue}
{name}以第一人称用一句话写自己的计划，说明为了赢你准备怎么做，行首写计划。可随时改变主意。
是否主动给别国发信由你决定。每封信独占一行，以信开头，接收件方字母和你想说的话。群聊用多个字母，广播用全。用自然中文表达你的意思。
也可发出正式报价，写换、国家字母、愿付物品、索取物品，空格分隔。物品是矿能晶、星、舰、报加数字，图加技术名。赠予索取无。提议结盟写盟加国家字母，停战用和。允许不做外交。
每行一项，没有新内容就结束，不要抄录报告。"""
    )


def military(s, c, mail):
    n = s["nations"][c]
    parts = []
    for i, num in Counter(f["at"] for f in fleet(s, c)).items():

        def dest(j):
            k = n["known"].get(str(j), {})
            v = k.get("owner") or "空"
            enemy = sum(x for d, x in k.get("ships", {}).items() if d != c)
            x = s["stars"][j]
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
    seen = " ".join(
        f"{k}{v['owner']}{sum(v['ships'].values())}舰@{stardate(v['turn'])}"
        for k, v in n["known"].items()
        if v["owner"] not in [c, None]
    )
    return (
        brief(s, c)
        + f"""舰队起点及可达终点（括号为星名、类型和矿能晶产出，空=中立，出兵可占，进他国即开战）：
{";".join(parts) or "没有舰队"}。敌情(星国舰@日期){seen}
可用舰型（攻防速距探）{",".join(k + "".join(str(x) for x in v) for k, v in list(n["tech"].items())[-8:])}。来信可能有诈：{"；".join(mail) or "无"}。
仅收加编号才接受对方交割或盟约。每艘消耗属性和对应的矿、2能及超过10的晶，航行消耗至少1能。
你的任务是从{len(s["stars"])}颗星中占领{s.get("target", 17)}颗才能取胜，目前只控制{len(owned(s, c))}颗星。每个起点箭头后的星都是可以直接进军的目标。自行下达军令，每行一条，可重复，最多8条。创造的舰艇和设施需要独特名字。
进 起点 终点 艘数
造 己方星 艘数 [蓝图名] 默认每艘10矿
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
        line = re.sub(
            r"^(国名|计划|信|换|盟|和|进|建|研|造|探|收|战|解|待)[：: ]*", r"\1 ", line
        )
        if line.strip():
            yield line.strip()


def normalize(line, s, c):
    op, *args = line.split()
    if op in ("造", "进", "探", "建", "研"):
        land = owned(s, c)
        for j, v in enumerate(args):
            if v in ("己方星", "本星", "己星", "星号") and j == 0 and len(land) == 1:
                args[j] = str(land[0])
            elif re.fullmatch(r"(?:星|星系|矿|能|防|攻|速|射程|侦测)?\d+[星艘]?", v):
                args[j] = re.search(r"\d+", v)[0]
    if op in ("战", "盟", "解", "和", "信", "换") and args:
        args[0] = args[0].strip("国，:：").upper()
    return " ".join([op] + args)


def letter(s, c, line, events):
    parts = line.split(maxsplit=2)
    if len(parts) != 3:
        return False
    _, dest, words = parts
    public = dest in ("全", "全部", "所有", "ALL", "公开", "全体")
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
            if (
                (op == "国名" or (op in (c, c + "国") and len(a) == 3))
                and s["turn"] == 0
                and a[0] not in ["中文国号", "名称"]
            ):
                if "choices" in n or "prefix" not in n:
                    adopt(n, c, a)
            elif op == "计划" and any("\u4e00" <= ch <= "\u9fff" for ch in "".join(a)):
                n["plan"] = " ".join(a)[:140]
            elif op == "信":
                letter(s, c, line, events)
            elif (
                (op == "换" and len(a) == 3 or op in ("盟", "和") and len(a) == 1)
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
                    f"给{give}换{take}"
                    if op == "换"
                    else ("提议结盟" if op == "盟" else "请求停战")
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


def parse(s, c, answer):
    seq = []
    letters = []
    bad = []
    for raw in lines(answer.get("complete", answer["text"])):
        line = normalize(raw, s, c)
        op = line.split()[0]
        if op == "信":
            if not letter(s, c, line, letters):
                bad.append(raw)
        elif op in ("进", "造", "研", "建", "探", "收", "盟", "和", "解", "战", "待"):
            seq.append(line)
        else:
            bad.append(raw)
    if answer.get("cut"):
        bad.append("预算用尽，末行未执行")
    return seq[:8], letters, bad + seq[8:]


def turn(snapshot, config, ai, progress=lambda x: None, saved_talk=None):
    models = config["models"]
    limit = config["limit"]
    countries = [c for c in snapshot["nations"] if active(snapshot, c)]
    progress("帝国命名与外交" if not snapshot["turn"] else "外交磋商")
    talk = saved_talk or ai.batch(
        {c: talk_prompt(snapshot, c) for c in countries},
        models,
        limit,
        {c: spec(snapshot, c, "talk") for c in countries},
    )
    s, events, offers = open_round(snapshot, talk)
    prompts = {
        c: military(s, c, [e["text"] for e in events if c in e["to"]])
        for c in countries
    }
    progress("战略决策")
    actions = ai.batch(
        prompts, models, limit, {c: spec(s, c, "orders", offers) for c in countries}
    )
    orders = {}
    trace = {}
    retry = {}
    for c in countries:
        seq, letters, bad = parse(s, c, actions[c])
        trace[c] = {
            "talk": talk[c],
            "action": actions[c],
            "bad": bad,
            "model": models[c],
        }
        events.extend(letters)
        orders[c] = seq
        if not seq and not letters:
            retry[c] = (
                prompts[c] + "\n上一条输出无法解析。请用指定动词与数字下令，或仅写待。"
            )
    if retry:
        progress("纠正格式")
        for c, reply in ai.batch(
            retry, models, limit, {c: spec(s, c, "orders", offers) for c in retry}
        ).items():
            seq, letters, bad = parse(s, c, reply)
            orders[c] = seq
            events.extend(letters)
            trace[c].update(retry=reply, bad=bad)
            if not seq and not letters:
                trace[c]["bad"].append("没有可执行的指令")
    for c in countries:
        trace[c]["orders"] = orders[c]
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
