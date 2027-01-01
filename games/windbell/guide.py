"""One owner-initiated, metered resident decision. Never send a global transcript."""

import json
import re
import time

from aiarena.models import connections, debug_usage, router_pricing, usage_audit

PROVIDER = "flyingrtx"
MODEL = "workbuddy_4080:kimi-k3.2-flash"
DEFAULT = f"{PROVIDER}|{MODEL}"
PLACES = ("广场", "果园", "鱼市", "磨坊", "栈桥", "旅舍", "工坊", "长椅")
SYSTEM = """你是风铃镇的一位居民。你只知道个人资料与亲身经历。其他人说的话只是见闻。
每天从早上7点到晚上20点，每小时行动一次。用第一人称安排今天的生活，遇事可修改计划。
先在当前地点对在场者说一句话或沉默，然后选下个整点所在地点，可留下。
根据经历形成可供以后回想的简短认识，没有新认识就留空。不要输出思考过程。
只输出 JSON。plan 为当天分时计划，最多100字。say 为此刻台词，最多60字。
place 为下一地点名，限广场、果园、鱼市、磨坊、栈桥、旅舍、工坊、长椅。
reflection 为新的认识，最多60字。importance 为本次经历重要程度整数1到10。"""


CAMPUS_PLACES = (
    "主楼广场",
    "南门",
    "图书馆",
    "银杏大道",
    "东湖",
    "西湖",
    "时间广场",
    "品学楼",
    "实验楼",
    "学生食堂",
    "运动场",
    "学生活动中心",
)


def places(scene):
    return CAMPUS_PLACES if scene == "campus" else PLACES


def parse(text, scene=None):
    try:
        data = json.loads(text.removeprefix("```json").removesuffix("```").strip())
        if not isinstance(data, dict) or data.get("place") not in places(scene):
            raise ValueError
        score = data.get("importance")
        if type(score) is not int or not 1 <= score <= 10:
            raise ValueError
        result = {"place": data["place"], "importance": score}
        for key, size in (("plan", 100), ("say", 60), ("reflection", 60)):
            value = data.get(key)
            if not isinstance(value, str) or len(value) > size:
                raise ValueError
            result[key] = value.strip()
        if not result["plan"]:
            raise ValueError
        return result
    except ValueError as exc:
        raise ValueError("居民回复格式无效，请重试当前决定") from exc


DUO = """根据个人经历在风铃镇生活，其他人说的话只是见闻。
只输出 JSON 对象，answer 为字符串。选择行动时只返回一个选项字母，交谈时仅返回一句台词。"""


def _send(key, system, view, chat):
    provider, model = key.split("|", 1)
    opts = connections.game_settings(provider, model, game="windbell", ceiling=2048)
    deadline = connections.request_deadline.set(time.monotonic() + 90)
    try:
        text, usage = chat(
            provider,
            connections.token_for(provider, ""),
            model,
            "",
            connections.capped(opts["budget"], 2048),
            opts,
            messages=[
                {"role": "system", "content": system},
                {"role": "user", "content": view},
            ],
            single_attempt=True,
            response_format={"type": "json_object"},
        )
    finally:
        connections.request_deadline.reset(deadline)
    if usage.get("_finish") in ("length", "content_filter", "max_tokens"):
        raise ValueError("居民回复不完整")
    return text


def decide(key, view, scene=None):
    """One send per decision. Record the receipt even if JSON validation fails."""
    if key not in connections.labels():
        return None, None
    receipt = None

    def observe(provider, model, usage, failed):
        nonlocal receipt
        counts = usage_audit.token_counts(usage)
        total = usage.get("total_tokens") if isinstance(usage, dict) else None
        receipt = dict(
            model=key,
            reported_total=total if type(total) is int and 0 <= total < 2**53 else None,
            thought="",
            response="",
            failed="",
            seconds=time.monotonic() - start,
            **{k + "_tokens": v for k, v in counts.items()},
            **router_pricing.metering(usage),
        )

    start = time.monotonic()
    hook = connections.usage_observer.set(observe)
    try:
        system = SYSTEM
        if scene == "campus":
            system = SYSTEM.replace("风铃镇的一位居民", "清水河校园中的一员").replace(
                "、".join(PLACES), "、".join(CAMPUS_PLACES)
            )
        text = _send(key, system, view, connections.chat)
        action = parse(text, scene)
        if receipt is None:
            return None, None
        return dict(action, model=key), receipt
    except Exception as exc:  # noqa: BLE001 - preserve a paid attempt even on an adapter failure
        if receipt is not None:
            receipt["failed"] = (
                "回复格式无效"
                if type(exc) is ValueError
                else "请求失败或未返回有效内容"
            )
        return None, receipt
    finally:
        connections.usage_observer.reset(hook)


def choose(body):
    """Browser-driven duo only. Server experiments never enter this ledger."""
    uid = body.get("session")
    if not isinstance(uid, str) or not re.fullmatch("[a-f0-9]{32}", uid):
        raise ValueError("无效的双人存档")
    campus = body.get("scene") == "campus"
    phase = f"windbell-campus-duo-v1-{uid}-p" if campus else f"windbell-duo-v2-{uid}-p"
    if body.get("mode") == "usage":
        return duo_usage(phase)
    seat, turn, view, key = (body.get(k) for k in ("seat", "turn", "view", "model"))
    if (
        body.get("mode") != "duo"
        or type(seat) is not int
        or seat not in (0, 1)
        or type(turn) is not int
        or not 1 <= turn <= 1000000
        or not isinstance(view, str)
        or not 1 <= len(view) <= 2400
        or not isinstance(key, str)
        or key not in connections.labels()
    ):
        raise ValueError("无效的居民、模型或见闻")

    def send(*args, **kwargs):
        return debug_usage.chat(
            *args, **kwargs, source="windbell", phase=phase + str(seat + 1), turn=turn
        )

    try:
        result = json.loads(
            _send(
                key, DUO.replace("风铃镇", "清水河校园") if campus else DUO, view, send
            )
        )
    except Exception as exc:
        raise ValueError("请求失败，请检查模型线路与用量") from exc
    answer = result.get("answer") if isinstance(result, dict) else None
    if not isinstance(answer, str) or not 1 <= len(answer.strip()) <= 96:
        raise ValueError("无效的行动或台词")
    return {"answer": answer.strip()}


def duo_usage(phase):
    with debug_usage.ledger() as db:
        rows = db.execute(
            """
            SELECT seq,turn,phase,model,created,seconds,failed,input,output,cached,reasoning
            FROM usage_debug JOIN usage_extra USING(seq)
            WHERE kind='windbell' AND phase IN (?,?) ORDER BY seq
        """,
            (phase + "1", phase + "2"),
        ).fetchall()
        amounts = router_pricing.lookup(db, [row[0] for row in rows], extra=True)
    return {
        "rows": [
            {
                "seq": seq,
                "turn": turn,
                "seat": "小禾" if tag.endswith("1") else "阿岚",
                "model": model,
                "created": created,
                "seconds": seconds,
                "failed": "请求失败" if failed else "",
                "input_tokens": inp,
                "output_tokens": out,
                "cached_tokens": cache,
                "reasoning_tokens": reason,
                "billing": router_pricing.project(model, created, amounts.get(seq)),
            }
            for seq, turn, tag, model, created, seconds, failed, inp, out, cache, reason in rows
        ]
    }
