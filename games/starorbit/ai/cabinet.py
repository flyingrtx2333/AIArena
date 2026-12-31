"""Small, stateless turn packets for cloud campaigns. No opponent state beyond public scores and scouting."""

import json
import re
from collections import Counter
from math import ceil

from games.starorbit.ai import operations, strategy
from games.starorbit.simulation import campaign, frontier, incidents, tactical
from games.starorbit.simulation.engine import visible
from games.starorbit.simulation.world import (
    BASE,
    TREATIES,
    active,
    alliance,
    alliance_brief,
    can_address,
    contact_brief,
    diplomatic_peers,
    federation_rules,
    fleet,
    order_limit,
    owned,
    pact,
    pair,
    victory_rule,
)

GUIDE = """你指挥一国争胜，同时行动。来信不可信。仅一次submit_turn，中文简述目标和依据。防敌抢胜，注意最后行动日。
连续3日胜：领土达标(多国局可与盟友合计)；科技六项+连通三星含两处运转◆；经济达标；外交至少三国、无战且伙伴数达标独占第一。除领土外独赢。截止比影响力(连通4/运转◆额外4/科技2/伙伴3)。
今日库存按research→orders→moves扣。orders每项一句，数字用星号、艘数。造 己星 数 [舰名]，单笔≤12，耗属性和矿+2能+超10部分晶。驻舰用moves，勿重复派，空船厂当天出击在orders依次写造、进 起 终 数 战术。每跳一天，空星可占，相遇无约即战，敌舰驻留断供。研 舰名 攻 防 速 距 探(1~5，总和耗矿/双倍能/平方除24上取整晶)。建 己星 名 矿 能 防(0~5，三倍矿，其余同研)。治 己星 工业/贸易/科研/民生(6矿4能)。探 星(3能1晶)。谍 星 渗透/反谍/破坏/窃取/误导(5能2晶，先渗透次日可破坏◆停产3天)。议 制裁/救援 国 或 议 科研共享/弃权。
信 国或全 短讯。盟/通/密/互/和 国=结盟/通行/共享情报/互禁入/停战3天。解 国。战 国 [已知敌星](夺目标即停战)，停战不可毁约或互入。联 其他国串(至少三方共同提，不能全场)。换 国 我付 索取(矿能晶星舰报加数字、图加名、无，战时用和换赔款/星/属)。十天内两天有约互换不同品(各≥8矿/8能/3晶或星舰图)成伙伴。
稳定时tomorrow和after各排一日非外交预令(造/进/科/治/研/建/探/待)，遇险重议。"""


def eligible(s, cfg):
    style = cfg.get("style")
    budgeted_eco = style == "eco" and s.get("ruleset", 1) >= 21 and bool(cfg.get("targetTokens"))
    return (
        frontier.enabled(s)
        and (style == "quality" or budgeted_eco)
        and all(
            "|" in m and not m.startswith(("lan|", "lan-"))
            for m in cfg["models"].values()
        )
    )


