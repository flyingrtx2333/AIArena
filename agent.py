"""Structured JSON state and OpenAI tool-calling adapter for cloud empires."""

import json
import re
from collections import Counter

import strategy
from world import core_goal, active, alliance, fleet, owned, stardate

QUERY_TOOLS = {"inspect_star", "find_route", "preview_orders"}
MAX_QUERY_ROUNDS = 2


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


def system_prompt(phase):
    base = (
        "你是星际战略博弈游戏 StarOrbit 中的一个帝国 AI。"
        "你只能看到本国掌握的真实情报，他国来信与报价均可能包含欺骗。"
        "请通过调用提供的工具（支持同一回合一次并行调用多个工具）来提交本回合的全部决策；"
        "不要在正文中重复工具参数或解释格式，思考时专注战略博弈（扩张、补给、外交、交割、胜负倒计时）。"
        "请用中文简洁思考（控制在 300 字以内），确定关键决策后立即调用工具提交，不要反复推演、穷举或长篇复述情报。"
    )
    rules = (
        "核心规则：控制目标星系数（单独或两国结盟）并连续保持 3 天即获胜。"
        "星系仅能沿航道 links 移动舰队（每艘耗能 max(1, 4 - 速度)）；进入中立星可占领，进入非盟友他国星即交战。"
        "造舰每艘耗矿 = 攻+防+速+射程+侦测总和、耗能 2、总和超 10 的部分耗晶；新型舰须先 research_blueprint 再 build_ships。"
        "交易物品写法：矿10 / 能10 / 晶5 / 星3 / 舰12 / 报1 / 图舰名 / 无。"
    )
    note = {
        "talk": "本阶段负责命名（若提供 set_identity）、制定一句战略计划（set_plan）及主动外交/报价；无需下达军事调动。",
        "action": "本阶段负责下达今日军事与经济命令（最多 8 条），也可回信或接受报价；无操作可调用 hold。需要核实情报、航线或预检军令时，可先调用 inspect_star / find_route / preview_orders（最多 2 轮免费本地查询，不会泄露未侦察迷雾），再提交最终行动工具。",
        "retry": "上一批命令存在预检错误，请根据 wake_reason/errors 仅调用工具提交修正后的有效命令（最多 8 条）；可先调用 inspect_star / find_route / preview_orders 自检。",
        "joint": "本阶段合并外交与军令，请一次并行调用所需工具（含 set_identity/set_plan/外交/最多 8 条军令）。需要核实航线或预检军令时，可先调用 inspect_star / find_route / preview_orders（最多 2 轮本地查询）。",
        "confirm": "本阶段仅决定是否接受 incoming_offers 中的正式报价，调用 accept_offer 或 hold。",
    }.get(phase, "")
    return f"{base}\n{rules}\n{note}"


