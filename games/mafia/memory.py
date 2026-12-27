"""Per-seat recall, rebuilt from one game snapshot. No shared or model-side state."""

from collections import defaultdict
from dataclasses import dataclass
import re

from games.mafia import identity


# Only a first-person assertion is a commitment. Questions, conditions, quoted
# dialogue and the engine's suspect tag alone are not a promise to vote.
_ROLE = re.compile(r"我(?:才是|就是|是|跳|这张是|就一|一张|是个)?真?(预言家|女巫|猎人|愚者|平民|村民|民)(?:牌|一张)?")
_STANCE = re.compile(
    r"我(?:今天|这轮|这票|先|还|就|只|肯定|一定|一直|绝对){0,2}"
    r"(不信|怀疑|不认|不保|不投|保|认|信|站边|站|投给|投|出)(你|[A-L]|1[0-2]|[1-9]|十[一二]?|[一二三四五六七八九])号?"
    r"(?:是好人|好人|这张牌|一票|了|吧)?"
)
_NUMBERS = ("一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二")
_DOUBT = {"不信", "怀疑", "不认", "不保"}
_PLEDGE = {"投给", "投", "出"}
_VOTE_DIFFERS = 3
_ROLE_CHANGE = 9


def assertions(text):
    """Yield (type, value, original clause), without interpreting free-form reasons."""
    # Strip the entire quotation before splitting. A punctuation mark inside
    # someone else's quoted story must not create a first-person assertion.
    text = re.sub(r'“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"|‘[^’]*’', "…", text)
    for sentence in re.split("[。！!；;]", text):
        if re.search(r'[“”「」『』"‘’？?]|如果|要是|假如|假设|只要|除非|的话|万一|比如|就算|哪怕|假装|复述', sentence):
            continue
        vocative = re.match(r"^\s*([A-L])号?[，,]", sentence)
        for clause in re.split("[，,]", sentence):
            clause = clause.strip()
            role = _ROLE.fullmatch(clause)
            if role:
                yield "role", "民" if role[1] in ("平民", "村民") else role[1], clause
            stance = _STANCE.fullmatch(clause)
            if not stance:
                continue
            action, target = stance.groups()
            if target == "你":
                if not vocative:
                    continue
                target = vocative[1]
                clause = vocative[0].strip() + clause
            elif target.isdigit():
                target = chr(64 + int(target))
            elif target in _NUMBERS:
                target = chr(65 + _NUMBERS.index(target))
            kind = "pledge" if action in _PLEDGE else "doubt" if action in _DOUBT else "support"
            yield kind, target, clause


@dataclass(frozen=True)
class Recall:
    actor: str
    day: int
    before: str
    later: int
    after: str
    related: str
    weight: int
    other: str = ""

    def brief(self):
        later = f"{self.later}日" if self.later != self.day else ""
        return f"{self.actor}{self.day}日{self.before}，{later}{self.after}"

    def question(self, viewer=""):
        """Local seats may ask about a record, never assert why it happened."""
        def address(fact):
            if viewer and "「" not in fact:
                return fact.replace(viewer, "我")
            return fact

        later = f"第{self.later}天" if self.later != self.day else ""
        lead = f"{self.actor}，你第{self.day}天{address(self.before)}，{later}{address(self.after)}"
        if self.weight == _VOTE_DIFFERS:
            suspect, vote = address(self.other), address(self.related)
            choices = (
                lead + "。当时怎么选的？",
                f"我一直想问，{self.actor}，第{self.day}天你点的{suspect}，怎么票挂{vote}身上了？",
                f"{self.actor}，第{self.day}天我还以为你要投{suspect}呢。后来怎么选了{vote}？",
                f"等下，{self.actor}，第{self.day}天你说的{suspect}跟你投的{vote}，你更怀疑谁啊？",
            )
            return choices[(ord(self.actor) + self.day) % len(choices)]
        if self.weight == _ROLE_CHANGE:
            return lead + "。我该信哪回？"
        if self.weight == 5 and self.day != self.later:
            if self.related == viewer:
                return lead + "。我哪儿得罪你了？"
            return lead + "。你到底抓着他什么了？"
        return lead + "，怎么想的？"


