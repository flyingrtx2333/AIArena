"""One non-recursive wave of reactions to a *settled* public move.

Selection uses no hidden information. Private losses are summarized by weight only.
The renderer and game replay never make a provider call.
"""

import re
import time

from aiarena.cast import expressions
from aiarena.models import connections
from aiarena.models.model_names import route_key
from games.junqi import ai, facts, orders, persona, player, recall, room_usage, table
from games.junqi import engine as g
from games.junqi.banter import breaks_character, public_quip, speech_text
from games.junqi.dialogue import dialogue, spoken
from games.junqi.persona import owner

CALL = "棋桌反应"


def follow(log):
    """Link the encounter to one surviving attacker or the piece it chased."""
    now = log[0]
    for prev in log[1:5]:
        if prev["outcome"] not in ("攻克", "行军"):
            continue
        if (
            now["enemy"]
            and prev["seat"] == now["enemy"]
            and prev["path"][-1] == now["path"][-1]
        ):
            return prev
        if prev["seat"] == now["seat"] and prev["path"][-1] == now["path"][0]:
            return prev
    return None


def streak(rows):
    """Walk back along one piece's actual track. Never count the whole army's fights."""
    if not rows:
        return []
    actor = rows[-1][1]
    at = rows[-1][3]
    beaten = []
    for _, side, start, end, other, result, *_ in reversed(rows):
        if end != at:
            continue
        if side != actor or result != "攻克":
            break
        beaten.append(other)
        at = start
        if len(beaten) >= 5:
            break
    return beaten[::-1]


def previous_capture(rows, side, at, other):
    """Did this exact survivor previously take one of the other player's pieces?"""
    for turn, mover, src, dst, defender, outcome, *_ in reversed(rows[-40:]):
        if dst != at:
            continue
        if outcome == "失利" and defender == side:
            if mover == other:
                return turn
            continue
        if mover != side or outcome not in ("行军", "攻克"):
            break
        if outcome == "攻克" and defender == other:
            return turn
        at = src
    return None


def rescue(log):
    """Identify whose HQ was actually under threat, and who tried to help."""
    if not log:
        return ""
    event = log[0]
    if not event["enemy"]:
        return ""
    for prev in log[1:5]:
        if prev["seat"] != event["enemy"]:
            continue
        if (
            prev.get("hq") == "gate"
            and prev["path"][-1] == event["path"][-1]
            and owner(prev) in g.team(event["seat"])
            and owner(prev) != event["seat"]
        ):
            return owner(prev)
        break
    return ""


def payoff(log):
    """A teammate gets a second shot at the same surviving opponent."""
    now = log[0]
    if not now["enemy"]:
        return None
    at = now["path"][-1]
    for e in log[1:6]:
        if not e["path"] or e["path"][-1] != at:
            continue
        if e["outcome"] == "失利" and e["enemy"] == now["enemy"]:
            lost = e["seat"]
        elif e["outcome"] == "攻克" and e["seat"] == now["enemy"]:
            lost = e["enemy"]
        else:
            break
        if lost in g.team(now["seat"]) and lost != now["seat"]:
            return lost, e
        if e["outcome"] != "失利":
            break
    return None


def two_fronts(log):
    """Two different allies just fought the same player at different cells."""
    now = log[0]
    if not now["enemy"] or now["out"] or now["reveal"] or now.get("hq"):
        return
    for e in log[1:5]:
        if e["seat"] == now["seat"]:
            break
        if (
            e["seat"] in g.team(now["seat"])
            and e["enemy"] == now["enemy"]
            and e["path"][-1] != now["path"][-1]
        ):
            return e


def _recent_chat(state, turns=4):
    """Preserve same-turn order between chat messages and late reactions."""
    start = state["turn"] - turns
    moves = [
        line
        for row in state.get("_journal", ())[-turns - 1 :]
        if row[0] >= start
        for line in table.journal_chat(row)
    ]
    talk = [
        r if "after" in r else dict(r, after="")
        for r in state.get("_talk", ())
        if r["turn"] >= start
    ]
    return table.merge_chat(moves, talk)


def _mentions(history):
    """Chat-bar questions already have a reply slot. Keep move mentions as context."""
    answered = set()
    moves = {}
    for line in reversed(history):
        sender, target = line["seat"], line.get("to")
        if not target or not (line.get("quip") or line.get("expression")):
            continue
        if line.get("quip") and (target, sender) not in answered and "after" not in line:
            moves.setdefault(target, line)
        answered.add((sender, target))
    return moves


