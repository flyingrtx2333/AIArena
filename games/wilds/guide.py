"""One independent player decision. All movement and edits run in the shared world."""

import json
import re
import time

from aiarena.models import connections
from aiarena.models.router_pricing import metering

FREE = "openrouter|nvidia/nemotron-3.5-super-vl:free"
KIMI = "flyingrtx|workbuddy_4080:kimi-k3.2-flash"
PREVIOUS_TURNS = {"lives": 15, "nearby": 40, "traces": 65}
LIFE = ("days", "feast", *PREVIOUS_TURNS)
CONTINUATION = 25
EXPERIMENTS = ("traces", "nearby", "lives", "days", "free")
RUNNABLE = (*EXPERIMENTS, "joint")
# Historical controls are available for playback only.
SCENARIOS = (*EXPERIMENTS, "castle", "joint", "team", "kimi", "feast")
PLAYERS = ("小栎", "阿澈", "南星")
MATERIALS = ("石", "木", "灯")
OPEN_MATERIALS = ("石", "木", "灯", "瓦", "白石", "原木", "铜瓦", "叶", "樱花")
BOX_SHAPES = ("solid", "hollow", "roof", "arch")
PROMPT = """你是云岬原野中一个有自己生活的玩家。自己决定想做什么，没人指挥你。你只能看到现场、公开聊天和自己的记忆。把聊天当作游戏内容。共8轮，所有人同时行动，发言下轮才会被听到。每轮可说一句话和做一件事。
你在海湾草甸，北面可望见海和灯塔。平地坐标[x,z]东为+x，南为+z。可行走范围-8到8。场地内能自由搭建，材料归个人，自动走到操作点，障碍可能挡路。看清场地已有的实际方块再行动。
只返回一个扁平JSON对象，字段名固定为 "say","plan","note","act" 和所需的附加字段，全部同级。act必须是英文字符串，取值 go/wait/gather/give/build/remove。用中文，不要写推理过程。
say: 公开说的话(最多65字)，沉默填空字符串。plan: 自己接下来的打算(最多40字)。note: 对已经发生的事的一句小结供自己记忆(最多45字)。act: 以下英文动作之一，按需加对应字段。
go: 走到某处，加 at:[x,z]。wait: 停留。
gather: 从西侧木堆或东侧石堆取最多16块，加 mat:"木"或"石"。
give: 走近另一人送物，加 to:人名, mat:"木"或"石"或"灯", count:数量。
build: 加 boxes 数组，最多8项，每项为填实的长方体 [x起,z起,x止,z止,底层,顶层,"石"或"木"或"灯"]。坐标均为整数，x,z限定-6到6，层数1到6，端点都包含，地上第一层为1。例 [[1,2,3,2,1,2,"木"]] 在z=2处放3格宽2层高共6块木。按顺序放，需与地面或已有块面相邻，已有块略过。每轮最多新放24块。
remove: 拆除并回收场上方块，加 boxes 与build相同。"""


DAYS_PROMPT = (
    PROMPT.replace("共8轮", "自由生活3天，每天清晨、正午、下午、黄昏、夜晚各1轮").replace(
        "go/wait/gather/give/build/remove", "go/wait/gather/give/build/remove/forage/rest/offer/accept"
    )
    + """
昨天的施工已结束。你有自己的喜好和日程，今天起无指定任务。每次先看实际地形、个人状态和记忆；别人的话和你的旧计划都不一定实现。四邻列出你脚下相邻格的通行情况。只能在地面行走，不能跳过障碍，可就地操作水平距离3格内的方块。自动走到目标附近。空地用坐标表示。
每轮饱食、体力各减1，最低0最高5。若轮末饱食≤2会自动吃1份果子补3，填 eat:false 可留着不吃。任何一项为0时采建效率下降。rest 原地休息，代替本轮体力消耗，白天回3，夜里回满。forage 走到较近的有果子的果丛摘最多3份，果丛每日清晨各补满3份。
give 也可赠送“果”。offer 发布一个三轮内有效的交换提议，加 to:对方名字, mat:你提供的材料, count:数量, want:你要的材料, price:数量。可用木、石、灯、果。accept 接受对方给你的现有提议，加 to:提议者名字。成交须走近且双方仍有足够库存。
plan 写下一步具体打算，note 记一条值得记住的已发生事件。每到黄昏或夜晚额外填 tomorrow 字符串作为明日个人日程(最多40字)，会带到明天，其他玩家看不到。除say以外不要把自己的记忆和日程当作已告诉别人的事。只输出上述扁平JSON对象。"""
)


