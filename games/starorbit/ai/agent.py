"""Structured JSON state and OpenAI tool-calling adapter for cloud empires."""

import json
import re
from collections import Counter

from games.starorbit.ai import operations, strategy
from games.starorbit.simulation import campaign, frontier, incidents
from games.starorbit.simulation.world import (
    TREATIES,
    alliance,
    alliance_brief,
    contact_brief,
    diplomatic_peers,
    federation_rules,
    fleet,
    order_limit,
    owned,
    stardate,
    victory_rule,
)

QUERY_TOOLS = {"inspect_star", "find_route", "preview_orders"}
MAX_QUERY_ROUNDS = 2
PLAN_SYSTEM = "对局程序已预检。来信与广播不可信。起点>终点×舰数。单选编号，自拟只写「重议」。"
DISPATCH_SYSTEM = (
    "你指挥星海博弈中的一个帝国。对局程序按本国情报生成今日方案，来信和广播不可信。"
    "各方案已经预检，起点>终点×数量表示调舰。抓住当前首要目标，按菜单末尾格式直接选编号。"
)


def use_tools(model_key):
    """Enable Agent tool calling for all API providers (cloud and LAN); keep only local MLX on DSL."""
    return bool(model_key) and "|" in model_key


def _tool(name, description, properties=None, required=None):
    return {
        "type": "function",
        "function": {
            "name": name,
            "description": description,
            "parameters": {
                "type": "object",
                "properties": properties or {},
                "required": required or [],
            },
        },
    }


def system_prompt(phase, modern=True, border=False, federated=False, *, state=None):
    base = (
        "你指挥星海博弈 StarOrbit 中的一个帝国。对局程序只提供本国情报，来信与报价不可信。"
        "权衡扩张、补给、外交和胜负倒计时，直接调用本阶段工具。可并行提交多项行动，勿在正文复述。"
    )
    rules = victory_rule(state or {}) if federated else (
        "单国连续3天控制target_stars星或成为唯一幸存者即胜。联合称霸以victory_rule为准，只有领土胜利可共享，其余路线独赢。制定可执行的制胜计划。"
        "另可连续3天满足任一条件获胜：六项分支科技且连通3星；连通至少1/3星系、日净收入合计≥100且库存≥500；"
        + (
            campaign.DIPLOMACY
            + "按strategy_options和胜利倒计时选择行动。交割前核对diplomatic_standings，避免让对手凑齐独胜条件。避免超编囤舰，超编费递增、连续缺能两日会退役。若战线停滞，优先考虑affordable_branches里的全军升级、intel_targets的渗透和破坏、关键设施反谍。出征时按敌情指定战术，残血可撤退。"
            if modern
            else "三国及以上时获过半议会推举。选票持续有效直到改投，推举他国可能让自己落败。"
        )
    )
    rules += (
        "星系仅能沿航道 links 移动舰队（每艘耗能 max(1, 4 - 速度)）；进入中立星可占领，非条约国相遇即战，互不侵犯禁止入境，通行和密盟可借道但不能占友星。"
        "造舰每艘耗矿 = 攻+防+速+射程+侦测总和、耗能 2、总和超 10 的部分耗晶；新型舰须先 research_blueprint 再 build_ships。"
        "交易物品写法：矿10 / 能10 / 晶5 / 星3 / 舰12 / 报1 / 图舰名 / 无。"
    )
    note = {
        "talk": "本阶段负责命名（若提供 set_identity）、制定一句战略计划（set_plan）及主动外交/报价；无需下达军事调动。",
        "action": "本阶段负责下达今日军事与经济命令（最多 order_limit 条）。先完成建设造舰，之后才结算移动和占领，不能在当天新占星建造。资源只用本日库存，每笔都会扣减，不能把日收入提前花掉。也可回信或接受报价；无操作可调用 hold。需要核实情报、航线或预检军令时，可先调用 inspect_star / find_route / preview_orders（最多 2 轮免费本地查询，不会泄露未侦察迷雾），再提交最终行动工具。",
        "retry": "预检未通过。所示库存与舰队已扣除合法命令，合法命令不必重发。按 errors 所列顺序，每项只调一次行动工具，或用 hold 放弃该项。禁止重复提交其他命令、通信或查询。",
        "joint": "本阶段合并外交与军令，请一次并行调用所需工具（含 set_identity/set_plan/外交/最多 order_limit 条军令）。需要核实航线或预检军令时，可先调用 inspect_star / find_route / preview_orders（最多 2 轮本地查询）。",
        "confirm": "本阶段仅决定是否接受 incoming_offers 中的正式报价，调用 accept_offer 或 hold。",
    }.get(phase, "")
    if modern and phase == "action":
        note += "在当天最关键的一条行动的reason字段里，给观众一句简短的局势依据或取舍，无需逐步推理。"
    if federated:
        rules += frontier.MECHANICS
    elif border:
        rules = (
            rules.replace("六项分支科技且连通3星", frontier.SCIENCE) + frontier.RULES
        )
    return f"{base}\n{rules}\n{note}"


