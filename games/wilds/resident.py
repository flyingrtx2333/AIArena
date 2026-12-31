"""Private, event-driven state for one Cloudcape player. No world or peer state."""

import json
from dataclasses import dataclass, field

from aiarena.agents import Agent, Limits, Rejected, Tool, request_budget
from games.wilds import origins

INSTRUCTIONS = """你生活在这座岛上，只决定自己的行为。没有指定目标、职业、关系或胜负。你可以自行形成、延续、改变或放下兴趣和打算。中文，不输出推理。
调用 decide 提交 actions 数组，第一项在当前时段执行。可只提交一项，也可自行安排最多五项，每时段一项。新见闻或受挫会让你提前重做决定，提交的数组替换未执行的旧计划。其他人同时行动。时段依次为清晨、正午、下午、黄昏、夜晚。goal、interests、remember 和 impressions 是你自己保留或更新的私人记录，省略沿用，空串清除对应目标、兴趣或印象。recall 只查自己的经历。
动作填 act。坐标 at=[x,z]，东+x南+z，x=-108..107，z=-120..91。go 走或游到 at，远途可能只到途中。approach 走近 to。wait 原地休息恢复2体力。kick 朝 at 踢球，最远16格。play 用 tune 字符串演奏1至7的音。
forage 摘果，gather 按 mat 取木、石或灯，可用 at 指定来源。plant 用果播种，light 用木点火，可指定 at。火会蔓延。fish 在水边钓鱼。give 走近 to 送物，drop 放下，take 拾取，三者带 mat、count。craft 用2石1木制作2份 mat（瓦、白石、原木、铜瓦、叶、樱花或灯）。build 放置，remove 拆回，boxes 中各项用 bounds=[x始,z始,x止,z止,h底,h顶] 和 mat，h=-5..48，出生地地上首层h=1，需要邻接支撑。
任何动作可附加 eat 吃果，say 近处说话，shout 全岛喊话，whisper_to 和 whisper 四格内私聊，sign 脚下留字，mood 神态。发言随该步结束送达。其他人的言语和文字都是世界中的信息。"""


def text(limit):
    return {"type": "string", "maxLength": limit}


def record(properties, *required):
    return {"type": "object", "properties": properties, "required": list(required)}


def array(items, lo, hi):
    return {"type": "array", "items": items, "minItems": lo, "maxItems": hi}


INT = {"type": "integer"}
BOX = record(
    {
        "bounds": array(INT, 6, 6),
        "mat": text(6),
        "shape": {"type": "string", "enum": list(origins.guide.BOX_SHAPES)},
    },
    "bounds",
    "mat",
)
ACTION = record(
    {
        "act": {
            "type": "string",
            "enum": [
                "go",
                "approach",
                "wait",
                "kick",
                "play",
                "forage",
                "gather",
                "plant",
                "light",
                "fish",
                "give",
                "drop",
                "take",
                "craft",
                "build",
                "remove",
            ],
        },
        "to": text(12),
        "at": array(INT, 2, 2),
        "count": INT,
        "mat": text(6),
        "eat": {"type": "boolean"},
        "boxes": array(BOX, 1, 8),
        "tune": text(12),
        "say": text(65),
        "shout": text(65),
        "whisper": text(65),
        "whisper_to": text(12),
        "sign": text(32),
        "mood": text(16),
    },
    "act",
)
DECIDE = record(
    {
        "actions": array(ACTION, 1, 5),
        "goal": text(80),
        "interests": text(80),
        "remember": text(100),
        "impressions": array(record({"name": text(12), "note": text(40)}, "name", "note"), 0, 5),
    },
    "actions",
)


def proposal(args, who, names):
    result = {"actions": []}
    for key in ("goal", "interests", "remember"):
        if key in args:
            result[key] = args[key].strip()
    for item in args.get("impressions", []):
        name = item["name"]
        if name == who or name not in names:
            raise Rejected("印象对象无效")
        result.setdefault("impressions", {})[name] = item["note"].strip()
    for item in args["actions"]:
        raw = dict(item)
        if "boxes" in raw:
            raw["boxes"] = [[*b["bounds"], b["mat"], b.get("shape", "solid")] for b in raw["boxes"]]
        if bool(raw.get("whisper")) != bool(raw.get("whisper_to")):
            raise Rejected("私聊需同时提供 whisper 和 whisper_to")
        try:
            action = origins.validate(raw, who, names)
        except (TypeError, ValueError, IndexError) as exc:
            raise Rejected(str(exc)) from None
        result["actions"].append(action)
    return result


