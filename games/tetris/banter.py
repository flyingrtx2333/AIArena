"""One optional voice per turn. Only settled public play can trigger a reply."""

import json
import random
import re
from difflib import SequenceMatcher

from games.tetris.engine import board_metrics, legal_placements

# Game adaptations, not official personas. Community motifs and author branches:
# https://github.com/HABAI182/ai-girls-atlas/blob/main/encyclopedia/personas/community-impressions.md
# https://github.com/HABAI182/ai-girls-atlas/blob/main/encyclopedia/personas/README.md
# Match public/logos.js in order (including routed IDs like nvidia:qwen/...).
# Where no clear community voice exists, use our own characterization.
VOICES = (
    ("deepseek", "随意，爱反问"),
    ("qwen|qwq|qvq", "好胜，嘴硬"),
    ("glm|zhipu", "语气软，专挑人话里的漏洞"),
    (r"hunyuan|\bhy[0-9]|hy-", "爱张罗，好面子"),
    ("nvidia|nemotron", "话少，爱较真"),
    (r"\bgpt-|chatgpt|\bo[134](?:-|\b)|openai", "淡定，冷幽默"),
    ("claude|anthropic", "客气，损人不带脏字"),
    ("gemini|gemma", "嘴快，不肯服软"),
    ("kimi|moonshot", "慢半拍，记仇"),
    ("minimax|abab", "爱起哄，能自圆其说"),
    ("grok|xai", "损友，敢说敢认"),
    (r"(?:^|[|/:])(?:thinking[-_ ]?machines[-_ ]?)?inkling(?=$|[-_. :])", "眼尖嘴快，喜欢笑着追问一个容易漏掉的小细节"),
    (r"(?:^|[|/:])(?:upstage[-_ ]?)?solar(?=$|[-_. :])", "先听后说，喜欢笑着点破对方的算盘"),
    (r"llama|(?:^|[|/:])(?:meta[-_ ]?)?muse(?=$|[-_. :])", "慢悠悠，容易说漏嘴"),
    ("mistral|mixtral|codestral|devstral", "直截了当，输得起"),
    ("doubao|seed-", "笑着说大实话"),
    (r"stepfun|\bstep-", "耐心，爱指点人"),
    ("baichuan", "豪爽，不服就约再打"),
    (r"\byi-", "惜字如金，爱反问"),
    ("cohere|command-", "较真，爱拆台"),
)


# Select one situation per exchange. Only the model's own output can reach the HUD.
PREDICT = "只问他几手能赢我，问完就停"
CALL_SHOT = "你预测几手能赢？只填1到40的整数"
OPENINGS = (
    "开打前跟他撂话，他一次也别想领先",
    "赛前问他敢不敢跟我硬碰硬",
    "赛前问对方，真觉得能赢我吗",
    "赛前放话，要提前把对方打出局",
    "开局激对方，有本事先打过来",
    PREDICT,
)
LAST_DROP = "只剩一个落点，差点认输又改口"
FINISH = "对方没地方放了，回他一句"
OVERTAKE = "我刚反超，问他看比分没"
FINAL_TURN = "最后一手，胜负还没定"
TIMING = "对方刚才想了很久，催他"


# Small LAN models often parrot a generic example or the menu. Give at most
# one pair of relevant spoken examples, never a script or a fallback line.
EXAMPLES = {
    PREDICT: "几手能赢我啊/说吧，你要几手",
    "赛前放话，要提前把对方打出局": "今天你撑不到最后/咱俩打不满全场",
    OVERTAKE: "看眼比分呗/现在谁在前头",
    "逗逗他，问他是不是在让我": "你让我的吧/你刚才故意的吧",
    "我一把消四行反超，问他想到没": "没想到吧/你以为我在等什么",
    "眼看就要结束我反超了，问他来得及吗": "来得及吗/这下急了吧",
    "我刚反超，故意提醒他只剩几手了": "还有几手啊/还剩几手来着",
    "反超了，就剩一手，激他翻回来": "你倒是翻啊/最后一下了啊",
    TIMING: "睡着了/你想好没有",
    "我快顶出去了，嘴上还不服": "差点啊/我还没输呢",
    "刚挨了一下，承认这手确实厉害": "这手真没想到/这下服了",
    "我刚一口气消了好几行，问他扛不扛得住": "还行吗/还扛得住吗",
    "激他还手，别复述战况": "你倒是打回来啊/还等什么呢",
    "我正在追分，吓唬他再给我几手就够了": "再给我两手/你慌什么",
    "看到了，但不服": "你才领先多少/我看得见",
    "对方问还能不能撑住": "这才哪儿到哪儿/我还扛得住",
    "他催我出手，接下挑战": "这就来/等着看吧",
    "接下挑战，别重复原话": "来啊/行，你等着",
    "表示我记住了，等着瞧": "是吗/说话算话啊",
    "追问具体几手": "几手/说个数",
    "当面回他，别复述": "是吗/你试试",
    "直接答，半句也行": "那当然/没有啊",
    "别解释，直接否认或干脆承认": "谁慌了/还真有点",
}