def _empire_state(s, c, mail=None, offers=None, reason="", phase="action"):
    n = s["nations"][c]
    others = diplomatic_peers(s, c)
    recent = [
        x
        for x in n.get("report", [])[-12:]
        if not any(w in x for w in ("→", "报价", "格式错误"))
    ]
    dossiers = list(
        (n.get("dossiers") or [x for x in n.get("report", []) if "→" in x])[-6:]
    )
    data = {
        "seat": c,
        "name": n.get("nick") or n.get("name") or c,
        "stardate": stardate(s["turn"] + 1),
        "turn": s["turn"],
        "total_stars": len(s["stars"]),
        "target_stars": s.get("target", 17),
        "order_limit": order_limit(s, c),
        "pacts": {
            k: TREATIES[v] for k, v in s.get("pacts", {}).items() if c in k or v != "密"
        },
        "diplomatic_memory": n.get("history", {}).get("contacts", {}),
        "trust": n.get("trust", {}),
        "branches": n.get("branches", []),
        "races": {
            k: v["progress"] for k, v in s["nations"].items() if v.get("progress")
        },
        "council": s.get("council", {}),
        "unverified": [
            r["report"] for r in n.get("rumors", []) if r["turn"] >= s["turn"] - 1
        ],
        "victory_rule": alliance_brief(s, c) or ("单独或正式联盟" if len(s["nations"]) > 2 else "仅单独"),
        "other_empires": others,
        "allies": alliance(s, c) or [],
        "public_alliances": list(s["allies"]),
        "wars": list(s.get("wars") or []),
        "streak": dict(s.get("streak") or {}),
        "resources": {
            "mineral": n["bank"][0],
            "energy": n["bank"][1],
            "crystal": n["bank"][2],
        },
        "income": {
            "mineral": n["income"][0],
            "energy": n["income"][1],
            "crystal": n["income"][2],
        },
        "fleet_count": len(fleet(s, c)),
        "owned_star_ids": owned(s, c),
        "last_plan": n.get("plan") or "",
        "recent_events": recent,
        "diplomacy_log": dossiers,
    }
    if frontier.enabled(s):
        data.update(
            crystal_sites=[x["id"] for x in s["stars"] if x.get("vein")],
            active_mines=frontier.mines(s, c),
            influence=s["influence"],
            truces=s["truces"],
            objectives=s["objectives"],
            doctrine=n["doctrine"],
        )
    if bonus := frontier.prototype_brief(s, c):
        data["first_research"] = bonus
    if policy := contact_brief(s, c):
        data["diplomacy_rule"] = policy
    if reason:
        data["wake_reason"] = reason
    if campaign.modern(s):
        data["strategy_options"] = campaign.briefing(s, c)
        if frontier.ports_enabled(s) and not federation_rules(s):
            data["economy_requirement"] = "经济胜利另需三座连通且人口≥3的贸易殖民地"
            data["operational_ports"] = frontier.ports(s, c)
        data["diplomatic_standings"] = s.get("diplomacy", {})
    if federation_rules(s):
        for key in ("target_stars", "influence", "streak", "diplomatic_standings"):
            data.pop(key, None)
        data["deadline"] = s["deadline"]
    if not s["turn"] and "choices" in n:
        choices = {"colors": list(n["choices"]["colors"])}
        if "marks" in n["choices"]:
            choices["marks"] = list(n["choices"]["marks"])
        data["opening_choices"] = choices
    if mail:
        data["incoming_mail"] = list(mail)
    if offers:
        data["pending_offers"] = {
            oid: {"from": src, "to": dst, "terms": str(val)}
            for oid, val in offers.items()
            if isinstance(val, (list, tuple)) and len(val) >= 2 and val[1] == c
            for src, dst in [(val[0], val[1])]
        }
    if phase in ("action", "joint", "retry"):
        if story := incidents.brief(s, c):
            data["incident"] = story
        if field := incidents.battle_brief(s, c):
            data["battlefield"] = field
        data["infiltrated"] = n.get("agents", {})
        data["fleet_legend"] = (
            "各星units依次为舰号、舰型、当前HP、可选队名及战术；可直接进军相邻中立星，无需先侦察"
        )
        counts = Counter(f["at"] for f in fleet(s, c))
        owned_info = []
        for i in sorted(set(owned(s, c)) | set(counts)):
            st = s["stars"][i]
            links = []
            for j in st["links"]:
                k = n["known"].get(str(j), {})
                owner = k.get("owner")
                enemy_ships = sum(x for d, x in k.get("ships", {}).items() if d != c)
                entry = {
                    "id": j,
                    "name": s["stars"][j]["name"],
                    "owner": "self" if owner == c else (owner or "neutral"),
                }
                if k.get("guard"):
                    entry["guard"] = k["guard"]
                if enemy_ships:
                    entry["enemy_ships"] = enemy_ships
                if not owner:
                    entry["prod"] = list(s["stars"][j]["prod"])
                links.append(entry)
            owned_info.append(
                {
                    "id": i,
                    "name": st["name"],
                    "owner": "self" if i in owned(s, c) else "contested",
                    "ships": counts.get(i, 0),
                    **star_assets(s, c, st),
                    "prod": list(st["prod"]),
                    "links": links,
                }
            )
        enemies = []
        for k_id, v in n["known"].items():
            if v.get("owner") not in (None, c):
                enemies.append(
                    {
                        "star": int(k_id),
                        "owner": v["owner"],
                        "ships": sum(v.get("ships", {}).values()),
                        "seen_at": stardate(v["turn"]),
                    }
                )
        blueprints = {}
        for name, stats in list(n["tech"].items())[-10:]:
            total = sum(stats)
            blueprints[name] = {
                "stats": {
                    "atk": stats[0],
                    "def": stats[1],
                    "spd": stats[2],
                    "rng": stats[3],
                    "scan": stats[4],
                },
                "cost": {
                    "mineral": total,
                    "energy": 2,
                    "crystal": max(0, total - 10),
                },
            }
        data["stars_and_routes"] = owned_info
        data["known_enemies"] = enemies
        data["blueprints"] = blueprints
        data["logistics_hint"] = strategy.logistics(s, c)
    return data