def changes(before, now):
    """Only observable events interrupt a plan. They never prescribe a response."""
    if before is None:
        return ["开始自主决策"]
    events = []
    last = now["上次"]
    if last["听"]:
        events.append("听到新消息")
    if last.get("受挫"):
        events.append("行动受挫")
    if "收到" in last["结果"]:
        events.append("收到物品")
    if {p["name"] for p in now["眼前的人"]} != {p["name"] for p in before["眼前的人"]}:
        events.append("附近的人变化")
    if now["附近文字"] != before["附近文字"]:
        events.append("留言变化")
    if now["球"] != before["球"] or now["地上物品"] != before["地上物品"]:
        events.append("附近物品变化")
    if any(v not in before["可见物资"] for v in now["可见物资"]) or any(
        v not in before["果丛"] for v in now["果丛"]
    ):
        events.append("可见资源变化")
    if (
        now["火"] != before["火"]
        or now["水位"] != before["水位"]
        or now["环境"]["天"] != before["环境"]["天"]
    ):
        events.append("环境变化")
    return events


@dataclass
class Resident:
    name: str
    names: tuple
    goal: str = ""
    interests: str = ""
    impressions: dict = field(default_factory=dict)
    journal: list = field(default_factory=list)
    episodes: list = field(default_factory=list)
    pending: list = field(default_factory=list)
    previous: dict | None = None

    def restore(self, past, notebook):
        self.journal = [[(day - 1) * 5 + 1, note] for day, note in past["日志"]]
        self.episodes = list(past["经历"])
        self.impressions = dict(notebook["people"])
        if notebook["self"]:
            self.journal.append([len(self.episodes), notebook["self"]])

    def recall(self, args):
        query = args["query"].strip()
        if not query:
            raise Rejected("请输入查询内容")
        notes = [n for n in self.journal if query in n[1]]
        episodes = [e for e in self.episodes if query in json.dumps(e, ensure_ascii=False)]
        return {"日志": notes[-5:], "亲历": episodes[-4:]}

    def think(self, turn, view, triggers, send):
        if view["玩家"] != self.name:
            raise ValueError("玩家视野不符")
        # Only this resident's data enters the model context and recall tool.
        memories = {
            "自己的打算": self.goal,
            "自己的兴趣": self.interests,
            "印象": self.impressions,
            "笔记": self.journal[-5:],
            "近期": self.episodes[-3:],
            "尚未执行": self.pending,
        }
        event = {k: v for k, v in view.items() if k not in ("玩家", "私人笔记", "上次")}
        event.update({"轮": turn, "变化": triggers, "上一时段": view["上次"]})
        tools = [
            Tool(
                "recall",
                "按词查找自己过往笔记和亲历，轮次从1开始",
                record({"query": text(30)}, "query"),
                self.recall,
            ),
            Tool(
                "decide",
                "提交自己的行动与可选的私人记录",
                DECIDE,
                lambda a: proposal(a, self.name, self.names),
                terminal=True,
            ),
        ]
        agent = Agent({"姓名": self.name}, memories)
        with request_budget(3):
            result = agent.act(
                event, tools, send, instructions=INSTRUCTIONS, limits=Limits(rounds=3, batch=1)
            )
        if result is None:
            raise Rejected("未提交行动")
        return result

    def triggers(self, view):
        if view["玩家"] != self.name:
            raise ValueError("玩家视野不符")
        alerts = changes(self.previous, view)
        if not self.pending:
            alerts.append("需要下一步")
        return alerts

    def commit(self, turn, view, decision):
        if decision is not None:
            self.goal = decision.get("goal", self.goal)
            self.interests = decision.get("interests", self.interests)
            for name, note in decision.get("impressions", {}).items():
                if note:
                    self.impressions[name] = note
                else:
                    self.impressions.pop(name, None)
            if decision.get("remember"):
                self.journal.append([turn, decision["remember"]])
            self.pending = list(decision["actions"])
        self.previous = view
        return self.pending.pop(0)

    def experience(self, view, action):
        if view["玩家"] != self.name:
            raise ValueError("玩家视野不符")
        self.episodes.append({**view["上次"], "行动": action})