def voice(key):
    model = key.split("|", 1)[-1].lower()
    return next((style for pattern, style in VOICES if re.search(pattern, model)), "随性，输得起")


def transcript(state, previous):
    """Local repetition check, including exchanges outside the prompt window."""
    turn = state["turn"]
    if not turn:
        return []
    # Break the thread on a substitution, including references to the old player.
    if any(info.get("changed") for info in previous.values()):
        return []
    recent = [line for line in state.get("earlier_speech", []) if line[0] < turn]
    for seat, p in state["players"].items():
        if p["taunt"] and (p["alive"] or p["ko_turn"] == turn):
            recent.append([turn, seat, p["taunt"]])
    return recent[-48:]


def history(state, previous):
    """Never revive old conversations just because they are kept for deduplication."""
    return [line for line in transcript(state, previous)[-10:] if state["turn"] - line[0] < 48]


def _asks_for_prediction(quote):
    return bool(
        re.search(r"几[手轮]|几个?回合|多少[手轮]", quote)
        and re.search(r"(?:赢|干掉|打掉|拿下|淘汰)我|送我走|你(?:需?要|得用|打算用)几手", quote)
    )


def _reply_cue(quote):
    """A face-off is about the claim just made, not a new punchline."""
    if re.search(r"给我[一二两三四五六七八九十0-9]+手", quote):
        return "他想再追几手，告诉他我也不会停"
    if re.search(r"(?:再给我|再来|只要|再过)几手|几手就", quote):
        return "追问具体几手"
    if _asks_for_prediction(quote):
        return CALL_SHOT
    if re.search(r"敢不敢|敢吗|敢不|敢来|有种|有本事", quote):
        return "一两个词接下挑战"
    if re.search(r"不让|别想|休想|赢不了|撑不住|撑不到|追不上|打不[过到]|没机会|赢定|稳赢", quote):
        return "表示我记住了，等着瞧"
    if re.search(r"还行吗|扛得住|撑得住|还好吗", quote):
        return "对方问还能不能撑住"
    if re.search(r"还等什么|磨蹭|想好没有|睡着|想破头", quote):
        return "他催我出手，接下挑战"
    if re.search(r"还[有剩]几手|剩几[手轮]", quote):
        return "他在催我，表示还来得及"
    if re.search("再来[！!?？啊呀]|接招|还手|打回来", quote):
        return "接下挑战，别重复原话"
    if re.search(r"比分|看见|看到", quote):
        return "看到了，但不服"
    if re.search(r"怕|慌|急了|紧张|怂", quote):
        return "别解释，直接否认或干脆承认"
    if re.search(r"再来一[盘局把]|还来一局|再打", quote):
        return "爽快接战或拒绝"
    # Resolve speaker and debtor before generic question words such as 什么时候.
    if re.search(r"我欠你|我还你|我给你补", quote):
        return "对方欠你，商量怎么收账"
    if re.search(r"欠我|还我|记你账|你欠|你还钱", quote):
        if re.search(r"何时|什么时候|几时|哪天|多久|几点", quote):
            return "你欠对方，给个具体还账时间，别让对方付钱"
        return "你欠对方，谈个还法或砍价"
    if re.search(r"悔[棋步]|悔一|撤回|重走", quote):
        return "对方想悔棋。开个具体条件，答应就让他悔"
    if re.search(r"喝什么|喝哪", quote):
        return "你请客，报饮料名和口味" if "请" in quote and "我请" not in quote else "报饮料名和口味"
    if re.search(r"吃什么|吃哪", quote):
        return "直接说菜名和口味"
    if re.search(r"太狠|好狠|下得下?去手|赶尽杀绝|你还来[?？!！]|手下留情", quote):
        return "对方怪你下手狠，假装心软，开个放过他的条件"
    if re.search(r"热身|没认真|没用全力|让着你", quote):
        return "对方嘴硬说没认真，问他打算什么时候认真"
    if re.search(r"卡了|手滑|网慢|延迟|键盘|鼠标", quote):
        return "拿对方的借口开玩笑，别扯别的"
    if re.search(r"哪[个种家]|多少|谁请|几时|几点", quote):
        return "正面回答，给个具体答案"
    if re.search(r"让我的|让着我|故意让我|在让我|你刚才故意", quote):
        return "他以为你放水，承认或否认"
    if re.search(r"让你|让[一让]下|要我让|让我让", quote):
        return "他想让我，激他全力打"
    if re.search(r"让我|求你|放水|饶我|放过我", quote):
        return "对方在求你。答应就开个条件，不答应就逗他一句"
    if re.search(r"拿来|交出来|给我(?!等着|记住)", quote):
        return "对方向你讨东西，砍价或拿别的抵"
    if re.search(r"我请|我买|我包|我付|我赔|我送", quote):
        return "对方买单，你负责挑剔地提要求"
    if re.search(r"你洗|你扫|你做饭|你收拾", quote):
        return "对方要你干活，答应一半，把另一半分给对方"
    if re.search(r"你请|你买|你付|你赔|你包|赌不赌", quote):
        return "对方要你做事，推掉或提出交换条件"
    if re.search(r"[?？]|吗$|呢$", quote):
        return "直接答，半句也行"
    return "当面回他，别复述"