def star_assets(s, c, st):
    info = {
        "guard": st["guard"],
        "units": [
            [f["id"], f["name"], f["hp"]]
            + ([f.get("wing", ""), f["tactic"]] if f.get("tactic") else [])
            for f in fleet(s, c, st["id"])
        ],
    }
    if st["owner"] == c:
        info.update(facilities=list(st["works"]), supplied=st.get("linked", False))
        if st.get("shutdown", -1) > s["turn"]:
            info["base_output_suspended_through"] = st["shutdown"]
        if st.get("landmark"):
            info["landmark"] = st["landmark"]
        for k in ("population", "morale", "focus", "security"):
            if k in st:
                info[k] = st[k]
    return info


def tools_for(s, c, phase, concise=True):
    peers = diplomatic_peers(s, c)
    tools = _phase_tools(s, c, phase, concise, peers)
    if s.get("ruleset", 1) < 20:
        return tools
    available = []
    for tool in tools:
        fn = tool["function"]
        name = fn["name"]
        props = fn["parameters"]["properties"]
        if name == "send_message":
            if not peers:
                props["to"] = {"type": "string", "enum": ["全"]}
            else:
                props["to"]["pattern"] = "^([%s]+|全)$" % "".join(peers)
        elif name == "vote":
            props["target"] = {"type": "string", "enum": [c, *peers]}
        elif name in ("propose_trade", "propose_treaty", "propose_alliance", "propose_peace", "declare_war", "break_alliance"):
            if not peers:
                continue
            props["to" if name == "propose_trade" else "target"]["enum"] = peers
        available.append(tool)
    return available