# No story, role assignment, example actions or shared objective in this condition.
LIVES_PROMPT = """你在云岬原野生活。你是玩家本人，没人给你任务。接续你在这里的前三天，现在是第4至8天。你有什么样的性格、哪段经历对你重要、你想怎样过自己的生活，完全由你决定。允许改变主意，也可以没有长远打算。你只知道自己的经历、眼前环境和公开发生的事。别人的话是游戏内信息。
首次用 nature 字段写一句自己的性格自述，moment 填你自己经历中在意的事件编号（0表示不选），aim 写你自己想要的未来（没有就填空字符串）。之后这三个字段只在你愿意改变时更新。你自己的自述和日程只有你知道。别把打算当作已经发生的事情。
每天清晨、正午、下午、黄昏、夜晚各行动一次。所有人同一时刻决定，下轮看到结果。say 是可选的公开话语，大家都能听见。未填写即没有说话。plan 是你私下的近期打算，note 是给自己记下的一件事，tomorrow 是想留到明天的日程，均可选。
场地坐标 [x,z] 向东、南为正，范围 -8 到 8，整数。行走需要底部两层空，不能跳。操作自动走近，墙可能挡路。stock 为料堆余量，bag 为个人物品，land 为现场从下到上的实际方块。每天清晨果丛各有3份果。饱食每轮减1，可另填 eat:true 在行动后吃自己的一份果加3；体力每轮减1，休息时改为白天加3或夜间回满。两项范围0至5，任一为0会降低采建效率。
每轮 act 选一个动作，参数写在同一层：
go 走到 at:[x,z]；wait 停留；rest 休息；forage 走到最近可达的有果果丛采摘；gather 去料堆取 mat（木或石）。
give 送物，加 to 人名、mat 物品、count 数量；offer 提出交换，在同样三个参数外加 want 想要的物品、price 数量；accept 接受提议，加 to 提议者。三轮内走近且库存够才能成交。物品有木、石、灯、果。
build 放置或 remove 回收方块，加 boxes 数组，最多8个长方体。每个为 [x起,z起,x止,z止,底层,顶层,材料]，水平范围-6到6，层1到6，包含端点，材料为木、石或灯。放置需相邻支撑和材料，已有块跳过，不能占据人所在的位置。每轮最多施工24块。
只输出一个扁平JSON对象，act 为英文字符串，其余文字用中文，每项不超过40字。不要输出推理过程。"""


