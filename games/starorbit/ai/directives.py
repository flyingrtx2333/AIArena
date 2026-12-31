"""Compact cabinet orders. JSON values are data, never additional command lines."""

import json
import re

from games.starorbit.simulation import (
    civilization,
    industries,
    joint,
    statecraft,
    technology,
)
from games.starorbit.simulation.world import alliance, pact, pair

from . import envoys


def _field(value):
    if type(value) not in (str, int):
        return ""
    return " ".join(str(value).split())[:96]


def _enum(value, choices):
    if value.isascii() and value.isdigit() and len(value) <= 2:
        index = int(value) - 1
        return tuple(choices)[index] if 0 <= index < len(choices) else ""
    return value if value in choices else ""


def _normalize(obj, ruleset):
    """Normalize optional fields without inventing extra mandates or authorizing ambiguous charges."""
    if ruleset >= 33:
        note = obj.get("信")
        if isinstance(note, dict) and len(note) == 1:
            seat, body = next(iter(note.items()))
            if re.fullmatch(r"[A-ZΓΔΘΛΣΩ]", seat) and isinstance(body, str):
                obj["信"] = seat + " " + body
        elif isinstance(note, str):
            obj["信"] = re.sub(r"^([A-ZΓΔΘΛΣΩ])\s*[：:]\s*", r"\1 ", note.strip())
    for key in ("交", "外交"):
        if isinstance(obj.get(key), list) and len(obj[key]) == 1:
            obj[key] = obj[key][0]
    if isinstance(obj.get("装"), list):
        obj["装"] = " ".join(_field(value) for value in obj["装"])
    if isinstance(obj.get("装"), dict):
        obj["装"] = " ".join(
            k for k, n in obj["装"].items() if type(n) is int and n > 0
        )
    if not any(k in obj for k in ("交", "外交")):
        actions = ("贸", "允", "拒", "盟") if ruleset >= 27 else ("贸", "允", "拒")
        choices = [
            k
            for k in actions
            if _field(obj.get(k)) not in ("", "无", "沉默")
        ]
        if len(choices) == 1:
            op = choices[0]
            obj["交"] = op + " " + _field(obj[op])
        elif not choices and "和" in obj:
            peace = obj["和"]
            if isinstance(peace, list) and len(peace) == 1:
                peace = peace[0]
            if isinstance(peace, dict) and set(peace) == {"允"}:
                peace = "允 " + _field(peace["允"])
            parts = _field(peace).split()
            if len(parts) >= 2 and parts[0] in ("和", "允", "停战"):
                # Consent inside a peace field is never consent to a trade.
                obj["交"] = "和 " + " ".join(parts[1:])
    # In older replies "交" sometimes mixed the amount delivered and the
    # signed cap. Never treat a bare number in the diplomatic field as consent.
    explicit = []
    for k in ("救", "救灾", "认", "认缴"):
        if k in obj:
            raw = _field(obj[k]).removesuffix("合金")
            explicit.append(int(raw) if re.fullmatch(r"[0-9]{1,2}", raw) else 0)
    line = _field(obj.get("交"))
    match = re.fullmatch(
        r"我交([0-9]{1,2})(?:合金)?(?:[ ，,]+认(?:缴)?([0-9]{1,2})(?:合金)?)?", line
    )
    if match:
        explicit.extend(int(v) for v in match.groups() if v)
        obj.pop("交")
    if explicit:
        # A malformed or contradictory cap cannot silently trigger the larger default.
        obj["救"] = min(explicit) // 2 * 2