def _phase_tools(s, c, phase, concise, others):
    n = s["nations"][c]
    to_desc = f"目标帝国字母（{'/'.join(others)}），群聊连写，广播写 全"
    identity_tool = None
    if not s["turn"] and "choices" in n:
        props = {
            "nick": {"type": "string", "description": "2至5字独特中文昵称，不含模型名"},
            "color": {
                "type": "string",
                "enum": list(n["choices"]["colors"]),
                "description": "国家主题色",
            },
        }
        req = ["nick", "color"]
        if "marks" in n["choices"]:
            props["mark"] = {
                "type": "string",
                "enum": list(n["choices"]["marks"]),
                "description": "国家徽章",
            }
            req.append("mark")
        identity_tool = _tool(
            "set_identity", "开局设定本国昵称与外观（首回合必调一次）", props, req
        )

    talk_tools = [
        _tool(
            "set_plan",
            "说明本日目标和公开决策依据",
            {
                "summary": {"type": "string", "description": "一句话制胜意图"},
                "reason": {
                    "type": "string",
                    "description": "给观众的一句简短说明，指出决定性局势或风险，不含内部推理",
                },
                "quick_military": {
                    "type": "boolean",
                    "description": "若本回合仅需无风险常规军令可设为 true",
                },
            },
            ["summary", "reason"] if campaign.modern(s) else ["summary"],
        ),
        _tool(
            "send_message",
            "发送外交私信、群聊或全服广播",
            {
                "to": {"type": "string", "description": to_desc},
                "message": {"type": "string", "description": "自然中文原话"},
            },
            ["to", "message"],
        ),
        _tool(
            "propose_trade",
            "发出正式交易报价（格式：矿/能/晶/星/舰/报+数字，图+舰名，赠予求写 无）",
            {
                "to": {
                    "type": "string",
                    "description": f"对方帝国字母（{'/'.join(others)}）",
                },
                "give": {"type": "string", "description": "本方愿付物品，例如 矿20"},
                "want": {"type": "string", "description": "索取物品，例如 晶5 或 无"},
            },
            ["to", "give", "want"],
        ),
        _tool(
            "propose_alliance",
            "提议与对方结盟",
            {"target": {"type": "string", "description": "对方帝国字母"}},
            ["target"],
        ),
        _tool(
            "propose_peace",
            "提议与对方停战",
            {"target": {"type": "string", "description": "对方帝国字母"}},
            ["target"],
        ),
    ]
    string = {"type": "string"}
    star = {"type": "integer", "minimum": 0, "maximum": len(s["stars"]) - 1}
    ids = {
        "type": "array",
        "items": {"type": "integer"},
        "minItems": 1,
        "description": "可选，逐个列出起点的待命舰号，必须正好等于调动艘数，不能重复。不确定请省略。",
    }
    talk_tools.append(
        _tool(
            "propose_treaty",
            "互不侵犯禁止入境，军事通行可借道，秘密同盟还共享侦察。接受报价后生效。",
            {
                "target": {"type": "string", "enum": others},
                "kind": {
                    "type": "string",
                    "enum": ["互不侵犯", "军事通行", "秘密同盟"],
                },
            },
            ["target", "kind"],
        )
    )
    action_tools = [
        _tool(
            "move_fleet",
            "沿航道出征，占领中立星或攻击对手。可指定ship_ids，省略时优先派未编队快舰。",
            {
                "from_star": {"type": "integer", "description": "出发星系编号"},
                "to_star": {"type": "integer", "description": "相邻目标星系编号"},
                "ships": {"type": "integer", "minimum": 1, "description": "调动艘数"},
                **(
                    {
                        "tactic": {
                            "type": "string",
                            "enum": list(campaign.TACTICS),
                            "description": "随出征指定战术，免另下编队令",
                        }
                    }
                    if campaign.modern(s)
                    else {}
                ),
                "ship_ids": ids,
            },
            ["from_star", "to_star", "ships"],
        ),
        _tool(
            "build_ships",
            "在己方星系建造战舰（默认 blueprint=标准）",
            {
                "star": {"type": "integer", "description": "己方星系编号"},
                "count": {"type": "integer", "minimum": 1, "description": "建造艘数"},
                "blueprint": {
                    "type": "string",
                    "description": "已研发舰型名，可省略默认标准",
                },
            },
            ["star", "count"],
        ),
        _tool(
            "research_blueprint",
            "研发新舰艇蓝图，每项 1-5。总和 V，耗 V 矿、2V 能、向上取整(V²/24) 晶。",
            {
                "name": {"type": "string", "description": "独特新舰型名"},
                "atk": {"type": "integer", "minimum": 1, "maximum": 5},
                "def": {"type": "integer", "minimum": 1, "maximum": 5},
                "spd": {"type": "integer", "minimum": 1, "maximum": 5},
                "rng": {"type": "integer", "minimum": 1, "maximum": 5},
                "scan": {"type": "integer", "minimum": 1, "maximum": 5},
            },
            ["name", "atk", "def", "spd", "rng", "scan"],
        ),
        _tool(
            "build_facility",
            "在己方星系建造设施，矿/能/防各 0-5。总和 V，耗 3V 矿、2V 能、向上取整(V²/24) 晶。",
            {
                "star": {"type": "integer", "description": "己方星系编号"},
                "name": {"type": "string", "description": "独特设施名"},
                "mine": {"type": "integer", "minimum": 0, "maximum": 5},
                "energy": {"type": "integer", "minimum": 0, "maximum": 5},
                "defense": {"type": "integer", "minimum": 0, "maximum": 5},
            },
            ["star", "name", "mine", "energy", "defense"],
        ),
        _tool(
            "scan_star",
            "侦察指定星系，耗 3 能、1 晶。",
            {"star": {"type": "integer", "description": "星系编号"}},
            ["star"],
        ),
        _tool(
            "accept_offer",
            "接受对方正式报价或结盟提议",
            {"offer_id": {"type": "string", "description": "报价编号，例如 A1"}},
            ["offer_id"],
        ),
        _tool(
            "declare_war",
            "向指定帝国宣战",
            {"target": {"type": "string", "description": "对方帝国字母"}},
            ["target"],
        ),
        _tool(
            "break_alliance",
            "解除与指定帝国的盟约",
            {"target": {"type": "string", "description": "对方帝国字母"}},
            ["target"],
        ),
        _tool(
            "form_wing",
            (
                "编组同星舰只。突击夹击，集火锁强并转火，防御减伤残舰后撤，侦察侧绕增视，撤退半血回安全邻星。"
                if s.get("ruleset", 1) >= 9
                else "编组同星舰只。突击高速夹击，集火锁定高攻舰，防御守距减伤，侦察侧绕游击，撤退半血回安全邻星。"
                if s.get("ruleset", 1) == 8
                else "编组同星舰只。集火优先强敌，防御减伤，突击近战加攻，侦察扩大视野，撤退半血回邻近安全己星。"
            ),
            {
                "name": string,
                "tactic": {"type": "string", "enum": list(campaign.TACTICS)},
                "ship_ids": ids,
            },
            ["name", "tactic", "ship_ids"],
        ),
        _tool(
            "move_wing",
            "将整支已编队舰队派往邻星",
            {"name": string, "to_star": star},
            ["name", "to_star"],
        ),
        _tool(
            "research_branch",
            "全军升级。激光近攻→隐身避远射；导弹加射程→航母远攻及扩充运力；护盾减伤→跃迁减耗。初级耗矿能晶8/6/6，高级翻倍。",
            {"branch": {"type": "string", "enum": list(campaign.BRANCHES)}},
            ["branch"],
        ),
        _tool(
            "develop_colony",
            "每星只需在设立或改换政策时下令，重复现有focus无效。己星殖民耗6矿4能，工业增矿、贸易增能、科研增晶、民生恢复民心。",
            {"star": star, "focus": {"type": "string", "enum": list(campaign.FOCUS)}},
            ["star", "focus"],
        ),
        _tool(
            "covert_op",
            "每星每日一次，5能2晶。己星反谍，已知敌星先渗透再破坏设施、窃取蓝图或误导。",
            {
                "star": star,
                "mission": {"type": "string", "enum": list(campaign.MISSIONS)},
            },
            ["star", "mission"],
        ),
        _tool(
            "vote",
            "议会政策过半生效。制裁、救援须指定国家，科研共享或弃权不指定。投票不能决定胜者。"
            if campaign.modern(s)
            else "持续投票，过半生效，可推举领袖。",
            {
                "motion": {
                    "type": "string",
                    "enum": list(campaign.POLICIES)
                    + ([] if campaign.modern(s) else ["推举"]),
                },
                "target": string,
            },
            ["motion"],
        ),
        _tool(
            "federate",
            "三国以上联盟，所有成员须同日提交相同名单，至少留一个对手。partners只写其他成员字母，如BC。",
            {"partners": string},
            ["partners"],
        ),
        _tool(
            "hold",
            "本回合暂无其他行动/待命",
        ),
    ]
    query_tools = [
        _tool(
            "inspect_star",
            "只读查询指定星系详情（仅返回本国已掌握的真实情报，未侦察星系不会泄露敌情）",
            {"star_id": {"type": "integer", "description": "星系编号"}},
            ["star_id"],
        ),
        _tool(
            "find_route",
            "只读查询两点间避开已知敌星的最短安全航线",
            {
                "from_star": {"type": "integer", "description": "起点星系编号"},
                "to_star": {"type": "integer", "description": "终点星系编号"},
            },
            ["from_star", "to_star"],
        ),
        _tool(
            "preview_orders",
            "一起预检今日全部军令。返回逐条错误和扣除合法军令后的可用库存，不计未交割交易。最多 order_limit 条，不执行。",
            {
                "orders": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": '候选军令列表，如 ["进 1 2 3", "造 1 2"]',
                }
            },
            ["orders"],
        ),
    ]
    if frontier.enabled(s):
        for tool in action_tools:
            if tool["function"]["name"] == "declare_war":
                tool["function"]["parameters"]["properties"]["objective"] = dict(
                    star, description="限定战争目标，夺取此星即停战"
                )
    if federation_rules(s):
        action_tools = [t for t in action_tools if t["function"]["name"] != "federate"]
    if phase == "confirm":
        return [
            _tool(
                "accept_offer",
                "接受对方正式报价或结盟提议",
                {"offer_id": {"type": "string", "description": "报价编号，例如 A1"}},
                ["offer_id"],
            ),
            talk_tools[1],
            action_tools[-1],
        ]
    if phase == "talk":
        return ([identity_tool] if identity_tool else []) + talk_tools
    if phase == "joint":
        return (
            ([identity_tool] if identity_tool else [])
            + talk_tools
            + action_tools
            + query_tools
        )
    if phase == "retry":
        return action_tools
    # action
    tools = (
        list(action_tools) + [talk_tools[1], talk_tools[3], talk_tools[4]] + query_tools
    )
    if campaign.modern(s) and phase == "action":
        for tool in action_tools:
            fn = tool["function"]
            fn["parameters"]["properties"]["reason"] = {"type": "string"}
    if concise and phase == "action":
        tools.append(
            _tool(
                "schedule_orders",
                "排期明日或后日的常规军令（进/造/建/研/探/编/调/科/治/待）",
                {
                    "day_offset": {
                        "type": "integer",
                        "enum": [1, 2],
                        "description": "1=明日，2=后日",
                    },
                    "orders": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": '如 ["造 1 1"]',
                    },
                    "wake_conditions": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": '可选重议条件，如 ["矿<20", "敌到 5"]',
                    },
                },
                ["day_offset", "orders"],
            )
        )
    return tools


