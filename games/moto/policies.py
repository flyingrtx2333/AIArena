"""One private JavaScript submission per model route, shared across a championship."""

import json
import math
from functools import lru_cache
from pathlib import Path

from aiarena.matches import strategy
from aiarena.matches.strategy_sandbox import MAX_CODE, DuelSeat, ScriptError, evaluate_json
from games.moto import series, wild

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
    if "mode" in view:
        task = (task.replace("只输出完整的 function decide(g) {...}，", "仅输出一份包含 decide(g)、interview(r)、comment(e) 的代码。")
                .replace("对向车数组", "社会车辆数组")
                .replace("横移最多1.1米/步。速度{minimum}至78", "均衡车干地横移最多1.1米/步。速度{minimum}至78")
                .replace("v 为纵向速度，来车为负、停车为0", "v<0对向、v=0停车、v>0同向，同向车half为半车长，nextX为1秒后横坐标"))
        traffic += "同向车碰撞范围为纵距half+0.81，横距1.39米。"
        task += f"\n本次玩法 g.mode={view['mode']}。"
        task += """
g.world场景，g.road.grip为抓地系数，wind为向右侧风。me.bike为sport均衡、light轻量或power重型。
三种车速度上限分别78、74、82米/秒，干地横移上限1.1、1.23、0.97米/步。耐久下降会降低抓地力。
kick仍为攻击方向，另可返回move字符串选择动作。命中距离为横/纵米，耗体力，冷却秒数分别为
kick侧踢2.25/2.8 15 1.2，jab拳击1.55/1.8 10 0.6，ram撞击1.76/2.1 26 1.8，
grab抓扯1.45/1.5 24 1.6，feint假动作2.45/3 7 0.6能骗出格挡。格挡成功后me.counter>0期间可用counter反击2.55/3 12 1.2。
me.stamina上限100，每秒回8.4，每步格挡耗3。攻击可能误伤队友。"""
        task += {
            "team": """两名队友共用此函数，各自独立执行。g.me.team队号，role为1或2，g.teammate为队友席位，
g.teamPoints为站前车队总分。两车积分相加，同分比合计胜场再比总用时。可返回radio为draft跟车、pass超越、cover掩护、
attack进攻、danger危险、pit进站、hold守位之一，每2秒一次。下一步队友的g.radio收到最近一条{signal,t}，未收到为null。""",
            "wild": "还可用bat棍击2.65/2.8 25 1.8和chain甩链3.2/3 32 2.4。",
            "bounty": "连续领跑5秒成为g.target，命中目标可获2分赏金，完赛才计入。",
            "knockout": "领跑者每过g.cuts一个里程点淘汰末位，剩两人后不淘汰。",
            "endurance": "me.wear轮胎磨损0至1、heat发动机温度0至100。g.pits为维修区起点，各长100米，x>=3.5返回pit:true可停车4秒整备。",
        }.get(view["mode"], "")
        if view["mode"] == "wild" and view.get("arsenal") in (1, 2):
            version = view["arsenal"]
            task += f"\ng.arsenal={version}，狂野格斗招式（横/纵米 体力 冷却秒 伤害 减速 横推）："
            arsenal = series.ARSENAL if version == 1 else {**series.ARSENAL, **wild.EXTRA}
            for key, (name, values) in arsenal.items():
                x, z, cost, ticks, damage, loss, force = wild.stats(key) if version == 2 else values
                task += f"\n{key}{name} {x}/{z} {cost} {ticks/5} {damage} {loss} {force}"
            task += """
heel仅打身后，plunger把对手拉近，wrench额外扣对手20氮气，fish额外扣对手16体力，格挡可免除。
请设计符合你自身模型风格的拿手招，也按距离、资源、对手和g.recent变招，避免全程只出一种。"""
            if version == 2:
                task += """
cone让目标横向指令反转3秒，reverse为剩余秒。pan横向击飞约5米，flykick踢向护栏或车流。
plunger牵引3秒借尾流，tow是相连席位。chair蓄力0.8秒后按原方向判定，命中必倒，挥空自损12米/秒。
格挡手持武器有40%概率夺取，0.4秒后自动打回原主，仍可被躲开或挡住。lost为3秒内不能再用的武器名数组。
swing={move,side,remaining,target}为蓄力或自动还击，此时不能另行攻防。无状态则字段省略。
oil/banana用非零kick往身后丢，机油可滑倒多人持续6秒，香蕉皮一次性持续10秒。g.traps列出前方120米内陷阱
{seat投放者,move,s,x,radius横向半径,end失效时刻}，自己免疫，踩中打转减速，spin为失控剩余秒。"""
        if "loads" in view:
            task += """
货车的cargo为fruit水果、coil钢卷或drum货桶。passing表示对向超车的重卡，overturned表示正在或已经侧翻。
贴近水果车可能掉货，重卡遇险会减速，超车时正面重撞才会侧翻。g.loads列出附近已掉落的货物{kind,s,x,h,nextS,nextX,radius}，next为0.2秒后位置。
避开melon西瓜和orange橙子，它们会令你失控，drum货桶会横撞。coil压中人或车立即本站退赛，零分。"""
        task += """
在同一份代码中另写两个短函数，赛后在沙盒执行，不影响计分。interview(r)返回一句中文赛后感言，
r含stage、seat、place、time(未完赛null)、hits、points、falls、blocks。comment(e)根据真实事件
{kind,seat,other,move,t,voice}写一句简短中文转播，voice为play主讲或分析analyst。只说有依据的事实，保留席位字母。"""
    contact = DUELS if "rivals" in view else CLASSIC
    if view.get("handling"):
        contact = contact.replace("横推0.9米", "施加横向冲量")
        task = (task.replace("横移最多1.1米/步", "转向受惯性和抓地力限制")
                .replace("刹车约每秒30", "最大制动约15米/秒²，转弯或低抓地时减弱")
                .replace("可停车4秒整备", "会自动减速靠右，停稳后整备4秒"))
        task += "\ng.handling=1。me和others的vx为向右横向速度(米/秒)。x是目标位置，反打需先抵消已有横向速度，静止不能平移。"
    if view.get("impact"):
        task = task.replace("，nextX为1秒后横坐标", "")
        traffic = traffic.replace("横距不超过1.31米", "横距不超过clearance米")
        traffic += ("所有社会车辆有vx横向速度、nextX当前运动计划下1秒后横坐标、clearance当前碰撞横距（米）。"
                    "对向车偏心受撞会侧滑、偏航再回正，新的碰撞或制动会改变预测。"
                    "直线横向加速度上限约10.5米/秒²，过弯和低抓地会减弱。"
                    "按相对速度和横向惯性提前检查整段避让路径，包括连续来车，避免超车指令覆盖避险。")
    return (task.replace("{contact}", contact)
            .replace("{traffic}", traffic if physics else "恒速行驶。相距3.15米时横距不超过1.31米会相撞，扣48耐久、速度降至46%。")
            .replace("{minimum}", "0" if physics else "10")
            .replace("{fall}", fall))


