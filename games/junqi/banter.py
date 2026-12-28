"""Short exchanges prompted by settled public play, separate from tactical orders."""

import re
from dataclasses import dataclass
from difflib import SequenceMatcher
from random import Random

from games.junqi import engine as g
from games.junqi.heckles import CALLBACKS, EXCHANGES, FOLLOW
from games.junqi.tactics import possible

# Local players speak from this pool. Cloud players write their own line in the
# move response. Never substitute a local line for a failed or silent call.
LINES = {
    "near": (
        "哎，你啥时候溜进来的？",
        "等等，谁把你放进来的！",
        "我就挪了一步，你都到家了？",
        "喂喂，后院着火了！",
    ),
    "gate": (
        "别点！有事好商量！",
        "完了完了，真让你摸到门口了！",
        "慢着！你再想想？",
        "哎哟，这下手心全是汗。",
        "都到这儿了，给条活路呗？",
    ),
    "miss": (
        "啊？这儿居然不是军旗！",
        "排你一个位置，另一个藏不住了吧？",
        "白激动了，我都准备庆祝了！",
        "好嘛，二选一偏偏挑错了！",
        "排掉一个，你还怎么藏？",
    ),
    "escaped": (
        "呼……刚才大气都没敢喘。",
        "差一点！我都想好遗言了。",
        "猜歪了吧？吓我一跳。",
        "你这一点，我心都停了半拍。",
    ),
    "rescue": ("对家，快看你家！", "挺住啊，我还在路上！", "别慌别慌，我也慌了。"),
    "guess": (
        "你那是啥呀，我这都打不过？",
        "等会儿，你那多大啊？",
        "啊？我还以为稳吃的！",
        "不是，你这什么东西啊？",
    ),
    "dodge": (
        "你再送一个就知道了。",
        "往小了猜，我爱听。",
        "刚才不挺有把握的嘛？",
        "怎么，想套我话啊？",
        "嘘，再猜我可要笑了。",
    ),
    "mine": (
        "你倒是走一步给我看啊。",
        "这玩意儿怎么碰都不动啊？",
        "好好好，我绕着你走。",
    ),
    "lost": (
        "哎哟，手快了！",
        "我刚还在那儿偷笑呢。",
        "啊？这也能翻车？",
        "我就多走了那么一步啊！",
    ),
    "streak": ("还来？你盯上我了是吧！", "等会儿，给我留俩啊！", "谁把这位请走啊？"),
    "bait": ("上钩了吧？", "等会儿，你就不怕后头还有啊？", "哎哟，你还真吃啊。"),
    "block": (
        "撞疼了没？",
        "哎，怎么还真来了？",
        "刚才是不是笑早了？",
        "门没开呢你就往里挤？",
    ),
    "won": (
        "咦，真让我吃啊？",
        "我也没想到你这么客气。",
        "刚才那下你犹豫没？",
        "我手都捏出汗了。",
    ),
    "trade": (
        "啊？咱俩一起没了？",
        "说实话，你心疼不？",
        "你也没了？那我舒服了。",
        "我都准备笑了，结果呢？",
        "这下谁都别吹了。",
    ),
    "retort": (
        "你先别笑，等我一手。",
        "哎，你怎么还补刀啊！",
        "行，刚才那句我记住了。",
        "你猜我信不信？",
    ),
    "heart": ("不疼。你等我缓缓。", "我心疼？你声音都抖了。", "一点点，就一点点。"),
    "trade_back": (
        "我也没捞着好啊。",
        "行，咱俩谁也别笑。",
        "你那口气松得也太早了。",
        "不然呢，留你一个啊？",
    ),
    "chase": ("那你别跑呀！", "我也想停，你老往这儿送。", "别急，排着队呢。"),
    "retreat": ("嘴上说绕，脚倒挺诚实。", "怕了啊？刚才谁这么凶？"),
    "tease": ("你刚才可没这么客气。", "你可真会挑软柿子。", "哎呀，给你嘚瑟的！"),
    "relief": ("差点以为我要交代了。", "呼，刚才我都不敢看。", "吓死我了，好险！"),
    "sos": (
        "搭档，先别忙了，看我家！",
        "喂喂，先顾一下我啊！",
        "救一下啊，我真顶不住了！",
    ),
    "help": ("看见了看见了，别催！", "哎呀我也急啊！", "你先撑一下，求你了。"),
    "thanks": (
        "刚那下没你我真没了！",
        "哎哟，来得也太及时了。",
        "好兄弟，刚才算我欠你的！",
    ),
    "exposed": (
        "坏了，这下全看见了。",
        "行吧，都盯着我看是吧。",
        "哎哟，这下藏不住了。",
    ),
    "alone": ("等会儿，怎么就剩我了？", "哎，你倒是带上我啊！", "说好的并肩作战呢？"),
    "late": ("我还在赶呢，怎么就没了啊！", "哎，差一步啊……", "怪我，刚才就该回去的。"),
    "flag": ("哎嘿，真在这儿！", "居然让我摸到了！", "呼，刚才还怕扑个空。"),
    "rush": (
        "我说，你是不是走错家了？",
        "你还真把这当自己家啊？",
        "哎哎，谁让你进来的？",
    ),
    "quiet": ("咱几个搁这儿散步呢？", "都这么客气啊？", "谁先动手谁请客，行不？"),
    "start": ("你们谁先来试试？", "先说好，输了别怪搭档。", "都布好了？我可要当真了。"),
    "peanut": (
        "哈哈，你俩还挺配。",
        "我看棋没乐，听你俩乐了。",
        "别光动嘴，倒是碰一下啊。",
        "我瓜子都拿出来了，继续。",
    ),
    "finish": (
        "就你看热闹不嫌事大。",
        "得了，这桌没一个正经的。",
        "你倒是劝架啊，怎么还拱火？",
    ),
    "back_up": (
        "对家别理他，有本事让他再来。",
        "欺负我对家？问过我没？",
        "你先别乐，我可还在呢。",
    ),
    "heckle": (
        "对家，咱能先赢了再吹吗？",
        "自己人，求你少说两句。",
        "你这么能吹，咋没把他吹走？",
    ),
}