def is_query_only(tool_calls):
    """True when every tool call in this round is a read-only local query."""
    if not tool_calls:
        return False
    names = []
    for item in tool_calls:
        if not isinstance(item, dict):
            return False
        fn = item.get("function") if isinstance(item.get("function"), dict) else item
        names.append(fn.get("name") or "")
    return bool(names) and all(name in QUERY_TOOLS for name in names)


def run_query_tool(s, c, offers, name, raw_args):
    """Execute a read-only query tool strictly within empire c's fog-of-war."""
    args = _parse_args(raw_args)
    n = s["nations"][c]
    if name == "inspect_star":
        try:
            star_id = int(args.get("star_id"))
        except (TypeError, ValueError):
            return {"error": "invalid star_id"}
        if not 0 <= star_id < len(s["stars"]):
            return {"error": "star_id out of range"}
        st = s["stars"][star_id]
        links = list(st["links"])
        my_ships = len(fleet(s, c, star_id))
        if star_id in owned(s, c) or my_ships > 0:
            return {
                "id": star_id,
                "name": st["name"],
                "kind": st.get("kind", ""),
                "owner": "self" if star_id in owned(s, c) else "contested",
                "prod": list(st["prod"]),
                "my_ships": my_ships,
                **star_assets(s, c, st),
                "links": links,
            }
        known = n["known"].get(str(star_id))
        if known:
            owner = known.get("owner") or "neutral"
            out = {
                "id": star_id,
                "name": st["name"],
                "kind": st.get("kind", ""),
                "owner": owner,
                "known_ships": dict(known.get("ships") or {}),
                "guard": known.get("guard", 0),
                "facility_count": known.get("works", 0),
                "seen_at": stardate(known["turn"]),
                "links": links,
            }
            if owner == "neutral":
                out["prod"] = list(st["prod"])
            return out
        return {
            "id": star_id,
            "name": st["name"],
            "status": "unscouted",
            "links": links,
        }
    if name == "find_route":
        try:
            src = int(args.get("from_star"))
            dst = int(args.get("to_star"))
        except (TypeError, ValueError):
            return {"found": False, "note": "invalid star ids"}
        if not (0 <= src < len(s["stars"]) and 0 <= dst < len(s["stars"])):
            return {"found": False, "note": "star id out of range"}
        path = strategy.route(s, c, src, dst)
        if not path:
            return {"found": False, "note": "no safe known route"}
        return {
            "found": True,
            "hops": len(path) - 1,
            "path": path,
            "names": [s["stars"][i]["name"] for i in path],
        }
    if name == "preview_orders":
        raw_orders = args.get("orders") or []
        if not isinstance(raw_orders, list):
            return {"valid": False, "errors": {"0": "orders must be a list"}}
        cmds = []
        if len(raw_orders) > order_limit(s, c):
            return {"valid": False, "errors": {"limit": "超过今日军令上限"}}
        for entry in raw_orders:
            if isinstance(entry, str):
                line = _clean(entry)
                if line:
                    cmds.append(line)
            elif isinstance(entry, dict) and entry.get("name"):
                try:
                    cmds.extend(
                        _call_to_lines(
                            entry["name"], _parse_args(entry.get("arguments", {}))
                        )
                    )
                except (ValueError, TypeError, OverflowError):
                    return {"valid": False, "errors": {"arguments": "军令参数格式无效"}}
        if len(cmds) > order_limit(s, c):
            return {"valid": False, "errors": {"limit": "超过今日军令上限"}}
        if not cmds:
            return {"valid": True, "order_count": 0}
        errors = strategy.preflight(s, c, cmds, offers)
        free = strategy.available(s, c, cmds, errors)
        answer = {
            "valid": not errors,
            "order_count": len(cmds),
            "remaining_mineral_energy_crystal": list(free["nations"][c]["bank"]),
            "logistics_hint": strategy.logistics(free, c),
        }
        if errors:
            answer["errors"] = {f"{i}: {cmds[i]}": why for i, why in errors.items()}
        return answer
    return {"error": f"unknown query tool: {name}"}