def _prediction(recent):
    """Only a clear opening challenge and a definite answer count as a deadline."""
    if len(recent) < 2:
        return None
    (first, challenger, question), (second, rival, answer) = recent[:2]
    if (first, second) != (1, 2) or challenger == rival:
        return None
    if not _asks_for_prediction(question):
        return None
    # Only quote the number, never arbitrary provider text. Short boasts
    # already expired when spoken get a beat of silence before the comeback.
    answer = re.split(r"[，,。！!]", answer.rstrip("。！!"))[-1].strip()
    claim = re.fullmatch(
        r"(?:我|最多|给我|只要|就)?([0-9]{1,2}|[一二两三四五六七八九十]{1,3})[手轮]"
        r"(?:足够了?|够了|就够了|之内|内|送你走|秒你|赢你|搞定)?",
        answer,
    )
    if not claim:
        return None
    n = claim[1].replace("两", "二")
    if n.isdigit():
        deadline = int(n)
    else:
        digits = "零一二三四五六七八九"
        tens, ten, ones = n.partition("十")
        if len(tens) > 1 or len(ones) > 1 or "十" in ones:
            return None
        deadline = 10 * digits.index(tens or "一") + digits.index(ones or "零") if ten else digits.index(n)
    if 1 <= deadline <= 40:
        return challenger, deadline
    return None