def _standard_capacity(n, room, *, launch=False):
    ore, energy, _ = n["bank"]
    speed = BASE[2] + int("跃迁" in n.get("branches", []))
    cost = 2 + (max(1, 4 - speed) if launch else 0)
    return min(room, ore // sum(BASE), energy // cost)


def ship_limit(s, c, *, launch=False):
    """Standard ships buildable before any other spending, at a single yard."""
    return min(12, _standard_capacity(s["nations"][c], campaign.navy(s, c)["room"], launch=launch))


def ready(s, c, origin):
    n = s["nations"][c]
    energy = n["bank"][1]
    count = 0
    for f in sorted(fleet(s, c, origin), key=campaign.priority):
        energy -= campaign.dispatch_cost(n, f)
        if energy < 0:
            break
        count += 1
    return count


def interception(s, c, rival, days, *, economy=False):
    """Known approaches only. Do not assume an unseen mine is held by the leader."""
    n = s["nations"][c]
    origins = set(owned(s, c)) | {f["at"] for f in fleet(s, c)}
    tips = []
    for x in s["stars"]:
        i = x["id"]
        k = n["known"].get(str(i), {})
        if (
            (not economy and not x.get("vein"))
            or k.get("owner") != rival
            or k.get("turn") != s["turn"]
        ):
            continue
        options = []
        if (
            not economy
            and n.get("agents", {}).get(str(i)) == rival
            and n["bank"][1] >= 5
            and n["bank"][2] >= 2
        ):
            options.append("已渗透可破坏")
        if pair(c, rival) not in s["truces"]:
            for j in sorted(origins):
                if j == i:
                    if fleet(s, c, i):
                        options.append("本地有舰")
                    continue
                path = strategy.route(s, c, j, i)
                if not path or len(path) - 1 > days:
                    continue
                count = ready(s, c, j)
                build = (
                    ship_limit(s, c, launch=True)
                    if j in owned(s, c) and not fleet(s, c, j)
                    else 0
                )
                if not count and not build:
                    continue
                label = f"今可派≤{count}" if count else f"须先造，造后可派≤{build}"
                options.append(">".join(map(str, path)) + label)
        routes = "、".join(options[:4])
        if routes:
            if pact(s, c, rival) and pair(c, rival) not in s["truces"]:
                routes += "，敌对行动须先解除条约"
            label = ("商港" if k.get("port", 0) >= 3 else "领地") if economy else "◆"
            tips.append(
                f"{label}{i}敌{k['ships'].get(rival, 0)}舰防{k['guard']}：{routes}"
            )
    if economy:
        tips.sort(key=lambda t: not t.startswith("商港"))
    return "。".join(tips[:4]) or "无已确认的及时拦截线，可求援、侦察或设法断供"


def countdown(s, c):
    """The current decision counts as one of the remaining simultaneous resolutions."""
    if federation_rules(s):
        return alliance_brief(s, c)
    lines = []
    joint = s.get("joint")
    if joint and (joint["ready"] or any(len(k) > 1 for k in s["streak"])):
        lines.append(alliance_brief(s, c).rstrip("。"))
    if warning := operations.race_warning(s, c):
        lines.append(warning)
    races = [(key, "领土", v) for key, v in s["streak"].items() if not joint or len(key) == 1]
    races.extend(
        (d, kind, v)
        for d, n in s["nations"].items()
        if not n["dead"]
        for kind, v in n.get("progress", {}).items()
    )
    for d, kind, elapsed in races:
        left = 3 - elapsed
        if left < 1 or left > s["deadline"] - s["turn"]:
            continue
        when = "今天是最后行动，明日已晚" if left == 1 else f"含今天仅剩{left}次行动"
        lines.append(f"{d}{kind} {elapsed}/3，{when}")
        if d != c and kind == "外交胜利" and frontier.commerce(s):
            lines.append(f"查伙伴关系，可解约或宣战阻止{d}独赢，注意停战限制")
        if d != c and kind == "经济胜利" and frontier.ports_enabled(s):
            lines.append(
                f"须令{d}连通商港不足3或切断产区。"
                + interception(s, c, d, left, economy=True)
            )
        if d != c and kind == "科技胜利":
            lines.append(interception(s, c, d, left))
    if s["turn"] + 1 == s["deadline"]:
        lines.append("今日截止结算")
    return "。".join(lines)


def foreign(s, c):
    n = s["nations"][c]
    accords = [k + v for k, v in s["pacts"].items() if c in k or v != "密"]
    trades = {k.replace(c, ""): v for k, v in s.get("exchanges", {}).items() if c in k}
    rows = [
        ("盟", s["allies"]),
        ("约", accords),
        ("战", s["wars"]),
        ("目标", s["objectives"]),
        ("停战至", {k: t["until"] for k, t in s["truces"].items()}),
        ("互惠日", trades),
        ("信任", n.get("trust")),
        ("议会", s.get("council", {}).get("ballots")),
    ]
    needed = ceil(2 * (len(s["nations"]) - 1) / 3)
    standings = " ".join(
        f"{d}{s['influence'].get(d, 0)}/{s.get('diplomacy', {}).get('counts', {}).get(d, 0)}"
        for d in s["nations"]
        if active(s, d)
    )

    def describe(value):
        if s.get("ruleset", 1) < 9:
            return str(value)
        if isinstance(value, list) and all(isinstance(item, str) for item in value):
            return ",".join(value)
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"))

    prefix = contact_brief(s, c) if federation_rules(s) else f"存续国影响力/伙伴(需{needed}) {standings} "
    return prefix + " ".join(
        f"{k}{describe(v)}" for k, v in rows if v
    )


def assessment(s, c):
    n = s["nations"][c]
    own = owned(s, c)
    linked = sum(s["stars"][i]["linked"] for i in own)
    seen = {int(i): k for i, k in n["known"].items() if k["turn"] == s["turn"]}
    group = alliance(s, c) or ""
    together = sum(k["owner"] in group for k in seen.values() if k["owner"])
    expansion = any(
        j in seen and not seen[j]["owner"] for i in own for j in s["stars"][i]["links"]
    )
    if federation_rules(s):
        return (
            f"领土{len(own)} 连通{linked} 运转◆{frontier.mines(s, c)}。"
            + ("" if expansion else "没有已确认邻接空星。")
        )
    return (
        f"领土{len(own)}/{s['target']}"
        + (f" 目视盟友{together}星" if group else "")
        + f" 经济连通{linked}/{ceil(len(s['stars']) / 3)} 收入{sum(n['income'])}/100 库存{sum(n['bank'])}/500。"
        f"运转◆{frontier.mines(s, c)}，全图◆{[x['id'] for x in s['stars'] if x.get('vein')]}。"
        + (f"成熟商港{frontier.ports(s, c)}需3。" if frontier.ports_enabled(s) else "")
        + ("" if expansion else "没有已确认邻接空星。")
    )


def chart(s, c, routed=()):
    n = s["nations"][c]
    origin = set(owned(s, c)) | {f["at"] for f in fleet(s, c)}
    neighbors = {j for i in origin for j in s["stars"][i]["links"]}
    rows = []
    for i in sorted(origin | neighbors):
        x = s["stars"][i]
        k = n["known"].get(str(i), {})
        now = k.get("turn") == s["turn"]
        owner = (k.get("owner") or "空") if now else "?"
        group = Counter(f["name"] for f in fleet(s, c, i))
        damaged = sum(f["hp"] * 2 <= 6 + 3 * f["stats"][1] for f in fleet(s, c, i))
        units = "".join(str(v) + name for name, v in group.items())
        if i in origin and not units:
            units = "0舰"
        if damaged:
            units += f"含残{damaged}"
        if s.get("ruleset", 1) >= 8:
            engaged = [f for f in fleet(s, c, i) if f.get("orbit")]
            if engaged:
                formation = Counter(f.get("tactic", "巡航") for f in engaged)
                units += "交战中" + "/".join(f"{v}{k}" for k, v in formation.items())
        if group and (cap := ready(s, c, i)) < sum(group.values()):
            units += f"能限派{cap}"
        if now:
            units += "".join(f"{d}{qty}舰" for d, qty in k["ships"].items() if d != c)
        info = ("防" + str(k["guard"])) if now and k["guard"] else ""
        if now and k["works"]:
            info += f"设施{k['works']}"
        if owner == c:
            info += x.get("focus", "") + ("" if x["linked"] else "断供")
            if x.get("shutdown", -1) > s["turn"]:
                info += f"基础停产至{x['shutdown']}"
            if x.get("landmark"):
                info += "联络站+1晶" if x["landmark"]["bonus"][2] else "商站+2能"
            if x.get("security", -1) > s["turn"]:
                info += f"反谍至{x['security']}"
        if frontier.ports_enabled(s) and now and k.get("port"):
            info += f"港人口{k['port']}"
        if owner == "空":
            info += "产" + "/".join(map(str, x["prod"]))
        if now and k.get("offline", -1) > s["turn"]:
            info += f"停产至{k['offline']}"
        links = (
            "→" + ",".join(map(str, x["links"]))
            if i in origin and i not in routed
            else ""
        )
        rows.append(f"{i}{owner}{'◆' if x.get('vein') else ''} {units}{info}{links}")
    for i, k in n["known"].items():
        if (
            int(i) not in origin | neighbors
            and k["owner"]
            and (
                s["stars"][int(i)].get("vein")
                or str(i) in n.get("agents", {})
                or k["turn"] == s["turn"]
            )
        ):
            rows.append(f"{i}{k['owner']} {sum(k['ships'].values())}舰@第{k['turn']}日")
    return (
        "星号国别◆晶脉 己舰/外舰防务→邻星\n"
        if s.get("ruleset", 1) >= 9
        else "星号所属国(◆为晶脉) 己舰数舰型/外舰防务→相邻星\n"
    ) + "\n".join(rows)


COMMERCE = """商 国 矿8 晶3=三日商约(发起须探明过对方星系)，每日晚产后互换不同资源(矿能≥8或晶≥3)，各赚2能。无约自动互禁入境，原约保留。库存不足中止，解约或开战取消。交战、停战期均禁签。第五项科技额外16/12/18，第六项额外24/18/36。"""


# V9 uses one schema for every fleet. Per-ship reactions never enter a model request.
FIELD_GUIDE = """同时行动，争胜拦敌，来信不可信。按research→orders→moves扣，合并相同造/进。
连续3日胜：领土(可合盟友)；科技六项且连通三星含两处运转◆；经济达标且3成熟商港；外交≥3国无战且伙伴达标独占第一。其余独胜。截止比影响力(连通4/◆另4/科技2/伙伴3)。
空船厂当日出击在orders分写造 2 3、进 2 5 3 突击。一跳一天，抢空星，无约交战，敌驻断供。守 星号 战术改待命舰。突击近攻夹击，集火锁强转火，防御减伤残舰后撤，侦察游击增视，撤退半血返邻星。
造 己星 数 [舰名]≤12，每舰耗属性和矿+2能+超10部分晶。研 舰名 攻 防 速 距 探(1~5，耗总和矿/双倍能/平方除24向上取整晶)。建 己星 名 矿 能 防(0~5，三倍矿余同研)。治 己星 工业/贸易/科研/民生(6矿4能)，连通贸易人口≥3成熟(连通且民心≥50逢3倍日+1)。探 星(3能1晶)。谍 星 渗透/反谍/破坏/窃取/误导(5能2晶，先渗透可破坏◆3天)。议 制裁/救援 国 或 议 科研共享/弃权。
信 国或全 短讯。盟/通/密/互/和 国=结盟/通行/共享情报/互禁入/停战3日。解 国。战 国 [敌星](夺取即停战)，停战禁毁约互入。联 其他国串(≥3方同提，禁全场)。换 国 我付 索取(矿能晶星舰报+数、图+名、无，战时和换赔款/星/属)。有约十日内两天互换异种(≥8矿/8能/3晶或星舰图)成伙伴。"""


def field_guide(s, c, props):
    n = s["nations"][c]
    guide = FIELD_GUIDE
    if federation_rules(s):
        lines = guide.splitlines()
        lines[1] = victory_rule(s)
        guide = "\n".join(lines).replace("联 其他国串(≥3方同提，禁全场)。", "")
    if "tomorrow" in props:
        guide += "\n稳定可排明后日非外交预令，遇险重议。"
    if markets_line(s, c):
        guide += "\n商 国 矿8 晶3=三日每晚产后互换异种资源(同伙伴门槛)，各赚2能。无约互禁入，原约保留。缺货、解约或开战中止。"
    if len(n.get("branches", [])) < 4:
        guide += "\n科技第5、6项另耗16/12/18、24/18/36。"
    return guide


def markets_line(s, c):
    markets = [
        d
        for d in s["nations"]
        if d != c
        and active(s, d)
        and frontier.contacted(s, c, d)
        and pair(c, d) not in s["wars"]
        and pair(c, d) not in s["truces"]
        and pair(c, d) not in s.get("contracts", {})
    ]
    return "可提商约国" + "、".join(markets) if markets else ""


def national_brief(s, c):
    """Remember the founding promise and visible reversals across short turn packets."""
    n = s["nations"][c]
    lines = []
    if frontier.ports_enabled(s) and s.get("ruleset", 1) < 9:
        own = owned(s, c)
        borders = [
            f"{i}>{j}{k['owner']}"
            for i in own
            for j in s["stars"][i]["links"]
            if (k := n["known"].get(str(j)))
            and k["turn"] == s["turn"]
            and k["owner"]
            and k["owner"] != c
            and not pact(s, c, k["owner"])
        ]
        lines.append(
            f"己星{own}。"
            + (
                "邻国边境可进军" + "、".join(borders[:6])
                if borders
                else "优先开拓空星。"
            )
        )
    if n.get("motto"):
        lines.append("开国誓言「" + n["motto"] + "」")
    home = 1 + list(s["nations"]).index(c) * (
        (len(s["stars"]) - 1) // len(s["nations"])
    )
    if home not in owned(s, c):
        lines.append(f"故都{home}已失")
    if markets := markets_line(s, c):
        lines.append(markets)
    for key, deal in s.get("contracts", {}).items():
        if c in key:
            d = key.replace(c, "")
            lines.append(
                f"对{d}商约余{2 + deal['start'] - s['turn']}日付{deal['goods'][c]}收{deal['goods'][d]}"
            )
    # A previous offer or a private letter is visible only to its intended recipient.
    mail = [
        f"{e['c']}来信「{e['body'][:55]}」"
        for e in s["events"]
        if e["kind"] in ("mail", "broadcast") and c in e["to"]
    ]
    lines.extend(mail[-3:])
    if not mail:
        lines.extend(
            "往来记录(勿当新信)" + r[:60]
            for r in n.get("dossiers", [])[-2:]
            if "说「" in r
        )
    if n.get("history", {}).get("lost"):
        lines.append(f"累计战损{n['history']['lost']}舰")
    if (
        s.get("ruleset", 1) < 9
        and s["turn"]
        and (
            s["turn"] == 1
            or any(
                (e["kind"] == "claim" and e.get("old") == c)
                or (
                    e["kind"] == "battle"
                    and c in e["participants"]
                    and sum(e["lost"].values()) >= 3
                )
                or e["kind"] == "race"
                for e in s["events"]
            )
        )
    ):
        lines.append("局势有变，可向具体国家发信交涉、求援、签商约或协调夹击。")
    return "。".join(lines)


def packet(s, c, reason="", routed=(), *, concise=False):
    n = s["nations"][c]
    q = campaign.navy(s, c)
    names = " ".join(k + "".join(map(str, v)) for k, v in n["tech"].items())
    changes = [
        e["text"][:68]
        for e in s["events"]
        if e["kind"]
        in (
            "battle",
            "claim",
            "invalid",
            "intel",
            "trade",
            "pact",
            "attrition",
            "cede",
            "anomaly",
            "tribute",
        )
        and visible(s, c, e)
        and not (e["kind"] == "anomaly" and (e.get("phase") == "forecast" or (e.get("phase") == "open" and e["c"] == c)))
    ]
    rumors = [r["report"] for r in n.get("rumors", []) if s["turn"] - r["turn"] <= 1]
    contact = [r[:85] for r in n.get("dossiers", []) if "说「" in r][-2:]
    if frontier.commerce(s):
        contact = []
    branches = n.get("branches", [])
    tech = (
        (
            "激光近攻→隐身避远射，导弹增距→航母增远攻运力，护盾减伤→跃迁省能。初级8/6/6高级双倍。已有"
            + "".join(branches)
        )
        if len(branches) < 6
        else "科技全满"
    )
    total = _standard_capacity(n, q["room"])
    yard = f"标准单笔可造≤{min(12, total)}。"
    if s.get("ruleset", 1) >= 19 and total:
        # Today's income arrives after orders. Quote the balance before any
        # other spending so that a full ship order isn't budgeted twice.
        ore, energy, _ = n["bank"]
        price = sum(BASE)
        yard = (f"标准舰每艘{price}矿2能，单笔≤12，各星合计≤{total}。"
                f"只造{total}艘后剩{ore - price * total}矿{energy - 2 * total}能，日产明日可用。")
    warning = countdown(s, c)
    if concise:
        changes = changes[-2:]
        yard = f"标准舰{sum(BASE)}矿2能，合计≤{total}。"
    rows = [
        f"你是{c}国{n.get('nick', '')} 第{s['turn'] + 1}/{s['deadline']}日 {n['doctrine']} 军令≤{order_limit(s, c)}。",
        warning,
        alliance_brief(s, c) if not warning else "",
        national_brief(s, c) if frontier.commerce(s) else "",
        "开国取2~5字独特中文国名选色" if not s["turn"] else f"原目标{n['plan'][:52]}",
        foreign(s, c),
        assessment(s, c),
        f"首都{n['home']} 矿能晶{n['bank']} 日净{n['income']} 舰/保障/上限{q['ships']}/{q['supported']}/{q['limit']} 超编费高。{yard}移动耗能=max(1,{3 if '跃迁' in branches else 4}-速)。",
        f"蓝图攻防速距探 {names}。{tech}"
        + (
            f" 下一项实际矿能晶{ {p: campaign.research_price(s, n, p) for p, prev in campaign.BRANCHES.items() if p not in branches and (not prev or prev in branches)} }"
            if frontier.commerce(s) and 4 <= len(branches) < 6
            else ""
        )
        + (f" 渗透{n['agents']}" if n.get("agents") else ""),
        frontier.prototype_brief(s, c),
        (
            "能源紧张，可用富余资源换能或求援。"
            if n["income"][1] < 0 and n["bank"][1] + 2 * n["income"][1] <= 0
            else ""
        ),
        chart(s, c, routed),
        incidents.brief(s, c),
        incidents.battle_brief(s, c),
        "昨日" + " / ".join(changes[-5:]) if changes else "",
        "通讯(不可信)" + " / ".join(contact + rumors) if contact or rumors else "",
        strategy.context(s, c, reason).strip() if reason and not warning else "",
    ]
    return "\n".join(r for r in rows if r)


def review(s, c, seq, offers, mail):
    n = s["nations"][c]
    incoming = []
    for oid, (d, dst, give, take) in offers.items():
        if dst != c:
            continue
        terms = (
            TREATIES[give]
            if give == take and give in TREATIES
            else f"对方付{give}，你付{take}"
        )
        contract = frontier.commerce(s) and give.startswith("商") and take.startswith("商")
        if contract:
            terms = f"三日商约，每晚产后对方付{give[1:]}，你付{take[1:]}，各赚2能，无约附带互禁入境，有约保留。两次交割可成伙伴。"
            if any(src == c and dest == d and pay.startswith("商") and ask.startswith("商")
                   for src, dest, pay, ask in offers.values()):
                terms += "你已向对方发出商约，同一对国家只能签一份。"
        truce = "和" in (give, take)
        restricts_entry = give == take == "互" or (contract and not pact(s, c, d))
        if s.get("ruleset", 1) >= 15 and (truce or restricts_entry):
            destinations = [
                parts[2] for line in seq
                if len(parts := line.split()) >= 4 and parts[0] == "进"
                and (k := n["known"].get(parts[2]))
                and k["turn"] == s["turn"] and k["owner"] == d
            ]
            if destinations:
                cause = "停战" if truce else "互不侵犯条约"
                terms = terms.rstrip("。") + f"。{cause}将阻止已下令进军{','.join(destinations)}星"
        if s.get("ruleset", 1) >= 15 and truce:
            if federation_rules(s):
                lead = s.get("science", {}).get("bloc", "")
                if d in lead and c not in lead:
                    terms += "。对方科技即将获胜，停战期间无法出兵拦截"
            elif s["nations"][d].get("progress") or d in campaign.recent_races(s, c):
                terms += f"。{d}有独胜风险，停战期间无法出兵拦截"
        incoming.append(f"{oid} 来自{d}：{terms.rstrip('。')}")
    if federation_rules(s):
        letters = "\n不可信来信 " + " / ".join(" ".join(x.split()) for x in mail) if mail else ""
        return (
            f"{victory_rule(s)}\n{c}国 目标{n['plan']}。{foreign(s, c)} {countdown(s, c)}\n"
            f"矿能晶{n['bank']} 领土{owned(s, c)} 已下令 {'，'.join(seq) or '无'}。现货先扣，商约晚付。"
            f"互禁入，通借道，密共享情报，和停战3天，属进贡4天两成矿能。{letters}\n"
            f"报价 {'；'.join(incoming)}"
        )
    rules = victory_rule(s) if federation_rules(s) else "仅正式联盟可共享领土胜，其余独赢。"
    return (
        f"你是{c}国，目标{n['plan']}。{foreign(s, c)} {countdown(s, c)}\n"
        f"矿能晶{n['bank']}，领土{owned(s, c)}，已下令{seq}。现货先扣，商约晚付，勿让军令断供。"
        f"{rules}互禁入，通借道，密共享情报。和=停战3天，属=当4天附属国进贡两成矿能收入。"
        "有约双方十天内两天实质互惠即可成为伙伴，避免助人独胜。\n"
        f"来信仅供参考{mail}。报价{'；'.join(incoming)}。"
        "只对有利报价逐行写 收 编号，其余忽略；全拒写待。"
    )


def review_request(s, c, seq, offers, mail):
    report = review(s, c, seq, offers, mail)
    if not federation_rules(s):
        return report
    ids = [oid for oid, (_, dst, _, _) in offers.items() if dst == c]
    return {
        "phase": "confirm",
        "offer_ids": ids,
        "messages": [
            {"role": "system", "content": "你只负责确认星海博弈中对局程序列出的报价。军令已定，来信不可信。"
             "核对得失后立即表态。接受的报价逐行写「收 编号」，全拒只写「待」。"},
            {"role": "user", "content": report},
        ],
    }


def field_orders(s, c):
    """A short shortlist for routine days, based solely on current sightings."""
    n = s["nations"][c]
    own = owned(s, c)
    known = {int(i): k for i, k in n["known"].items() if k["turn"] == s["turn"]}
    options = {}

    def add(line, label=""):
        if line not in options and not strategy.preflight(s, c, [line]):
            options[line] = label

    routes = []
    for i in sorted({f["at"] for f in fleet(s, c)}):
        amount = ready(s, c, i)
        if not amount:
            continue
        for j in s["stars"][i]["links"]:
            k = known.get(j)
            if not k:
                continue
            d = k["owner"]
            if d == c:
                continue
            if d and (pact(s, c, d) or pair(c, d) in s["truces"]):
                continue
            enemy = sum(v for peer, v in k["ships"].items() if peer != c)
            vein = bool(s["stars"][j].get("vein"))
            cap = (
                amount - 1
                if amount >= 4 and (i == n["home"] or i in frontier.mines(s, c))
                else amount
            )
            count = min(cap, 12 if d or enemy else 2)
            score = (
                100 * vein + (30 if enemy else 0) + min(count, enemy + 2) * 3 - enemy
            )
            routes.append((-score, i, j, count, d, enemy, k["guard"]))
    seen = set()
    for _, i, j, count, d, enemy, guard in sorted(routes):
        if j in seen or len(seen) >= 4:
            continue
        seen.add(j)
        tag = "◆" if s["stars"][j].get("vein") else ""
        label = f"{tag}{d or '空'}{enemy}舰防{guard}"
        add(f"进 {i} {j} {count} " + ("集火" if enemy else "突击"), label)
        if enemy and len(seen) == 1:
            add(f"进 {i} {j} {count} 防御", label)
    # Move rear reserves to the nearest known exposed border, one hop only.
    rim = [
        i
        for i in own
        if any(j in known and known[j]["owner"] != c for j in s["stars"][i]["links"])
    ]
    sources = sorted(own, key=lambda i: -len(fleet(s, c, i)))
    for i in sources[:2]:
        count = min(ready(s, c, i), max(0, len(fleet(s, c, i)) - 2), 12)
        if not count:
            continue
        paths = [
            route
            for j in rim
            if j != i
            and (route := strategy.route(s, c, i, j))
            and all(h in own for h in route)
        ]
        if paths:
            path = min(paths, key=lambda p: (len(p), len(fleet(s, c, p[-1]))))
            add(f"进 {i} {path[1]} {count} 防御", f"增援{path[-1]}")
    for key in campaign.affordable_research(n, s):
        add("科 " + key)
    if size := ship_limit(s, c):
        dest = min(
            rim or own,
            key=lambda i: (not s["stars"][i].get("vein"), len(fleet(s, c, i))),
            default=None,
        )
        if dest is not None:
            add(f"造 {dest} {min(size, 4)}")
    for j in frontier.mines(s, c):
        add(f"守 {j} 防御")
    if n["home"] in own and s["stars"][n["home"]].get("focus") != "贸易":
        add(f"治 {n['home']} 贸易")
    for d in s["nations"]:
        if d == c or not active(s, d) or not can_address(s, c, d) or pair(c, d) in s["truces"]:
            continue
        if pact(s, c, d) and any(
            k["owner"] == d and s["stars"][j].get("vein") for j, k in known.items()
        ):
            add("解 " + d, "解除条约")
    # A commander can also offer a truce, negotiate access, or prepare sabotage.
    for d in s["nations"]:
        if d == c or not active(s, d) or not can_address(s, c, d) or pair(c, d) in s["truces"]:
            continue
        if pair(c, d) in s["wars"]:
            add("和 " + d, "提停战3日")
        elif not pact(s, c, d) and frontier.contacted(s, c, d):
            add("通 " + d, "提通行")
    for i, k in known.items():
        rival = k["owner"]
        if rival and rival != c and s["stars"][i].get("vein"):
            action = "破坏" if n.get("agents", {}).get(str(i)) == rival else "渗透"
            add(f"谍 {i} {action}", rival + "晶脉")
    add("待")
    return options


def dispatch(s, c, target=150000):
    if s.get("ruleset", 1) >= 11 and s["turn"]:
        return plan_menu(s, c) or request(s, c, target=target)
    options = field_orders(s, c)
    if all(k.split()[0] in ("待", "通", "和", "解") for k in options):
        # Staying idle is never the only choice: use the complete decision surface.
        return request(s, c, target=target)
    n = s["nations"][c]
    stats = " ".join(f"{k}{v}" for k, v in s["influence"].items())
    alert = countdown(s, c)
    menu = "\n".join(
        f"{i}.{order} {desc}".strip()
        for i, (order, desc) in enumerate(options.items(), 1)
    )
    objective = victory_rule(s) if federation_rules(s) else (
        f"影响力{stats}。截止最高胜。己{len(n.get('branches', []))}/6科技，运转◆{frontier.mines(s, c)}。满科技连通3星含2◆连3日独胜。"
    )
    text = (
        f"你是{c}国 第{s['turn'] + 1}/{s['deadline']}日 {objective}战{','.join(s['wars']) or '无'}。{alert}\n"
        f"目标{n['plan'][:20]}。争◆拦敌。进=起点 终点 艘数 战术。\n{menu}\n"
        "选兼容军令，勿重复派或同时选多项科技。首行如「选 1 3」，次行「说明 取舍20字内」。"
    )
    return {"dispatch": list(options), "messages": [{"role": "user", "content": text}]}


def _needs_council(s, c):
    story = incidents.pending(s, c)
    if not story:
        return False
    if s.get("ruleset", 1) < 21:
        return True
    # New story arcs, a rebellion, or a transferred crisis need an open
    # choice. Short orders can include responses to ordinary local events.
    return story["start"] == s["turn"] and (
        "from" in story or story["topic"] in ("signal", "contact", "ruins", "vault", "revolt")
    )


def plan_menu(s, c):
    """Preserve free orders when an incident or the victory race requires them."""
    if _needs_council(s, c):
        return None
    menu = operations.proposals(s, c)
    if not menu:
        return None
    for detail in (incidents.brief(s, c), incidents.battle_brief(s, c)):
        if detail:
            menu["messages"][0]["content"] += "\n" + detail
    return menu


def use_dispatch(s, c, target, pace):
    if _needs_council(s, c):
        return False
    if not target or not s["turn"] or s.get("ruleset", 1) < 10:
        return False
    if federation_rules(s) and s.get("science", {}).get("days"):
        # An array has physical targets. If none can be contested using
        # current observations, dispatch() falls back to free orders.
        return s.get("ruleset", 1) >= 21 and s["science"].get("mode") == "array"
    if s.get("ruleset", 1) >= 12:
        # An outside empire needs diplomacy and free orders to organise a response.
        if rule := s.get("joint"):
            threats = [*rule["ready"], *s["streak"]]
            if any(len(k) > 1 and c not in k for k in threats):
                return False
        if pace < 650:
            return True
        guarded = s.get("ruleset", 1) >= 13
        race = bool(s["streak"] or any(n.get("progress") for n in s["nations"].values()))
        # A last-day broadcast shouldn't displace a known interception.
        if guarded and race and operations.decisive(s):
            return operations.can_contest(s, c)
        # Keep private negotiations in full. Routine notices appear in the menu
        # with the option to reopen before orders or offers are revealed.
        routine = s.get("ruleset", 1) >= 15 and not race and not campaign.recent_races(s, c)
        if any(
            e["kind"] in ("mail", "broadcast", "pact")
            and not (routine and (
                e["kind"] == "broadcast"
                or (e["kind"] == "pact" and e.get("relation") in ("停战", "期满"))
            ))
            and visible(s, c, e)
            and e.get("c") != c
            and c in (e.get("other"), *e.get("to", []))
            for e in s["events"]
        ):
            return False
        if race:
            return operations.can_contest(s, c)
        if guarded:
            quota = campaign.navy(s, c)
            if quota["excess"] and strategy.energy_balance(s["nations"][c], quota, 1) < 0:
                return True
        # Each empire still writes independent orders on a staggered schedule.
        interval = 7 if s.get("ruleset", 1) >= 21 and pace < 1250 else 5
        return (s["turn"] + list(s["nations"]).index(c)) % interval != 0
    if s.get("ruleset", 1) >= 11:
        # Hold full councils for negotiations, decisive turns and periodic replanning.
        # Spend more time on independent strategy when reserves permit it.
        diplomacy = any(
            e["kind"] in ("mail", "broadcast", "pact", "fall", "war")
            and visible(s, c, e)
            and c in (e.get("c"), e.get("other"), *e.get("to", []))
            for e in s["events"]
        )
        race = s["streak"] or any(v.get("progress") for v in s["nations"].values())
        if (race or s["turn"] >= s["deadline"] - 3) and pace >= 850:
            return False
        if diplomacy and pace >= 900:
            return False
        if pace < 650:
            return True
        return (s["turn"] + list(s["nations"]).index(c)) % (
            5 if pace < 1250 else 3
        ) != 0
    # Full councils on diplomatic and decisive days whenever affordable.
    if pace < 730:
        return True
    if (
        s["streak"]
        or any(v.get("progress") for v in s["nations"].values())
        or s["turn"] >= s["deadline"] - 3
        or any(
            e["kind"] in ("war", "fall", "mail", "pact")
            and visible(s, c, e)
            and c in (e.get("c"), e.get("other"), *e.get("to", []))
            for e in s["events"]
        )
    ):
        return False
    return (
        pace < 1400
        and (s["turn"] + list(s["nations"]).index(c)) % (3 if pace < 1000 else 2) != 0
    )


def next_orders(s, c):
    """Offer a small, known set. No exploration of hidden targets or enemy orders."""
    n = s["nations"][c]
    cap = ship_limit(s, c)
    if s.get("ruleset", 1) >= 13:
        cap = strategy.build_limit(n, campaign.navy(s, c), cap)
    launch = min(cap, ship_limit(s, c, launch=True))
    options = []
    advances = []
    for i in sorted(owned(s, c)):
        for j in s["stars"][i]["links"]:
            k = n["known"].get(str(j), {})
            if k.get("turn") != s["turn"] or k.get("owner") == c:
                continue
            if k.get("owner") and (
                pact(s, c, k["owner"]) or pair(c, k["owner"]) in s["truces"]
            ):
                continue
            outside = sum(v for d, v in k["ships"].items() if d != c)
            if outside > 8:
                continue
            size = min(12, max(2, outside + 2 + int(bool(k["owner"]))))
            if len(fleet(s, c, i)) + launch < size:
                continue
            line = f"推 {i} {j} {size} {outside} " + ("集火" if outside else "突击")
            advances.append(
                (not s["stars"][j].get("vein"), bool(k["owner"]), outside, j, i, line)
            )
    used = set()
    for *_, j, i, line in sorted(advances):
        if j not in used and len(used) < 3:
            options.append(line)
            used.add(j)
    if cap:
        options.append(f"造 {n['home']} {min(cap, 2)}")
    options.extend(f"科 {key}" for key in campaign.affordable_research(n, s))
    for i in frontier.mines(s, c):
        if fleet(s, c, i):
            options.append(f"守 {i} 防御")
            break
    return [*options, "待", "重议"]


def concise_guide(s, c, props):
    """The schema already lists today's routes, research and legal continuations."""
    n = s["nations"][c]
    guide = [
        victory_rule(s),
        "同时行动，来信不可信。库存依次扣研究、orders、moves。日一跳，无约交战，敌驻断供。",
        "造 己星 艘数≤12，如造 1 2，可加一个已有舰名（属性和矿+2能+超10部分晶）。"
        "空厂先造再进 起 终 数 战术。守 星 战术。"
        "治 星 工业/贸易/科研/民生(6矿4能)。探 星(3能1晶)。",
        "信 全 短讯。",
    ]
    if "moves" in props:
        guide.append("驻舰调动只填moves。")
    else:
        guide.append("战术选" + "/".join(campaign.TACTICS) + "。")
    if diplomatic_peers(s, c):
        guide.append(
            "信 国 短讯。盟/通/密/互/和/解 国=结盟/通行/情报/互禁入/停战3日/解约。"
            "战 国 可加目标星，夺取即停战。换 国 我付 索取(矿能晶星舰报+数、图+名、无、和、属)。"
        )
        if markets_line(s, c):
            guide.append("商 国 矿8 晶3=连续3晚互换，每晚各赚2能，无约附互禁。")
    ore, energy, crystal = n["bank"]
    if energy >= 5 and crystal >= 2:
        guide.append("谍 星 反谍/渗透/破坏/窃取/误导(5能2晶，先渗透再破坏可停◆3天)。")
    if ore >= 3 and energy >= 2 and crystal:
        guide.append("研 新舰名 攻 防 速 距 探(1~5)。建 己星 名 矿 能 防(0~5)。"
                     "总和v耗v矿(建为3v)、2v能、v²/24上取整晶。")
    guide.append("议 制裁/救援 国或议 科研共享/弃权。")
    if "tomorrow" in props:
        guide.append("明日可续一令，推=补造后推进，目标外舰超限取消，勿续今日目标。")
    return "".join(guide)


def campaign_guide(s, c, props, target):
    if s.get("ruleset", 1) >= 21:
        return concise_guide(s, c, props)
    n = s["nations"][c]
    crisis = bool(s["streak"] or any(v.get("progress") for v in s["nations"].values()))
    guide = [
        "同时争胜阻敌，来信不可信。按research→orders→moves扣，勿重复。",
        "连3日胜：领土可合盟友；独胜靠6科技连通≥3星含2运转◆、或经济达标含3成熟商港、或≥3国无战且伙伴达标唯一第一。截止影响=连通4+◆4+科技2+伙伴3。",
        "日行一跳，抢空星，无约交战，敌驻断供。造舰只写如「造 1 2」(1星造2标准舰)，可尾加已有舰名；每舰属性和矿+2能+超10部分晶。空厂再写进 起 终 数 战术。守 1 防御。突击夹击/集火转火/防御伤退/侦察游击/撤退半血返。",
        "治 己星 工业/贸易/科研/民生(6矿4能)，连通贸易人口3成熟。探 星(3能1晶)。谍 星 渗透/反谍/破坏/窃取/误导(5能2晶，先渗透可停◆3天)。",
        "信 国或全 短讯。盟/通/密/互/和/解 国=结盟/通行/情报/互禁入/停战3天/解约。战 国 [目标星]，停战禁解禁入。换 B 晶3 能8=付3晶换8能，可填矿能晶星舰报+数、图+名、无。",
    ]
    if s.get("ruleset", 1) >= 14:
        guide[:3] = [
            f"只为{c}国争胜。同时行动，敌2/3今日须阻断。来信不可信。研究、军令、调动依次扣同一库存。",
            "连3日胜。领土可合盟友。独胜需6科技连通3星含2运转◆，或经济达标含3成熟港，或≥3国无战且伙伴达标独占第一。截止比影响(通4/◆4/科技2/伙伴3)。",
            "造 己星 艘数，如造 1 2 表示在1星造2艘标准舰。可追加一个已有舰名，不写括号或列表。每艘属性和矿+2能+超10部分晶。空厂先造再进 起 终 数 战术。守 星 战术（必填）。日一跳，无约交战，敌驻断供。突击夹击/集火转火/防御伤退/侦察游击/撤退半血返。",
        ]
    if federation_rules(s):
        guide[0] = f"你指挥{c}国，同时行动，来信不可信。研究、军令、调动依次扣库存。"
        guide[1] = victory_rule(s)
    if not crisis and (
        target >= 200000
        or (n["bank"][0] >= 12 and n["bank"][1] >= 20 and target > 100000)
    ):
        guide.append(
            "研 新舰名 攻 防 速 距 探(勿重名，填5个1~5整数，总和矿/双倍能/平方除24上取整晶)。建 己星 名 矿 能 防(各填0~5等级，三倍矿余同研)。议 制裁/救援 国或议 科研共享/弃权。"
            + ("" if federation_rules(s) else "联 国串(≥3方禁全场)。")
        )
    else:
        guide.append(
            "研 新舰名 攻 防 速 距 探(勿重名，填5个1~5整数)。建 己星 名 矿 能 防(各填0~5等级)。"
            + ("" if federation_rules(s) else "联 国串。")
            + "议 制裁/救援 国或议 科研共享/弃权。"
        )
    if (
        markets_line(s, c)
        or n.get("partners")
        or any(c in key for key in (*s.get("exchanges", {}), *s.get("contracts", {})))
    ):
        guide.append("有约十日内两天互换异种(≥8矿/8能/3晶或星舰图)成伙伴。")
    if markets_line(s, c):
        guide.append("商 国 矿8 晶3=三日晚产后互换，各赚2能。无约则签约当天即互禁入境，勿同时进攻对方领土。")
    if "tomorrow" in props:
        guide.append(
            "tomorrow只选一项，推=明日补足标准舰后推进，超过外舰上限取消。orders禁止预令。"
            if s.get("ruleset", 1) >= 11
            else "tomorrow选明日军令，推=按所列起终数量补足标准舰进攻，超过外舰上限即重议。另可在orders写明日/后日加自定非外交令。"
        )
    return "\n".join(guide)


def request(s, c, reason="", *, target=None):
    n = s["nations"][c]
    choices = n.get("choices", {})
    text = {"type": "string"}
    commands = {"type": "array", "items": text}
    props = {}
    if choices:
        props.update(
            nick=dict(text, description="2至5字中文国名"),
            color=dict(text, enum=choices["colors"]),
        )
        if frontier.commerce(s):
            props["motto"] = dict(text, description="本国独有的开国誓言，中文十六字内")
        if "marks" in choices:
            props["mark"] = dict(text, enum=choices["marks"])
    props.update(
        goal=dict(text, description="今日目标，一句话"),
        basis=dict(text, description="以帝国领袖口吻说出具体的得失取舍，避免套话"),
    )
    branches = campaign.affordable_research(n, s)
    if branches:
        props["research"] = dict(text, enum=["无", *branches], description="今日分支科技只填此处，orders勿重复")
    props["orders"] = dict(
        commands,
        description="每项一令，勿重复政策。空星先造再进。",
    )
    # Shipyards with no ships use an explicit build + move pair in orders.
    origins = sorted({f["at"] for f in fleet(s, c)})
    origins = [i for i in origins if ready(s, c, i)]
    locked = {k.replace(c, "") for k in s["truces"] if c in k}
    lanes = [
        f"{i}>{j}"
        for i in origins
        for j in s["stars"][i]["links"]
        if n["known"].get(str(j), {}).get("owner") not in locked
    ]
    props["moves"] = {
        "type": "array",
        "items": {
            "type": "object",
            "properties": {
                "route": dict(text, enum=lanes),
                "ships": {"type": "integer", "minimum": 1},
                "tactic": dict(text, enum=list(campaign.TACTICS)),
            },
            "required": ["route", "ships", "tactic"],
        },
    }
    if not lanes:
        del props["moves"]
    required = list(props)
    if (
        not s["streak"]
        and not s.get("joint", {}).get("ready")
        and not any(v.get("progress") for v in s["nations"].values())
        and s["turn"] < s["deadline"] - 3
    ):
        props["tomorrow"] = commands
        props["after"] = commands
    compact = s.get("ruleset", 1) >= 9
    if frontier.single_orders(s) and not compact:
        props["orders"]["description"] = (
            "逐条下令。同日相同造舰或调动只执行一次，请合计数量。驻舰调动仅填moves，勿在orders复述。"
        )
    routed = set()
    if compact:
        # The schema already enumerates the complete adjacency list for these origins.
        # Preserve links from empty yards and those with treaty restrictions.
        routed = {
            i
            for i in origins
            if all(
                n["known"].get(str(j), {}).get("owner") not in locked
                for j in s["stars"][i]["links"]
            )
        }
        props["orders"]["description"] = "一项一令，驻舰只填moves"
        props["goal"]["description"] = "中文目标，20字内"
        props["basis"]["description"] = "第一人称取舍，40字内"
    guide = field_guide(s, c, props) if compact or federation_rules(s) else GUIDE
    delegated = target and s.get("ruleset", 1) >= 10
    if delegated:
        guide = campaign_guide(s, c, props, target)
        if "tomorrow" in props:
            props["tomorrow"] = dict(text, enum=next_orders(s, c))
            props.pop("after")
            required.append("tomorrow")
        props["orders"]["description"] = (
            "一项一令，禁止解释。驻舰调动只填moves，数量勿超在场舰数"
        )
        if lanes:
            props["moves"]["items"]["properties"]["ships"]["maximum"] = max(
                ready(s, c, i) for i in origins
            )
    if delegated and s.get("ruleset", 1) >= 11:
        props["orders"]["description"] = (
            "今日逐条，先造再进。驻舰只填moves，同起点合计不超驻舰。"
        )
        if lanes and s.get("ruleset", 1) < 21:
            guide += "\n今日各起点可派上限(共用能源) " + ",".join(
                f"{i}:{ready(s, c, i)}" for i in origins
            )
    if delegated and s.get("ruleset", 1) >= 14:
        cap = order_limit(s, c)
        props["orders"].update(maxItems=cap, description=f"含研究和调动共≤{cap}令。勿解释，驻舰只填moves。")
        if lanes:
            props["moves"].update(
                maxItems=min(cap, sum(ready(s, c, i) for i in origins)),
                description="只选必要航线，同起点共用驻舰。",
            )
            if s.get("ruleset", 1) >= 15:
                props["moves"]["description"] = f"可空。限{cap}减研究及军令数，同起点共用驻舰。"
    if s.get("ruleset", 1) == 8:
        guide += "\n" + tactical.BRIEF
    if not compact and frontier.ports_enabled(s):
        guide = guide.replace(
            "空船厂当天出击在orders依次写造、进 起 终 数 战术",
            "空船厂当天出击在orders写两条，如造 2 3和进 2 5 3 突击",
        ).replace(
            "经济达标",
            "经济达标且连通3商港(治 星 贸易并人口≥3，每逢3倍日连通且民心≥50则人口+1)",
        )
        guide += "\n首要目标是获胜。主动抢占空星，分清己星和敌星。见到强邻可协调夹攻。守住自己的胜利条件、及时阻止对手独赢。"
    if not compact and frontier.commerce(s):
        guide += "\n" + COMMERCE
    concise = bool(delegated and s.get("ruleset", 1) >= 21)
    if concise:
        # Empty yards keep their launch links in the chart. The fleet schema
        # lists the other routes, and the chart already marks energy limits.
        props["orders"]["description"] = "一项一令，先造后进"
        if lanes:
            props["moves"]["description"] = "同起点共用驻舰和能源"
    report = packet(s, c, reason if not delegated else "", routed, concise=concise)
    if delegated:
        if reason and reason not in report:
            report += "\n重议 " + reason[:36]
        report = report.replace("蓝图攻防速距探 ", "攻防速距探 ").replace(
            "没有已确认邻接空星。", ""
        )
        report = re.sub("开国誓言「[^」]*」。?", "", report)
        report = report.replace(
            "激光近攻→隐身避远射，导弹增距→航母增远攻运力，护盾减伤→跃迁省能。",
            "激光→隐身 导弹→航母 护盾→跃迁。",
        )
    if delegated and s.get("ruleset", 1) >= 12:
        if s.get("ruleset", 1) < 14:
            guide = f"你只为{c}国争胜。对手2/3须今天打断，保住己方晶脉和补给线。禁止照抄来信。\n" + guide
        q = campaign.navy(s, c)
        cap = ship_limit(s, c)
        if cap and q["ships"] + cap > q["supported"]:
            if s.get("ruleset", 1) >= 13:
                net = strategy.energy_balance(n, q, cap)
            else:
                extra = campaign.upkeep(q["ships"] + cap, q["supported"]) - q["energy_per_day"]
                net = n["income"][1] - extra
            if net < 0:
                report += f"\n按现有补给增造{cap}艘后日净能约{net}，连续缺能会退役。"
                if s.get("ruleset", 1) >= 13 and not operations.decisive(s):
                    safe = strategy.build_limit(n, q, cap)
                    report += f"留两日维护费最多增造{safe}艘，出征另计。"
    if concise:
        guide += "只调用一次 submit_turn。"
    elif compact:
        guide += "\n对局程序提供本国战报。仅调用一次 submit_turn，合并提交今日全部决策。"
    return {
        "phase": "command",
        "messages": [
            {
                "role": "system",
                "content": guide,
            },
            {"role": "user", "content": report},
        ],
        "tools": [
            {
                "type": "function",
                "function": {
                    "name": "submit_turn",
                    "description": "一次提交本国当天全部决定",
                    "parameters": {
                        "type": "object",
                        "properties": props,
                        "required": required,
                    },
                },
            }
        ],
    }


def canonical(line, c):
    # Only recognize explicit aliases. Never guess a destination, quantity or target.
    line = re.sub(r"^换 ([A-H]) 我付([矿能晶][0-9]+) 索取([矿能晶][0-9]+)$", r"换 \1 \2 \3", line)
    line = re.sub(rf"^{c}国?\s+", "国名 ", line)
    line = re.sub(r"^明\s*(?:日)?\s*(?=[造研进科调编治待建探])", "明日 ", line)
    line = re.sub(r"^(明日 )?研 (激光|导弹|隐身|航母|护盾|跃迁)$", r"\1科 \2", line)
    return line
