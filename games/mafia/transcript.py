"""Named, seat-local evidence shared by decisions and the postgame discussion."""
from collections import Counter

from aiarena.models import model_names
from games.mafia import knowledge


class Transcript:
    def __init__(self, names, humans=()):
        self.humans = humans
        self.names = names
        self.render = model_names.seat_text(names)

    def person(self, seat):
        return {"席位": seat, "昵称": self.names.get(seat, seat)} if seat else None

    def people(self, seats):
        return [self.person(s) for s in seats]

    def speech(self, row):
        entry = {"发言人": self.person(row["seat"]), "原话": row.get("text", "")}
        if reply := row.get("reply_to"):
            entry["回应对象"] = self.person(reply)
        if row.get("to"):
            entry["对话对象"] = self.person(row["to"])
        if row.get("mentions"):
            entry["提及"] = self.people(row["mentions"])
        if row.get("refs"):
            entry["原文称呼对应席位"] = row["refs"]
        if row.get("target"):
            entry["公开怀疑"] = self.person(row["target"])
        return entry

    def notebook(self, notes):
        """Keep authored notes separate from events, including cleared fields in history."""
        fields = {"beliefs": "身份猜测", "relations": "关系判断", "plan": "计划",
                  "self": "自述备忘", "emotion": "感受", "pending": "想说但尚未说",
                  "watch": "关注玩家", "focus": "关注记录编号", "intent": "意图",
                  "voice": "表达风格", "remember": "备忘", "persona": "当局自我描述"}
        result = {}
        for key, value in notes.items():
            if key in ("seen", "revision"):
                continue
            if key in ("beliefs", "relations") and isinstance(value, dict):
                value = [{"关于": self.person(s), "判断": note} for s, note in value.items()]
            elif key == "watch":
                value = self.person(value)
            result[fields.get(key, key)] = value
        return result

    def records(self, rows, *, focus=(), postgame=False):
        """Input must be the viewer's allow-listed rows. Never expose gaps in global turns."""
        events, ballots = [], []
        rounds = Counter()
        previous_vote = None
        for i, row in enumerate(rows, 1):
            kind, day = row["type"], row["day"]
            author, target = row.get("seat"), row.get("target")
            label = {"speech": "发言", "whisper": "密议", "farewell": "遗言"}.get(kind, kind)
            event = {"记录编号": i, "日": day, "事件类型": label, "来源": knowledge.source(kind)}
            if row.get("phase"):
                event["阶段"] = row["phase"]
            if postgame and "turn" in row:
                event["回合"] = row["turn"]
            if i in focus:
                event["我曾留意"] = True
            if kind in ("speech", "whisper", "farewell"):
                event.update(self.speech(row))
                if author not in self.humans and (shown := self.render(event["原话"])) != event["原话"]:
                    event["席位换成昵称后"] = shown
            else:
                text, note = knowledge.evidence(row)
                event["记录内容"] = text
                if (shown := self.render(text)) != text:
                    event["席位换成昵称后"] = shown
                event.update(note)
            if kind in ("vote", "election_vote"):
                group = day, kind, row.get("turn")
                if group != previous_vote:
                    previous_vote = group
                    rounds[day, kind] += 1
                    ballots.append({"日": day, "类型": "放逐" if kind == "vote" else "选警长",
                                    "轮次": rounds[day, kind], "选票": []})
                vote = {"投票人": self.person(author), "投给": self.person(target),
                        "弃票": not target, "票数": row.get("weight", 1) if target else 0}
                event.update(vote, 投票轮次=rounds[day, kind])
                ballots[-1]["选票"].append(vote)
            elif kind == "death":
                event["出局者"] = self.people(target.split(",")) if target else []
                if "exile_votes" in row:
                    event["放逐得票"] = row["exile_votes"]
            elif kind == "hunter":
                event.update(开枪人=self.person(author), 带走=self.person(target))
            elif kind == "badge":
                event.update(原警长=self.person(author), 接徽人=self.person(target))
            elif kind == "sheriff":
                event["当选警长"] = self.person(target)
            elif kind == "wolf_chat":
                if author:
                    event["投刀人"] = self.person(author)
                event["投刀对象" if author else "狼队最终刀口"] = self.person(target)
                event["空刀"] = not target
            elif kind == "seer":
                event.update(查验人=self.person(author), 查验对象=self.person(target))
                if row.get("inspection"):
                    event["查验结果"] = row["inspection"]
            elif kind == "witch_sight":
                event["刀口"] = self.person(target)
            elif kind == "witch":
                event.update(女巫=self.person(author), 用药对象=self.person(target))
                if row.get("potion"):
                    event["用药"] = row["potion"]
            elif kind not in ("speech", "whisper", "farewell") and author:
                event["行动人"] = self.person(author)
            for field, key in (("candidates", "上警玩家"), ("runoff", "平票玩家")):
                if field in row:
                    event[key] = self.people(row[field])
            if row.get("dawn"):
                event["黎明公告"] = row["dawn"]
            if row.get("direction"):
                event["发言方向"] = row["direction"]
            if row.get("look_at"):
                event["看向"] = self.person(row["look_at"])
            for key in ("round", "defense", "campaign", "gesture", "expression", "intensity",
                        "beats", "reactions", "interrupt", "resume"):
                if key in row and row[key] is not False:
                    event[key] = row[key]
            events.append(event)
        return events, ballots