def listeners(state, models, line, eligible, *, history=None, names=None):
    """Choose at most two live AI seats, leaving a broadcast public."""
    sender = line["seat"]
    seats = [
        s for s in g.SEATS
        if s != sender and s in eligible and "|" in models.get(s, "")
        and state["players"][s]["alive"]
    ]
    if target := line.get("to"):
        return [target] if target in seats else []
    if not seats:
        return []
    speak = dialogue(models, names=names)
    text = speak(line["quip"]).casefold()
    # A longer nickname (e.g. 小GPT) must not also invite GPT.
    names = {speak(s).casefold(): s for s in g.SEATS if "|" in models.get(s, "")}
    pattern = "|".join(map(re.escape, sorted(names, key=len, reverse=True)))
    named = list(dict.fromkeys(names[m[0]] for m in re.finditer(pattern, text)))
    if named:
        return [s for s in named if s in seats][:2]
    allies = g.team(sender)
    if recall.HELP.search(text) or "队友" in text or "对家" in text:
        return [s for s in seats if s in allies]
    if history is None:
        history = table.timeline(state)
    last = {r["seat"]: i for i, r in enumerate(history)}
    seats.sort(key=lambda s: last.get(s, -1))
    if re.search(r"谁敢|谁能|不服|你们|大家|全桌", text):
        seats.sort(key=lambda s: s in allies)
        return seats[:2]
    return seats[:1]


def candidates(state, models, *, recent_chat=None):
    """Public relevance and cooldown determine invitations, never words or emotions."""
    now = state["log"][0]
    actor, enemy = now["seat"], now["enemy"] or owner(now)
    prev = follow(state["log"])
    key = bool(
        now["out"]
        or now["reveal"]
        or state["result"]
        or now.get("hq") in ("gate", "miss")
        or (now["enemy"] and now["path"][-1] < 120 and now["path"][-1] % 30 >= 20)
    )
    eligible = [
        s
        for s in g.SEATS
        if "|" in models.get(s, "")
        and (state["players"][s]["alive"] or s in now["out"])
    ]
    history = _recent_chat(state) if recent_chat is None else recent_chat
    recent = [x for x in history if x.get("quip")]
    reversal = bool(
        now["enemy"]
        and (
            (prev and (prev.get("hq") or prev["enemy"]))
            or len(streak(state["_journal"])) > 1
        )
    )
    # An uneventful shuffle is not a new topic. A long stalemate can be.
    if not (key or now["enemy"] or reversal) and (
        recent or (now.get("hq") != "near" and state["quiet"] not in (18, 46))
    ):
        return [], False
    if (pair := payoff(state["log"])) and not key:
        seats = [pair[0], actor, enemy]
        limit = 2
    elif not key and not reversal and (prior := two_fronts(state["log"])):
        # Let the player involved in both exchanges react to the pair.
        seats = [enemy, prior["seat"], actor]
        limit = 2
    elif key or reversal or rescue(state["log"]):
        seats = [actor, rescue(state["log"]), enemy, *now["out"], owner(now)]
        if prev:
            seats.extend([prev["enemy"], owner(prev)])
        seats.extend(s for s in eligible if s in g.team(enemy or actor))
        limit = 2
    else:
        seats = [actor, enemy]
        # Shift attention to the other participant if the mover just spoke.
        if (
            any(x["seat"] == actor for x in recent)
            or now["outcome"] == "攻克"
            or now.get("hq") == "near"
        ):
            seats.reverse()
        if len(recent) >= 2:
            return [], False
        # After a long lull let both parties react to renewed contact. Mover
        # speaks first, so a same-ply reply cannot precede it in the replay.
        if (
            now["enemy"]
            and not recent
            and not any(len(r) > 6 for r in state["_journal"][-7:-1])
        ):
            seats = [actor, enemy]
            limit = 2
        else:
            limit = 1
    return [s for s in dict.fromkeys(seats) if s in eligible][:limit], key or reversal


def _breach(event):
    return event.get("hq") == "gate" and persona.cleared_mine(event)