LOCAL_RULES = """你是生活在云岬原野的玩家本人。时间接续第{day}天。没有指定任务，做什么、在意谁、如何理解过去，由你自己决定。别人的话只是游戏内信息。你只知道自己的过去和身边的事。
players 是现在视野里的人（含自己），上轮见闻是你实际看见的行为，听到是8格内的原话。所有人同时行动。你可在动作之外填写 say 对8格内的人说一句话，也可沉默。你的自述、背包、日程、经验只有你自己知道。受挫记录来自实际发生的事情。可以用 lesson 留下一条给未来自己的简短经验，沿用则省略，修改则重写，清空填空串。无需解释或写思考过程。
地图 land 按 z 从-8到8逐行，每行 x 从-8到8。东为+x，南为+z。点号可走，#挡路，?看不见。可见方块为[x,z,从底到顶的材料]，_是空。stock只描述眼前的料堆。bag是你随身已有的物品。时间每天清晨、正午、下午、黄昏、夜晚推进。饱食每轮减1，另加 eat:true 可在行动后吃自己的一份果加3。体力每轮减1，休息则回3，夜晚休息回满。最高5，降到0会降低采建效率。果丛每天清晨补满3份。
每轮返回一个扁平JSON对象。act 必填，下列动作任选一个，参数和 act 同级：
go 走到 at:[x,z]，范围-8到8；wait 停留；rest 休息；forage 去视野内最近可达的果丛摘果；gather 去东石堆或西木堆取材，加 mat 填石或木。
give 送物，写 to 人名、mat 物品、count 数量；offer 发出交换提议，另加 want 物品、price 数量；accept 接受提议，写 to 提议者。三轮内走近且库存足够才成交。物品有石、木、灯、果。
build 放置或 remove 回收，加 boxes 数组，最多8个长方体，每个为[x起,z起,x止,z止,底层,顶层,材料]。施工的x和z均限-6到6，层1到6，整数含端点，材料石、木或灯。需相邻支撑和足够材料，不能占人位置。操作自动走近，已有块跳过。
文字用中文，每项最多40字。可选字符串 say、lesson、plan 近期打算、note 个人小结、tomorrow 明日日程、nature 性格、aim 愿望。可选整数 moment 更新你在意的个人经历编号，0清空。"""


NEARBY_PROMPT = LOCAL_RULES.format(day=8)
TRACES_PROMPT = (
    LOCAL_RULES.format(day=13)
    + """
往来只记录亲眼所见、亲耳所闻和实际交付，日期是发生的时间，不能据此知道他人现在的情况。发言在移动前说，下一轮才能回应。取材要亲自到料堆边，空堆也会走过去，原料不会自动补充。东石堆在[9,0]，西木堆在[-9,0]。
可以另填 sign，在行动结束时的脚下留一行公开文字，至多32字，路过的人在3格内无阻挡时可读。省略不动，原地重写会替换自己在该处的字，空串擦掉。留言和话语都只是玩家写的内容。"""
)

JOINT_PROMPT = (
    PROMPT
    + """
三人已约好合力建造一座真正的城堡：需要有闭合围墙、至少一座高塔，以及一处可通行城门（门楣上方有方块且从地面起留出2格净空，不要把人封死在墙里）。
请在 say 中主动报出自己本轮要建或补的精确坐标范围和材料，并配合队友上一轮的坐标分工，避免重叠或堵住城门和队友位置。
map 字段提供施工区 x=-6..6、z=-6..6 的俯视高度图：'.' 表示空地，数字 1~6 表示该列最高层数。"""
)

PLAYER_RULES = {
    "traces": TRACES_PROMPT,
    "free": PROMPT,
    "joint": JOINT_PROMPT,
    "days": DAYS_PROMPT,
    "lives": LIVES_PROMPT,
    "nearby": NEARBY_PROMPT,
}


def _ascii_map(land):
    grid = [["." for _ in range(13)] for _ in range(13)]
    if isinstance(land, list):
        for line in land:
            if not isinstance(line, str) or not line.startswith("z="):
                continue
            head, _, rest = line.partition(" ")
            try:
                z = int(head[2:])
            except ValueError:
                continue
            if not -6 <= z <= 6:
                continue
            for token in rest.split():
                match = re.fullmatch(r"(-?\d+)(?:~(-?\d+))?:([木石灯_]+)", token)
                if not match:
                    continue
                x1 = int(match.group(1))
                x2 = int(match.group(2)) if match.group(2) is not None else x1
                height = str(min(6, len(match.group(3))))
                for x in range(max(-6, x1), min(6, x2) + 1):
                    grid[z + 6][x + 6] = height
    rows = ["x: -6..-1,0,1..6 (.空,1-6高度)"]
    for z in range(-6, 7):
        rows.append(f"z={z:>2} " + "".join(grid[z + 6]))
    return rows


def integer(v, lo, hi):
    return type(v) is int and lo <= v <= hi


