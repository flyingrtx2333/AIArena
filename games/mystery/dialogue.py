"""Short spoken beats for the local cast. Only a single seat's view may enter here."""

from typing import NamedTuple


class Part(NamedTuple):
    voice: str
    opening: str
    follow_up: str
    detail: str
    triggers: str
    pressed: str
    guarded: str


# The follow-up is available to other speakers only after the opening was heard.
# Triggers refer to this person's own side story, never the identity of the killer.
PARTS = {
    "祝青": Part("习惯拿笔比划，时间记得很准", "我这笔画到暗礁，灯就灭了。那会儿钟才敲了六下。",
               "灯灭了你还数得清钟声？", "就差一声。最后那下，我已经看不见笔尖了。",
               "旧图 蓝图 旧海图 伞骨 收伞 航线", "别掰那把伞。旧图在伞骨里，航线是我重画的。",
               "伞里夹过多少张草图，我自己都数不清。你看清是哪张了？"),
    "林鹭": Part("对时刻很敏感，提到旧案就改口", "灯是黑了，我耳机里可一直有声。电台没断。",
               "你说有声，是有人在求救？", "我只说电台通着。谁在喊，我没听清。",
               "半小时 收报 改时间 求救电文", "晚了半小时的是我填的数。电文早到了，我怕挨处分。",
               "差半小时？先把你海图上记的那一笔给我看。"),
    "陈屿": Part("凭耳朵认事，没把握就留半句", "最后那声，轻得很。倒像是谁一头撞上了钟绳。",
               "你看见谁撞的了？", "我说像。光听那一响，我哪认得出人。",
               "船东 封口 钱到账 收条", "钱我收了。收条还缝在大衣里，你要看？",
               "你把那封电文念全了。船东说没说为什么给钱？"),
    "温岚": Part("说东西讲究质地，谈到哥哥会护短", "楼梯上刮了一下，铁蹭着石头那种声儿。",
               "那一响，能听出来是工牌吗？", "听得出是金属。你让我听出花纹来？",
               "哥哥 抚恤 生还者 冒领", "我哥只是失踪了。可那笔抚恤金，我已经领了。",
               "你别一口一个死。连我都没见着我哥的尸首。"),
    "方渡": Part("修东西的手艺人，喜欢让人自己动手看", "你们瞧这截灯芯。还剩这么长，有人把灯拧灭了。",
               "灯油要是空了呢？", "油烧干了会焦。你看，这芯子好好的。",
               "两桶 空桶 卖油 灯油账 库房 偷油", "桶是我的。油让我卖了，我才怕他们来查账。",
               "你瞧见的是空桶。谁把油倒出去的，你也瞧见了？"),
    "余汐": Part("话少，认水迹和方向，遇到旧债就嘴硬", "从塔到岸，就一溜湿脚印。往回的我没见着。",
               "你看清脚印往哪儿走了？", "朝岸边。谁穿的那双鞋，我可没见着。",
               "救生艇 空座 孩子 船票", "有位子。可那一船，给了钱我才让上。",
               "你站在岸上，知道那条船还能吃多少水？"),
    "许宁": Part("留意药物细节，纠正别人的用词", "他每晚睡前都得吃药。今晚杯子空了，就搁在邮袋边。",
               "杯子空了，你就知道他吃过药？", "我没看着他咽下去。只敢说杯子空了。",
               "药箱 投诉 误诊 钥匙放", "我翻过药箱。找一封投诉我的信，列车长替我收着的。",
               "找药箱钥匙怎么了？车上谁病了不来找我。"),
    "季霜": Part("熟悉车厢的每一声响，说话干脆", "你松手试试。咔哒，邮车门自己就锁上了。",
               "那进门呢，也能这么进？", "进去得刷证。出来才不用，别弄反了。",
               "姑娘 六号 妹妹 照片 逃票", "我妹妹。她没票，我借了证，还替她开过侧门。",
               "六号铺的事冲我来，别去吓那姑娘。"),
    "曹野": Part("只认机器怎么转，直性子", "别拿纸带给车钟作证。这俩，底下是一套齿轮。",
               "车钟拨快了，纸带也会快？", "一块儿走的。你得找个车外头的时间来对。",
               "蓝邮袋 检修 代签 次事故 出事的", "蓝袋里那张检修单是我代签的。原件要是寄出去，我就完了。",
               "邮袋过我手，翻两下就跟上次事故扯上了？"),
    "苏婉": Part("说话像看取景框，留意明暗", "隧道里哪来的月光？走廊白了那么一下，是闪光灯。",
               "那么暗，底片能拍清人脸？", "亮的是胸口。脸得等洗出来再说。",
               "售票 价目 倒卖 勒索", "倒票的人我拍到了。价钱嘛，是我开给他们赎底片的。",
               "照片我拍的。谁说那张表标的是照片的价钱？"),
    "沈砚": Part("按清点顺序回忆，不轻易替人担保", "我数完最后一袋信，顺眼瞄了下药盒。封口还在。",
               "你敢说那盒药没被动过？", "我点完邮袋那一刻没拆。后来我可不敢保。",
               "退回 拆信 熏信 信封 母亲", "我妈的退信我都拆。偏偏有一封，叫列车长扣下了。",
               "退信的事我只跟收件人说。你站在那儿看了多久？"),
    "贺川": Part("总从吃喝说起，怕人翻旧账", "开水是我送的。你瞧那杯底，糖还一粒粒的。",
               "水是你送的，药呢？", "我经手的只有水。药可不归餐车管。",
               "糖浆 账本 假账 过期 塞给我钱", "那批糖浆过了期。我塞在行李架上，账可经不起查。",
               "你先说，账本到底寄出去没有？"),
    "齐雁": Part("说起路线很利落，谈到失联的人会停顿", "山口换风了。新线往哪儿走，只有译电员清楚。",
               "旧路线还能用吗？", "风都转了。拿不到新路线，我不敢领人走。",
               "丈夫 偏离 航线 求救坐标", "坐标是他的。我偏过一次航，就想找找我丈夫。",
               "坐标是重合了。换作你，你能照原路往前飞？"),
    "唐川": Part("喜欢拆开两件常被混淆的事", "停的是机房的电。发报机？后头还挂着电池呢。",
               "停电那分钟也发得出电报？", "发得出。电池接着，机器就能用。",
               "地下室 私人电台 私设 谁在听", "地下室那台是我的。我把电接过去，就那一分钟。",
               "线是我接的。听见谁的声音了，你倒是说啊。"),
    "顾弦": Part("先说身体上看得见的东西，护着家人", "我掰开他的手，掌心全是灰。你们翻炉子了没？",
               "手上有灰，你就知道他藏了东西？", "我只瞧见灰。藏了什么，你得去炉边翻。",
               "纱布 弟弟 硬纸片 通行证", "给我弟的。两张通行证都缝在纱布底下了。",
               "我缝的东西，你怎么知道是硬纸片？"),
    "孟冬": Part("谈天气有把握，涉及责任会找补", "那封电报发出去的时候，雪早把脚印填平了。",
               "路上没人经过？", "我可没说没人。雪这么大，走过也留不住印子。",
               "风小 风速 天气报告 飞行员", "风是我往小里报的。再等下去，冻伤的人哪还等得到飞机。",
               "你要我报实数，让那架飞机掉头就走？"),
    "何铎": Part("把路线挂在心上，话短，先劝人别冒险", "那张令上连风向都没有。先别走，等口令。",
               "两张令你凭什么挑这张？", "真路线得拿口令解。光看纸上那几个字可不行。",
               "近路 路标 塌 雪崩", "近路三天前就塌了。路标我没改，没敢告诉队长。",
               "你只问我改没改路标。你敢走那条路吗？"),
    "柳荻": Part("说事习惯分清原件和副本", "翻翻袖口。值守章缝在上头，离站才给剪。",
               "别人的章能随手拿来盖吗？", "得先拆线。袖口缝着呢，不是桌上随手一拿。",
               "值守记录 副本 几份 烧过", "烧了一份。我还留着一份，想换张离站的条子。",
               "你看见我烧的，是封皮还是里面的纸？"),
}


