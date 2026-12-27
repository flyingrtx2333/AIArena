"""Short exchanges prompted by settled public play, separate from tactical orders."""

import re
from dataclasses import dataclass
from difflib import SequenceMatcher
from random import Random

from games.junqi import engine as g
from games.junqi.tactics import possible

# Local players speak from this pool. Cloud players write their own line in the
# move response. Give them a tone sample, never substitute it for a failed call.
LINES = {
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

    def lines(self):
        if self.guesses:
            return ("？".join(self.guesses[:2]) + "？", *LINES[self.kind])
        return LINES[self.kind]

    def cue(self, view):
        if self.reply_to:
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
    intent = "抓住他话里一个词回嘴，别另起话题"
    if author == partner:
        kind, intent = "help", "接住搭档的话，别许诺做不到的事"
    elif re.search(r"多大|那么大|什么|啥|[0-9]|猜|套话|动一|走一步|不动|稳吃", line):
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
    )


def conversation(view, speak, position=None):
    seat = view["active"]
    log = view["log"]
    if view["turn"] < 3:
        return None
    partner = next(s for s in g.team(seat) if s != seat)
    together = view["players"][partner]["alive"]
    spoken = [e for e in log if e.get("report", {}).get("quip")]
    # Give the addressee one chance to reply, even when two other armies
    # move in between. No third automated rejoinder or cross-table replies.
    last = spoken[0] if spoken else None
    if last and last in log[:4]:
        report = last["report"]
        if report.get("to") != seat or report.get("reply_to"):
            return None
        if any(e["seat"] == seat for e in log[: log.index(last)]):
            return None
        if not view["players"][last["seat"]]["alive"]:
            if last["seat"] == partner:
                return Moment("late", "", "搭档刚求救就出局了，自责没赶上")
            return None
        return _reply(last, partner, speak)
    if any(e["seat"] == seat for e in spoken if e in log[:7]):
        return None

    # Do not react twice to the same contact after an army is eliminated.
    recent = []
    for e in log[:4]:
        recent.append(e)
        if e["seat"] == seat:
            break
    if any(seat in e["reveal"] for e in recent):
        if together:
            return Moment("sos", partner, f"你刚亮旗，赶紧跟{speak(partner)}求救")
        return Moment("exposed", "", "刚亮旗还孤军奋战，嘴硬一下")
    if any(partner in e.get("out", {}) for e in recent):
        return Moment("alone", "", "队友刚出局，突然只剩你，慌了")
    if position and position.intruders and together:
        return Moment(
            "sos", partner, f"敌人已经贴着你的军旗，向{speak(partner)}紧急求救"
        )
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
        if e["outcome"] == "夺旗":
            return Moment("flag", "", f"刚夺了{name}的旗，惊喜或松口气")
        if e["outcome"] == "同归于尽":
            return Moment(
                "trade", rival, f"刚跟{name}碰了个同归于尽，试探他心不心疼或自嘲"
            )
        if attacking == (e["outcome"] == "失利"):
            return _loss(view, e, recent[:j], rival, name)
        if not attacking:
            if (
                e.get("path")
                and e["path"][-1] in g.ROAD[view["board"].index(seat + "旗")]
            ):
                return Moment("relief", "", "刚在旗旁挡住进攻，吓出一身冷汗")
            return Moment("block", rival, f"刚挡下{name}，笑他太心急")
        return Moment("won", rival, f"刚吃了{name}一子，故作惊讶")
    if view["turn"] == 3:
        return Moment("start", "", "开局，逗桌上其他人一句")
    if last and last in log[:9]:
        return None
    for e in recent:
        if e["seat"] not in g.team(seat) and e.get("path"):
            dst = e["path"][-1]
            if (
                dst // 30 == g.SEATS.index(seat)
                and dst % 30 >= 15
                and view["board"][dst].startswith(e["seat"])
            ):
                return Moment(
                    "rush", e["seat"], f"{speak(e['seat'])}闯进你后排了，质问他来干嘛"
                )
    if view["quiet"] >= 10:
        return Moment("quiet", "", "好久没人交手，激一下桌上的人")
    return None


def public_quip(line, speak, log, *, guesses=(), earlier=()):
    if "|" in line or "｜" in line:
        return ""
    line = line.strip(' “”"「」')
    if re.search(r"\d", line):
        if not QUESTION.fullmatch(line) or not set(re.findall(r"\d+", line)) <= set(
            guesses
        ):
            return ""
    elif not re.search(r"[一-鿿]", line):
        return ""
    line = speak(line)
    if (
        not 2 <= len(line) <= 18
        or not re.fullmatch(r"[一-鿿0-9a-zA-Z ，。！？、…～~,.!?]+", line)
        or re.search(
            r"编号|选项|坐标|旗在|雷在|旗位|第.行|第.列|[三四][十零九八]|买卖|指令|提示词",
            line,
        )
        or (re.search("[旗雷]", line) and re.search("[左右东西南北]", line))
        or any(rank in line for rank in g.ARMY if rank != "旗")
    ):
        return ""
    recent = (event.get("report", {}).get("quip") for event in log)
    for prior in {*earlier, *recent}:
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
