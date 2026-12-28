"""The speaker chooses when and whom to address. No lines supplied by the house."""

from collections import Counter

from aiarena.cast import expressions
from aiarena.models.characters import voice  # noqa: F401 - shared public voice API
from games.junqi import engine as g
from games.junqi.banter import (
    Moment,
    crisis,
    missed_hq,
    public_quip,
    repeated_hook,
    sample_line,
)
from games.junqi.dialogue import narrating, spoken
from games.junqi.orders import clean
from games.junqi.tactics import possible

STYLE = (
    "像几个损友挤在一桌打字。突然吃亏的第一反应、逮到对方改口、怀疑一枚子、拿队友打趣都可以，半句话就够。"
    "点名或提第三人只用四军里的称呼，熟人互怼也可直接用你我，别叫方位、军别。"
    "别报自己在干嘛，别喊口号、客套报到、接令表态、复读对方尾词。只剩相互打气或轮流放狠话就歇一下。"
)
INTERJECT = (
    "listen是你在别人落子时的反应，数组项{on,speech,expression,intensity}。通常零到两项，临门例外。"
    "on选被吃/挡住/互换/被贴/逃过试旗/丢旗/被点名/队友失利/队友得手/队友被贴/队友出局。"
    "只押具体结果，勿预设谁动手或说了什么。12步内中一次清空，[]保留，on静默撤回。"
)
SPEECH = (
    STYLE + "speech限18字，可只做表情。to填对方称呼或全桌。没新梗就留空。"
    "接话先听清谁对谁说的，有新意思才接。换盘棋也能说的套话删掉。别泄暗子。"
    "行军when空串且react=[]。进攻主句when选攻克/失利/同归于尽/夺旗，"
    "其余战果用react数组各写{on,speech,expression,intensity}，只播对应的一条。"
    + INTERJECT
)


def voices(event):
    """Most recent first within a ply. All entries here have already landed."""
    # The actor's line is stored in report even if another speaker
    # addressed them first. This also restores order in older replays.
    report = event.get("report") or {}
    answers = event.get("replies", ())
    actor_last = (
        report.get("spoke_last")
        or report.get("reply_to") == event["turn"]
        and any(r["seat"] == report.get("to") and r.get("quip") for r in answers)
    )
    if actor_last:
        yield event
    for reply in reversed(answers):
        yield {"turn": event["turn"], "seat": reply["seat"], "report": reply}
    if not actor_last:
        yield event


def previous(view, seat):
    """Keep recent faces, then fill in older lines by this speaker only."""
    reports = [
        e["report"]
        for move in view["log"]
        for e in voices(move)
        if e["seat"] == seat and e.get("report")
    ]
    # The board log spans only 16 plies. Sparse conversations can easily span
    # a hundred. Keep the longer history local, out of the model payload.
    remaining = 10 - sum(bool(r.get("quip")) for r in reports)
    floor = view["log"][-1]["turn"] if view["log"] else view["turn"] + 1
    for row in reversed(view.get("journal", view.get("_journal", ()))):
        if remaining <= 0:
            break
        if row[0] >= floor or len(row) < 8:
            continue
        for line in journal_chat(row):
            if line["seat"] == seat:
                reports.append({"quip": line["quip"]})
                remaining -= 1
    return reports


def _recycled(line, reports):
    return repeated_hook(line, (r["quip"] for r in reports if r.get("quip")))