def opportunity(state, models, previous, recent):
    """Select from the same settled snapshot on every worker, never by arrival order."""
    turn = state["turn"]
    players = state["players"]
    alive = [s for s in state["seats"] if players[s]["alive"]]
    eligible = [s for s in alive if "|" in models.get(s, "") and not previous.get(s, {}).get("failures")]
    if not eligible or len(alive) < 2:
        return None, ""
    if not turn:
        seed = state["seed"]
        return eligible[seed % len(eligible)], random.Random(seed).choice(OPENINGS)
    heights = {s: board_metrics(players[s]["board"])[1] for s in alive}
    # A player without a legal drop will not make a model call. Give the
    # remaining player a chance to answer, even right after a prior exchange.
    piece = state["queue"][turn % len(state["queue"])]
    tight = {s: len(legal_placements(players[s]["board"], piece)) for s in alive if heights[s] >= 17}
    stuck = [s for s, count in tight.items() if not count]
    eligible = [s for s in eligible if s not in stuck]
    if not eligible:
        return None, ""
    if stuck and len(alive) == 2:
        return eligible[0], FINISH
    for s in eligible:
        if tight.get(s) == 1 and (not recent or recent[-1][1] != s or recent[-1][0] != turn):
            return s, LAST_DROP
    if recent:
        last, speaker, quote = recent[-1]
        if last == turn:
            # One answer only, then let the game breathe.
            if len(recent) > 1 and recent[-2][0] >= turn - 1:
                return None, ""
            others = [s for s in eligible if s != speaker]
            if others and speaker in alive:
                return others[(state["seed"] + turn) % len(others)], _reply_cue(quote)
            return None, ""
    # Make room for the exchange to land. Late lead changes can cut in
    # sooner, but a routine hit doesn't deserve a conversation every time.
    rest = turn - recent[-1][0] if recent else turn
    remaining = state["max_turns"] - turn
    if len(state["seats"]) == 2 and 3 <= turn <= 40:
        prediction = _prediction(recent)
        if prediction and prediction[0] in eligible:
            challenger, deadline = prediction
            due = max(3, deadline)
            if turn == due:
                return challenger, f"他说{deadline}手就赢，时间到了，故意问他还要多久"
            if 0 < due - turn <= 2:
                return None, ""
    if recent and rest < (3 if remaining <= 6 else 5):
        return None, ""

    def pick(s, reason):
        if s in eligible:
            return s, reason
        return eligible[0], "对手刚有动静，回应一下"

    # In a group, passing the player in last place isn't taking the lead.
    for s in alive:
        rivals = [o for o in alive if o != s]
        old = previous.get(s, {}).get("score")
        scores = [previous.get(o, {}).get("score") for o in rivals]
        if old is None or None in scores:
            continue
        gap = players[s]["score"] - max(players[o]["score"] for o in rivals)
        if old < max(scores) and gap > 0:
            return pick(s, OVERTAKE)
        if old < max(scores) and gap == 0 and remaining <= 10:
            return pick(s, "刚追平，看对方还敢不敢冒险")
    if remaining == 1:
        return eligible[turn % len(eligible)], FINAL_TURN
    for s in alive:
        old = previous.get(s, {}).get("height")
        if old is None:
            continue
        if old < 16 <= heights[s]:
            return pick(s, "我快顶出去了，嘴上还不服")
        if old >= 16 and heights[s] <= 13:
            return pick(s, "我刚死里逃生，问对方是不是以为赢了")

    if recent and rest < 11:
        return None, ""
    events = state.get("events", [])
    for ev in events:
        s = ev["seat"]
        if ev["type"] == "clear" and s in alive and ev["lines"] >= 3:
            return pick(s, "我刚一口气消了好几行，问他扛不扛得住")
    for ev in events:
        s = ev["seat"]
        if s not in alive:
            continue
        if ev["type"] == "garbage_in" and ev["count"] >= 2:
            if heights[s] >= 13:
                return pick(s, "被逼到快出局，嘴硬说还能救")
            if players[s]["score"] < max(players[o]["score"] for o in alive):
                return pick(s, "刚挨了一下，承认这手确实厉害")
            return pick(s, "挨了一下还领先，挑衅他再来")
        if ev["type"] == "clear" and ev["combo"] >= 2 and (not recent or rest >= 16 or ev["combo"] >= 3):
            if players[s]["score"] < max(players[o]["score"] for o in alive):
                if any("几手" in q for _, who, q in recent if who == s):
                    return pick(s, "我在追分，问他现在慌不慌")
                return pick(s, "我正在追分，吓唬他再给我几手就够了")
            return pick(s, "激他还手，别复述战况")
    if rest >= 12 and len(alive) == 2:
        for s in eligible:
            other = next(o for o in alive if o != s)
            mine = previous.get(s, {}).get("seconds")
            theirs = previous.get(other, {}).get("seconds")
            if (
                mine
                and theirs
                and theirs >= max(4, 2 * mine)
                and not any(re.search("慢|等|快点|发呆", q) for _, _, q in recent)
            ):
                return s, TIMING
        a, b = alive
        if abs(players[a]["score"] - players[b]["score"]) <= 100 and remaining <= 15:
            return eligible[0], "最后几手咬得很紧，试探对方慌不慌"
    return None, ""


def is_reply(state, seat, recent):
    return bool(recent) and recent[-1][0] == state["turn"] and recent[-1][1] != seat