def build_request(
    s, c, phase, mail=None, offers=None, reason="", concise=True, extra=None
):
    payload = _empire_state(s, c, mail=mail, offers=offers, reason=reason, phase=phase)
    if extra:
        payload.update(extra)
    req = {
        "phase": phase,
        "messages": [
            {
                "role": "system",
                "content": system_prompt(
                    phase, campaign.modern(s), frontier.enabled(s), federation_rules(s), state=s
                ),
            },
            {"role": "user", "content": json.dumps(payload, ensure_ascii=False)},
        ],
        "tools": tools_for(s, c, phase, concise=concise),
    }
    if phase in ("action", "joint"):
        req["query"] = lambda name, args: run_query_tool(s, c, offers, name, args)
    return req


def _clean(val):
    return re.sub(r"\s+", " ", "" if val is None else str(val)).strip()


def _parse_args(raw):
    if isinstance(raw, dict):
        return raw
    if not isinstance(raw, str) or not raw.strip():
        return {}
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, dict) else {}
    except (ValueError, TypeError):
        return {}


def _name(value):
    return "".join(_clean(value).split())


def select_plan(prompt, text):
    """Expand one explicitly selected bundle. A continuation needs its own number."""
    lines = [line.strip().strip("*。「」") for line in text.splitlines() if line.strip()]
    if not lines:
        return ""
    if prompt.get("reopen") and lines == ["重议"]:
        return "重议"
    first, _, reason = lines[0].partition("说明")
    match = re.fullmatch(
        r"(?:选择?)?[：: ]*(?:方案|编号)?\s*N?([0-9]{1,3})(?:[\s,，]*续(?:号)?[：: ]*N?([0-9]{1,3}))?",
        first.rstrip(" ，。"),
    )
    if not match or not 1 <= int(match[1]) <= len(prompt["dispatch"]):
        return ""
    seq = prompt["dispatch"][int(match[1]) - 1]
    if match[2]:
        options = prompt["continuations"]
        if not 1 <= int(match[2]) <= len(options):
            return ""
        line = options[int(match[2]) - 1]
        if not prompt.get("check_continuation") or not operations.continuation_conflict(seq.splitlines(), line):
            seq += "\n明日 " + line
    if not reason and len(lines) > 1 and lines[1].startswith("说明"):
        reason = lines[1][2:]
    if reason.strip(" ：:"):
        seq += "\n说明 " + reason.strip(" ：:")[:70]
    # One explicit letter may accompany a plan. No trailing line can add
    # military orders, approve a deal, or substitute a different recipient.
    if "recipients" in prompt:
        for row in lines[1:]:
            msg = re.fullmatch(r"信\s+([A-H全])\s+(.+)", row)
            if msg and (msg[1] == "全" or msg[1] in prompt["recipients"]):
                seq += f"\n信 {msg[1]} {msg[2][:60]}"
                break
    return seq