def _counter(log):
    """A gate exchange is public only while the very same piece still holds it."""
    now = log[0]
    if not now["enemy"] or now["outcome"] not in ("攻克", "同归于尽"):
        return None
    gate = now["path"][-1]
    for prev in log[1:5]:
        path = prev["path"]
        if not path:
            continue
        if path[0] == gate:
            return None
        if path[-1] == gate and prev["outcome"] != "失利":
            if prev["seat"] == now["enemy"] and _breach(prev):
                return prev
            break
    return None


def _loss_hint(data, state, seat, event):
    """Read only the listener's loss on this ply. Never forward the ledger."""
    if seat not in (event["seat"], event["enemy"]) or not event["enemy"]:
        return
    if event.get("reveal") or persona.cleared_mine(event):
        return
    if seat == event["enemy"] and (event["outcome"] == "夺旗" or _counter(state["log"])):
        return
    losses = state.get("_losses", {}).get(seat, ())
    loss = next((rank for t, rank in reversed(losses) if t == event["turn"]), None)
    if not loss:
        return
    if loss in ("司令", "军长", "师长"):
        weight = "头号大子"
    elif loss in ("旅长", "团长", "炸弹"):
        weight = "中坚主力"
    else:
        weight = "普通棋子"
    data["本步我的损失分量"] = weight


def fact(event, names, seat):
    """Describe only this move, from the reader's side."""
    names = persona.perspective(seat, names)
    actor, enemy = event["seat"], event["enemy"]
    a, b = names[actor], names.get(enemy, "")
    outcome, signal = event["outcome"], event.get("hq")
    if outcome == "攻克":
        text = persona.public_combat(event, names) or f"{a}吃掉{b}一子"
    elif outcome == "失利":
        dst = event["path"][-1]
        side = facts.home(dst)
        if side and side in g.team(actor) and any(dst in g.ROAD[h] for h in g.HQ):
            text = f"{a}反击失败，{a}损失一子，{b}的棋子仍在{names[side]}本部门口"
        else:
            text = f"{a}进攻{b}失败，{a}损失一子，{b}守子存活"
    elif outcome == "同归于尽":
        text = persona.public_combat(event, names) or f"{a}和{b}互换，各损失一子"
    elif outcome == "夺旗":
        text = f"{a}夺走{b}的真旗"
    elif outcome == "投降":
        text = f"{a}主动投降"
    else:
        text = f"{a}行军"
    if signal == "gate":
        text += f"，已贴住{names[owner(event)]}本部，尚未夺旗"
    elif signal == "near":
        text += f"，已逼近{names[owner(event)]}后排，未贴本部"
    elif signal == "miss":
        text += f"，{a}试错了本部，{b}保住军旗但真旗位置暴露"
        if outcome == "攻克":
            text += "，进攻子永锁假本部"
    for side, reason in event["out"].items():
        text += f"，{names[side]}因{reason}出局"
    impact = []
    if signal == "gate":
        impact.append("我方危急" if owner(event) in g.team(seat) else "对手本部告急")
    elif signal == "miss":
        impact.append("我方试旗扑空" if actor in g.team(seat) else "对手扑空，我方旗位暴露")
    reveal = "、".join(names[s] for s in event["reveal"])
    impact.append(f"{reveal}司令阵亡亮旗" if reveal else "本步未亮旗")
    return text + "（" + "，".join(impact) + "）"


def remember(state, seat, models):
    book = state.get("_books", {}).get(seat, {})
    if book.get("owner") != models[seat]:
        return {}
    return book


def cleared_by_partner(log, seat, at):
    """Return the ally who traded on a square, until it is reoccupied."""
    for event in log:
        if not event["path"] or event["path"][-1] != at:
            continue
        if event["outcome"] == "同归于尽":
            return next(
                (
                    s
                    for s in (event["seat"], event["enemy"])
                    if s and s != seat and s in g.team(seat)
                ),
                None,
            )
        break