class TableMemory:
    """Public events only. Role knowledge is attached separately for its owner."""

    def __init__(self, state):
        self.day = state["day"]
        self.alive = {s for s, p in state["players"].items() if p["alive"]}
        self.rows = [r for r in state["log"] if not r.get("secret") and r["day"] <= self.day]
        self.events = []
        self.positions = {}
        self.roles = {}
        self.votes = defaultdict(list)
        self.talks = []
        self.links = defaultdict(list)
        pledges = {}
        suspicions = {}
        first_accusation = {}
        first_vote = {}
        rounds = defaultdict(dict)
        for row in self.rows:
            kind, day, s, t = row["type"], row["day"], row["seat"], row["target"]
            if kind == "speech":
                self.talks.append(row)
                for act, value, clause in assertions(identity.compact_text(row)):
                    if act == "role":
                        old = self.roles.get(s)
                        if old and old[1] == value:
                            continue
                        if old:
                            self.events.append(Recall(s, old[0], f"说「{old[2]}」", day, f"说「{clause}」", "", _ROLE_CHANGE))
                        self.roles[s] = day, value, clause
                        continue
                    if value == s or value not in state["players"]:
                        continue
                    self.links[s, value].append(row)
                    if act == "pledge" and not row.get("campaign") and not row.get("defense"):
                        pledges[day, s] = value, clause
                    self._position(s, value, day, act == "support", f"说「{clause}」")
                if t and (not self.links[s, t] or self.links[s, t][-1] is not row):
                    self.links[s, t].append(row)
                if t and not row.get("campaign") and not row.get("defense"):
                    suspicions[day, s] = t
                    earlier = first_accusation.setdefault((s, t), day)
                    if earlier < day and t in self.alive:
                        self.events.append(Recall(s, earlier, "点了" + t, day, "又点" + t, t, 5))
                if t and (s, t) in self.positions and self.positions[s, t][1]:
                    # Suspicion is distinct from a vote. Only use an older stance.
                    prev, _, quote = self.positions[s, t]
                    if prev < day:
                        self.events.append(Recall(s, prev, quote, day, f"点了{t}", t, 6))
            elif kind == "vote":
                # Pop on the first ballot, including abstention. A forced runoff
                # with different eligible targets cannot break the original promise.
                pledge = pledges.pop((day, s), None)
                suspect = suspicions.pop((day, s), None)
                if not t:
                    continue
                if pledge and pledge[0] != t:
                    self.events.append(Recall(s, day, f"说「{pledge[1]}」", day, f"却投了{t}", t, 8, pledge[0]))
                elif not pledge and suspect and suspect != t:
                    # No promise was made. This is a question about the reasoning,
                    # not evidence of a lie. Never use an election or PK vote.
                    self.events.append(Recall(s, day, f"点了{suspect}", day, f"首票投了{t}", t, _VOTE_DIFFERS, suspect))
                prior = self.votes[s]
                if prior and prior[-1][0] == day and prior[-1][1] != t:
                    self.events.append(Recall(s, day, "先投" + prior[-1][1], day, "复投改成" + t, t, 5, prior[-1][1]))
                first = first_vote.setdefault((s, t), day)
                if first < day and t in self.alive:
                    self.events.append(Recall(s, first, "投了" + t, day, "又投" + t, t, 5))
                prior.append((day, t))
                rounds[day, row["turn"]][s] = t
                self._position(s, t, day, False, "投了" + t)
        # Only a small bloc voting together on different days is interesting.
        pairs = {}
        for (day, _), votes in rounds.items():
            for t in dict.fromkeys(votes.values()):
                group = [s for s, dst in votes.items() if dst == t]
                if len(group) != 2 or len(votes) < 4:
                    continue
                a, b = sorted(group)
                if (a, b) in pairs:
                    first, dst = pairs[a, b]
                    if day != first:
                        self.events.append(Recall(a, first, f"和{b}都投{dst}", day, f"又和{b}都投{t}", b, 4))
                pairs[a, b] = day, t

    def _position(self, actor, target, day, supports, fact):
        old = self.positions.get((actor, target))
        if old and old[1] != supports:
            self.events.append(Recall(actor, old[0], old[2], day, fact, target, 7))
        self.positions[actor, target] = day, supports, fact

    def recall(self, viewer, *, actor=None):
        """Prefer a live exchange or a personal history over a random old dispute."""
        attention = set()
        today = []
        for row in self.talks:
            if row["day"] == self.day:
                today.append(row)
                if re.search(rf"(?<![A-Za-z]){viewer}(?![A-Za-z])", row["text"]):
                    attention.add(row["seat"])
                if row["target"] == viewer:
                    attention.add(row["seat"])
                if row["seat"] == viewer and row["target"]:
                    attention.add(row["target"])
        directly_addressed = attention.copy()
        if today:
            attention.add(today[-1]["seat"])
            attention.add(today[-1]["target"])
        candidates = []
        for event in self.events:
            if event.actor not in self.alive or (actor and event.actor != actor):
                continue
            personal = viewer in (event.actor, event.related, event.other)
            current = event.actor in attention
            if not actor and event.weight == _VOTE_DIFFERS:
                if event.actor not in directly_addressed and not (current and viewer in (event.related, event.other)):
                    continue
            if not actor and event.weight <= 5 and not (personal or event.actor in directly_addressed):
                continue
            if not (personal or current or actor) and (today or event.later < self.day - 1 or event.weight < 7):
                continue
            if any(event.question(r["seat"]) == r["text"] for r in self.talks if r["day"] >= event.later):
                continue
            score = event.weight + 5 * personal + 6 * current + (event.later == self.day)
            candidates.append((score, event))
        return max(candidates, key=lambda item: (item[0], item[1].later), default=(0, None))[1]

    def personal(self, viewer, focus):
        """Look up the relevant older exchange even when neither player claimed a role."""
        for row in reversed(focus):
            actor = row["seat"]
            if actor == viewer:
                continue
            text = row["text"]
            if row.get("target") != viewer and not re.search(rf"(?<![A-Za-z]){viewer}(?![A-Za-z])", text):
                continue
            date = re.search(r"第([1-8一二三四五六七八])天|昨天|前天|首日", text)
            day = None
            if date:
                word = date[0]
                if date[1]:
                    day = int(date[1]) if date[1].isdigit() else _NUMBERS.index(date[1]) + 1
                else:
                    day = {"昨天": self.day - 1, "前天": self.day - 2, "首日": 1}[word]
            # A dated challenge can refer to an untagged statement by the viewer.
            if day is not None and day < self.day:
                own = next((r for r in reversed(self.talks) if r["day"] == day and r["seat"] == viewer), None)
                if own:
                    return own
            for pair in ((viewer, actor), (actor, viewer)):
                for old in reversed(self.links.get(pair, ())):
                    if old["day"] < self.day and (day is None or old["day"] == day):
                        return old

    def standing(self, viewer):
        """Last explicit stance in either direction, superseded by an actual vote."""
        for outgoing in (True, False):
            candidates = [(day, actor, fact) for (actor, target), (day, _, fact) in self.positions.items()
                          if viewer == (actor if outgoing else target) and day < self.day
                          and actor in self.alive and target in self.alive and fact.startswith("说")]
            if candidates:
                day, actor, fact = max(candidates, key=lambda item: item[0])
                yield f"{day}日{actor}{fact}", fact[1:]