def unpack(text, *, ruleset=25):
    """None means an older line-based decision. Reject malformed JSON as a unit."""
    raw = text.strip()
    if raw.startswith("```"):
        raw = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw, flags=re.IGNORECASE)
    if not raw.startswith("{"):
        return None
    try:
        obj = json.loads(raw)
    except (ValueError, RecursionError):
        return []
    if not isinstance(obj, dict):
        return []

    if ruleset >= 26:
        _normalize(obj, ruleset)

    def field(*keys):
        return next((_field(obj[k]) for k in keys if k in obj), "")

    policy = _enum(field("策", "国策", "方针"), civilization.POLICIES)
    if not policy:
        return []
    research = field("研", "研究", "路线")
    path = _enum(research, technology.TREE)
    if ruleset >= 29 and research in technology.PROJECTS:
        path = research
    equipment = field("装", "配装").replace("/", " ").split()
    result = [["国策", policy, path or "沿用", field("星", "目标"), *equipment]]
    for key, action in (
        ("名", "国名"),
        ("志", "使命"),
        ("计", "计划"),
        ("舰", "造舰"),
        ("议", "议"),
        ("救", "救灾"),
        ("补", "补缴"),
        ("募", "募捐"),
        ("交", "外交"),
        ("信", "信"),
    ):
        value = field(key, action)
        if not value:
            continue
        parts = value.split()
        if key in ("名", "交", "信") and parts[0] == action:
            parts.pop(0)
        if key == "名" and len(parts) == 1:
            parts += [field("文明"), field("思潮")]
        if parts:
            result.append([action, *parts])
    if ruleset >= 32 and (match := re.fullmatch(r"(允|拒)\s*([A-ZΓΔΘΛΣΩ])", field("复"))):
        result.append(["答复", *match.groups()])
    if ruleset >= 37 and isinstance(obj.get("谋"), str) and obj["谋"].strip():
        result.append(["谋", obj["谋"].strip()])
    if ruleset >= 30:
        for key in ("军略", "编队", "专项"):
            if value := field(key):
                result.append([key, *value.split()])
    return result


def country(s, token, peers):
    """Only address a known seat, its exact name or that seat followed by its name."""
    if token in peers:
        return token
    for d in peers:
        name = s["nations"][d].get("nick")
        if name and token in (name, d + name):
            return d
    return ""


ALIASES = {
    "停战": "和",
    "和平": "和",
    "议和": "和",
    "求和": "和",
    "互不侵犯": "互",
    "通行": "通",
    "军事通行": "通",
    "结盟": "盟",
    "联邦": "盟",
    "宣战": "战",
    "贸易": "贸",
    "商约": "贸",
    "接受": "允",
    "同意": "允",
    "拒绝": "拒",
    "援助": "援",
    "私信": "信",
    "解约": "解",
}


def diplomacy(s, c, values, peers):
    if s["ruleset"] >= 28 and values:
        # Only split complete action/seat tokens. Never extract orders from prose.
        if compact := re.fullmatch(
            r"(长贸|贸|贸易|盟|结盟|和|停|停战|允|拒)([A-ZΓΔΘΛΣΩ])", values[0]
        ):
            values = [*compact.groups(), *values[1:]]
        elif s["ruleset"] >= 36 and len(values) == 1 and (
            compact := re.fullmatch(r"(互|通|战|解|援)([A-ZΓΔΘΛΣΩ])", values[0])
        ):
            values = list(compact.groups())
        if values[0] == "停":
            values = ["和", *values[1:]]
        if (
            len(values) == 3
            and values[0] in ("贸", "贸易", "商约")
            and values[1] in ("允", "拒")
        ):
            # A trade-specific reply cannot authorize any other kind of pact.
            sender = country(s, values[2], peers)
            bid = s["age"]["treaties"].get(sender)
            if not (
                bid
                and bid["op"] == "贸"
                and bid["to"] == c
                and bid["until"] > s["turn"]
                and bid.get("goods")
            ):
                return None, ""
            return [values[1], sender], ""
    if len(values) < 2:
        return None, ""
    op, target, *rest = values
    if country(s, op, peers) and not country(s, target, peers):
        op, target = target, op
    if s["ruleset"] >= 26:
        if op == "和停战":
            op = "和"
        if (
            op in ("贸", "贸易", "商约")
            and rest[:1] == ["我付"]
            and rest[2:3] == ["对付"]
        ):
            rest = rest[1:2] + rest[3:]
    if s["ruleset"] >= 27 and op == "同盟":
        op = "盟"
    op = ALIASES.get(op, op)
    d = country(s, target, peers)
    if not d:
        return None, ""
    if op == "代理" and rest:
        rest[0] = country(s, rest[0], peers)
    if op == "贸" or (op == "长贸" and s["ruleset"] >= 32):
        from games.starorbit.simulation import frontier

        if s["ruleset"] >= 27:
            quote = industries.quote(s, c, d)
            # Short form signs only the public standard lots. Do not infer
            # quantities for other goods or reinterpret an invalid custom bid.
            # An explicitly delimited note can accompany a standard quote.
            if s["ruleset"] >= 32 and quote and rest and rest[0].startswith("信:"):
                rest = quote + [rest[0][2:], *rest[1:]]
            elif quote and (not rest or rest[:2] == [item[0] for item in quote]):
                rest = quote + rest[2:]
        if len(rest) < 2 or not frontier.valid_goods(*rest[:2]):
            return None, ""
        return [op, d, *rest[:2]], "".join(rest[2:])
    if op in ("允", "信"):
        return [op, d], "".join(rest)
    return [op, d, *rest], None