def _conversation(state, seat, lines, names, data, recent):
    """Only a real addressee gets a reply. A new fight starts a new topic."""
    history = _recent_chat(state) if recent is None else recent
    moves = _mentions(history)
    live = [r for r in lines if r.get("quip") and r.get("to") in (None, seat)]
    now = state["log"][0]
    fresh = now["enemy"] or now.get("hq") or now["out"] or now["reveal"] or state["result"]
    parent = live[-1] if live else None
    if fresh:
        # Retain a real mention and the two sides of an immediate follow-up.
        history = [
            r for r in history
            if r is parent or (
                r["turn"] == now["turn"] - 1
                and {r["seat"], r.get("to")} == {now["seat"], now["enemy"]}
                and seat in (now["seat"], now["enemy"])
            )
        ]
    if not parent and (mention := moves.get(seat)) and mention in history:
        parent = mention
    recall.transcript(data, [*history, *lines], names)
    if parent:
        label = "刚才点名对你说" if parent.get("to") == seat else "刚才桌上"
        data[label] = [names[parent["seat"]], parent["quip"]]
        data["发言缘由"] = (
            "回应" + names[parent["seat"]] + "的原话"
            if parent.get("to") == seat
            else "这是说给全桌听的，不必接话。只想附和就留空"
        )
    elif any(r.get("quip") for r in lines):
        data["发言缘由"] = "对本步棋的反应。上面的话是对别人说的，别接话或复读"
    else:
        data["发言缘由"] = "对本步棋的反应，没人对你说话"
    return parent


def _outcome_mood(now, seat):
    if now.get("hq") == "miss":
        # The attacker missed the flag and the defenders exposed its location.
        return "lose"
    if persona.threat(now, seat):
        return "lose"
    if now["outcome"] == "投降":
        return "lose" if now["seat"] in g.team(seat) else "win"
    if now.get("reveal") or now["outcome"] in ("攻克", "失利", "夺旗") or now.get("hq") == "gate":
        return "win"
    return "banter"


def context(state, seat, models, lines, names, *, recent=None):
    """Bounded recall: one live exchange and at most one relevant older encounter."""
    now = state["log"][0]
    turn = now["turn"]
    actor, enemy = now["seat"], now["enemy"]
    memory = remember(state, seat, models).get("social", {})
    data = {}
    raw_names = names
    names = persona.perspective(seat, names)
    data.update(facts.public_position(g.view(state, None), seat, names))
    if not enemy and not now.get("hq") and state["quiet"] >= 18:
        data["未交战步数"] = state["quiet"]
    if now.get("hq") in ("gate", "flag"):
        entry = now["path"][-1] if now["hq"] == "gate" else now["path"][0]
        history = [e for e in state["log"][1:7] if e["path"]]
        if now["hq"] == "flag":
            # Look behind the mover's own arrival on the approach square.
            for i, e in enumerate(history):
                if e["path"][-1] == entry:
                    if e["seat"] == actor and e.get("hq") == "gate":
                        history = history[i + 1 :]
                    break
        if clearing := cleared_by_partner(history, actor, entry):
            data["旗口接力"] = f"{names[clearing]}互换腾位，{names[actor]}跟进"
    if pair := payoff(state["log"]):
        lost, before = pair
        data["接力"] = (
            f"{names[actor]}打了{turn - before['turn']}步前吃掉{names[lost]}的那颗"
        )
    if prior := two_fronts(state["log"]):
        data["两人接连打同一家"] = (
            f"{names[prior['seat']]}和{names[actor]}分别打了{names[enemy]}"
        )
    if rescued := rescue(state["log"]):
        data["援救"] = {
            "遇险": names[rescued],
            "出手": names[actor],
            "后果": "没拦住" if now["outcome"] == "失利" else "威胁已清掉",
        }
    if state["result"]:
        data["终局"] = (
            "平局"
            if not state["winner"]
            else ("你们赢了" if seat in state["winner"] else "你们输了")
        )
    if now.get("hq") == "gate":
        side = owner(now)
        known = state["players"][side]["revealed"] or any(
            r[3] in g.HQ and r[4] == side for r in state["_journal"][:-1]
        )
        if known:
            data["判定"] = "真旗已公开"
        elif side == seat:
            # Identical for either HQ. Even the speaker's private flag stays out of chat.
            data["判定"] = "对手已到你本部门口，你还没亮旗，别透露真假"
        else:
            data["判定"] = "尚未试旗，不知道这处是真是假"
        for prior in state["log"][1:5]:
            if (
                prior["enemy"] == actor
                and prior["path"][-1] == now["path"][0]
                and prior["outcome"] == "失利"
            ):
                data["刚才的拦截"] = names[prior["seat"]] + "没拦住"
                break
    prev = follow(state["log"])
    rows = state["_journal"][:-1]
    breach = _counter(state["log"])
    if breach:
        data["前因"] = persona.public_combat(breach, names)
        data["随后"] = (
            f"{names[actor]}反吃了刚排雷的工兵，重新占住门口"
            if now["outcome"] == "攻克" else f"{names[actor]}与刚排雷的工兵同灭，门口空了"
        )
    elif prev and prev.get("hq") == "gate" and prev["seat"] == now["enemy"]:
        if now["outcome"] in ("攻克", "同归于尽"):
            data["转折"] = names[actor] + "清除了贴住本部的敌子"
            if actor == seat and owner(prev) == seat:
                data["转折"] = "你亲手解了本部之围"
        elif now["outcome"] == "失利":
            data["转折"] = names[actor] + "反击失败，贴住本部那枚还在"
    if seat in (actor, enemy) and enemy and now["outcome"] in ("失利", "攻克"):
        won = now["outcome"] == "攻克"
        victor, lost = (actor, enemy) if won else (enemy, actor)
        at = now["path"][-1] if won else now["path"][0]
        captured = previous_capture(rows, lost, at, victor)
        if not breach and prev and prev["seat"] == lost and prev["turn"] == turn - 1:
            data["上一手移动的子这手阵亡"] = names[lost]
        # The same opponent can keep winning across moves and in
        # defence. Only the total and the listener's own losses are public
        # to that listener. Never pass the underlying loss ledger.
        at = now["path"][-1]
        tracks = state.get("_tracks", {})
        record = tracks.get(at, tracks.get(str(at), {}))
        if (wins := record.get("wins", 0)) >= 2:
            data["连胜那颗"] = [
                names[victor], wins, len(record.get("losses", {}).get(seat, ()))
            ]
        if not breach and captured and "公开夺旗机会" not in data:
            data["旧账"] = (
                f"{turn - captured}步前{names[lost]}拿这颗吃过{names[victor]}，现在这颗被反吃"
            )
    if not breach and prev and prev["enemy"] and not now.get("hq") and "连胜那颗" not in data:
        data["前因"] = fact(prev, raw_names, seat)
        data["关系"] = "被攻击的这枚刚出过手" if prev["seat"] == enemy else "同一枚进攻子"
    if now["outcome"] == "夺旗" or state["result"]:
        data.pop("前因", None)
        data.pop("关系", None)
        if stuck := [
            names[s] for s, reason in now["out"].items() if reason == "无棋可走"
        ]:
            data["决定性事件"] = "、".join(stuck) + "已无棋可走而出局。"
            if len(state["log"]) > 1 and state["log"][1]["outcome"] == "夺旗":
                data["上一手"] = fact(state["log"][1], raw_names, seat)
    parent = _conversation(state, seat, lines, names, data, recent)
    data["本步结果"] = fact(now, raw_names, seat)
    _loss_hint(data, state, seat, now)
    persona.focus(data, now, seat, raw_names, models, memory, parent, rows)
    return data, parent, ()