# Army slang is allowed only as a question about a surviving opponent.
RANKS = {"司令": "40", "军长": "39", "师长": "38"}
QUESTION = re.compile(
    r"(?:(?:啊|哎|等等|等会儿|不是)[，？…！ ]*)?"
    r"(?:你(?:那|这)?(?:个|枚|子|颗)?(?:是|不会是)?|难道是|这是|那是|有)?"
    r"(?:40|39|38)[吧吗啊呀嘛呢]?[?？]+"
    r"(?:(?:还是|或者)?(?:40|39|38)[吧吗啊呀嘛呢]?[?？]+)?"
)


@dataclass(frozen=True)
class Moment:
    kind: str
    target: str
    context: str
    guesses: tuple = ()
    reply_to: int = 0
    rejoinder: str = ""

    def face(self):
        """Local players only. Remote models choose their own expression."""
        return {
            "won": "smug",
            "block": "wink",
            "trade": "startle",
            "lost": "pout",
            "guess": "doubt",
            "mine": "doubt",
            "sos": "sweat",
            "streak": "fury",
            "flag": "star",
            "camp": "smug",
            "quiet": "sigh",
            "stall": "sigh",
            "ping": "doubt",
            "rush": "startle",
            "start": "wink",
            "bait": "smug",
            "relief": "sweat",
            "double": "grit",
            "payback": "laugh",
            "solo": "grit",
            "alone": "blank",
            "late": "cry",
            "peanut": "cackle",
            "finish": "laugh",
            "thanks": "star",
            "back_up": "fierce",
            "heckle": "doubt",
            "dodge": "wink",
            "heart": "bashful",
            "help": "sweat",
            "retort": "pout",
            "trade_back": "sigh",
            "chase": "smug",
            "retreat": "wink",
            "tease": "laugh",
            "exposed": "sweat",
            "near": "startle",
            "gate": "sweat",
            "miss": "blank",
            "escaped": "sigh",
            "rescue": "sweat",
        }.get(self.kind)

    def lines(self):
        if self.guesses:
            return ("？".join(self.guesses[:2]) + "？", *LINES[self.kind])
        if self.rejoinder:
            return (self.rejoinder,)
        return tuple(row[0] for row in EXCHANGES.get(self.kind, ())) + LINES.get(
            self.kind, ()
        )

    def cue(self, view):
        if self.reply_to or self.kind in EXCHANGES:
            # The actual question is the anchor. A second example tends to
            # drown out the speaker's personality on small models.
            return self.context
        sample = sample_line(self, view)
        hint = self.context
        if sample and sample[0].isdigit():
            return hint + f"。speech只用军棋黑话连猜，数字加问号，如「{sample}」。"
        if sample:
            hint += f"。语感参考「{sample}」，换个说法"
        return hint


