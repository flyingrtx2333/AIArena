"""One bound action specification drives both transports and the referee."""

import json
import re
from collections.abc import Callable
from dataclasses import dataclass, replace

from games.mafia import engine as e
from games.mafia import identity

SPEECH_LIMIT = 300
THOUGHT_LIMIT = 500
MEMO_LIMIT = 150


@dataclass(frozen=True)
class Field:
    description: str
    kind: str = "string"
    required: bool = False
    choices: tuple = ()
    limit: int = 0
    clip: int = 0

    def schema(self):
        result = {"type": self.kind, "description": self.description}
        if self.choices:
            result["enum"] = list(self.choices)
        if self.limit:
            result["maxLength"] = self.limit
        return result

    def requirement(self, key):
        values = "/".join(self.choices) or ("布尔值" if self.kind == "boolean" else "字符串")
        limit = f"≤{self.limit}字" if self.limit else ""
        return f"{key}（{'必填' if self.required else '可选'}，{values}{limit}）：{self.description}"

    def issue(self, key, value):
        if self.kind == "boolean":
            return "" if type(value) is bool else "boolean_" + key
        if not isinstance(value, str):
            return "type_" + key
        if self.limit and len(value) > self.limit:
            return key + "_length"
        if self.choices and value not in self.choices:
            return key
        return ""


THOUGHT = Field("私密，本次判断", clip=THOUGHT_LIMIT)
DECISION = Field("赛后复盘用一句话说明这次选择的依据，没线索就直说，不写推理过程", required=True, clip=120)
MEMO = Field(f"私密，覆盖备忘，保留前{MEMO_LIMIT}字，省略则沿用", clip=MEMO_LIMIT)
SPEECH = Field("说出口的原话，发言后自动结束本次行动", limit=SPEECH_LIMIT)


def _speech(data):
    data.setdefault("speech", "")
    decisions = sum(bool(data.get(k)) for k in ("speech", "pass", "withdraw", "explode"))
    if not decisions:
        return "missing_speech"
    if decisions > 1 or data.get("more") and not data["speech"]:
        return "ambiguous_speech"
    return ""


def _seat(value, cast):
    """Resolve labels before applying this action's legal seat enumeration."""
    key = identity.fold(value)
    if key in ("pass", "abstain", "弃票"):
        return "abstain" if key == "弃票" else key
    if cast and (seat := identity.resolve(cast, key)):
        return seat
    key = re.sub(r"\s*号位?$", "", key)
    if key.upper() in e.SEAT_IDS:
        return key.upper()
    if cast:
        if seat := identity.resolve(cast, key):
            return seat
        pair = re.fullmatch(r"([a-l])\s*(?:号位?)?\s*\((.+)\)", key)
        if pair and identity.resolve(cast, pair[2]) == pair[1].upper():
            return pair[1].upper()
    return value


@dataclass(frozen=True)
class Spec:
    name: str
    fields: dict[str, Field]
    check: Callable | None = None
    allowed: bool = True
    cast: dict | None = None
    prepare: Callable | None = None

    def function(self):
        return {
            "name": self.name,
            "parameters": {
                "type": "object",
                "additionalProperties": False,
                "properties": {k: f.schema() for k, f in self.fields.items()},
                "required": [k for k, f in self.fields.items() if f.required],
            },
        }

    def json_messages(self, messages):
        requirements = ["只返回一个完整的 JSON 对象。"]
        requirements.extend(f.requirement(k) for k, f in self.fields.items())
        last = messages[-1]
        return [*messages[:-1], dict(last, content=last["content"] + "\n\n" + "\n".join(requirements))]

    def validate(self, data):
        """Return a normalized move or a bounded error code. Never echo a draft."""
        if not self.allowed:
            return None, "ineligible"
        if not isinstance(data, dict):
            return None, "json"
        move = {k: v.strip() if isinstance(v, str) else v for k, v in data.items()}
        if isinstance(move.get("target"), str):
            move["target"] = _seat(move["target"], self.cast)
        if self.prepare:
            self.prepare(move)
        for key, field in self.fields.items():
            if key not in move or (field.required and move[key] == ""):
                if field.required:
                    return None, "missing_" + key
            elif move[key] is None and not field.required:
                del move[key]
            elif issue := field.issue(key, move[key]):
                return None, issue
            elif field.clip:
                move[key] = move[key][:field.clip]
        if move.keys() - self.fields.keys():
            return None, "fields"
        if self.check and (issue := self.check(move)):
            return None, issue
        return move, ""

    def correction(self, code):
        if code == "rule_echo":
            return "请用自己的话说明当前判断，不要照抄规则。"
        if code == "limit":
            return "上次输出被截断，请精简到只提交本次行动。"
        if code == "ambiguous_speech":
            if "more" in self.fields:
                return "发言和沉默只能选一项。要再谈一轮，请同时提交发言。"
            return "发言时只提交原话，不要同时选择沉默或发动技能。若要沉默或发动技能，请省略原话。"
        if code == "missing_speech":
            return "缺少发言，请提交原话或明确选择沉默。" if "pass" in self.fields else "请直接回答问题。"
        if code == "potion_target":
            return "只有用毒时才需要选择目标，请重新提交。"
        for key, field in self.fields.items():
            if code == key + "_length":
                return f"{field.description}超出长度限制，请缩短。"
            if code in (key, "missing_" + key, "boolean_" + key, "type_" + key):
                return f"请重新提交有效的{field.description}。"
        return "未收到有效行动，请按本次要求重新提交一个完整行动。"