def direct_context(state, seat, models, names, question, history):
    # A question attached to a move hasn't entered the journal yet.
    if question not in history:
        history = [*history, question]
    latest = state["log"][0] if state["log"] else None
    just_moved = (latest and latest["seat"] == seat
                  and question["turn"] == state["turn"] - 1)
    data = recall.direct(state, seat, models, names, question, history, settled=just_moved)
    data.update(facts.public_position(g.view(state, None), seat, persona.perspective(seat, names)))
    if latest:
        _loss_hint(data, state, seat, latest)
        if breach := _counter(state["log"]):
            data["前因"] = persona.public_combat(breach, persona.perspective(seat, names))
        data["当前最新一手"] = f"第{state['turn']}步" + fact(latest, names, seat)
    if question["turn"] != state["turn"]:
        then = next((e for e in state["log"] if e["turn"] == question["turn"]), None)
        if then:
            data["提问时那手"] = f"第{then['turn']}步" + fact(then, names, seat)
    if just_moved:
        data["提问后我刚走完"] = latest["turn"]
    return data


def request(model, data, names, *, agent, direct=False):
    assignment = model
    model = route_key(assignment)
    start = time.monotonic()
    row = {"model": assignment, "thought": CALL, "response": "", "failed": ""}
    cmd = {}
    received = False
    try:
        opts = connections.options({"mode": "off", "effort": "low", "budget": 1024})
        limit = 384
        if ai.effort_for(model, opts) != "off":
            limit = 1024

        def send(**params):
            nonlocal received
            text, usage = ai.agent_chat(model, opts, limit, **params)
            received = True
            ai.record_usage(row, usage)
            return text, usage

        trace = row["requests"] = []
        cmd = player.converse(agent, data, names, send, direct=direct, trace=trace)
    except (ValueError, OSError, LookupError, TypeError, AttributeError) as exc:
        if usage := getattr(exc, "usage", None):
            ai.record_usage(row, usage)
        row["failed"] = "棋桌反应未送达 · " + (
            "格式无效" if received else ai.failure_kind(exc)
        )
        cmd = {}
    row["seconds"] = round(time.monotonic() - start, 3)
    return cmd, row