def dispatch_orders(menu, text):
    """Only a numbered first line can authorize orders. Commentary stays inert."""
    rows = [line.strip().strip("*。") for line in text.splitlines() if line.strip()]
    if not rows:
        return ""
    first = rows[0].strip("「」")
    # Some models copy the numbered menu verbatim instead of printing its index.
    echoed = re.fullmatch(r"(?:选择?\s*)?(\d{1,3})[.、]\s*(.+)", first)
    if (
        echoed
        and 1 <= int(echoed[1]) <= len(menu)
        and echoed[2] == menu[int(echoed[1]) - 1]
    ):
        first = echoed[1]
    pick = re.fullmatch(
        r"(?:(?:选择?)?(?:军令|编号)?)[：: ]*[\[【]?([0-9,、，;；\s]+)[\]】]?", first
    )
    if not pick:
        return ""
    selected = list(
        dict.fromkeys(int(v) for v in re.findall(r"[0-9]+", pick[1]) if len(v) <= 3)
    )
    orders = [menu[i - 1] for i in selected if 1 <= i <= len(menu)]
    if not orders:
        return ""
    if len(orders) > 1:
        orders = [v for v in orders if v != "待"]
    if len(rows) > 1 and rows[1].strip("「」").startswith("说明"):
        orders.append("说明 " + rows[1].strip("「」")[2:].strip(" ：:")[:70])
    return "\n".join(orders)


def _call_to_lines(name, args):
    out = []
    if name in QUERY_TOOLS:
        return out
    if name == "submit_turn":
        if args.get("nick"):
            out.extend(_call_to_lines("set_identity", args))
            if motto := _clean(args.get("motto")):
                out.append("誓言 " + motto[:24])
        out.extend(
            _call_to_lines(
                "set_plan", {"summary": args.get("goal"), "reason": args.get("basis")}
            )
        )
        tech = _clean(args.get("research"))
        if tech and tech != "无":
            out.append("科 " + tech)
        for field, prefix in (
            ("orders", ""),
            ("moves", ""),
            ("tomorrow", "明日 "),
            ("after", "后日 "),
        ):
            data = args.get(field)
            if field == "tomorrow" and data == "重议":
                continue
            if isinstance(data, str):
                data = data.splitlines()
            if not isinstance(data, list):
                continue
            if field == "orders" and not data and args.get("moves", []) == []:
                # An explicitly empty turn is distinct from a missing tool result.
                out.append("待")
            for order in data:
                if field == "moves" and isinstance(order, dict):
                    route = re.fullmatch(
                        r"(\d{1,3})\s*(?:>|->|→)\s*(\d{1,3})",
                        _clean(order.get("route")),
                    )
                    count = _clean(order.get("ships"))
                    tactic = _clean(order.get("tactic"))
                    if route and count.isdecimal():
                        out.append(f"进 {route[1]} {route[2]} {count} {tactic}".strip())
                    else:
                        out.append("航线格式错误")
                elif isinstance(order, str) and _clean(order):
                    command = _clean(order)
                    # Accept a named ship preceding the quantity, never infer a count.
                    command = re.sub(
                        r"^造 (\d+) ([^\d\s]\S*) (\d+)$", r"造 \1 \3 \2", command
                    )
                    command = re.sub(
                        r"^研究 (导弹|护盾|激光|航母|隐身|跃迁)$", r"科 \1", command
                    )
                    command = re.sub(r"^(制裁|救援) ([A-H])$", r"议 \1 \2", command)
                    out.append(prefix + command)
        return out
    if name == "set_identity":
        nick = _clean(args.get("nick"))
        color = _clean(args.get("color"))
        mark = _clean(args.get("mark"))
        parts = [p for p in ("国名", nick, color, mark) if p]
        if len(parts) >= 3:
            out.append(" ".join(parts))
    elif name == "set_plan":
        summary = _clean(args.get("summary"))
        if summary:
            out.append(f"计划 {summary}")
        reason = _clean(args.get("reason"))
        if reason:
            out.append(f"说明 {reason}")
        if args.get("quick_military"):
            out.append("快决")
    elif name == "send_message":
        to = _clean(args.get("to"))
        msg = _clean(args.get("message"))
        if to and msg:
            out.append(f"信 {to} {msg}")
    elif name == "propose_trade":
        to = _clean(args.get("to"))
        give = _clean(args.get("give"))
        want = _clean(args.get("want") or "无")
        if to and give:
            out.append(f"换 {to} {give} {want}")
    elif name == "propose_treaty":
        op = next((k for k, v in TREATIES.items() if args.get("kind") == v), None)
        if op and args.get("target"):
            out.append(f"{op} {_clean(args['target'])}")
    elif name == "form_wing":
        ids = ",".join(str(int(i)) for i in args.get("ship_ids") or [])
        out.append(f"编 {_name(args.get('name'))} {_clean(args.get('tactic'))} {ids}")
    elif name == "move_wing":
        out.append(f"调 {_name(args.get('name'))} {int(args.get('to_star'))}")
    elif name == "research_branch":
        out.append(f"科 {_clean(args.get('branch'))}")
    elif name == "develop_colony":
        out.append(f"治 {int(args.get('star'))} {_clean(args.get('focus'))}")
    elif name == "covert_op":
        out.append(f"谍 {int(args.get('star'))} {_clean(args.get('mission'))}")
    elif name == "vote":
        out.append(
            f"议 {_clean(args.get('motion'))} {_clean(args.get('target'))}".strip()
        )
    elif name == "federate":
        out.append("联 " + _clean(args.get("partners")))
    elif name == "propose_alliance":
        t = _clean(args.get("target") or args.get("to"))
        if t:
            out.append(f"盟 {t}")
    elif name == "propose_peace":
        t = _clean(args.get("target") or args.get("to"))
        if t:
            out.append(f"和 {t}")
    elif name == "declare_war":
        t = _clean(args.get("target"))
        if t:
            goal = args.get("objective")
            out.append(f"战 {t}" + (f" {int(goal)}" if goal is not None else ""))
    elif name == "break_alliance":
        t = _clean(args.get("target"))
        if t:
            out.append(f"解 {t}")
    elif name == "accept_offer":
        oid = _clean(args.get("offer_id"))
        if oid:
            out.append(f"收 {oid}")
    elif name == "move_fleet":
        src = args.get("from_star")
        dst = args.get("to_star")
        ships = args.get("ships")
        selected = args.get("ship_ids") or []
        if src is not None and dst is not None and (ships is not None or selected):
            ids = ",".join(str(int(i)) for i in selected)
            if ships is None:
                ships = len(selected)
            move = f"进 {int(src)} {int(dst)} {int(ships)} {ids}".strip()
            out.append((move + " " + _clean(args.get("tactic"))).strip())
    elif name == "build_ships":
        star = args.get("star")
        count = args.get("count")
        bp = _name(args.get("blueprint"))
        if star is not None and count is not None:
            if bp and bp != "标准":
                out.append(f"造 {int(star)} {int(count)} {bp}")
            else:
                out.append(f"造 {int(star)} {int(count)}")
    elif name == "research_blueprint":
        bname = _name(args.get("name"))
        vals = [args.get(k) for k in ("atk", "def", "spd", "rng", "scan")]
        if bname and all(v is not None for v in vals):
            out.append("研 " + bname + " " + " ".join(str(int(v)) for v in vals))
    elif name == "build_facility":
        star = args.get("star")
        fname = _name(args.get("name"))
        vals = [args.get(k) for k in ("mine", "energy", "defense")]
        if star is not None and fname and all(v is not None for v in vals):
            out.append(f"建 {int(star)} {fname} " + " ".join(str(int(v)) for v in vals))
    elif name == "scan_star":
        star = args.get("star")
        if star is not None:
            out.append(f"探 {int(star)}")
    elif name == "schedule_orders":
        tag = "明日" if args.get("day_offset", 1) == 1 else "后日"
        for line in args.get("orders") or []:
            line = _clean(line)
            if line:
                out.append(f"{tag} {line}")
        for cond in args.get("wake_conditions") or []:
            cond = _clean(cond)
            if cond:
                out.append(f"重议 {cond}")
    elif name == "hold":
        out.append("待")
    return out