def _optional_target(move):
    if move["target"] == "pass":
        move["target"] = ""
    return ""


def _target(name, seats, label, allowed, *, skip="", check=None):
    choices = (*seats, skip) if skip else tuple(seats)
    return Spec(
        name, {"target": Field(label, required=True, choices=choices)}, check, allowed=allowed and bool(choices)
    )


def _witch(view, seat, extra):
    others = [s for s in e.alive_seats(view) if s != seat]
    victim = extra.get("wolf_target")
    choices = ["pass"]
    if e.can_heal(view, seat, victim):
        choices.append("save")
    if view["witch_potions"]["poison"] and others:
        choices.append("poison")
    fields = {"action": Field("不用药、救人或毒人", required=True, choices=tuple(choices))}
    if "poison" in choices:
        fields["target"] = Field("仅毒人时必填", choices=tuple(others))

    def strip_redundant_target(move):
        # Self-save and a spent poison may put the victim outside the poison enum.
        target = move.get("target")
        if target in (None, "") or (move.get("action") == "save" and target == victim):
            move.pop("target", None)

    def potion(move):
        if (move["action"] == "poison") != ("target" in move):
            return "potion_target"
        if move["action"] == "save":
            move["target"] = victim  # The referee supplies the sealed target for the replay.
        return ""

    return Spec("use_potion", fields, potion, allowed=len(choices) > 1, prepare=strip_redundant_target)


def _hunter(view, seat, extra):
    me = view["players"][seat]
    allowed = me["role"] == "hunter" and not me["alive"] and me.get("death_cause") in ("放逐", "狼刀")
    return _target(
        "hunter_shot", e.alive_seats(view), "开枪对象，pass 不开枪", allowed, skip="pass", check=_optional_target
    )


def can_skip_echo(view, seat):
    """Only nudge a bystander when someone has already replied to a speaker."""
    if (len(view["seats"]) != 6 or view["day"] != 1 or view.get("pk") or view.get("election")
            or len(view.get("order", ())) < 2):
        return False
    heard = set()
    reply = False
    for row in view["log"]:
        if row["type"] != "speech" or row.get("secret") or row["day"] != view["day"]:
            continue
        mentions = row.get("mentions", ())
        if seat in mentions:
            return False
        if heard.intersection(mentions):
            reply = True
        heard.add(row["seat"])
    return reply


def _speak(view, seat, extra):
    fields = dict(WORDS)
    if can_skip_echo(view, seat):
        fields = {
            "pass": Field("默认过麦填 true。想说话就省略此项", "boolean"),
            "speech": Field("只写你自己要说的原话。如果只是重复别人，直接过麦", limit=SPEECH_LIMIT),
        }
    if e.can_explode(view, seat):
        fields["explode"] = Field("自爆", "boolean")
    if e.can_withdraw(view, seat):
        fields["withdraw"] = Field("退水", "boolean")
    return Spec("speak", fields, _speech, allowed=view.get("speaker") == seat)