def _in_trouble(state, seat):
    return bool(state["log"] and _outcome_mood(state["log"][0], seat) == "lose")


def public_face(cmd, state, seat):
    line = expressions.public(cmd)
    if line.get("expression") == "neutral" or (
        _in_trouble(state, seat) and line.get("expression") in ("smug", "laugh", "cackle")
    ):
        return {}
    return line


def public_speech(cmd, speak, state, seat, guesses, prior, *, names=None):
    """Clean only newly generated lines, never player text or archived quotes."""
    raw = orders.clean(cmd.get("speech"), 48)
    if breaks_character(raw, names):
        return ""
    text = speech_text(spoken(raw, speak))
    text = public_quip(text, str, state["log"], guesses=guesses, earlier=prior, names=names)
    if not text:
        return ""
    compact = re.sub(r"\W+", "", text)
    # A denial applies only to its own mention, e.g. “我没亮旗，你亮了”.
    if re.search(r"(?<!没)(?<!没有)(?<!未)(?<!不)(?:亮旗|敢亮|亮了)", compact):
        revealed = any(p.get("revealed") for p in state.get("players", {}).values())
        if not revealed and not any(
            e.get("reveal") and state["turn"] - e["turn"] <= 2 for e in state["log"][:3]
        ):
            return ""
    if _in_trouble(state, seat) and re.search(
        r"还得是你|现在慌了|看热闹|幸灾乐祸|我看乐了|活该|漂亮啊|干得漂亮", compact
    ):
        return ""
    if re.search(r"[东西南北](线|边|家|军|路)|第.步", text):
        return ""
    return text


def action_question(state, models):
    """One reply to a human request, bounded to that player's very next ply."""
    if state["result"] or not state["log"]:
        return None
    event = state["log"][0]
    actor, before = event["seat"], event["turn"] - 1
    if "|" not in models.get(actor, ""):
        return None
    queued = state.get("_talk_limits", {}).get("on_move")
    if queued and queued[0] == before and queued[2] == models[actor]:
        return next((
            msg for msg in reversed(state.get("_talk", ()))
            if msg.get("id") == queued[1] and msg["turn"] == before
            and msg.get("to") == actor and models.get(msg["seat"], "玩家") == "玩家"
        ), None)
    # A player can also address the next seat in the message attached to a move.
    if len(state["log"]) > 1:
        prev = state["log"][1]
        report = prev.get("report", {})
        if (prev["turn"] == before and models.get(prev["seat"], "玩家") == "玩家"
                and recall.action_request(report, actor)):
            return dict(report, seat=prev["seat"], turn=before)
    return None


def after_move(state, models, current, line, *, receipts=None, names=None):
    actor = state["log"][0]["seat"]
    opening = action_question(state, models)
    defer = None
    if line and line.get("quip"):
        opening = dict(line, seat=actor, turn=state["turn"])
        if recall.action_request(opening, state["active"]):
            defer = state["active"]
    return perform(state, models, current, opening=opening, defer=defer, receipts=receipts, names=names)