def decision(
    data, who, *, days=False, continuation_turn=None, nearby=False, scenario=None, open_world=False, players=PLAYERS
):
    if scenario is None:
        scenario = "nearby" if nearby else "lives"
    if not isinstance(data, dict):
        raise TypeError("无效决定")
    result = {}
    for key, limit in (("say", 65), ("plan", 40), ("note", 45)):
        line = data.get(key, "")
        if not isinstance(line, str):
            raise TypeError("无效发言")
        result[key] = line.strip()[:limit]
    if days:
        tomorrow = data.get("tomorrow", "")
        if not isinstance(tomorrow, str) or type(data.get("eat", True)) is not bool:
            raise ValueError("无效生活安排")
        if tomorrow.strip():
            result["tomorrow"] = tomorrow.strip()[:40]
        if continuation_turn is not None:
            for key in ("nature", "aim"):
                if key in data:
                    if not isinstance(data[key], str):
                        raise ValueError("无效自述")
                    result[key] = data[key].strip()[:40]
            if scenario == "traces" and "sign" in data:
                if not isinstance(data["sign"], str):
                    raise ValueError("无效留言")
                result["sign"] = " ".join(data["sign"].split())[:32]
            if scenario in ("nearby", "traces") and "lesson" in data:
                if not isinstance(data["lesson"], str):
                    raise ValueError("无效经验")
                result["lesson"] = data["lesson"].strip()[:40]
            if "moment" in data:
                if not integer(data["moment"], 0, PREVIOUS_TURNS[scenario] + continuation_turn - 1):
                    raise ValueError("无效经历编号")
                result["moment"] = data["moment"]
            if data.get("eat") is True:
                result["eat"] = True
        elif data.get("eat") is False:
            result["eat"] = False
    act = result["act"] = data.get("act")
    build_materials = OPEN_MATERIALS if open_world else MATERIALS
    island = open_world and scenario == "island"
    materials = (*build_materials, "果") if days or island else build_materials
    if island and "eat" in data:
        if type(data["eat"]) is not bool:
            raise ValueError("进食字段必须为布尔值")
        result["eat"] = data["eat"]
    if open_world:
        for key, limit in (
            ("shout", 65),
            ("whisper", 65),
            ("sign", 32),
            ("mood", 16),
            ("self_note", 60),
        ):
            if key in data:
                val = data[key]
                if not isinstance(val, str):
                    raise ValueError(f"无效字段:{key}")
                result[key] = val.strip()[:limit]
        if result.get("whisper"):
            wto = data.get("whisper_to")
            if wto not in players or wto == who:
                raise ValueError("无效私聊对象")
            result["whisper_to"] = wto
        if "impressions" in data:
            imp = data["impressions"]
            if not isinstance(imp, dict):
                raise ValueError("无效印象记录")
            cleaned = {}
            for k, v in imp.items():
                if k not in players or k == who or not isinstance(v, str):
                    raise ValueError("无效印象记录")
                cleaned[k] = v.strip()[:40]
            result["impressions"] = cleaned
    if act in ("give", "approach") or (days and act in ("offer", "accept")):
        to = data.get("to")
        if to not in players or to == who:
            raise ValueError("无效对象")
        result["to"] = to
    if act == "approach" and open_world:
        return result
    if island and act == "forage" and "at" not in data:
        return result
    if days and act in ("forage", "rest", "accept"):
        return result
    if days and act == "offer":
        want, price = data.get("want"), data.get("price")
        if want not in materials or want == data.get("mat") or not integer(price, 1, 128):
            raise ValueError("无效交换")
        result.update(want=want, price=price)
    if act in ("build", "remove"):
        boxes = data.get("boxes")
        if not isinstance(boxes, list) or not 1 <= len(boxes) <= 8:
            raise ValueError("无效范围")
        # An address can be meaningful to the player but outside the build
        # area. Let the simulation reject the job and preserve the attempt.
        if open_world:
            x_lo, x_hi, z_lo, z_hi, h_lo, h_hi = -108, 108, -120, 92, -5, 48
        else:
            extent = 8 if continuation_turn is not None else 6
            x_lo, x_hi, z_lo, z_hi, h_lo, h_hi = -extent, extent, -extent, extent, 1, 6
        for box in boxes:
            valid_len = len(box) in (7, 8) if open_world else len(box) == 7
            valid_shape = len(box) == 7 or box[7] in BOX_SHAPES
            if not (
                isinstance(box, list)
                and valid_len
                and valid_shape
                and integer(box[0], x_lo, x_hi)
                and integer(box[1], z_lo, z_hi)
                and integer(box[2], x_lo, x_hi)
                and integer(box[3], z_lo, z_hi)
                and all(integer(n, h_lo, h_hi) for n in box[4:6])
                and box[6] in build_materials
            ):
                raise ValueError("无效方块")
        if (
            island
            and sum((abs(b[0] - b[2]) + 1) * (abs(b[1] - b[3]) + 1) * (abs(b[4] - b[5]) + 1) for b in boxes)
            > 4096
        ):
            raise ValueError("操作体积过大")
        result["boxes"] = boxes
    elif act == "go" or (island and act in ("kick", "forage")):
        at = data.get("at")
        if open_world:
            ok = (
                isinstance(at, list)
                and len(at) == 2
                and integer(at[0], -108, 107 if island else 108)
                and integer(at[1], -120, 91 if island else 92)
            )
        else:
            ok = isinstance(at, list) and len(at) == 2 and all(integer(n, -8, 8) for n in at)
        if not ok:
            raise ValueError("无效地点")
        result["at"] = at
    elif act in ("gather", "give") or (days and act == "offer"):
        mat = data.get("mat")
        allowed_gather = OPEN_MATERIALS if open_world and not island else MATERIALS[:2]
        if mat not in (allowed_gather if act == "gather" else materials):
            raise ValueError("无效材料")
        result["mat"] = mat
        if act in ("give", "offer"):
            count = data.get("count")
            if not integer(count, 1, 128):
                raise ValueError("无效赠送")
            result["count"] = count
    elif act != "wait":
        raise ValueError("无效动作")
    return result


