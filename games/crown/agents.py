"""Bounded six-seat controller. Only validated in-game actions enter the replay."""

import json
import time
from concurrent.futures import ThreadPoolExecutor

from aiarena.models import connections

from .engine import JOBS, NAMES, ROUTES

MODELS = tuple(
    "workbuddy_4080:" + m
    for m in (
        "deepseek-v4.1-flash",
        "kimi-k3.2-flash",
        "minimax-m3.1-flash",
        "glm-5.3-flash",
        "mimo-v2.6-pro",
        "hy4.1-flash",
    )
)
PROVIDER = "flyingrtx"
RULES = """你是《众生纪·恶灵同行》的一名冒险者。六人中一名恶灵，身份保密。击败霜狼或墓卫解封，击杀亡灵之王，谁戴断冠逃回东门，其阵营就赢。110秒全城沦陷。附近队友的话可能是谎言。
只返回一个JSON对象 {"route":"林径或教堂","action":"可用命令之一","target":-1,"say":"此刻说出口的简短中文","quiet":false}。不写分析。target为目标编号，无目标填-1。发言最多22字，可以沉默，低语5米，普通12米。开局路线选定后锁定。每约15秒或关键事件再次决策。
推进=沿路自动打怪，守护队友可减伤，牧师自动治疗，搜查尸体或物资，攻击=对可见指定冒险者下杀手，逃离=直接回东门。取冠=抢夺掉落王冠，戴上后自动撤离。让冠=交给附近指定队友或放弃抢夺。落地3.5秒后其他未放弃者也自动捡。王冠钟声全图可闻。
"""
CURSES = """你是恶灵。污染=4米内暗中下毒，延迟49伤害。熄灯=附近黑暗5.5秒。伪装=冒充一名可见队友6秒。引魂=使附近敌人扑向目标。显形=永久公开身份并增加85血和12攻击。技能有冷却，会留下痕迹。"""
CAST = "，".join(f"{i}{n}({JOBS[i]})" for i, n in enumerate(NAMES[:6]))


def parse(text, view):
    value = json.loads(text.removeprefix("```json").removesuffix("```").strip())
    if not isinstance(value, dict) or value.get("action") not in view["可用命令"]:
        raise ValueError("行动无效")
    target = value.get("target", -1)
    if type(target) != int or not -1 <= target < 6:
        target = -1
    if not view["路线"] and value.get("route") not in ROUTES:
        raise ValueError("路线无效")
    line = value.get("say")
    if (
        not isinstance(line, str)
        or not line.isprintable()
        or "<" in line
        or ">" in line
    ):
        line = ""
    return {
        "action": value["action"],
        "target": target,
        "route": view["路线"] or value["route"],
        "quiet": value.get("quiet") is True,
        "say": line.strip()[:22],
    }


def decide(hunt, chat):
    def ask(a):
        view = hunt.observe(a)
        prompt = RULES + CAST + ("\n" + CURSES if a.id == hunt.ghost else "")
        deadline = connections.request_deadline.set(time.monotonic() + 37)
        try:
            model = MODELS[a.id]
            if PROVIDER + "|" + model not in connections.labels():
                raise ValueError("模型未启用")
            text, usage = chat(
                PROVIDER,
                connections.token_for(PROVIDER, ""),
                model,
                "",
                512,
                preference={"mode": "off"},
                messages=[
                    {"role": "system", "content": prompt},
                    {"role": "user", "content": json.dumps(view, ensure_ascii=False)},
                ],
                single_attempt=True,
            )
            if usage.get("_finish") in ("length", "content_filter", "max_tokens"):
                raise ValueError("输出截断")
            return parse(text.strip(), view), True
        except (
            OSError,
            ValueError,
            LookupError,
            TypeError,
            TimeoutError,
            RuntimeError,
        ):
            # Never attribute invented dialogue or an offensive order to a failed call.
            return {"action": "推进", "target": -1}, False
        finally:
            connections.request_deadline.reset(deadline)

    active = hunt.alive()
    orders = {}
    with ThreadPoolExecutor(max_workers=6) as pool:
        for a, (order, ok) in zip(active, pool.map(ask, active)):
            hunt.records.append(
                {"t": hunt.tick, "seat": a.id, "ok": ok, "action": order["action"]}
            )
            orders[a.id] = order
    return orders