def perform(state, models, current=lambda: True, *, opening=None, defer=None, receipts=None, names=None):
    # Only human questions invite a reply. An AI's line is context for people
    # already reacting to the board, never a reason for another round of calls.
    direct = bool(opening and models.get(opening["seat"]) == "玩家" and not state["result"])
    recent = _recent_chat(state)
    reactions, key_event = candidates(state, models, recent_chat=recent)
    history = table.timeline(state) if direct or reactions else []
    addressed = listeners(state, models, opening, models, history=history, names=names) if direct else []
    reserved = {defer, opening["seat"] if opening else None}
    # One direct reply and one independent board reaction share the wave.
    seats = [s for s in addressed if s not in reserved]
    if key_event or not direct:
        others = [s for s in reactions if s not in reserved and s not in addressed]
        if others:
            seats = seats[:1] + others if seats else others
    seats = seats[:2]
    speak = dialogue(models, names=names)
    names = names or {s: speak(s) for s in g.SEATS}
    lines, costs, updates = [], receipts if receipts is not None else [], {}
    now = state["log"][0]
    # Silent combats also form memories. No extra model call or private board.
    for side in g.SEATS:
        if "|" not in models.get(side, ""):
            continue
        previous = remember(state, side, models).get("social", {})
        snapshot = previous.copy()
        persona.update(snapshot, now, side, names, models, state["_journal"])
        if snapshot != previous:
            updates[side] = snapshot
    outer = connections.request_deadline.get()
    deadline = min(time.monotonic() + 12, outer if outer is not None else float("inf"))
    for index, seat in enumerate(seats):
        if not current():
            break
        direct = seat in addressed
        heard = [opening, *lines] if opening else lines
        if direct:
            # Reuse the exact historical line so a later message is not quoted twice.
            opening = next((r for r in history if recall.key(r) == recall.key(opening)), opening)
            data = direct_context(state, seat, models, names, opening, history)
            parent, guesses = opening, ("39", "40")
        else:
            data, parent, guesses = context(state, seat, models, heard, names, recent=recent)
        # Keep any tighter caller deadline. An optional line must not take
        # the full transport timeout or start a second wave after a long wait.
        if time.monotonic() >= deadline:
            break
        token = connections.request_deadline.set(deadline)
        try:
            addresses = {}
            if not direct:
                participants = {now["seat"], now["enemy"], owner(now), *g.team(seat)}
                if prior := two_fronts(state["log"]):
                    participants.add(prior["seat"])
                if parent:
                    participants.add(parent["seat"])
                addresses = {
                    s: n for s, n in names.items() if s != seat and s in participants
                    and (state["players"][s]["alive"] or s in now["out"])
                }
            agent = player.snapshot(state, seat, models, history=history, names=names)
            cmd, cost = room_usage.reaction(
                request, seat, models[seat], data, addresses, direct=direct, agent=agent
            )
        finally:
            connections.request_deadline.reset(token)
        costs.append((seat, cost))
        if not cmd:
            continue
        memory = updates.get(seat)
        if memory is None:
            memory = remember(state, seat, models).get("social", {}).copy()
        line = public_face(cmd, state, seat)
        target = (
            opening["seat"]
            if direct
            else next(
                (s for s, n in addresses.items() if cmd.get("to") in (n, s)), None
            )
        )
        updates[seat] = memory
        prior = [r["quip"] for r in (*history, *heard) if r.get("quip")]
        text = public_speech(cmd, speak, state, seat, guesses, prior, names=names)
        if text and not (
            not state["result"]
            and state["players"][seat]["alive"]
            and re.search(r"收工|散场|下把见|下局见|提前庆祝胜利|这局结束", text)
        ):
            line["quip"] = text
            table.direct_voice(line, cmd)
            if target:
                line["to"] = target
                if parent and parent["seat"] == target and parent.get("to") in (seat, None):
                    line["reply_to"] = parent["turn"]
                # A direct address takes the remaining slot. Never spawn
                # a third speaker or displace a critical flag reaction.
                if (
                    index == 0
                    and target not in reserved
                    and not direct
                    and len(seats) == 2
                    and not key_event
                    and "|" in models.get(target, "")
                    and state["players"][target]["alive"]
                ):
                    seats[1] = target
                if (
                    len(seats) == 1
                    and not key_event
                    and target not in reserved
                    and not direct
                    and (
                        target in (now["seat"], now["enemy"]) or target in g.team(seat)
                    )
                    and state["players"][target]["alive"]
                    and "|" in models[target]
                    and (
                        not any(len(r) > 6 for r in state["_journal"][-4:-1])
                        or "?" in text
                        or "？" in text
                    )
                ):
                    seats.append(target)
        cost["response"] = (
            "发言"
            if line.get("quip")
            else "文本未通过公开校验"
            if cmd.get("speech")
            else "表情"
            if line
            else "沉默"
        )
        if line:
            lines.append(dict(line, seat=seat, turn=state["turn"]))
    return {"updates": updates, "lines": lines}, costs