def _empire_state(s, c, mail=None, offers=None, reason="", phase="action"):
    n = s["nations"][c]
    others = [d for d in s["nations"] if d != c and active(s, d)]
    recent = [
        x
        for x in n.get("report", [])[-12:]
        if not any(w in x for w in ("→", "报价", "格式错误"))
    ]
    dossiers = list((n.get("dossiers") or [x for x in n.get("report", []) if "→" in x])[-6:])
    data = {
        "seat": c,
        "name": n.get("nick") or n.get("name") or c,
        "stardate": stardate(s["turn"] + 1),
        "turn": s["turn"],
        "total_stars": len(s["stars"]),
        "target_stars": s.get("target", 17),
        "victory_rule": "单独或两国结盟" if len(s["nations"]) > 2 else "仅单独",
        "other_empires": others,
        "allies": alliance(s, c) or [],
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
    if reason:
        data["wake_reason"] = reason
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
    if "core" in s:
        data["additional_victory"] = core_goal(s)
    return data


def tools_for(s, c, phase, concise=True):
    n = s["nations"][c]
    others = [d for d in s["nations"] if d != c and active(s, d)]
    to_desc = f"目标帝国字母（{'/'.join(others)}），群聊连写，广播写 全"
    identity_tool = None
    if not s["turn"] and "choices" in n:
        props = {
            "nick": {"type": "string", "description": "2至5字独特中文昵称，不含模型名"},
            "color": {"type": "string", "enum": list(n["choices"]["colors"]), "description": "国家主题色"},
        }
        req = ["nick", "color"]
        if "marks" in n["choices"]:
            props["mark"] = {
                "type": "string",
                "enum": list(n["choices"]["marks"]),
                "description": "国家徽章",
            }
            req.append("mark")
        identity_tool = _tool("set_identity", "开局设定本国昵称与外观（首回合必调一次）", props, req)

    talk_tools = [
        _tool(
            "set_plan",
            "设定一句第一人称战略目标",
            {
                "summary": {"type": "string", "description": "一句话制胜意图"},
                "quick_military": {
                    "type": "boolean",
                    "description": "若本回合仅需无风险常规军令可设为 true",
                },
            },
            ["summary"],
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
                "to": {"type": "string", "description": f"对方帝国字母（{'/'.join(others)}）"},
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
    action_tools = [
        _tool(
            "move_fleet",
            "沿航道调动舰队（进入空星占领，进入非盟友星交战）",
            {
                "from_star": {"type": "integer", "description": "出发星系编号"},
                "to_star": {"type": "integer", "description": "相邻目标星系编号"},
                "ships": {"type": "integer", "minimum": 1, "description": "调动艘数"},
            },
            ["from_star", "to_star", "ships"],
        ),
        _tool(
            "build_ships",
            "在己方星系建造战舰（默认 blueprint=标准）",
            {
                "star": {"type": "integer", "description": "己方星系编号"},
                "count": {"type": "integer", "minimum": 1, "description": "建造艘数"},
                "blueprint": {"type": "string", "description": "已研发舰型名，可省略默认标准"},
            },
            ["star", "count"],
        ),
        _tool(
            "research_blueprint",
            "研发新舰艇蓝图（每项属性 1-5）",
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
            "在己方星系建造设施（矿/能/防各 0-5）",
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
            "侦察指定星系",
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
            "只读预检候选军令是否合法、资源和能量是否足够（最多 8 条，不会执行）",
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
        return ([identity_tool] if identity_tool else []) + talk_tools + action_tools + query_tools
    # action / retry
    tools = list(action_tools) + [talk_tools[1], talk_tools[3], talk_tools[4]] + query_tools
    if concise and phase == "action":
        tools.append(
            _tool(
                "schedule_orders",
                "排期明日或后日的常规军令（仅支持 进/造/建/研/探/待 短句）",
                {
                    "day_offset": {"type": "integer", "enum": [1, 2], "description": "1=明日，2=后日"},
                    "orders": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "如 [\"造 1 1\"]",
                    },
                    "wake_conditions": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "可选重议条件，如 [\"矿<20\", \"敌到 5\"]",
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
                "facilities": list(st.get("builds") or []),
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
        for entry in raw_orders[:8]:
            if isinstance(entry, str):
                line = _clean(entry)
                if line:
                    cmds.append(line)
            elif isinstance(entry, dict) and entry.get("name"):
                cmds.extend(_call_to_lines(entry["name"], _parse_args(entry.get("arguments", {}))))
        if not cmds:
            return {"valid": True, "order_count": 0}
        errors = strategy.preflight(s, c, cmds, offers)
        if not errors:
            return {"valid": True, "order_count": len(cmds)}
        return {
            "valid": False,
            "errors": {f"{i}: {cmds[i]}": why for i, why in errors.items()},
            "logistics_hint": strategy.logistics(s, c),
        }
    return {"error": f"unknown query tool: {name}"}


def build_request(s, c, phase, mail=None, offers=None, reason="", concise=True, extra=None):
    payload = _empire_state(s, c, mail=mail, offers=offers, reason=reason, phase=phase)
    if extra:
        payload.update(extra)
    req = {
        "phase": phase,
        "messages": [
            {"role": "system", "content": system_prompt(phase)},
            {"role": "user", "content": json.dumps(payload, ensure_ascii=False)},
        ],
        "tools": tools_for(s, c, phase, concise=concise),
    }
    if phase in ("action", "joint", "retry"):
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


def _call_to_lines(name, args):
    out = []
    if name in QUERY_TOOLS:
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
            out.append(f"战 {t}")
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
        if src is not None and dst is not None and ships is not None:
            out.append(f"进 {int(src)} {int(dst)} {int(ships)}")
    elif name == "build_ships":
        star = args.get("star")
        count = args.get("count")
        bp = _clean(args.get("blueprint"))
        if star is not None and count is not None:
            if bp and bp != "标准":
                out.append(f"造 {int(star)} {int(count)} {bp}")
            else:
                out.append(f"造 {int(star)} {int(count)}")
    elif name == "research_blueprint":
        bname = _clean(args.get("name"))
        vals = [args.get(k) for k in ("atk", "def", "spd", "rng", "scan")]
        if bname and all(v is not None for v in vals):
            out.append("研 " + bname + " " + " ".join(str(int(v)) for v in vals))
    elif name == "build_facility":
        star = args.get("star")
        fname = _clean(args.get("name"))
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
        if isinstance(obj.get("tool_calls"), list):
            calls = obj["tool_calls"]
        elif "name" in obj and ("arguments" in obj or "args" in obj):
            calls = [obj]
        else:
            # Handle plain JSON dict with field names like {"identity": ..., "plan": ..., "orders": [...]}
            if isinstance(obj.get("identity"), dict):
                calls.append({"name": "set_identity", "arguments": obj["identity"]})
            if obj.get("plan"):
                args = obj["plan"] if isinstance(obj["plan"], dict) else {"summary": str(obj["plan"])}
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

    head, body, tail = [], [], []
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
        for line in produced:
            if line.startswith("国名 "):
                head.append(line)
            elif line.startswith(("明日 ", "后日 ", "重议 ")):
                tail.append(line)
            else:
                body.append(line)
    lines = head + body + tail
    if not lines and phase in ("action", "retry", "confirm"):
        return "待"
    return "\n".join(lines)