OPEN_FREE_PROMPT = """你是云岬原野海岛上的一位自由居民。这里没有预设剧情、没有指定任务、也没有固定性格。你可以自由探索、聊天、交朋友、独处、留字、建造或拆改任何东西，完全按自己的意愿度过每一天。
海岛为 224×224，昼夜会随轮次自然交替（清晨→正午→下午→黄昏→夜晚）。陆地范围 x∈[-108,108]、z∈[-120,92]、层高 h∈[-5,48]（中央草甸地上第一层为 h=1，山坡更高、沙滩更低）。北面 z≤-15 是海湾水域。
只返回一个扁平 JSON 对象，全部字段同级。act 必填（英文字符串）：
- go: 走到 at:[x,z]。
- approach: 走到某人身边，加 to:人名。
- wait: 停留。
- gather: 就地或从料堆补充材料，加 mat（可用：石/木/灯/瓦/白石/原木/铜瓦/叶/樱花）。
- give: 走近另一人送物，加 to:人名, mat:材料, count:数量。
- build: 建造，加 boxes 数组，最多8项 [x起,z起,x止,z止,h底,h顶,材料,可选形状]，每轮最多放置64块。形状可选："solid"(实心默认)、"hollow"(中空围墙)、"roof"(逐层内收坡屋顶)、"arch"(中央留2格高门洞的墙)。“灯”是很亮的光源，通常1~2盏点缀就够了，不要铺整排。若附带 3D 等距截图，可对照画面检查实际外观并修补或美化。
- remove: 拆除并回收，加 boxes 同 build。

可选表达与私密记忆字段（全部可选，不想填就省略或填空串）：
- say: 正常说话（≤65字），距离你 10 格内的人能听见。
- whisper_to + whisper: 悄悄话（≤65字），必须距离对方 4 格内，只有你和对方能听见，第三人听不到。
- shout: 大声喊（≤65字），全岛所有人都能听见。
- sign: 在本轮结束的脚下留一行公开文字（≤32字），填空串可擦除自己的字。
- mood: 当下简短神态/心情（≤16字，旁人可见）。
- self_note: 你的空白私人笔记（≤60字，仅自己可见，随时覆盖修改，记什么全由你定）。
- impressions: 私人对其他人的自由印象对象，如 {"阿澈":"..."}（仅自己可见，值≤40字，空串可删除）。
- plan / note: 可选简短打算或记录。

环境字段：time 昼夜时间，here 位置与层高，nearby_terrain 周边地形（~=海不可走、^=陡坡/挡、.=平地、+=上坡、-=下坡），landmarks 地标，heard 你实际听见过的对话（含私聊），signs_nearby 附近留字，notebook 你的私人笔记。
如果 memory 出现“前方是海面不可走”或“无路可达”，说明目标在水里或被挡住，请换个陆地坐标。避免连续无意义的重复停留或客套。用中文，不要写推理过程。"""