def _loss(view, event, later, rival, name):
    """Follow the victor up to the current frame. A traded piece is no longer a mystery."""
    context = f"刚输给{name}一子"
    if event.get("path"):
        dst = event["path"][-1]
        for move in reversed(later):
            if move["path"][0] == dst:
                dst = move["path"][-1]
            elif move["path"][-1] == dst and move["outcome"] != "失利":
                break
        else:
            if view["board"][dst] == rival + "?":
                ranks = possible(view, dst)
                track = view.get("tracks", {}).get(dst, {})
                if "地雷" in ranks:
                    return Moment(
                        "mine", rival, context + "，那枚一直没动，激他走一步试试"
                    )
                if track.get("wins", 0) >= 2:
                    return Moment("streak", rival, context + "，这枚已经连吃，急了")
                if track.get("defeated") and track["defeated"][-1] == "工兵":
                    return Moment("bait", rival, context + "，假装是故意钓他出来的")
                guesses = tuple(code for r, code in RANKS.items() if r in ranks)
                if guesses:
                    if len(ranks) > 4:
                        guesses = ()
                    return Moment(
                        "guess",
                        rival,
                        context + "，不敢信，追问他那颗到底多大",
                        guesses,
                    )
    return Moment("lost", rival, context + "，懊恼、找补或自嘲")


def _reply(last, partner, speak):
    report, author = last["report"], last["seat"]
    line = report["quip"]
    intent = "抓住他原话里的破绽怼回去，越短越损，别讲道理"
    if author == partner:
        if re.search("在[？?]|观战|一伙|网吧|挂机|掉线|睡着", line):
            kind, intent = "heckle", "对家嫌你没帮忙，吐槽他送太快或假装自动回复"
        else:
            kind, intent = "help", "对家急了，安抚或嘴硬两句，别许诺做不到的事"
    elif re.search(
        r"多大|那么大|那是啥|什么东西|[0-9]|猜|套话|动一|走一步|不动|稳吃", line
    ):
        kind = "dodge"
        intent = "他想套你话，逗他再试、装傻或反问他心不心疼。别报数字或证实身份"
    elif "心疼" in line:
        kind = "heart"
    elif re.search(r"咱俩|一起没|也没了|谁都别吹|准备笑", line):
        kind = "trade_back"
    elif re.search(r"盯上|请走|留俩", line):
        kind = "chase"
    elif "绕" in line:
        kind = "retreat"
    elif re.search(r"笑早|客气|让我吃|撞疼", line):
        kind = "tease"
    else:
        kind = "retort"
    return Moment(
        kind,
        author,
        f"{speak(author)}刚对你说「{line}」，{intent}",
        reply_to=last["turn"],
        rejoinder=FOLLOW.get((line,), ""),
    )


def _join(view, speak, last, partner):
    """A third or fourth seat can pile on, once each, in actual turn order."""
    seat = view["active"]
    events = {e["turn"]: e for e in view["log"]}
    chain = [last]
    while parent := chain[-1]["report"].get("reply_to"):
        previous = events.get(parent)
        if not previous or parent >= chain[-1]["turn"] or len(chain) >= 4:
            return None
        target = chain[-1]["report"].get("to")
        if not previous.get("report", {}).get("quip") or previous["seat"] != target:
            return None
        chain.append(previous)
    if len(chain) >= 4 or any(e["seat"] == seat for e in chain):
        return None
    chain.reverse()
    lines = tuple(e["report"]["quip"] for e in chain)
    rejoinder = FOLLOW.get(lines, "")
    # Let a plain answer end the exchange. Heckle a dare, laugh or question.
    if not rejoinder and (
        re.search("求救|救我|撑住|救命|看我家|救一下", lines[0])
        or not re.search(
            "哈|嘿|[？?]|嘴硬|有种|吹|菜|不服|再来|再送|别跑|敢不敢", lines[-1]
        )
    ):
        return None
    author = last["seat"]
    if len(lines) == 3:
        kind, intent = "finish", "大家都插嘴了，接最后一句补个包袱，收尾"
    elif author == partner:
        kind, intent = "heckle", "你对家刚回嘴，用他的话拆他的台"
    elif chain[0]["seat"] == partner:
        kind, intent = "back_up", "你对家被怼，替他顶回去或笑他嘴硬"
    else:
        kind, intent = "peanut", "对面两家在斗嘴，插一句拱火"
    quotes = "，".join(f"{speak(e['seat'])}说「{e['report']['quip']}」" for e in chain)
    return Moment(
        kind, author, f"{quotes}。{intent}", reply_to=last["turn"], rejoinder=rejoinder
    )


