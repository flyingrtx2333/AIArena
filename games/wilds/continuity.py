"""Private, first-person continuity for the live world. No spectator state enters recall."""

import json
import math
from collections import Counter
from dataclasses import dataclass, field

from games.wilds import freedom, senses

PHASE = "wilds-continuity-4216-v1"
LANGUAGE = """中文JSON。行动是空数组或含一条指令的数组。可选的记是此刻留下的一行字；挂念可留一句话，改写替换，空串清除；回想可填词或旧页号；细看填true可重读眼前刻字。
身体为气力和湿度，饱足上限100，热感为附近传来的热量。手脚为刚才做成的数量和是否受阻。位置相对脚下，x向东，z向南，h向上。直射光为强度和东、上、南分量。四周为x z h和质地，枝果为x z和数量。空列表表示此处未察觉。听到的话、刻字和自己的旧字都带各自的来处。
""" + senses.LANGUAGE[senses.LANGUAGE.index("行动用空格") :]


# These are sensor channels, not a list of desirable circumstances. A sentence
# in an inscription stays distinct from a spoken sentence or a visible object.
def cues(sample):
    keys = set()
    for name, *_ in sample.get("人", []):
        keys.add(("人", name))
    for channel in ("声音", "耳语", "刻字"):
        for row in sample.get(channel, []):
            if channel != "刻字":
                keys.add(("说话者", row[0]))
            text = row[-1]
            keys.update(("词", text[i : i + 2]) for i in range(len(text) - 1))
    for channel in ("四周", "形状"):
        keys.update((channel, row[-1]) for row in sample.get(channel, []))
    for channel in ("散物", "材质", "可见动作"):
        keys.update((channel, row[0]) for row in sample.get(channel, []))
    keys.update(("有", key) for key, value in sample.items() if isinstance(value, list) and value)
    return keys


def recalled(page, t, budget):
    """Retain provenance even when the detail no longer fits in working memory."""
    before, after = page["先前"], page["后来"]
    result = {"页": page["页"], "相隔": t - page["页"]}
    fields = [
        ("当时的字", page.get("字")),
        ("当时听见", before.get("声音")),
        ("当时耳语", before.get("耳语")),
        ("当时读到", before.get("刻字")),
        ("当时尝试", page["动作"]),
        ("实际位移", page["位移"]),
        ("之后手脚", after.get("手脚")),
    ]
    for k in ("随身", "身体", "饱足", "热感", "人", "散物", "火", "形状", "枝果", "四周"):
        if before.get(k) != after.get(k):
            fields.append((k + "前后", [before.get(k), after.get(k)]))
    for key, value in fields:
        if value and len(freedom.compact({**result, key: value})) <= budget:
            result[key] = value
    return result


def rejected_turns(players):
    """Only publish the turn and seat, never the resident's attempted wording."""
    return sorted([t, i] for i, p in enumerate(players) for t in p.rejected)