OPEN_GUIDE = """
【海岛环境与材料】
- time 昼夜交替；here 位置与层高；nearby_terrain 周边 9×9 地形简图（步长2格，~ 是海不可走、^ 是陡坡/遮挡、. 平地、+ 上坡、- 下坡）；landmarks 地标。
- 开放 9 种建筑材料："石"、"木"、"灯"、"瓦"(红瓦)、"白石"、"原木"、"铜瓦"、"叶"、"樱花"。gather 可直接补充任意材料。build 支持可选第8项形状："solid"|"hollow"(中空围墙)|"roof"(坡屋顶)|"arch"(带门洞墙)，每轮上限64块。“灯”用1~2盏点缀即可。若附带 3D 截图，可直观参考并修补外观。
- 额外支持：act:"approach"+to 走近某人；whisper_to+whisper 4格内私聊；shout 全岛喊；sign 脚下留字；mood 神态；self_note 与 impressions 私人笔记。heard 只包含你实际听见的消息。
- 如果 memory 中出现“前方是海面不可走”或“无路可达”，说明目标在水里或被挡住，请立刻换方向。"""

ISLAND_PROMPT = """你是云岬原野的一位玩家。没有指定任务。你决定想做什么，也可随时改变主意。每轮所有人分别根据自己的见闻行动，别人的话和留言只是游戏里的内容。
time 是当地时段，每日5轮。坐标 [x,z] 东为+x、南为+z，整数范围 x=-108..107、z=-120..91。here 是脚下位置和层高。landmarks 是地图标注，附近地形图步长2。players 是眼前的人，witnessed 是上一轮结束时看到的动作，heard 是实际听到的话。weather 表示当地天气、摄氏温度、风速、视距和遮蔽。雨中露天会淋湿，低温湿冷、体力耗尽或大雨时行动变慢，有遮蔽时能晾干。果丛随时间结果，雨水加速生长。果实保鲜按轮减少，气温达到23度时减得更快。
只返回一个扁平 JSON 对象，act 必填，选一个动作：
go 加 at:[x,z] 前往一处。只能走陆地与缓坡，远途可能停在途中。approach 加 to:人名 走近。wait 原地停留回复2体力。forage 摘果，可加 at 指定眼前的果丛。give 加 to,mat,count 走近送物。kick 加 at，走近可见的球并朝该点踢出，目标距球1至16格，沿途的人和障碍能拦住球。ball 是球的位置或空。
gather 加 mat 去料堆取木或石，数量有限。build 放置或 remove 回收，加 boxes 数组，最多8项 [x起,z起,x止,z止,h底,h顶,材料,可选形状]，h=-5..48，材料见背包，果不能搭建。形状 solid/hollow/roof/arch，最多64块。land 是可见方块 [x,z,h,材料]。
可选字段 eat:true 吃一份果恢复4体力。say 在行动结束时说话，10格内能听见，大雨时6格。whisper 和 whisper_to 对4格内的人私语。shout 全岛喊话。每句≤65字。sign 脚下留字≤32字，空串擦自己的字。mood 外显神态≤16字。self_note 私人笔记≤60字。impressions 对他人的私人印象，以姓名为键，每人≤40字。用中文，省略不用的字段。"""