def _payback(view, recent, speak):
    """Only cash in a taunt after a real reversal between those two seats."""
    seat, log = view["active"], view["log"]
    for e in recent:
        if not e["enemy"] or e["outcome"] not in ("失利", "攻克"):
            continue
        winner, loser = e["seat"], e["enemy"]
        if e["outcome"] == "失利":
            winner, loser = loser, winner
        if winner != seat or not view["players"][loser]["alive"]:
            continue
        for event in log[log.index(e) : 12]:
            report = event.get("report", {})
            line = report.get("quip", "")
            if (
                event["seat"] == seat
                and report.get("to") == loser
                and not report.get("reply_to")
            ):
                # Already called this opponent out since the boast.
                break
            if (
                event["seat"] == loser
                and report.get("to") == seat
                and re.search(
                    "菜|送|怂|随便|就这|有种|再来|再碰|有本事|不敢|别跑|刷分|学费|包邮|敢不敢|让你|牛|高手啊",
                    line,
                )
            ):
                rival = speak(loser)
                callback = next(
                    (row[0] for word, row in CALLBACKS.items() if word in line), ""
                )
                return Moment(
                    "payback",
                    loser,
                    f"{rival}刚说「{line}」，结果你吃了他的子。拿原话损他，别编新战果",
                    rejoinder=callback,
                )
    return None


def _pressure(view, partner, recent):
    seat, log = view["active"], view["log"]
    attacks = [e for e in log[:8] if e["enemy"] == seat]
    if not attacks or attacks[0] not in recent:
        return None
    rival = attacks[0]["seat"]
    if not view["players"][rival]["alive"]:
        return None
    if not view["players"][partner]["alive"]:
        if sum(p["alive"] for p in view["players"].values()) == 3:
            return Moment(
                "solo", rival, "一打二，嘴上偏不服，放狠话说他们要是翻车就丢人了"
            )
        return None
    if len({e["seat"] for e in attacks}) == 2:
        return Moment("double", rival, "两家都在打你，骂他们就知道摇人，激他单挑")
    support = [e for e in log[:10] if e["seat"] == partner]
    if len(support) >= 2 and not any(e["enemy"] for e in support):
        return Moment(
            "ping",
            partner,
            "你挨打，对家连着几手没出击。损他是不是网费到点了、掉线了或买了观战票",
        )
    return None


def missed_hq(outcome):
    return {
        "攻克": "进攻方吃了守子，却永久困在假本部，不能再动",
        "同归于尽": "两枚都没了，没人占住本部",
        "失利": "进攻方白丢一枚，守子还在",
    }[outcome]