def _extract_json_fallback(content):
    text = (content or "").strip()
    if not text:
        return []
    m = re.search(r"```(?:json)?\s*([\s\S]*?)```", text)
    if m:
        text = m.group(1).strip()
    if not text or text[0] not in "{[":
        return []
    try:
        obj = json.loads(text)
    except (ValueError, TypeError):
        return []
    calls = []
    if isinstance(obj, list):
        calls = obj
    elif isinstance(obj, dict):
        if "goal" in obj and ("orders" in obj or "moves" in obj):
            return [{"name": "submit_turn", "arguments": obj}]
        if isinstance(obj.get("tool_calls"), list):
            calls = obj["tool_calls"]
        elif "name" in obj and ("arguments" in obj or "args" in obj):
            calls = [obj]
        else:
            # Handle plain JSON dict with field names like {"identity": ..., "plan": ..., "orders": [...]}
            if isinstance(obj.get("identity"), dict):
                calls.append({"name": "set_identity", "arguments": obj["identity"]})
            if obj.get("plan"):
                args = (
                    obj["plan"]
                    if isinstance(obj["plan"], dict)
                    else {"summary": str(obj["plan"])}
                )
                calls.append({"name": "set_plan", "arguments": args})
            for msg in obj.get("messages") or []:
                if isinstance(msg, dict):
                    calls.append({"name": "send_message", "arguments": msg})
            for item in obj.get("trades") or []:
                if isinstance(item, dict):
                    calls.append({"name": "propose_trade", "arguments": item})
            for item in obj.get("actions") or obj.get("orders") or []:
                if isinstance(item, dict) and item.get("name"):
                    calls.append(item)
    return calls


def tool_calls_to_dsl(tool_calls, content="", phase="action"):
    """Translate OpenAI tool_calls (or JSON content fallback) to canonical DSL lines."""
    items = list(tool_calls or [])
    if not items:
        items = _extract_json_fallback(content)
    if not items:
        return (content or "").strip()

    # A single cabinet packet already contains all orders. Other phases
    # intentionally allow several independent action tools in one response.
    names = [
        (item["function"] if isinstance(item.get("function"), dict) else item).get("name")
        for item in items if isinstance(item, dict)
    ]
    if phase in ("command", "replan") or "submit_turn" in names:
        if len(items) != 1 or names != ["submit_turn"]:
            return ""

    head, body, tail = [], [], []
    justification = ""
    for item in items:
        if not isinstance(item, dict):
            continue
        fn = item.get("function") if isinstance(item.get("function"), dict) else item
        name = fn.get("name") or ""
        args = _parse_args(fn.get("arguments", fn.get("args", {})))
        try:
            produced = _call_to_lines(name, args)
        except (ValueError, TypeError):
            produced = []
        if phase == "action" and produced and name != "set_plan" and not justification:
            justification = _clean(args.get("reason"))[:160]
        for line in produced:
            if line.startswith("国名 "):
                head.append(line)
            elif line.startswith(("明日 ", "后日 ", "重议 ")):
                tail.append(line)
            else:
                body.append(line)
    if justification:
        body.append("说明 " + justification)
    lines = head + body + tail
    return "\n".join(lines)