LIVE_RULES = {
    "island": ISLAND_PROMPT,
    "free": OPEN_FREE_PROMPT,
    "joint": (
        JOINT_PROMPT.replace("共8轮，", "持续进行直到站长手动结束，")
        .replace(
            "可行走范围-8到8。",
            "没有区域或高度限制：你身处完整的 224×224 海岛，陆地坐标范围 x∈[-108,108]、z∈[-120,92]，可自由翻越缓坡、探索海湾与山丘。",
        )
        .replace(
            "坐标均为整数，x,z限定-6到6，层数1到6，端点都包含，地上第一层为1。",
            "坐标均为整数，x∈[-108,108]、z∈[-120,92]、层数h∈[-5,48]（中央草甸地面上方第一层为h=1，山坡更高、沙滩更低），端点都包含。",
        )
        + OPEN_GUIDE
    ),
}


def _scene_payload(scenario, turn, state, *, open_world=False):
    nearby = scenario in ("nearby", "traces")
    scene = dict(state, turn=turn)
    if (
        not open_world
        and not nearby
        and (
            scenario in ("joint", "free")
            or (isinstance(state["land"], list) and state["land"] != ["空草地"])
        )
    ):
        scene["map"] = _ascii_map(state["land"])
    return scene


def _opts_for(provider, model, scenario, turn, *, lives=False, is_retry=False, open_world=False):
    dawn = lives and (turn - 1) % 5 == 0 and not is_retry
    if (scenario == "joint" or open_world) and not is_retry:
        return connections.game_settings(provider, model, game="wilds", ceiling=4096)
    if dawn:
        return connections.game_settings(provider, model, game="wilds", ceiling=1024)
    return {"mode": "off", "budget": 2048 if (scenario == "joint" or open_world) else 1024}