def needs_recap(state, seat, recent, cue):
    """Most cues already describe the event. Send the clock only when it matters."""
    return cue == TIMING or (
        is_reply(state, seat, recent)
        and bool(re.search(r"秒(?!杀|你|我)|多久|用时|发呆|这么慢|这么快|等了|快点|磨蹭|睡着|想破头", recent[-1][2]))
    )


def score_gap(state, seat):
    players = state["players"]
    mine = players[seat]["score"]
    return mine - max((p["score"] for s, p in players.items() if s != seat and p["alive"]), default=mine)


def direction(key, cue, state, seat, names, recent, *, examples=False):
    """Only a current quote and at most one relevant, attributable earlier claim."""
    players = state["players"]
    gap = score_gap(state, seat)
    replying = is_reply(state, seat, recent)
    lines = ["对白口吻：" + voice(key)]
    if state["turn"] and gap and not replying and cue != OVERTAKE:
        lines.append("我领先" if gap > 0 else "我落后")

    def quoted(line):
        _, s, quote = line
        who = "我" if s == seat else "对方" if len(names) == 2 else names[s]
        return who + "说" + json.dumps(quote, ensure_ascii=False)

    # A real reversal can pay off a boast. Only bring back an old wager
    # when a direct reply refers to it, never as a seed for another joke.
    debt = replying and re.search(r"分期|赊账|赖账|说好的|那笔|还算数", recent[-1][2])
    if debt or not replying:
        for line in reversed(recent):
            t, s, quote = line
            age = state["turn"] - t
            if age < 3 or not players[s]["alive"]:
                continue
            if debt:
                relevant = re.search(r"请客|我请|请你|你请|赌|输.{0,3}请|答应|欠|记.{0,2}账|彩头|拿来|归我|包了", quote)
            else:
                losing = score_gap(state, s) < 0
                relevant = (
                    losing
                    and age <= 18
                    and re.search(
                        r"保证|肯定|翻盘|稳赢|赢定|追不上|别想领先|不让你|一次.{0,5}领先|领先.{0,4}不给|撑不到", quote
                    )
                )
            if relevant:
                lines.append("之前" + quoted(line))
                if cue == OVERTAKE and s != seat:
                    cue = "我刚反超，拿他这句话反问他"
                break
    if replying:
        lines.append(quoted(recent[-1]))
        # "我还在呢" only makes sense with the prediction it answers.
        # Don't assign a broken promise based on a number in a random question.
        claim = _prediction(recent) if len(players) == 2 else None
        if claim and claim[0] == recent[-1][1] and state["turn"] == max(3, claim[1]) + 1:
            standing = "我还领先，但" if gap > 0 else ""
            cue = f"{standing}我刚吹牛说{claim[1]}手就赢，没做到，给自己找个台阶"
    if cue == OVERTAKE:
        remaining = state["max_turns"] - state["turn"]
        cleared = (players[seat].get("last_action") or {}).get("lines", 0)
        if remaining == 1:
            cue = "反超了，就剩一手，激他翻回来"
        elif remaining <= 4:
            cue = "我刚反超，故意提醒他只剩几手了"
        elif remaining <= 10:
            cue = "眼看就要结束我反超了，问他来得及吗"
        elif cleared == 4:
            cue = "我一把消四行反超，问他想到没"
        elif gap <= 100:
            cue = "逗逗他，问他是不是在让我"
    lines.append(cue)
    if examples and cue in EXAMPLES:
        samples = [q for q in EXAMPLES[cue].split("/") if not any(q in past for _, _, past in recent)]
        if samples:
            lines.append("口语参考「" + "/".join(samples) + "」")
    return "。".join(lines)


def _words(text):
    # Reusing the other player's name doesn't make a fresh line a copy.
    text = re.sub(r"^[a-zA-Z][\w.-]*[，,、 ]+(?=[一-龥])", "", text)
    return re.sub(r"[\W_]", "", text).lower()


def _opening_question(text):
    """Keep an already complete challenge if the model appended a second idea."""
    parts = re.split(r"([，,。？！!?])", text, maxsplit=1)
    if len(parts) == 3 and parts[2] and _asks_for_prediction(parts[0]):
        head, separator, tail = parts
        if separator in "？！!?" or tail.strip().startswith(("还是", "要不", "不然", "或者")):
            return head + "？"
    return text