@dataclass
class Resident(senses.Witness):
    reread: bool = False
    carried_since: int = 0
    keys: list = field(default_factory=list)
    frequency: Counter = field(default_factory=Counter)
    previously_visible: dict = field(default_factory=dict)
    passage: dict = field(default_factory=dict)
    missed: bool = False
    rejected: list = field(default_factory=list)

    def attention(self, t, v):
        now = dict(v["senses"])
        # Match only by perceptible content and relative displacement.
        # No author, world ID or hidden creation timestamp.
        dx, dz, _ = self.episodes[-1]["位移"] if self.episodes else (0, 0, 0)
        letters, familiar = [], []
        for x, z, text in now.get("刻字", []):
            seen = self.previously_visible.get((x + dx, z + dz, text))
            if seen is None or self.reread:
                letters.append([x, z, text])
            if seen is not None:
                familiar.append([x, z, t - seen])
        now["刻字"] = letters
        if familiar:
            now["未变字迹及相隔"] = familiar
        return now

    def recall(self, t, now):
        if not self.episodes:
            return None
        if self.query:
            for page in reversed(self.episodes):
                if (
                    str(page["页"]) == self.query
                    if self.query.isdecimal()
                    else self.query in freedom.compact(page)
                ):
                    return recalled(page, t, 500)
            return {}
        # Only a newly encountered cue can evoke an involuntary association.
        # Rehearsing one's own words does not make them new sensory evidence.
        fresh = cues(now) - self.keys[-1]
        if not fresh:
            return None
        scores = {key: math.log((1 + t) / (1 + self.frequency[key])) for key in fresh}
        best, score = None, 0
        for page, keys in zip(self.episodes, self.keys, strict=True):
            shared = keys & fresh
            if not shared:
                continue
            weight = math.fsum(scores[key] for key in shared) / math.sqrt(len(keys) * (t - page["页"]))
            if weight > score:
                best, score = page, weight
        if best:
            fragment = recalled(best, t, max(90, int(340 / math.log2(2 + t - best["页"]))))
            # An association must include the actual remembered cue, not
            # just a coincidental action from the same time.
            fragment["当时感到"] = [list(k) for k in sorted(fresh & self.keys[best["页"] - 1])][:4]
            return fragment
        return None

    def messages(self, t, v):
        if v["玩家"] != self.name or len(self.episodes) != t - 1:
            raise ValueError("个人时间不符")
        now = self.attention(t, v)
        own = {"姓名": self.name, "页": t}
        if self.keepsake:
            own["自己留下的挂念"] = [self.carried_since, self.keepsake]
        memory = self.recall(t, now)
        if memory is not None:
            own["回想" if self.query else "想起"] = memory
        if self.episodes:
            last = self.episodes[-1]
            own["刚才尝试"] = last["动作"]
            own["位移"] = last["位移"]
            if self.missed:
                own["未做出"] = True
            if self.passage:
                own["尚余路程"] = self.passage
        own["现在"] = now
        return [{"role": "system", "content": LANGUAGE}, {"role": "user", "content": freedom.compact(own)}]

    def parse(self, text, v):
        data = json.loads(text)
        if not isinstance(data, dict):
            raise TypeError("格式无效")
        plan = super().parse(text, v)
        plan.pop("珍藏", None)
        if isinstance(data.get("挂念"), str):
            plan["珍藏"] = data["挂念"].strip()[:96]
        if data.get("细看") is True:
            plan["细看"] = True
        for key, limit in (("记", 120), ("回想", 32)):
            if key in plan:
                plan[key] = plan[key][:limit]
        return plan

    def decide(self, t, plan):
        if plan.get("珍藏", self.keepsake) != self.keepsake:
            self.carried_since = t
        self.missed = bool(plan.get("未执行"))
        if self.missed:
            self.rejected.append(t)
        # attention() still needs the previous request during move().
        self.next_read = plan.get("细看", False)
        super().decide(t, plan)

    def move(self, v):
        t = len(self.episodes) + 1
        self.prior = self.attention(t, v)
        self.pose = v["pose"]
        dx, dz, _ = self.episodes[-1]["位移"] if self.episodes else (0, 0, 0)
        self.previously_visible = {
            (x, z, text): self.previously_visible.get((x + dx, z + dz, text), t)
            for x, z, text in v["senses"].get("刻字", [])
        }
        self.reread = self.next_read
        return self.motion

    def observe(self, t, v, d):
        super().observe(t, v, d)
        page = self.episodes[-1]
        # Do not smuggle unexamined inscriptions into recall via the after-image.
        page["后来"] = self.attention(t + 1, v)
        self.passage = {}
        if d["act"] == "stride":
            left = [a - b for a, b in zip(d["at"], page["位移"][:2], strict=True)]
            if any(left):
                self.passage = {"x": left[0], "z": left[1]}
        keys = cues(self.prior)
        self.keys.append(keys)
        self.frequency.update(keys)