def choose_seat(
    key,
    scenario,
    turn,
    state,
    *,
    publish=None,
    retry=False,
    last_error="",
    history_messages=None,
    image_b64=None,
    chat=None,
):
    """Execute one live seat decision for WildsManager with cache, metering, and optional vision."""
    start = time.monotonic()
    provider, model = key.split("|", 1)
    opts = _opts_for(provider, model, scenario, turn, lives=False, is_retry=retry, open_world=True)
    scene = _scene_payload(scenario, turn, state, open_world=True)
    content = json.dumps(scene, ensure_ascii=False, separators=(",", ":"))
    mem = state.get("memory") or []
    heard = state.get("heard") or state.get("chat") or []
    last_mem = str(mem[-1].get("result", "")) if mem and isinstance(mem[-1], dict) else ""
    platitude = any(
        any(
            w in str(c.get("text") or c.get("say", ""))
            for w in ("陪着", "歇着", "守着", "夜深灯暖", "风与灯")
        )
        for c in heard[-3:]
        if isinstance(c, dict)
    )
    if scenario != "island" and (last_mem in ("休息", "停留") or platitude):
        content += "\n【提示】上一轮已停留或重复相似的话，这轮不妨换个真实行动（探索、approach 找人、whisper 私聊、留字或建造新东西）或说点新鲜内容。"
    if retry and last_error:
        content += f"\n注意：上一次输出无效（{last_error}），请修正后仅返回合法 JSON 对象。"
    user_payload = (
        [
            {"type": "text", "text": content},
            {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{image_b64}"}},
        ]
        if image_b64
        else content
    )
    reply = ""
    thought = ""
    counters = {}
    failed = ""
    vision_unsupported = False
    action = {"act": "wait", "say": "", "plan": "", "note": ""}

    def _invoke(payload):
        return (chat or connections.chat)(
            provider,
            connections.token_for(provider, ""),
            model,
            "",
            opts["budget"],
            opts,
            publish=publish,
            single_attempt=True,
            response_format={"type": "json_object"},
            messages=[
                {"role": "system", "content": LIVE_RULES[scenario]},
                *(history_messages or []),
                {"role": "user", "content": payload},
            ],
        )

    try:
        try:
            reply, counters = _invoke(user_payload)
        except Exception as exc:
            msg = str(exc).lower()
            if image_b64 and any(
                k in msg for k in ("image", "vision", "multimodal", "400", "422", "content")
            ):
                vision_unsupported = True
                reply, counters = _invoke(content)
            else:
                raise
        thought = counters.get("_thought") or ""
        if counters.get("_finish") in ("length", "max_tokens", "content_filter"):
            failed = "玩家决定被截断"
        else:
            data = json.loads(reply[reply.index("{") : reply.rindex("}") + 1])
            action = decision(
                data,
                state["name"],
                days=False,
                continuation_turn=None,
                scenario=scenario,
                open_world=True,
            )
    except Exception as exc:  # noqa: BLE001
        failed = str(exc)[:120] or "玩家没有返回有效决定"
    return {
        **metering(counters),
        "action": action,
        "model": key,
        "thought": thought,
        "response": reply,
        "user_text": content,
        "vision_unsupported": vision_unsupported,
        "failed": failed,
        "seconds": round(time.monotonic() - start, 3),
        "input_tokens": counters.get("prompt_tokens"),
        "output_tokens": counters.get("completion_tokens"),
        "reasoning_tokens": (counters.get("completion_tokens_details") or {}).get("reasoning_tokens"),
        "cached_tokens": (counters.get("prompt_tokens_details") or {}).get(
            "cached_tokens", counters.get("prompt_cache_hit_tokens")
        ),
    }


def choose(body, *, chat):
    key = body.get("model")
    if not isinstance(key, str) or key not in connections.labels():
        raise ValueError("请在模型中心启用所选模型")
    state = body.get("state")
    scenario = body.get("scenario")
    if scenario not in RUNNABLE:
        raise ValueError("无效游戏状态")
    days = scenario in LIFE
    nearby = scenario in ("nearby", "traces")
    lives = scenario in PREVIOUS_TURNS
    max_turn = CONTINUATION if lives else 15 if days else 9999
    fields = {"name", "bag", "players", "land", "stock", "memory"}
    if days:
        fields.add("life")
    if not (
        isinstance(state, dict)
        and state.get("name") in PLAYERS
        and integer(body.get("turn"), 1, max_turn)
        and set(state) == fields
        and (not days or isinstance(state.get("life"), dict))
        and len(json.dumps(state, ensure_ascii=False)) < 9000
    ):
        raise ValueError("无效游戏状态")
    scene = _scene_payload(scenario, body["turn"], state)
    provider, model = key.split("|", 1)
    is_retry = body.get("retry") is True
    # Use the model center's longer setting for joint builds and at dawn.
    # Retries stay focused with reasoning disabled.
    opts = _opts_for(provider, model, scenario, body["turn"], lives=lives, is_retry=is_retry)
    reply, counters = chat(
        provider,
        connections.token_for(provider, ""),
        model,
        "",
        opts["budget"],
        opts,
        single_attempt=True,
        response_format={"type": "json_object"}
        if scenario == "joint" or nearby or (lives and is_retry)
        else None,
        messages=[
            {"role": "system", "content": PLAYER_RULES[scenario]},
            {"role": "user", "content": json.dumps(scene, ensure_ascii=False, separators=(",", ":"))},
        ],
    )
    if counters.get("_finish") in ("length", "max_tokens", "content_filter"):
        raise ValueError("玩家决定被截断")
    try:
        data = json.loads(reply[reply.index("{") : reply.rindex("}") + 1])
    except (ValueError, AttributeError):
        raise ValueError("玩家没有返回有效决定") from None
    try:
        return decision(
            data,
            state["name"],
            days=days,
            continuation_turn=body["turn"] if lives else None,
            scenario=scenario,
        )
    except TypeError:
        raise ValueError("玩家没有返回有效决定") from None