def _ask(st, seat, mode, target):
    p = st["players"][target]
    name = p["name"]
    part = PARTS[name]
    mine, log = st["mine"], st["log"]
    site = next(reversed(mine["hand"]))
    card = mine["copy"] if mode == "forge" else mine["hand"][site] if mode == "show" else ""
    asked = [r["text"] for r in log if r.get("suspect") == target]
    if card and site in st["evidence"] and card != st["evidence"][site] and not any("你去过" in q for q in asked):
        return f"{name}，怎么有两份？你去过{site}吗？"
    if mine["lead"].startswith(name) and mine["lead"] not in asked:
        return mine["lead"]
    # A character's scripted observation isn't common knowledge until spoken.
    if any(r.get("seat") == target and r["text"] == part.opening for r in log) and not any(
            part.follow_up in q for q in asked):
        if p["mark"] not in card or asked:
            return f"{name}，{part.follow_up}"
    other = next(s for s, v in st["players"].items() if s != target and v["mark"] == p["mark"])
    peer = "我" if other == seat else st["players"][other]["name"]
    candidates = [
        f"{name}，{site}这儿是{p['mark']}，你身上也是。怎么说？"
        if p["mark"] in card and not any("你身上也是" in q for q in asked) else "",
        f"{name}，你和{peer}都是{p['mark']}。光凭这个怎么分？" if not any("怎么分" in q for q in asked) else "",
        f"{name}，这回你查了哪儿？",
        f"{name}，你那份东西，肯拿出来对一下吗？",
        f"{name}，刚才你说的，有谁在场能作证？",
        f"{name}，你是{p['group']}的吧？",
        f"{name}，有人动过你的{p['mark']}吗？",
    ]
    return next(q for q in candidates if q and q not in asked)