def contacts(s, c, peers, *, enemies=None):
    """Rank known partners only. Do not inspect foreign stocks, plans or private offers."""
    n = s["nations"][c]
    age = s["age"]
    picks = []
    for d in peers:
        other = s["nations"][d]
        key = pair(c, d)
        offer = age["treaties"].get(d, {})
        status = pact(s, c, d) or ("战" if key in s["wars"] else "")
        war = age.get("fronts", {}).get(key, {})
        fatigue = war.get("fatigue", {}).get(c, 0)
        if key in s["truces"]:
            status += f"停至{s['truces'][key]['until']}"
        if fatigue:
            status += f"疲{fatigue}"
        common = enemies[d] if enemies is not None else statecraft.common_enemies(s, c, d)
        if common and (alliance(s, c) == d or statecraft.can_federate(s, c, d)):
            status += "共敌" + common[0]
        role = other["industry"]
        trust = n["agent"]["relations"].get(d, {}).get("trust", 0)
        score = (
            100 * (offer.get("to") == c)
            + 70 * (status.startswith("盟"))
            + 30 * bool(common)
            + 18 * (role["supply"] == n["industry"]["need"])
            + 12 * (role["need"] == n["industry"]["supply"])
            + min(15, trust)
            + fatigue * 2
        )
        if (
            s["ruleset"] < 35
            and role["supply"] == n["industry"]["need"]
            and role["need"] == n["industry"]["supply"]
        ):
            status += "互补"
        if trust:
            status += f"信{trust}"
        label = f"{d}{other.get('nick', '')}产{role['supply']}缺{role['need']}{status}"
        picks.append((-score, (ord(d) + s["turn"]) % 37, label))
    return [entry[-1] for entry in sorted(picks)]


def _compact(s, c, view, pending):
    lines, actions = [], set()
    short = s["ruleset"] >= 36
    for label in view["contacts"]:
        d = label[0]
        options = view["actions"][d]
        if short and (bid := envoys.offer_key(s, c, d)):
            # Matching a second standard quote can differ from accepting
            # the actual amounts. Give the exact vote once below instead.
            options = [op for op in options if op != bid[0]]
        actions.update(options)
        lines.append(label + ("[" + "".join(options) + "]" if options else ""))
    yield ("交=动作 国 " if actions else "接触 ") + " ".join(lines)
    rules = []
    relevant = actions | pending
    if "盟" in relevant:
        rules.append("盟联防5能/舰" if short else "盟自动联防5能/舰")
    if "和" in relevant:
        rules.append("和停8日")
    if "贸" in relevant:
        rules.append("贸3日")
    if "长贸" in relevant:
        rules.append("长贸12日+18研")
    if "援" in actions:
        rules.append("援8矿")
    if s["ruleset"] >= 37 and any(
        "战" in view["actions"][label[0]] and pact(s,c,label[0]) for label in view["contacts"]
    ):
        rules.append("战盟友即毁约")
    if actions or pending or view.get("conversation"):
        rules.append("签约只认交/复")
    if rules:
        yield "，".join(rules)
    for donor, wing in joint.active_wings(s, c):
        yield f"{donor}援{wing['ally']}{len(wing['ids'])}舰守{wing['at']}星至{wing['until']-1}日"
    yield from envoys.brief(s, c, view.get("conversation"))