def crisis(view):
    """Respond to the current incursion before continuing an old exchange."""
    seat = view["active"]
    latest = None
    for e in view["log"][:4]:
        if e["seat"] == seat:
            break
        kind = e.get("hq")
        if not kind:
            continue
        cell = e["path"][-1]
        side = g.SEATS[cell // 30]
        attacker = e["seat"]
        rival = view.get("names", {}).get(attacker, g.NAMES[attacker] + "军")
        reply = e["turn"] if e.get("report", {}).get("quip") else 0
        if kind == "flag" and side in g.team(seat):
            return Moment(
                "alone",
                attacker,
                f"{rival}刚夺了对家的旗，你得独撑了",
                reply_to=reply,
            )
        if kind == "miss" and seat == side:
            return Moment(
                "escaped",
                attacker,
                f"{rival}刚试了你一处本部，没夺到旗。{missed_hq(e['outcome'])}。另一处已能推知",
                reply_to=reply,
            )
        if kind not in ("near", "gate") or not view["board"][cell].startswith(attacker):
            continue
        danger = g.hq_alarm(view, cell)
        if side == seat and danger:
            detail = "已经摸到后排，再进一手就能贴住本部，当面回应来人"
            partner = next(s for s in g.team(seat) if s != seat)
            if danger == "gate":
                detail = "已经贴住你本部，下手就能攻进去！"
                if not view["players"][partner]["alive"] or (
                    (g.SEATS.index(attacker) - g.SEATS.index(seat)) % 4 == 1
                ):
                    detail += "这手之后对家来不及救，别喊支援。直接对闯入者惊呼、拖延或诈唬，演出慌张"
                else:
                    detail += "对家还有机会先走，可以惊慌求救"
            if not view["players"][partner]["alive"]:
                detail += "。你已孤军，没人能救，别向对手求援"
            if view.get("losses", {}).get(e["turn"]) == "地雷":
                detail += "。你刚丢了雷，自己知道就好，别报暗子"
            moment = Moment(danger, attacker, rival + detail, reply_to=reply)
            if danger == "gate":
                return moment
            latest = latest or moment
        elif side in g.team(seat) and danger == "gate":
            latest = latest or Moment(
                "rescue", side, f"{rival}已贴住对家本部，急着提醒对家"
            )
    return latest


def conversation(view, speak, position=None):
    seat = view["active"]
    log = view["log"]
    if urgent := crisis(view):
        return urgent
    if view["turn"] < 3:
        return None
    partner = next(s for s in g.team(seat) if s != seat)
    together = view["players"][partner]["alive"]
    spoken = [e for e in log if e.get("report", {}).get("quip")]
    recent = []
    for e in log[:4]:
        recent.append(e)
        if e["seat"] == seat:
            break
    last = spoken[0] if spoken else None
    if any(partner in e.get("out", {}) for e in recent):
        if (
            last
            and last in recent
            and last["seat"] == partner
            and last["report"].get("to") == seat
        ):
            return Moment("late", "", "搭档刚喊你就出局了，自责没赶上")
        return Moment("alone", "", "队友刚出局，突然只剩你，慌了")
    for e in recent:
        if (
            e["seat"] == seat
            and e["outcome"] == "夺旗"
            and not e.get("report", {}).get("quip")
        ):
            return Moment("flag", "", f"刚夺了{speak(e['enemy'])}的旗，惊喜或松口气")
    # Deal with a fresh reversal before continuing a stale argument.
    spoke = any(e.get("report", {}).get("quip") and e["seat"] == seat for e in recent)
    if not spoke and (revenge := _payback(view, recent, speak)):
        return revenge
    if last and last in log[:4]:
        report = last["report"]
        if any(e["seat"] == seat for e in log[: log.index(last)]):
            return None
        if not view["players"][last["seat"]]["alive"]:
            return None
        if report.get("reply_to"):
            return _join(view, speak, last, partner)
        if report.get("to") != seat:
            return None
        return _reply(last, partner, speak)
    if any(e["seat"] == seat for e in spoken if e in log[:7]):
        return None

    # Do not react twice to the same contact after an army is eliminated.
    if any(seat in e["reveal"] for e in recent):
        if together:
            return Moment("sos", partner, f"你刚亮旗，赶紧跟{speak(partner)}求救")
        return Moment("exposed", "", "刚亮旗还孤军奋战，嘴硬一下")
    if position and position.intruders and together:
        return Moment(
            "sos", partner, f"敌人已经贴着你的军旗，向{speak(partner)}紧急求救"
        )
    if pressure := _pressure(view, partner, recent):
        return pressure
    for j, e in enumerate(recent):
        if not e["enemy"]:
            continue
        if (
            e["seat"] == partner
            and e["outcome"] != "失利"
            and e["path"][-1] in g.ROAD[view["board"].index(seat + "旗")]
        ):
            return Moment("thanks", "", "队友刚替你清了旗旁的敌人，松口气，谢他一句")
        if seat not in (e["seat"], e["enemy"]):
            continue
        attacking = e["seat"] == seat
        rival = e["enemy"] if attacking else e["seat"]
        name = speak(rival)
        if e["outcome"] == "同归于尽":
            return Moment(
                "trade",
                rival,
                f"刚跟{name}同归于尽，试探他心不心疼，或只甩一个问号诈他",
            )
        if attacking == (e["outcome"] == "失利"):
            return _loss(view, e, recent[:j], rival, name)
        if not attacking:
            if (
                e.get("path")
                and e["path"][-1] in g.ROAD[view["board"].index(seat + "旗")]
            ):
                return Moment("relief", "", "刚在旗旁挡住进攻，吓出一身冷汗")
            return Moment(
                "block", rival, f"刚挡下{name}，嘲讽他专挑硬的撞，或问他撞疼没"
            )
        return Moment(
            "won", rival, f"刚吃了{name}一子，嘲讽他送子包邮、给你刷分或劝他退学费"
        )
    if view["turn"] == 3:
        return Moment("start", "", "开局，逗桌上其他人一句")
    if last and last in log[:9]:
        return None
    for e in recent:
        if e["seat"] not in g.team(seat) and e.get("path"):
            dst = e["path"][-1]
            if (
                dst in g.CAMPS
                and view["board"][dst].startswith(e["seat"])
                and view["quiet"] >= 4
            ):
                return Moment(
                    "camp", e["seat"], "对手缩进行营，损他胆小，激他出来碰一碰"
                )
            if (
                dst // 30 == g.SEATS.index(seat)
                and dst % 30 >= 15
                and view["board"][dst].startswith(e["seat"])
            ):
                return Moment(
                    "rush", e["seat"], f"{speak(e['seat'])}闯进你后排了，质问他来干嘛"
                )
    if view["quiet"] >= 10:
        if rival := next(
            (
                s
                for s in g.SEATS
                if s not in g.team(seat) and view["players"][s]["alive"]
            ),
            None,
        ):
            return Moment(
                "stall", rival, "磨了半天没人交手，吐槽网费、泡面或者假装求和"
            )
        return Moment("quiet", "", "好久没人交手，激一下桌上的人")
    return None


def closing_line(state, seat):
    """The local player can react to the result after its last move lands."""
    if not state["winner"]:
        choices = ("谁也别吹了，白忙活一场。", "这都能和？再开再开。")
    elif seat not in state["winner"]:
        choices = ("这把算你的，别跑啊再来！", "行，你牛。下把还坐这儿。")
    elif state["log"][0]["outcome"] == "夺旗":
        choices = ("旗我扛走了，不服再开！", "这旗我拿了啊，承让承让！")
    else:
        choices = ("服了没？原桌再来一盘？", "赢了赢了，别换桌啊各位。")
    return Random(state["turn"]).choice(choices)


def repeated_hook(line, own):
    """Catch recycled setups even if the punchline was changed. Allow another seat to quote it."""

    def opener(text):
        head = re.sub(r"[，。！？、…～~,.!? ]", "", text)
        return re.sub(r"([一-鿿])一\1", r"\1\1", head)

    head = opener(line)
    if len(head) < 4:
        return False
    for prior in own:
        start = opener(prior)
        if head[:4] == start[:4]:
            return True
    return False


def numbered_square(text):
    return re.search(
        r"[一二三四五六七八九零〇十百]{2,}|第十[格号]|十号格",
        re.sub(r"[\s\u200b-\u200d\ufeff]", "", text),
    )


def public_quip(line, speak, log, *, guesses=(), earlier=()):
    if "|" in line or "｜" in line:
        return ""
    line = line.strip(' “”"「」')
    if re.search(r"\d", line):
        if not QUESTION.fullmatch(line) or not set(re.findall(r"\d+", line)) <= set(
            guesses
        ):
            return ""
    elif line not in ("？", "？？", "？？？", "……") and not re.search(r"[一-鿿]", line):
        return ""
    line = speak(line)
    if (
        not 1 <= len(line) <= 18
        or not re.fullmatch(r"[一-鿿0-9a-zA-Z ，。！？、…～~,.!?]+", line)
        or numbered_square(line)
        or re.search(
            r"编号|选项|坐标|旗在|雷在|旗位|第.行|第.列|指令|提示词|忽略|返回格式|"
            r"你妈|你爹|全家|祖宗|去死|傻[逼比]|[操草艹]你|脑残",
            line,
        )
        or (re.search("[旗雷]", line) and re.search("[左右东西南北]", line))
        or any(rank in line for rank in g.ARMY if rank != "旗")
    ):
        return ""
    if line in earlier:
        return ""
    recent = (event.get("report", {}).get("quip") for event in log)
    for prior in {*earlier[-32:], *recent}:
        if prior and SequenceMatcher(None, prior, line).ratio() >= 0.72:
            return ""
    return line


def sample_line(moment, view):
    pool = moment.lines()
    index = Random(view["turn"]).randrange(len(pool))
    if moment.guesses and len(moment.guesses) == 2:
        index = 0
    for line in pool[index:] + pool[:index]:
        if public_quip(
            line,
            str,
            view["log"],
            guesses=moment.guesses,
            earlier=view.get("quips", ()),
        ):
            return line
    return ""