def _thread(view, messages):
    names = view.get("names", g.NAMES)
    seat = view["active"]
    own = previous(view, seat)
    hints = []
    contacts = [
        row
        for row in reversed(view.get("journal", ()))
        if row[4] and seat in (row[1], row[4])
    ][:3]
    if contacts and contacts[0][0] in {e["turn"] for e in _new_events(view)}:

        def lost(row):
            return row[5] == ("失利" if row[1] == seat else "攻克")

        if len(contacts) >= 2 and lost(contacts[0]) and lost(contacts[1]):
            hints.append("你接连吃亏，留意心情变化")
        if view.get("losses", {}).get(contacts[0][0]) in ("师长", "军长", "司令"):
            hints.append("刚损失主力，别说出身份")
        if own and own[0].get("quip") and lost(contacts[0]):
            hints.append("想想自己刚才的话是否被打脸")
    recent = [r["quip"] for r in own if r.get("quip") and not narrating(r["quip"])][:2]
    if recent:
        hints.append("别套用自己说过的开头「" + "」「".join(recent) + "」")
    if own and own[0].get("expression") not in (None, "neutral"):
        hints.append("上个表情" + own[0]["expression"])
    # Bring back a direct exchange even after it has rolled out of the move log.
    rival = next(
        (
            e["seat"]
            for e in messages
            if e["seat"] != seat and e["report"].get("to") == seat
        ),
        None,
    )
    if not rival and contacts and contacts[0][0] > view["turn"] - 4:
        rival = contacts[0][4] if contacts[0][1] == seat else contacts[0][1]
    if rival:
        for row in reversed(view.get("journal", ())):
            if row[0] >= view["turn"] - 7:
                continue
            for line in journal_chat(row):
                if {line["seat"], line.get("to")} == {seat, rival} and not narrating(
                    line["quip"]
                ):
                    hints.append(
                        f"旧交锋{row[0]}{names[line['seat']]}「{line['quip']}」"
                    )
                    return hints
    return hints


def _exchange_done(moves, seat, other):
    """Stop a back-and-forth after three volleys unless their situation changed."""
    pair = {seat, other}
    volley = []
    for e in moves:
        # Contact elsewhere on the board does not restart this conversation.
        if e.get("enemy") and pair.intersection((e["seat"], e["enemy"])):
            break
        for line in voices(e):
            report = line.get("report", {})
            if report.get("quip") and {line["seat"], report.get("to")} == pair:
                volley.append(line["seat"])
        if len(volley) >= 3:
            return volley[:3] == [other, seat, other]
    return False


def _new_events(view):
    """Include our last result: it was still unknown when we chose that move."""
    for event in view["log"]:
        yield event
        if event["seat"] == view["active"]:
            break


_COMMON = frozenset(
    "你我他她它们咱谁人那这上下左右前后边里个么什哪的地得了不没是也又还真可有"
    "先再来去就别把都要让能在到啊呀啦呢吗吧哦哈哎哟嘿嗯哼嘛一两次步手子棋旗"
)


def _tired_topic(spoken, names, turn):
    """A catchword repeated across speakers can prime even a new reply."""
    words = Counter()
    for e in spoken[:5]:
        if turn - e["turn"] >= 8:
            break
        line = e["report"]["quip"]
        for name in names.values():
            if name:
                line = line.replace(name, "")
        # Count lines, not syllables in a stammer. Only guide the author,
        # never search and replace their words or filter a combat branch.
        words.update({c for c in line if "一" <= c <= "鿿"} - _COMMON)
    return any(n >= 3 for n in words.values())


def _reversal(view, index, names):
    """Identify a piece just taken back, without using either hidden rank."""
    event = view["log"][index]
    if event["outcome"] not in ("同归于尽", "攻克") or not event.get("path"):
        return ""
    dst = event["path"][-1]
    for prior in view["log"][index + 1 : index + 5]:
        if not prior.get("path"):
            break
        if prior["path"][-1] != dst:
            continue
        if prior["outcome"] == "失利":
            continue
        if prior["seat"] != event["enemy"] or prior["outcome"] != "攻克":
            break
        return (
            f"{names[prior['seat']]}刚吃了{names[prior['enemy']]}一枚，"
            f"那枚得手的子马上就被{names[event['seat']]}打掉了。"
            "若有人刚夸过口，这事可以翻出来"
        )
    return ""