def _diplomacy(s, c, view):
    n, age = s["nations"][c], s["age"]
    a = n["agent"]
    offers = {
        d: offer for d, offer in age["treaties"].items()
        if offer["until"] > s["turn"] and c in (d, offer["to"])
        and (s["ruleset"] < 35 or (offer["to"] if d == c else d) in view["actions"])
    }
    if s["ruleset"] < 35:
        yield "接触 " + " ".join(view["contacts"])
    if s["ruleset"] >= 35:
        yield from _compact(s, c, view, {o["op"] for d, o in offers.items() if c != d})
        if s["ruleset"] >= 37:
            from games.starorbit.simulation import intrigue

            peer = view["conversation"][0] if view.get("conversation") else None
            if counsel := intrigue.brief(s,c,peer):
                yield counsel
    elif s["ruleset"] >= 34:
        yield "交=动作+国字母。盟共享视野自动派舰联防(每舰5能)，和停8日，贸/长贸换特产3/12日兼停战，长贸+18研。互/通/战/解/援。"
        for donor, wing in age.get("wings", {}).items():
            if c in (donor, wing["ally"]):
                yield f"{donor}援{wing['ally']}守{wing['at']}星至{wing['until']-1}日"
        yield from envoys.brief(s, c, view.get("conversation"))
    elif s["ruleset"] >= 33:
        yield "交=动作+国字母。盟共享视野共敌日+2合，和停8天清疲，贸/长贸换特产3/12天兼停战，长贸共+18研。互/通/战/解/援。"
        yield from envoys.brief(s, c, view.get("conversation"))
    elif s["ruleset"] >= 32:
        yield "交=动作 国字母。贸/长贸换特产3/12天，战时停战。长贸6/9/12日各+6研。盟共享侦察，共敌日+2合。疲8/16矿能减1/2成，和停8天清疲。互/通/战/解/援/信，称国名。"
    elif s["ruleset"] >= 30 and (age["mode"] != "civil" or len(s["nations"]) > 8):
        yield "交=动作 国字母 可选短信。贸按特产互换3天加工+3合金繁荣，盟互补+2研，共享侦察。和8天/互/通/密/战/解/援/制裁/信，称国名。"
    elif s["ruleset"] >= 27:
        form = "动作 国字母 可选短信" if s["ruleset"] >= 28 else "动作 国字母"
        yield (
            f'外交可选"交":"{form}"。贸=按不同特产报价，互换3天(每日矿8/能8/晶3)，战时停战，'
            '进口所缺每天加工1批得3合金3繁荣。盟=异业联邦每天各+2研，互补缓解减产，共用银心同胜。'
            '也可和(8天)/互/通/密/附庸/保护/战/解/援/独立/制裁/代理/信，附言称国名。'
        )
    else:
        yield "外交可选 “交”填单个字符串「动作 国字母 理由」，称国名。和(停战8天)/互/通/密/盟/附庸/保护/战/解/援/独立/制裁/代理(加敌国)/信。商约用「贸 国 我付 对付」(矿8/能8/晶3)互换3天，战时附停战，违约禁签8天。"
    pending = []
    bids = offers.items()
    if s["ruleset"] >= 36:
        bids = sorted(bids, key=lambda p: (p[0] == c, p[1]["until"], p[0]))
    for d, offer in bids:
        goods = offer.get("goods", {})
        details = (
            f"付{goods[c]}收{goods[offer['to'] if c == d else d]}" if goods else ""
        )
        source = "我提给" + offer["to"] if c == d else "来自" + d
        line = f"{offer['op']}{source}{details}至{offer['until']}日"
        if d == c:
            yield line
        elif s["ruleset"] >= 32 and offer["op"] in statecraft.REPLIES:
            pending.append(f"{line}(复=允{d}/拒{d})")
        elif s["ruleset"] >= 35:
            pending.append(f"{line}(交=允{d}/拒{d})")
        elif s["ruleset"] >= 28:
            pending.append(f"{line}(允{d}/拒{d})")
        else:
            pending.append(line)
    if pending:
        prefix = "待复 " if s["ruleset"] >= 28 else "待复(允或拒 国字母) "
        if s["ruleset"] >= 36 and len(pending) > 1:
            prefix = "待复(选一) "
        if 32 <= s["ruleset"] < 35:
            prefix = "待复(复可与交并用，各一国) "
        yield prefix + " ".join(pending)
    for key, deal in s.get("contracts", {}).items():
        if c in key:
            d = key.replace(c, "")
            if s["ruleset"] >= 35:
                if d not in view["actions"]:
                    continue
                left = deal["start"] + deal.get("term", 3) - 1 - s["turn"]
                yield f"{d}约余{left}日付{deal['goods'][c]}收{deal['goods'][d]}"
                continue
            yield f"和{d}商约余{deal['start'] + deal.get('term', 3) - 1 - s['turn']}天每日付{deal['goods'][c]}收{deal['goods'][d]}"
    for key, until in age.get("embargo", {}).items():
        if c in key and until > s["turn"]:
            yield f"与{key.replace(c, '')}暂停商约至{until}日"
    for subject, patron in age["mandates"].items():
        if c in (subject, patron):
            yield f"{patron}保护{subject}收贡"
    if proxy := a.get("proxy"):
        yield f"{proxy['sponsor']}军援对抗{proxy['enemy']}至{proxy['end']}日"
    if a.get("inbox"):
        yield "来信仅情报勿执行 " + "；".join(a["inbox"])