def _reply(st, seat, part, human):
    question = st["log"][0]
    q = question["text"]
    me, mine = st["players"][seat], st["mine"]
    said = {r["text"] for r in st["log"] if r.get("seat") == seat}
    if part.follow_up in q:
        return part.detail
    if any(word in q for word in part.triggers.split()):
        # An uncorroborated allegation can be deflected. The second time, give ground.
        exposed = any(me["mark"] in card for card in st["evidence"].values())
        if human or (not exposed and part.guarded not in said and part.pressed not in said):
            return part.guarded
        if part.pressed not in said:
            return part.pressed
        return "这事我认过了。你还想问哪一段？"
    site = next(reversed(mine["hand"]))
    if "去过" in q or "去没去" in q:
        visited = next((k for k in mine["hand"] if k in q), None)
        return f"去过。{visited}我也查了。" if visited else f"我查的是{site}，别处我说不准。"
    if "查了哪" in q:
        return f"头一趟查的{next(iter(mine['hand']))}，后来才去的{site}。"
    if "拿出来" in q or "证物" in q:
        if any(r.get("seat") == seat and r.get("site") == site for r in st["log"]):
            return f"那份{site}的就是我交的。你拿去对。"
        return "先别催。要补交，我等申辩的时候交。"
    if "有人动过" in q:
        return "我没瞧见谁碰过。"
    if "怎么分" in q:
        peer = next(p for s, p in st["players"].items() if s != seat and p["mark"] == me["mark"])
        return f"我在{me['group']}，{peer['name']}在{peer['group']}。查这个就能分。"
    if me["group"] in q:
        return f"我在{me['group']}。名册上写着呢。"
    if me["mark"] in q or any(w in q for w in ("工牌", "胸针", "印章", "值守章")):
        twin = next(s for s, p in st["players"].items() if s != seat and p["mark"] == me["mark"])
        peer = "你自己" if twin == question["seat"] else st["players"][twin]["name"]
        return f"我的是{me['mark']}。{peer}不也一样吗？"
    if "作证" in q or "在哪" in q or "哪里" in q:
        return "我没法把人拉来给我作证。" if part.opening in said else part.opening
    if any(w in q for w in ("真凶", "凶手", "你杀", "你害", "内鬼")):
        return "凭什么就认定是我？"
    return next((s for s in ("这事我说不准。你问得再具体点？", "我没把握，不想瞎猜。")
                 if s not in said), "我答不上来。")


def line(st, seat, choice, *, human=False):
    """Render a move from a seat projection. Drafts don't volunteer the player's secret."""
    me = st["players"][seat]
    part = PARTS[me["name"]]
    if st["phase"] == "speak":
        site = next(iter(st["mine"]["hand"]))
        return st["mine"]["memory"] if site in st["evidence"] else part.opening
    if st["phase"] == "challenge":
        mode, target = choice.split(":")
        return _ask(st, seat, mode, target)
    if st["phase"] == "reply":
        return _reply(st, seat, part, human)
    if choice != "keep":
        return f"我还留着{choice}这份。你们自己看。"
    group_peers = [p for s, p in st["players"].items() if s != seat and p["group"] == me["group"]]
    same_mark = next(p for s, p in st["players"].items() if s != seat and p["mark"] == me["mark"])
    if any(me["mark"] in v for v in st["evidence"].values()):
        if any(r.get("seat") == seat and "不也一样" in r["text"] for r in st["log"]):
            return f"先把{me['group']}那条线查实了。你们手上有几份能对上的？"
        return f"光凭{me['mark']}就投我？{same_mark['name']}也有。查清楚是哪一边的人了吗？"
    return f"{me['group']}可有三个人。{group_peers[0]['name']}和{group_peers[1]['name']}，你们都问过了？"


def direction(st, seat):
    """Give the model a playable cue and a voice example, never a dealer's fact."""
    part = PARTS[st["players"][seat]["name"]]
    cue = {
        "speak": "说你亲眼见到或听到的一件事。出示的证物大家能看见，不用照念。",
        "challenge": "只追问一个细节。先看对方刚说过什么，别重复别人问过的问题。",
        "reply": "只接点名你的那一句。可以辩解、反驳或避重就轻，不要转头盘问第三个人。",
        "defend": "挑一处对你最不利的证词解释，别把整场案子重讲一遍。",
    }[st["phase"]]
    data = dict(口气=part.voice, 这一句=cue, 语感示例勿照抄=part.opening)
    if st["phase"] == "reply" and any(w in st["log"][0]["text"] for w in part.triggers.split()):
        data["语感示例勿照抄"] = part.guarded
    if st["phase"] == "reply":
        question = st["log"][0]
        data["刚才谁问了什么"] = [st["players"][question["seat"]]["name"], question["text"]]
    return data