def accept(text, recent, cue="", *, turn=0, gap=None):
    """Silence beats placeholders, copied lines and repetitive near-duplicates."""
    text = text.strip(' "“”')
    text = re.sub(r"^(?:哼+|嘿嘿+|哈哈+|哎呀|哎哟喂?)[，,！!。\s]*", "", text)
    if cue == PREDICT and not re.search(r"[|｜=：:→]", text):
        text = _opening_question(text)
    norm = _words(text)
    if not norm or norm in {
        "无",
        "沉默",
        "不说话",
        "不发言",
        "略",
        "略过",
        "跳过",
        "喊话",
        "台词",
        "对白",
        "none",
        "null",
    }:
        return ""
    if cue == CALL_SHOT:
        number = re.fullmatch(r"([1-9]|[1-3][0-9]|40)手?[。!！]?", text)
        if number:
            return number[1] + "手。"
        if not re.fullmatch(r"[一二两三四五六七八九十]{1,3}手[。!！]?", text):
            return ""
    if re.search(
        r"谁就死|弄死|去死|打死你|自黑|冷幽默|打工狐|本喵|战略性|口吻|作为ai|闭嘴|去他大爷|我靠|打你脸|眼瞎|滚$"
        r"|[你他尼]妈|[操艹]你|傻[逼比b]|妈的|想屁吃",
        norm,
    ):
        return ""
    if any(_words(style) in norm for _, style in VOICES):
        return ""
    if cue == PREDICT and not re.search(r"几[手轮]|多少[手轮]|多久|[？?]", text):
        return ""
    if turn >= 10 and re.search(r"才刚?开局|刚开局|刚开场|才第一手", norm):
        return ""
    # The boast can expire while its maker is still leading. Judge against
    # the last public score, never the result of the move being chosen.
    if (
        gap is not None
        and gap > 0
        and re.search(
            r"(?:[看等]我(?:这[把局回])?|我(?:这[把局回])?(?:马上|直接|这就|就要|这次|还得|立刻|就)+)"
            r"(?:翻盘|反超|追上你|追上来)",
            norm,
        )
    ):
        return ""
    if len(norm) > 14 or len(text) > 20 or re.search(r"[|｜=：:→]|^[A-D][、，, ]", text):
        return ""
    # A tactical metric is still out of place when paraphrased without digits.
    if re.search(r"洞|井深|深井|补井|挖井|平铺|起伏|落点|列高|堆高|降高|消行|待罚|旋转|编号", norm):
        return ""
    if re.search(r"(?:高|列|转|攻|抵|可消|高度?降到)\d|\d+连|列转|你列|我列", norm):
        return ""
    if re.search(r"[？！!?。]\s*\d+$", text):
        return ""
    if cue == FINISH and re.search(r"算你赢|这局算你|下局我赢|你赢了|我输了|我认输|我认栽|我放不下", norm):
        return ""
    if cue == LAST_DROP and re.search(r"我赢了|你输了|你认输|你放不下", norm):
        return ""
    # The HUD owns precise scores and timing. Models sometimes mistake request
    # latency for an attack duration or invent a new score before settlement.
    number = r"[\d零一二两三四五六七八九十百千万]"
    if re.search(rf"{number}+多?(?:秒|分(?!钟))|分差.{{0,2}}{number}", norm):
        return ""
    # Forced comparisons tend to become the topic of the entire next exchange.
    if re.search(r"像不像|简直像|就像|好比|堪比|[像跟].{1,12}似的", text):
        return ""
    # Don't let character notes or a premature result become the conversation.
    if re.search(r"贪吃小机灵|打工小狐狸|随性的老朋友|有教养的大小姐", norm):
        return ""
    if cue != FINISH and re.search(r"这[把盘局回]算[我你][输赢]", norm):
        return ""
    if re.search(
        r"大小姐输|微信里|稳住节奏|滚去|废物|帮我舔|个屁|跪下|下跪|磕头",
        norm,
    ):
        return ""
    for i, (_, _, old) in enumerate(reversed(recent)):
        prior = _words(old)
        # A terse direct answer ("来得及吗" -> "来得及") isn't an echo.
        if i == 0 and len(norm) <= 4 and prior == norm + "吗":
            continue
        match = SequenceMatcher(None, norm, prior)
        if match.ratio() >= 0.75 or match.find_longest_match().size >= 6:
            return ""
    return text