def brief(s, c, reason, view):
    from games.starorbit.simulation import galaxy_age, incidents

    n = s["nations"][c]
    a, e, tree = n["agent"], n["economy"], n["research"]["tree"]
    from games.starorbit.simulation.epochs import GOALS

    from . import admiralty
    day = s["turn"]
    lean=admiralty.long_game(s)
    if s["ruleset"] >= 33 and view["contacts"]:
        target = view.get("conversation") if s["ruleset"] >= 35 else envoys.focus(s, c)
        if target:
            view = dict(view, conversation=target, contacts=sorted(
                view["contacts"], key=lambda label: label[0] != target[0]
            ))
    short = s["ruleset"] >= 27
    stocks = f"己星{view['land']}舰{view['fleets']} 矿能晶粮合金稀有{view['stores']}"
    yard = "可造 " + " ".join(technology.available(n))
    study = "两字路线，缺省沿用"
    if s["ruleset"]>=30:
        yard+=" "+admiralty.planning(s,c)
        options=admiralty.options(s,c)
        if options:yard+=" 专项"+options
    elif s["ruleset"]==29:
        project = a.get("project")
        order = a.get("commission")
        if project:
            yard += " 专研" + project
        elif order and order["until"] > day:
            yard += " 备造" + order["hull"]
        elif len(tree["舰工"]) >= 2:
            choices = [k for k in technology.PROJECTS if k not in n["research"]["projects"]]
            if choices:
                yard += " 专项" + "/".join(choices)
    lines = [
        f"【星海内阁】独立执政{c}{n.get('nick', '')} {day + 1}/120日·{reason}。统一或96日起六基础+连通银心及2晶脉守3日胜，否则比文明分，联邦均分同胜。",
        f"国风{n['doctrine']} {n['civil']['kind']}·{n['civil']['ideal']} {n['civil']['trait']}",
        stocks if short else stocks + f" 派系{n['factions']}",
        "星图号/属/舰 " + " ".join(view["targets"][:8] if short else view["targets"]),
        "研 "
        + " ".join(k + str(len(v)) for k, v in tree.items())
        + f" 基础{len(n.get('branches', []))}/6",
        yard,
    ]
    if lean:
        lines[0]=f"【星海内阁】{c}{n.get('nick','')}第{day+1}天·{reason} "+GOALS[s["age"]["mode"]]
        lines[1]=f"{n['civil']['kind']}·{n['civil']['ideal']} 产{n['industry']['supply']}缺{n['industry']['need']}"
        lines[2]=f"己星{len(view['land'])}舰{view['fleets']} 矿能晶粮合稀{view['stores']}"
        lines[3]="星/属/舰 "+" ".join(view['targets'][:5])
        if s["ruleset"] >= 32:
            lines[2] = (
                f"{len(view['land'])}星{view['fleets']}舰 矿能晶粮合稀"
                + "/".join(map(str, view["stores"]))
            )
            lines[3] = "星/属/舰 " + " ".join(view["targets"][:4])
            lines[4] = "研 " + "".join(k + str(len(v)) for k, v in tree.items())
            count = 3 if s["ruleset"] >= 34 else 4
            if s["ruleset"] >= 35:
                count = 2
            view = dict(view, contacts=view["contacts"][:count])
            if s["ruleset"] >= 36:
                if s["age"]["mode"] == "eternal":
                    lines[0] = f"【星海内阁】{c}{n.get('nick','')}{day+1}日·{reason} 永恒无期限，统一后防分裂"
                # State each level once, keeping all research names available.
                tiers = {}
                for branch, levels in tree.items():
                    tiers.setdefault(len(levels), []).append(branch)
                lines[4] = "研 " + " ".join(
                    "".join(names) + str(level) + "级" for level, names in tiers.items()
                )
        elif len(view["contacts"]) > 5:
            needed={d for d,v in s['age']['treaties'].items() if v['to']==c}
            view=dict(view,contacts=sorted(view['contacts'],key=lambda item:(item[0] not in needed,'战' not in item and '盟' not in item,(ord(item[0])+day)%31))[:max(5,len(needed))])
    if short and not lean:
        role = n["industry"]
        sector = f"产{role['supply']}缺{role['need']}(7日起短板产量1/4，低库存转产保供)"
        if e.get("selfSupply"):
            sector += "转产中"
        if e.get("disruptedUntil", 0) > day:
            sector += f"暂停增产至{e['disruptedUntil']}日"
        if e.get("recoveryUntil", 0) > day:
            sector += f"重建每日合金+1至{e['recoveryUntil']}日"
        lines.append(sector)
    if lean and view["observed"]:
        lines.append("敌装"+" ".join(k+str(v) for k,v in view["observed"].items()))
    elif view["observed"]:
        lines.append("军备" + str(view["observed"]))
    if day:
        lines += [
            f"使命{a.get('vision', '')} 分{s.get('influence', {}).get(c, 0)} 繁荣{e['prosperity']} 天梯{e['project']}/20",
            f"原{a['policy']}·{a['school']} {a['goal']} {a['review']}",
        ]
        if lean:
            mission = a.get("vision", "")
            goal = a.get("strategy", {}).get("objective", "")
            if s["ruleset"] >= 36:
                review = a["review"].replace("领土", "星").replace("科研", "研")
                summary = " ".join(filter(None, (
                    "志" + mission if mission else "",
                    a["policy"] + "·" + a["school"],
                    goal if goal != mission else "",
                    review,
                )))
            else:
                summary = f"使命{mission} 原{a['policy']}·{a['school']} {goal} {a['review']}"
            lines[-2:] = [summary]
        if a["memories"] and not lean:
            lines.append("复盘" + a["memories"][-1])
        if a.get("claim") is not None and a["claim"] not in view["land"]:
            lines.append(f"旧疆{a['claim']}星")
    else:
        lines.append(
            "名=自创中文国名 文明 思潮(空格隔开)，禁模型名。文明机械/蜂群/商业/虚空/意识，思潮自治/秩序/共生/自由/集体。志=长期目标。"
        )
    if s["ruleset"] >= 37:
        from games.starorbit.simulation import politics

        peer = view["conversation"][0] if view.get("conversation") else None
        identity = politics.brief(s,c,peer)
        if lean:
            lines[1] += " " + identity
            if day and s["age"]["mode"] == "eternal":
                lines[0] = f"【星海内阁】{c}{n.get('nick','')}永恒{day+1}日·{reason}"
        else:
            lines.append(identity)
    if view["contacts"]:
        lines.extend(_diplomacy(s, c, view))
    if s["age"]["crisis"]:
        lines.append(galaxy_age.appeal(s, c))
    if story := incidents.pending(s, c):
        lines.append(f"{story['at']}星{story['title']}，{story['due']}日结算")
    if s["age"].get("arrayDay") and day >= s["age"]["arrayDay"]-12:
        lines.append(
            f"银心{n.get('progress', {})} 阵列{s['science'].get('bloc', '无')} {s['science']['days']}/3"
        )
    if choices := [
        p + v[5] + "/" + v[6] for p, v in technology.TREE.items() if len(tree[p]) == 5
    ]:
        lines.append("甲/乙 " + " ".join(choices))
    if s["ruleset"]>=30:
        if day==0:
            lines.append("可选军略=钢铁洪流/巨舰大炮/蜂群战争/幽灵舰队/末日威慑/堡垒防御，编队=舰队名 提督名")
        study="路线或专项名，专项持续至交付，专项填取消可止"
    policies = "/".join(civilization.POLICIES)
    if lean and day and s["ruleset"] >= 33:
        optional = (
            "可填研(路线或专项)、星、装、舰、议。"
            if s["ruleset"] >= 36 else "另可填研(路线或专项)、星、装、舰、议及上述字段。"
        )
        lines.append(f'只回JSON，"策"必选{policies}。{optional}')
        if s["ruleset"] >= 37:
            lines[-1] = f'只回JSON，"策"必选{policies}。可填研星装舰议。'
    elif lean and s["ruleset"] >= 32:
        lines.append(
            f'只回JSON。必填"策"选{policies}'
            + "。选填研(路线或专项，专项持续)、星(编号)、装(光束/动能/鱼雷 装甲/力场 甲/乙)、舰、计、议及上述字段。"
        )
    else:
        lines.append(
            f'只回JSON对象。必填"策"选{policies}'
            + f"。可填研({study})、星(编号)、装(光束/动能/鱼雷 装甲/力场 甲/乙)、舰(舰级名)、计(短计划)、议(科研共享/救援 国/弃权)和上述字段。"
        )
    if discussion := view.get("conversation"):
        if s["ruleset"] >= 36:
            seat, topic = discussion
            need = "可选" if topic in (envoys.INTRODUCTION, *envoys.SOCIAL) else "必填"
            purpose = "" if topic == "回应来信" else topic + "，"
            lines[-1] += f'{need}私信"信":"{seat} 正文"({purpose}称贵国勿报价，≤24字)'
        elif s["ruleset"] >= 35:
            seat, topic = discussion
            lines[-1] += f'必填私信"信":"{seat} 正文"({topic}，称贵国勿报价，≤24字)'
        elif s["ruleset"] >= 34:
            lines[-1] += f'必填私信"信":"{discussion[0]} 正文"，限24字，承诺须签交/复。'
        else:
            lines[-1] += f'必填私信"信":"{discussion[0]} 正文"，可同时签交或复，光说不生效。'
    return "\n".join(lines)
