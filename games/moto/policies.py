"""One private JavaScript submission per model route, shared across a championship."""

import json
import math
from functools import lru_cache
from pathlib import Path

from aiarena.matches import strategy
from aiarena.matches.strategy_sandbox import MAX_CODE, DuelSeat, ScriptError, evaluate_json

HERE = Path(__file__).resolve().parent
TASK = """请为一名公路摩托车手编写能赢得积分赛的策略。只输出完整的 function decide(g) {...}，
原生 JavaScript，QuickJS 每次独立执行，无外部接口，无跨步变量，限 32000 字节。每 0.2 秒同时决策。
返回 {x:目标横坐标(-6到6), gas:油门(-1刹车到1全油), kick:侧踢方向(-1左0无1右), guard:布尔, boost:布尔}。
g.t 秒，g.stage 从1开始，g.length 赛程米数。g.me 是自己，g.others 是其他未完赛车手数组，
车手字段 seat 席号、s 已行驶米数、x 道路横坐标(向右为正，米)、v 速度(m/s)、hp 耐久、nitro 氮气(均0至100)、
cooldown 距下次可踢秒数、down 倒地剩余秒数。g.bends 按顺序含当前和前方320米内弯道
{start,end,angle,safe}，起止为绝对里程，angle 正为右弯、负为左弯，safe 为弯心安全速度，超速会向外滑。
右侧通行，x>0 为顺向车道，x<0 可借道超车。g.traffic 是前方320米内按距离排序的对向车数组 {s,x,v}，
s 为当前绝对里程，v 为负的纵向速度，{traffic}
引擎自动沿路前进，横移最多1.1米/步。速度{minimum}至78，正常极速约66，刹车约每秒30。内线缩短路程，出界损伤减速。
{contact}氮气每步耗4。格挡优先，减速免踢。其次侧踢相应方向横距不超过2.25米、
纵距不超过2.8米的最近一车，冷却1.2秒。否则允许加速。{fall}
{limit}秒未冲线不得分。按冲线先后得25、18、15、12、10、8、6、4分。同分比较分站冠军数、总用时。"""

CLASSIC = "同线前方2至18米有车可借尾流加速补氮。侧踢伤34、推开并减速。"
DUELS = """前方2至40米、横差小于2.5米可借尾流加速补氮，脱离后延续1秒。侧踢伤15，横推0.9米，减速3.5米/秒。
成功格挡后冷却2秒，车手字段guardCooldown为剩余秒数，冷却中guard无效，仍可踢或加速。
g.points按席位给出赛前累计积分。g.rivals[对手席位]为本届截至上一步的交手次数，hits我踢中他、taken他踢中我、
blocks我挡住他、blocked他挡住我。g.recent为本站最近6秒与我相关的最多8次交锋，按时间升序，每项包含t、kind、
seat、other；kick表示seat踢中other，block表示seat挡住other。"""

TRAFFIC = """受撞后减速并在2秒内恢复。纵距3.15米时横距不超过1.31米会相撞。越接近正面、相对速度越大，冲击越强。
g.rails列出前方320米内的护栏段{start,end,side}，side为-1左或1右。车心横坐标绝对值达到6.86米会撞栏或滑上路肩。"""
FALL = """摩托会互相碰撞并传递冲量。重撞、同时被两人同向踢中或耐久归零会摔车。摔后人车分别滑行，自动起身跑回扶车，
耗时取决于落点距离，期间不能操作或完赛。复位时耐久恢复，从静止起步。"""


def rules(view):
    physics = "rails" in view
    fall = FALL if physics else "耐久归零倒地1.6秒后恢复。"
    if "wrecks" in view:
        fall += "倒地摩托在扶起前仍可撞击并引发连环摔车。g.wrecks为附近倒地摩托{seat,s,x,remaining}，remaining为距离扶车的秒数。"
    traffic = TRAFFIC
    if view.get("reactions"):
        traffic = "司机遇险可能刹车并横向避让最多0.54米，跟车也可能减速。" + traffic
        fall = (fall.replace("期间不能操作或完赛", "期间不能操作") +
                "急滑时自动下脚救车，连续冲击可令车把失控摔车。重摔起身慢且需二次点火，"
                "重摔停在终点前12米内则以2.25米/秒推车冲线。")
    task = TASK.replace("{limit}", str(view.get("timeLimit", 75)))
    if "timeLimit" in view:
        task = task.replace("赛程米数。", "赛程米数，g.timeLimit 为本站限时秒数。")
        if view.get("reactions"):
            task = task.replace("v 为负的纵向速度", "v 为纵向速度，来车为负、停车为0")
            traffic += "倒地车手起身和扶车时，来车可停车让行，后车可能排队。"
    return (task.replace("{contact}", DUELS if "rivals" in view else CLASSIC)
            .replace("{traffic}", traffic if physics else "恒速行驶。相距3.15米时横距不超过1.31米会相撞，扣48耐久、速度降至46%。")
            .replace("{minimum}", "0" if physics else "10")
            .replace("{fall}", fall))


@lru_cache(maxsize=8)
def local_code(seat):
    return (HERE / "rider.js").read_text().replace("/*profile*/0", str(ord(seat) - 65))


def execute(worker, code, view):
    if not code or len(code.encode("utf-8")) > MAX_CODE:
        raise ScriptError("策略为空或过长")
    # No host callbacks. Fresh context per decision, persistent isolated process per seat.
    data = json.dumps(view, separators=(",", ":"), allow_nan=False)
    source = ('"use strict";\nconst Date = undefined; Math.random = undefined;\n'
              + code + '\nJSON.stringify(decide(' + data + '));')
    a = evaluate_json(source, 2, worker)
    if not isinstance(a, dict) or set(a) - {"x", "gas", "guard", "kick", "boost"}:
        raise ScriptError("应返回赛车指令对象")
    for field, limit in (("x", 6), ("gas", 1)):
        n = a.get(field)
        if type(n) not in (int, float) or not -limit <= n <= limit or not math.isfinite(n):
            raise ScriptError(f"{field} 必须是 ±{limit} 范围内的数字")
    if type(a.get("kick", 0)) is not int or a.get("kick", 0) not in (-1, 0, 1):
        raise ScriptError("kick 应为 -1、0 或 1")
    if any(type(a.get(key, False)) is not bool for key in ("boost", "guard")):
        raise ScriptError("boost 和 guard 必须是布尔值")
    return {"kick": 0, "guard": False, "boost": False, **a}


def generate(model, view, stages, save, budget, *, draft=None, trial=None, review=None):
    """Exactly one metered submission, validated inside the same sandbox as race decisions."""
    task = rules(view)
    task += f"\n本次共{stages}站，整届复用同一函数。输入样例：{json.dumps(view, ensure_ascii=False)}"

    def check(code):
        worker = DuelSeat()
        try:
            return execute(worker, code, view)
        finally:
            worker.close()

    context = [{"role": "user", "content": task}]
    if draft:
        feedback = ("这是另一条赛道上的本地试跑成绩，time 为秒，null 表示未完赛。"
                    "根据结果修改你的策略，只输出完整的 decide 函数。\n" + json.dumps(trial, ensure_ascii=False))
        context += [{"role": "assistant", "content": draft}, {"role": "user", "content": feedback}]
    strategy.generate("moto", model, 1, context, check, save, review, budget)
