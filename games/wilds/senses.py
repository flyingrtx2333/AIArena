"""First-person experiment. Only actual local samples enter the language context."""

import json
from dataclasses import dataclass, field

from games.wilds import freedom, origins

PHASE = "wilds-senses-4216-v1"
FOLDER = origins.ROOT / ".worktrees" / "wilds-senses"

# No examples, assigned identities beyond a name, research prompts or commentary.
# The input contains data and a motor vocabulary. Model and spectator metadata
# belong to the recording and are never inserted into messages or notes.
LANGUAGE = """中文JSON。记是一行自己的字，可空。珍藏可留一行长存的字，重写覆盖，空串擦去。回想可填一个词或以前的一页编号。行动是空数组或含一句话的数组。
身体依次是气力和湿度。以脚下为原点，x向东，z向南，h向上。直射光是强度及东、上、南三个分量。四周依次是x z h和质地。枝果依次是x z和数量。
行动用空格分隔。物填物名，人填姓名，位置填相对整数。走 x z、靠近 人、停、说 内容、喊 内容、私语 人 内容、写 内容、奏 数字串(1到7)、踢 x z、抛 物 x z 上抛速度(0至9)、摘、种、点火、钓、吃、取 木或石或灯、造 物、给 人 物 数量、放 物 数量、拾 物 数量、搭 物 x z h、拆 物 x z h。末尾可附加 |说 内容 或 |写 内容 或 |吃。"""


def body(action, pose, name, names):
    """Translate an egocentric input only after its owner commits it."""
    x, z, h = pose
    d = dict(action)
    if d["act"] in ("go", "reach"):
        d["act"] = "stride"
    elif "at" in d:
        dx, dz = d["at"]
        d["at"] = [x + dx, z + dz]
    if "boxes" in d:
        d["boxes"] = [[x + a, z + b, x + u, z + v, h + y, h + w, m] for a, b, u, v, y, w, m in d["boxes"]]
    if not freedom.valid_action(d, name, names):
        raise ValueError("触及不到")
    return d


@dataclass
class Witness:
    name: str
    names: tuple
    episodes: list = field(default_factory=list)
    notes: list = field(default_factory=list)
    keepsake: str = ""
    query: str = ""
    motion: dict = field(default_factory=dict)
    prior: dict = field(default_factory=dict)
    phrase: str = ""
    pose: tuple = ()
    wake: int = 1

    def messages(self, t, v):
        if v["玩家"] != self.name:
            raise ValueError("身份不符")
        own = {"姓名": self.name, "现在": v["senses"]}
        if self.episodes:
            own["刚才"] = self.episodes[-1]["动作"]
            own["脚步"] = self.episodes[-1]["位移"]
            before = self.episodes[-1]["先前"]
            own["先前"] = {k: x for k, x in before.items() if x != v["senses"].get(k)}
        if self.notes:
            own["字迹"] = self.notes[-5:]
        if self.keepsake:
            own["珍藏"] = self.keepsake
        if self.query:
            own["回想"] = [
                e
                for e in self.episodes
                if str(e["页"]) == self.query
                or (not self.query.isdecimal() and self.query in freedom.compact(e))
            ][-2:]
        return [{"role": "system", "content": LANGUAGE}, {"role": "user", "content": freedom.compact(own)}]

    def parse(self, text, v):
        data = json.loads(text)
        if (
            not isinstance(data, dict)
            or not isinstance(data.get("行动"), list)
            or len(data["行动"]) > 1
            or "醒" in data
        ):
            raise ValueError("格式无效")
        result = {k: data[k].strip() for k in ("记", "珍藏", "回想") if isinstance(data.get(k), str)}
        phrase = next(iter(data["行动"]), "")
        if not isinstance(phrase, str):
            raise TypeError("格式无效")
        result["动作"] = phrase
        d = {"act": "idle"}
        if phrase:
            try:
                proposal = freedom.command(phrase, self.name, self.names)
                d = body(proposal, v["pose"], self.name, self.names)
            except (ValueError, TypeError, IndexError, KeyError):
                # No substitute action and no oracle telling the resident why.
                result["未执行"] = True
        result["actions"] = [d]
        return result

    def decide(self, t, plan):
        self.phrase = plan["动作"]
        self.query = plan.get("回想", "")
        self.keepsake = plan.get("珍藏", self.keepsake)
        if plan.get("记"):
            self.notes.append([t, plan["记"]])
        self.motion = plan["actions"][0]

    def move(self, view):
        self.prior = view["senses"]
        self.pose = view["pose"]
        return self.motion

    def observe(self, t, v, d):
        if v["玩家"] != self.name or len(self.episodes) + 1 != t:
            raise ValueError("经历不符")
        page = {
            "页": t,
            "先前": self.prior,
            "动作": self.phrase,
            "位移": [a - b for a, b in zip(v["pose"], self.pose, strict=True)],
            "后来": v["senses"],
        }
        if self.notes and self.notes[-1][0] == t:
            page["字"] = self.notes[-1][1]
        self.episodes.append(page)