@lru_cache(maxsize=8)
def local_code(seat):
    code = (HERE / "rider.js").read_text().replace("/*profile*/ 0", str(ord(seat) - 65))
    choices = [[key, *series.MOVES[key][:3]] for key in (*series.ARSENAL, "bat", "chain", "kick")]
    updated = [[key, *wild.stats(key)[:3]] for key, *_ in choices + [["flykick"]]]
    return (code.replace("/*weapons*/ []", json.dumps(choices, separators=(",", ":")))
            .replace("/*stunts*/ []", json.dumps(updated, separators=(",", ":"))))


def execute(worker, code, view):
    if not code or len(code.encode("utf-8")) > MAX_CODE:
        raise ScriptError("策略为空或过长")
    # No host callbacks. Fresh context per decision, persistent isolated process per seat.
    data = json.dumps(view, separators=(",", ":"), allow_nan=False)
    source = ('"use strict";\nconst Date = undefined; Math.random = undefined;\n'
              + code + '\nJSON.stringify(decide(' + data + '));')
    a = evaluate_json(source, 2, worker)
    fields = {"x", "gas", "guard", "kick", "boost"}
    if "mode" in view:
        fields.update(("move", "radio", "pit"))
    if not isinstance(a, dict) or set(a) - fields:
        raise ScriptError("应返回赛车指令对象")
    for field, limit in (("x", 6), ("gas", 1)):
        n = a.get(field)
        # A gust or a pit exit can put the bike beyond the legal target.
        # Holding that exact lane should steer back to the edge, never disqualify it.
        if (("mode" in view or view.get("handling")) and field == "x" and type(n) in (int, float)
                and n == view["me"]["x"] and abs(n) > limit):
            a[field] = math.copysign(limit, n)
            continue
        if type(n) not in (int, float) or not -limit <= n <= limit or not math.isfinite(n):
            raise ScriptError(f"{field} 必须是 ±{limit} 范围内的数字")
    if type(a.get("kick", 0)) is not int or a.get("kick", 0) not in (-1, 0, 1):
        raise ScriptError("kick 应为 -1、0 或 1")
    if any(type(a.get(key, False)) is not bool for key in ("boost", "guard")):
        raise ScriptError("boost 和 guard 必须是布尔值")
    if "mode" in view:
        move = a.get("move", "kick")
        if type(move) is not str or not series.allowed(move, view):
            raise ScriptError("当前比赛不支持该动作")
        if a.get("radio") not in (*series.SIGNALS, None) or type(a.get("pit", False)) is not bool:
            raise ScriptError("无线电或维修指令无效")
    return {"kick": 0, "guard": False, "boost": False, **a}