def _whisper(view, seat, extra):
    fields = dict(WORDS)
    if extra.get("round", 1) < 3:
        fields["more"] = Field("发言并希望队友回应时选 true，再谈一轮", "boolean")
    pack = e.alive_seats(view, role="wolf")
    return Spec("whisper", fields, _speech, allowed=seat in pack and len(pack) > 1)


WORDS = {"speech": SPEECH, "pass": Field("仅在完全沉默时选 true，发言时省略", "boolean")}

# Each factory binds only the requested action to one projected seat. Night
# roles have different legal choices even when their phase is identical.
ACTIONS = {
    "night:wolf": lambda v, s, _: _target("wolf_vote", e.wolf_targets(v), "刀口，pass 空刀", True, skip="pass"),
    "night:seer": lambda v, s, _: _target("inspect", e.seer_targets(v, s), "查验对象", True),
    "night:witch": _witch,
    "whisper": _whisper,
    "day_speech": _speak,
    "day_vote": lambda v, s, _: _target(
        "vote", e.vote_targets(v, s), "投票对象，abstain 弃票", s in e.voters(v), skip="abstain"
    ),
    "badge": lambda v, s, _: _target(
        "badge", e.eligible_seats(v), "接徽人，pass 撕徽", v.get("lost") == s, skip="pass", check=_optional_target
    ),
    "hunter_shot": _hunter,
    "signup": lambda v, s, _: Spec(
        "signup", {"run": Field("是否上警", "boolean", True)}, allowed=len(v["seats"]) == 12
    ),
    "direction": lambda v, s, _: Spec(
        "direction",
        {"direction": Field("cw 顺时针，ccw 逆时针", required=True, choices=("cw", "ccw"))},
        allowed=v["sheriff"] == s,
    ),
    "farewell": lambda v, s, _: Spec(
        "farewell", WORDS, _speech, allowed=v.get("speaker") == s and not v["players"][s]["alive"]
    ),
    "debrief": lambda v, s, _: Spec(
        "debrief",
        {"speech": Field("当面回复的原话", required=True, limit=SPEECH_LIMIT)},
        _speech,
        allowed=bool(v["result"]),
    ),
}


def bind(view, seat, phase, extra=None, *, minimal=False, for_model=False):
    """Bind once for the wire format, validation and human choice lists."""
    me = view["players"][seat]
    key = "night:" + me["role"] if phase == "night" else phase
    if key not in ACTIONS:
        raise ValueError("当前身份没有此行动")
    spec = ACTIONS[key](view, seat, extra or {})
    allowed = spec.allowed
    if phase not in ("badge", "hunter_shot", "debrief"):
        expected = "night" if phase == "whisper" else phase
        allowed = allowed and view["phase"] == expected and not view.get("lost")
        if phase != "farewell":
            allowed = allowed and me["alive"]
    if for_model and phase in ("night", "day_vote", "hunter_shot", "badge"):
        # Only the model writes a short replay annotation. Never require a
        # reason from a human, or mix the annotation into spoken dialogue.
        fields = {**spec.fields, "thought": DECISION}
        if not minimal:
            fields["memo"] = MEMO
    else:
        fields = spec.fields if minimal or phase == "debrief" else {"thought": THOUGHT, **spec.fields, "memo": MEMO}
    return replace(spec, fields=fields, allowed=allowed, cast=view.get("_cast"))


def _object(pairs):
    if len(dict(pairs)) != len(pairs):
        raise ValueError("重复字段")
    return dict(pairs)


def unpack(text, usage, spec):
    """Accept exactly one named tool call or one complete JSON object."""
    calls = usage.get("_tool_calls")
    raw = text
    if calls is not None:
        if not isinstance(calls, list) or len(calls) != 1 or not isinstance(calls[0], dict):
            return None, "tool_count"
        call = calls[0].get("function")
        if not isinstance(call, dict) or call.get("name") != spec.name:
            return None, "tool_name"
        raw = call.get("arguments")
    if isinstance(raw, str):
        raw = raw.strip()
        if calls is None and raw.startswith(("```json\n", "```\n")) and raw.endswith("```"):
            raw = raw.split("\n", 1)[1][:-3]
        try:
            raw = json.loads(raw, object_pairs_hook=_object)
        except (ValueError, RecursionError):
            return None, "json"
    return raw, ""