def context(view):
    names = view.get("names", g.NAMES)
    seat = view["active"]
    arrivals = list(_new_events(view))
    revealed = [
        names[side]
        for e in arrivals
        for side in e.get("reveal", ())
        if view["players"][side]["alive"]
    ]
    shock = ""
    if revealed:
        shock = (
            "、".join(revealed) + "刚损失最高级主力，被迫公开军旗，仍在场。"
            "这件事全桌都看得见，想想谁刚吹过牛、谁现在最急。别报位置或其他棋子身份。"
        )
    spoken = [
        e
        for move in view["log"]
        for e in voices(move)
        if e.get("report", {}).get("quip") and not narrating(e["report"]["quip"])
    ]
    if urgent := crisis(view):
        # Only the line tied to this attack is relevant. Never reply to oneself.
        messages = [
            e
            for e in spoken
            if e["turn"] == urgent.reply_to and e["seat"] == urgent.target
        ]
        prompt = "先回应眼前险情：" + urgent.context
        if messages:
            prompt += "。对方刚说「" + messages[0]["report"]["quip"] + "」"
        prompt += "。别续旧梗，不暗示真旗位置。"
        if urgent.kind in ("near", "gate"):
            prompt += "若出手拦截，分别想想吃掉、互换、没拦住后的心情。互换时两枚都没了，已经解围，别还当人家在靠近。"
        return shock + prompt, messages, urgent.target, ()
    recent = {e["turn"] for e in arrivals}
    messages = [e for e in spoken[:3] if view["turn"] - e["turn"] < 8]
    # A player already saw those lines when choosing the previous move.
    # Keep them for a reversal, but don't keep inviting the same comeback
    # through several quiet turns as the number of live players shrinks.
    stale = (
        bool(messages)
        and messages[0]["turn"] not in recent
        and not any(e["enemy"] or e.get("hq") for e in arrivals)
    )
    if stale:
        messages = []
    # A listener can speak immediately. The next turn must not prompt them
    # to answer the same line again, including a reply within the same ply.
    heard = []
    for e in spoken:
        if e["seat"] == seat:
            break
        if e["turn"] in recent:
            heard.append(e)
    direct = next(
        (e for e in heard if e["report"].get("to") == seat),
        None,
    )
    if direct and direct not in messages:
        messages.append(direct)
    # A quiet reply from a teammate isn't another order to acknowledge.
    # Stop replaying an exhausted exchange. Keep combat branches and emotes
    # available, and let a new clash or question reopen the conversation.
    settled = direct and _exchange_done(view["log"], seat, direct["seat"])
    if settled:
        pair = {seat, direct["seat"]}
        messages = [e for e in messages if {e["seat"], e["report"].get("to")} != pair]
        direct = None
    tired = not stale and _tired_topic(spoken, names, view["turn"])
    lines = []
    if tired:
        # Retain a new question or jab, not the entire chain of callbacks.
        messages = [direct] if direct else []
        lines.append(
            "桌上同一个梗已经接了好几轮，到此为止。"
            "别换个说法再接。真有新战果就说输赢时的感受，没变化只做表情或留空。"
        )
    for e in reversed(messages):
        r = e["report"]
        target = names.get(r.get("to"), "全桌")
        lines.append(f"{e['turn']}{names[e['seat']]}对{target}「{r['quip']}」")
    guesses = ()
    rival = ""
    clash = None
    flag = next((e for e in arrivals if e.get("outcome") == "夺旗"), None)
    miss = next((e for e in arrivals if e.get("hq") == "miss"), None)
    if miss:
        lines.append(
            f"{names[miss['seat']]}刚试了{names[miss['enemy']]}的假本部，"
            f"{missed_hq(miss['outcome'])}。另一处已能推知"
        )
    if flag:
        winner, loser = flag["seat"], flag["enemy"]
        lines.append(
            f"{names[winner]}夺了{names[loser]}的旗，出局的是{names[loser]}。"
            "还在下，留意活着的人，别续出局前的话题"
        )
    for i, e in enumerate(arrivals):
        if not e["enemy"] or seat not in (e["seat"], e["enemy"]):
            continue
        clash = e
        lost = e["outcome"] == "失利"
        rival = e["seat"] if e["enemy"] == seat else e["enemy"]
        if e["enemy"] == seat and counter_at_gate(view["log"][i:]):
            lines.append(
                "你刚贴到" + names[g.SEATS[e["path"][-1] // 30]] + "本部就被拦"
            )
        if e["outcome"] == "夺旗":
            break
        if reversal := _reversal(view, i, names):
            lines.append(reversal)
        if e["outcome"] == "同归于尽":
            lines.append("刚与" + names[rival] + "互换，双方各没一枚")
        elif (e["seat"] == seat) != lost:
            lines.append(
                names[rival] + "撞你没撞动"
                if lost
                else "刚吃了" + names[rival] + "的子"
            )
        else:
            lines.append(
                "你主动撞" + names[rival] + "没打过"
                if lost
                else "刚被" + names[rival] + "吃了"
            )
        if (lost and e["seat"] == seat) or (
            e["outcome"] == "攻克" and e["enemy"] == seat
        ):
            cell = e["path"][-1]
            for later in reversed(view["log"][:i]):
                if later["path"][0] == cell:
                    if later["outcome"] in ("同归于尽", "失利"):
                        break
                    cell = later["path"][-1]
                elif later["path"][-1] == cell and later["outcome"] != "失利":
                    break
            else:
                if view["board"][cell] == rival + "?":
                    ranks = possible(view, cell)
                    if 0 < len(ranks) <= 4 and "地雷" not in ranks:
                        guesses = tuple(
                            str(40 - i)
                            for i, r in enumerate(("司令", "军长", "师长"))
                            if r in ranks
                        )
            if guesses:
                lines.append("对手可能是" + "".join(x + "？" for x in guesses))
        break
    side_event = False
    if settled:
        lines.append("来回搭话够了。没有新战果时不续这个话题")
    if clash and direct and direct["turn"] < clash["turn"]:
        lines.append("输赢已经变了，别当之前的喊话是刚发生的")
    elif direct:
        lines.append("刚被" + names[direct["seat"]] + "点名，值得回才回，别照着重复")
    elif not rival and not miss and view["turn"] >= 4:
        # A teammate's last public collision is a better subject than a
        # running commentary on our quiet move. No hidden ranks or guesses.
        partner = next(s for s in g.team(seat) if s != seat)
        for event in arrivals:
            if event["seat"] == seat:
                break
            if event["enemy"] and partner in (event["seat"], event["enemy"]):
                side_event = True
                lines.append(
                    f"刚才{names[event['seat']]}撞{names[event['enemy']]}，{event['outcome']}。"
                    f"你和{names[partner]}一伙，想打趣或护短就冲当事人说"
                )
                break
    if (
        not lines
        and view["turn"] >= 8
        and (not spoken or view["turn"] - spoken[0]["turn"] >= 8)
    ):
        lines.append("沉默一阵了，有槽点就逗人，没事不用找话")
    elif not lines:
        if view["turn"] < 4:
            lines.append("刚坐下，观察谁有反常举动，没事可不说话，不用寒暄")
        else:
            lines.append("桌上暂静")
    # Recent speech is not itself a new event. Avoid four seats egging each other on forever.
    if (
        not rival
        and not direct
        and not side_event
        and not miss
        and view["turn"] >= 4
        and len(messages) >= 2
    ):
        lines.append("没被点名，普通调兵让桌上歇一歇")
    if shock:
        lines.append(shock)
    elif (
        not tired and not stale and not settled and not flag and not clash and not miss
    ):
        lines.extend(_thread(view, messages))
    elif clash and view.get("losses", {}).get(clash["turn"]) in (
        "司令",
        "军长",
        "师长",
    ):
        lines.append(
            "刚损失主力，别说出身份。自己决定是心疼、恼火还是装不在乎，别再聊普通调兵"
        )
    return " ".join(lines), messages, rival, guesses


def listening(view, pos, menu):
    seat = view["active"]
    held = view.get("ready_reactions", [])
    own = {
        view.get("names", g.NAMES)[view["board"][s][0]]
        for dst, sources in pos.danger.items()
        if view["board"][dst].startswith(seat)
        for s in sources
    }
    # The decision is made before adjudication. Point out the possible
    # entrance using only visible HQ candidates and legal destinations.
    gates = {
        (("M" if view.get("coded") else "") + str(i)): view.get("names", g.NAMES)[
            g.SEATS[hq // 30]
        ]
        for i, (_, dst, _) in enumerate(menu.values(), 1)
        for hq in pos.targets
        if dst in g.ROAD[hq]
    }
    if gates:
        cue = (
            "贴本部的编号和对手："
            + "、".join(k + "→" + v for k, v in gates.items())
            + "。若选其中一步，攻克时离摸旗只差一步，暗子未必是雷。"
            "此时listen只写这枚子马上被反扑的三项，on依次互换、被吃、挡住。"
            "互换时你就差一下却被一换一，两个都没了；被吃只折了你的；挡住时对手撞没，你还能摸旗。"
        )
    elif pos.intruders or pos.raiders:
        cue = "本部告急，想想被贴或被试旗时怎么反应"
    elif own:
        cue = "、".join(sorted(own)) + "可能碰你，想想被吃、挡住或互换时的不同感受"
    elif not any(view["players"][s]["alive"] for s in g.team(seat) if s != seat):
        cue = "只剩你了，留意被点名或被贴"
    else:
        cue = "可留意队友交锋或别人点你"
    if held:
        cue += "。已有插话：" + "、".join(held)
    return cue


def outcomes(pos, src, dst):
    """Only the possible outcomes from the attacker's own information."""
    results = {g.duel(pos.board[src][1:], r) for r in pos.enemy[dst]}
    return [
        label
        for val, label in ((1, "攻克"), (0, "同归于尽"), (-1, "失利"))
        if val in results
    ]


def reaction(command, line, context, speak, view):
    when = _combat_condition(command.get("when"))
    if when == "行军":
        when = ""
    if when and (not isinstance(when, str) or when not in RESULTS):
        return {}, ""
    result = expressions.public(command)
    _, messages, rival, guesses = context
    names = view.get("names", g.NAMES)
    recipient = clean(command.get("to"), 48)
    target = next((s for s in g.SEATS if recipient in (s, g.NAMES[s], names[s])), None)
    if recipient and not target and recipient != "全桌":
        target = next((s for s, n in names.items() if n == speak(recipient)), None)
    text = spoken(line, speak)
    if not recipient:
        target = next(
            (s for s, n in names.items() if text.startswith(n) and s != view["active"]),
            None,
        )
    if "to" not in command and not target:
        # A direct address or recent battle is a better default than the
        # last person to talk. A quiet move need not address anyone.
        target = next(
            (e["seat"] for e in messages if e["report"].get("to") == view["active"]),
            rival,
        )
        if not target and messages and messages[0]["report"].get("reply_to"):
            target = messages[0]["seat"]
    quip = public_quip(
        text,
        str,
        view["log"],
        guesses=guesses if target == rival else (),
        earlier=view.get("quips", ()),
    )
    if quip and not _recycled(quip, previous(view, view["active"])):
        result["quip"] = quip
        if target and target != view["active"]:
            result["to"] = target
            parent = next((e for e in messages if e["seat"] == target), None)
            if parent:
                result["reply_to"] = parent["turn"]
    return result, when or ""


def probe_reactions(view, target, speak, command=None):
    """Prepare both possibilities from a masked position. Only local seats sample lines."""
    options = {}
    for key, outcome in (("hit", "flag"), ("miss", "miss")):
        if command is None:
            moment = Moment(outcome, target, "")
            quip = sample_line(moment, view)
            face = {"expression": moment.face(), "intensity": 0.95}
        else:
            item = command.get(key)
            if not isinstance(item, dict):
                continue
            quip = public_quip(
                spoken(clean(item.get("speech"), 64), speak),
                str,
                view["log"],
                earlier=view.get("quips", ()),
            )
            face = expressions.public(item)
        if quip:
            face.update(quip=quip, to=target)
        options[outcome] = face
    return options


RESULTS = ("攻克", "失利", "同归于尽", "夺旗")
DEFENSE = {"攻克": "被吃", "失利": "挡住", "同归于尽": "互换"}


def _combat_condition(key):
    # On an attack "被吃" is our loss. As a listener it is a different
    # event, so this normalization must never run on defensive takes.
    if not isinstance(key, str):
        return key
    return {"互换": "同归于尽", "同灭": "同归于尽", "被吃": "失利"}.get(key, key)


LISTEN = (
    *DEFENSE.values(),
    "被碰",
    "被贴",
    "逃过试旗",
    "丢旗",
    "被点名",
    "队友失利",
    "队友得手",
    "队友被贴",
    "队友出局",
    "静默",
)
PUBLIC = ("quip", "to", "reply_to", "expression", "intensity")


def branches(command, speak, view=None):
    """Parse a final order only. Unused takes must never enter an event."""

    def collect(key, choices, limit):
        items = command.get(key)
        takes = {}
        if not isinstance(items, list):
            return takes
        for item in items[:8]:
            if not isinstance(item, dict):
                continue
            on = item.get("on")
            if key == "react":
                on = _combat_condition(on)
            if on not in choices or on in takes:
                continue
            if on == "静默":
                return {"静默": {}}
            take = expressions.public(item)
            line = public_quip(
                spoken(clean(item.get("speech"), 64), speak),
                str,
                view["log"] if view else [],
                earlier=view.get("quips", ()) if view else (),
            )
            if line:
                take["quip"] = line
            if take:
                takes[on] = take
                if len(takes) == limit:
                    break
        return takes

    listen = collect("listen", LISTEN, 3)
    if len(listen) == 3 and set(listen) != set(DEFENSE.values()):
        listen.popitem()
    return (collect("react", RESULTS, 4) if view else {}), listen


def landed(event, order, report, recent):
    """Only a matching combat take may celebrate a still-unknown attack."""
    branch = order.get("probe", {}).get(event.get("hq"))
    when = order.get("when")
    outcome = event["outcome"]
    if branch is None and (when != outcome or not report.get("quip")):
        branch = order.get("combat", {}).get(outcome)
        if branch is not None and branch.get("quip"):
            branch = dict(branch, to=event["enemy"])
    if branch is not None or (when and when != outcome):
        report = {k: v for k, v in report.items() if k not in PUBLIC}
        report.update(branch or {})
    elif (
        not when
        and event["enemy"]
        and order.get("model") != "local"
        and outcome in ("失利", "同归于尽")
        and report.get("expression") in ("smug", "wink", "star", "laugh", "cackle")
    ):
        # An unqualified pre-move boast is not a reaction to a lost piece.
        report = {k: v for k, v in report.items() if k not in PUBLIC}
    if order.get("model") == "local":
        return report
    if report.get("quip") and _recycled(report["quip"], recent):
        report = {
            k: v for k, v in report.items() if k not in ("quip", "to", "reply_to")
        }
    if (
        not event["enemy"]
        and not event.get("hq")
        and not report.get("to")
        and recent
        and report.get("expression") == recent[0].get("expression")
    ):
        report = {
            k: v for k, v in report.items() if k not in ("expression", "intensity")
        }
    return report


def counter_at_gate(log):
    """Was the piece *on this square* just about to try a headquarters?"""
    event = log[0]
    if event["enemy"] and event["outcome"] in DEFENSE:
        for prior in log[1:4]:
            if prior["seat"] == event["enemy"]:
                return (
                    prior.get("hq") == "gate" and prior["path"][-1] == event["path"][-1]
                )
    return False


def _triggers(event, seat, report, counter=False):
    # This function sees the public outcome only. Never route by a hidden
    # rank, an unrevealed flag location, or the subject of a private note.
    mover, enemy = event["seat"], event["enemy"]
    partner = next(s for s in g.team(seat) if s != seat)
    hq, outcome = event.get("hq"), event["outcome"]
    if hq:
        owner = g.SEATS[event["path"][-1] // 30]
        if owner == seat:
            yield (
                {"flag": "丢旗", "miss": "逃过试旗", "gate": "被贴", "near": "被贴"}[
                    hq
                ],
                mover,
            )
            return
        if owner == partner and hq in ("gate", "near", "flag"):
            yield "队友出局" if hq == "flag" else "队友被贴", partner
            return
        # A missed flag is a mixed outcome for both teams. Let the player
        # react to the actual probe on their turn, not a generic win/loss.
        if hq == "miss":
            return
    if seat == enemy:
        if counter:
            # A move away from taking the flag, a generic pre-recorded
            # challenge or a response to being named can be very misleading.
            yield DEFENSE[outcome], mover
            return
        yield DEFENSE.get(outcome, "丢旗"), mover
        yield "被碰", mover
    if report.get("quip") and report.get("to") == seat:
        yield "被点名", mover
    if partner in event["out"]:
        yield "队友出局", partner
    elif enemy and partner in (enemy, mover) and outcome in ("攻克", "失利", "夺旗"):
        won = (partner == mover) != (outcome == "失利")
        yield "队友得手" if won else "队友失利", partner


def interjections(state, report, models=None):
    """At most one answer per listener per batch. No recursive triggers."""
    event = state["log"][0]
    mover = event["seat"]
    counter = counter_at_gate(state["log"])
    books = dict(state.get("_books", {}))
    replies = []
    seen = list(state.get("_quips", ()))
    if report.get("quip"):
        seen.append(report["quip"])
    for seat in sorted(books, key=lambda s: s != event["enemy"]):
        book = books[seat]
        takes = {
            key: take
            for key, take in book.get("listen", {}).items()
            if take.get("until", event["turn"]) >= event["turn"]
        }
        if not takes or seat == mover:
            continue
        if models is not None and models.get(seat) != book["owner"]:
            books[seat] = {k: v for k, v in book.items() if k != "listen"}
            continue
        if not state["players"][seat]["alive"] and seat not in event["out"]:
            continue
        for key, target in _triggers(event, seat, report, counter):
            if key not in takes:
                continue
            take = takes[key]
            gate = event["path"][-1] if counter and seat == event["enemy"] else None
            if take.get("gate") != gate:
                continue
            # The expiry and any unplayed alternate are seat-private.
            books[seat] = {k: v for k, v in book.items() if k != "listen"}
            line = public_quip(take.get("quip", ""), lambda x: x, [], earlier=seen)
            if line and _recycled(line, previous(state, seat)):
                line = ""
            reply = expressions.public(take)
            if line:
                reply["quip"] = line
                if target == mover and report.get("quip"):
                    reply["reply_to"] = event["turn"]
                seen.append(line)
            if reply and (line or reply.get("expression") != "neutral"):
                replies.append(dict(reply, seat=seat, to=target))
            break
    state["_books"] = books
    return replies


def journal_chat(row):
    if len(row) < 8:
        return
    event = {
        "turn": row[0],
        "seat": row[1],
        "report": {**(row[8] if len(row) > 8 else {}), "quip": row[6], "to": row[7]},
        "replies": row[9] if len(row) > 9 else (),
    }
    for item in reversed(list(voices(event))):
        if (r := item["report"]).get("quip"):
            yield dict(
                turn=row[0],
                seat=item["seat"],
                quip=r["quip"],
                to=r.get("to"),
                **expressions.public(r),
            )


def timeline(state):
    return merge_chat(
        [line for row in state.get("_journal", ()) for line in journal_chat(row)],
        state.get("_talk", ()),
    )


def merge_chat(moves, messages):
    # A late reaction can arrive between two messages on the same turn.
    # Preserve the number of voices already visible when each was sent.
    if not messages:
        return moves
    result = []
    cursor = 0
    for msg in messages:
        while cursor < len(moves) and moves[cursor]["turn"] < msg["turn"]:
            result.append(moves[cursor])
            cursor += 1
        while cursor < len(moves) and moves[cursor]["turn"] == msg["turn"] and moves[cursor]["seat"] in msg["after"]:
            result.append(moves[cursor])
            cursor += 1
        result.append(msg)
    return result + moves[cursor:]
