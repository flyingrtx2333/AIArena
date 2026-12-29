"""Private checkpoints for resuming an unanswered decision."""

FAILURES = {
    "service": "请求失败",
    "limit": "输出未完成",
    "invalid": "行动格式无效",
    "guard": "安全校验拦截异常模型输出",
    "rule_echo": "发言照抄规则",
    "empty": "空回复",
    "access": "平台拒绝访问",
    "credits": "额度不足",
    "rate": "请求受限",
    "unavailable": "模型暂不可用",
    "upstream": "模型服务暂不可用",
    "disabled": "模型已停用",
    "timeout": "响应超时",
    "parameters": "请求参数无效",
    "reasoning": "推理设置不兼容",
}


def failure_label(kind):
    return FAILURES.get(kind, "请求失败")


def public_failure(value):
    """Older call rows may contain arbitrary provider messages."""
    if not value:
        return ""
    label, sep, suffix = value.partition("，")
    if label not in FAILURES.values() and label not in {
        "展示结束",
        "旁听未完成",
        "临时连接异常",
        "输出上限不足",
        "回复为空",
        "格式无效",
        "连接模型服务失败",
    }:
        label = "请求失败"
    if suffix in (
        "已重试",
        "自动重试",
        "保留行动，自动重试",
        "保留未读",
        "未取得完整行动",
        "未取得完整行动，已重试",
    ):
        return label + sep + suffix
    return label


def _key(slot, task):
    seat, kind, _ = task
    return "/".join((kind, slot, seat))


def record(state, slot, task, model):
    item = state["_agency"].get("retry", {}).get(_key(slot, task), {})
    if item.get("original") != model:
        return {}
    return item


def status(state, tasks, models, speaker=None):
    """Only a public speech may identify its actor."""
    hidden = None
    for slot, task in tasks.items():
        seat, kind, _ = task
        if seat not in models:
            continue
        original = models[seat]
        item = record(state, slot, task, original)
        if not item:
            continue
        info = {"cause": item.get("cause", "service")}
        if kind == "day_speech" and seat == speaker:
            return dict(info, seat=seat)
        hidden = info
    return hidden


def reset_seat(state, seat):
    store = state["_agency"]
    for key in list(store.get("retry", {})):
        parts = key.split("/")
        if len(parts) == 3 and parts[2] == seat:
            del store["retry"][key]
    if not store.get("retry"):
        store.pop("retry", None)


def complete(state, slot, task, original, row):
    """Called only by the ticket owner, atomically with its answer checkpoint."""
    store = state["_agency"]
    key = _key(slot, task)
    if not row or not row.get("failed"):
        if store.get("retry"):
            store["retry"].pop(key, None)
            if not store["retry"]:
                store.pop("retry")
        return
    store.setdefault("retry", {})[key] = {
        "cause": row.get("failure_kind", "service"),
        "original": original,
        **{k: row[k] for k in ("action_id", "started") if k in row},
    }