def press(state, events, workers, codes):
    """Optional race-day scripts only see a whitelisted public summary. No model calls."""
    unavailable = set()

    def line(k, func, data):
        if k in unavailable or func not in codes[k]:
            return ""
        source = ('"use strict";\nconst Date = undefined; Math.random = undefined;\n' + codes[k]
                  + f'\nJSON.stringify(typeof {func}==="function"?{func}({json.dumps(data)}):null);')
        try:
            text = evaluate_json(source, 2, workers[k])
            if isinstance(text, str):
                return " ".join(text.split())[:72].encode("utf-8", "ignore").decode()
        except (BadStrategy, ScriptError):
            unavailable.add(k)
        return ""

    board = state["scores"][-1]
    interviews = {}
    for row in board:
        k = row["seat"]
        if row["fault"]:
            continue
        data = {f: row[f] for f in ("seat", "place", "time", "hits", "points")}
        data.update(stage=state["turn"], falls=sum(e["seat"] == k and e["kind"] == "fall" for e in events),
                    blocks=sum(e["seat"] == k and e["kind"] == "block" for e in events))
        text = line(k, "interview", data)
        if text:
            interviews[k] = text
    state["interviews"] = interviews
    calls = []
    last = -4
    for e in events:
        if e["kind"] not in ("kick", "block", "fall", "out", "claim", "finish", "pit") or e["t"] < last + 4:
            continue
        last = e["t"]
        i = len(calls) % 2
        k = board[i]["seat"]
        item = {key: e.get(key) for key in ("kind", "seat", "other", "move", "t")}
        item["voice"] = ("play", "analyst")[i]
        calls.append(dict(**item, author=k, text=line(k, "comment", item) if len(calls) < 24 else ""))
    state["commentary"] = calls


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
        functions = "decide、interview、comment" if "mode" in view else "decide"
        feedback = ("这是另一条赛道上的本地试跑成绩，time 为秒，null 表示未完赛。"
                    f"根据结果修改你的策略，只输出完整的 {functions} 函数。\n" + json.dumps(trial, ensure_ascii=False))
        context += [{"role": "assistant", "content": draft}, {"role": "user", "content": feedback}]
    strategy.generate("moto", model, 1, context, check, save, review, budget)
