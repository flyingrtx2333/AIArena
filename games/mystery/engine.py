"""One ruleset for private rooms, local practice and archived AI games."""

import random
from collections import Counter
from copy import deepcopy

from aiarena.models import prompt_guard
from games.mystery import dialogue, scripts

SEATS = "ABCDEF"
PHASES = {
    "search": "初搜", "speak": "陈述", "inspect": "复搜", "challenge": "对质",
    "reply": "回应", "defend": "申辩", "answer": "还原", "vote": "指认", "runoff": "复投", "done": "揭晓",
}
SPEECH = {"speak", "challenge", "reply", "defend"}


def create(seed, seats=SEATS, *, script=scripts.DEFAULT):
    b = scripts.book(script)
    if list(seats) != list(SEATS):
        raise ValueError("剧本杀需要六名玩家")
    rng = random.Random(seed)
    cast = list(range(6))
    rng.shuffle(cast)
    culprit = rng.choice(SEATS)
    players, private = {}, {}
    for s, i in zip(SEATS, cast):
        name, job, secret, memory, motive = b["cast"][i]
        players[s] = dict(name=name, job=job, group=b["groups"][i // 3], mark=b["marks"][i % 3], alive=True)
        private[s] = dict(secret=secret, memory=memory, lead=b["leads"][i],
                          role="真凶" if s == culprit else "调查者", hand={})
        if s == culprit:
            private[s]["crime"] = f"你为了{motive}，{b['method']}"
    cards, answer, proof, copies = scripts.deal(script, players[culprit], rng)
    private[culprit]["answer"] = answer
    order = list(SEATS)
    rng.shuffle(order)
    return dict(script=script, seats=list(SEATS), players=players, private=private, culprit=culprit,
                cards=cards, copies=copies, answer=answer, proof=proof, phase="search", turn=0, speaker=None, order=order,
                evidence={}, ballots=[], shortlist=[], log=[dict(type="story", text=b["intro"])],
                direct_replies=True, winner="", result="")


def acting(state):
    return [] if state["result"] else [state["speaker"]] if state["speaker"] else state["seats"]


def view(state, seat=None):
    """Project before rendering or deciding. Never serialize the dealer's deck."""
    visible = {key: state[key] for key in (
        "script", "seats", "players", "phase", "turn", "speaker", "evidence", "ballots",
        "shortlist", "log", "winner", "result",
    )}
    visible["label"] = PHASES[state["phase"]]
    if seat:
        visible["mine"] = state["private"][seat]
    if state["result"]:
        visible["solution"] = state["solution"]
        visible["roles"] = state["private"]
    return visible


def prompt(visible, seat):
    phase = visible["phase"]
    b = scripts.book(visible["script"])
    others = {s: p["name"] for s, p in visible["players"].items() if s != seat}
    if phase in ("search", "inspect"):
        index = int(phase == "inspect")
        row = b["sites"][index]
        hints = b["guide"]["actions"][3*index:3*index+3]
        return dict(title="选一处搜证，结果先保密", choices=dict(zip(row, hints, strict=True)))
    if phase == "answer":
        return dict(title=b["question"], choices={k: k for k in b["options"]})
    if phase == "defend":
        choices = {k: f"补交 · {k}" for k in visible["mine"]["hand"] if k not in visible["evidence"]}
        return dict(title="最后申辩", choices={"keep": "只作陈述", **choices}, limit=160)
    if phase == "reply":
        asker = others[visible["log"][0]["seat"]]
        return dict(title=f"回应{asker}", choices={"reply": "回应"}, limit=160)
    if phase in SPEECH:
        choices = {"show": "公开证物", "keep": "保留证物"}
        if phase == "challenge":
            if visible["mine"].get("copy"):
                choices["forge"] = "出示仿件"
            choices = {f"{mode}:{s}": f"{label} · 质询{name}" for mode, label in choices.items()
                       for s, name in others.items()}
        return dict(title="点名提问" if phase == "challenge" else "要给大家看这份证物吗？", choices=choices, limit=160)
    if phase == "runoff":
        others = {s: name for s, name in others.items() if s in visible["shortlist"]}
    return dict(title="平票复投" if phase == "runoff" else "指认真凶", choices=others)


def human_prompt(visible, seat):
    menu = prompt(visible, seat)
    if visible["phase"] in SPEECH:
        menu["drafts"] = {k: dialogue.line(visible, seat, k, human=True) for k in menu["choices"]}
    return menu


def action(visible, seat, choice, text=""):
    menu = prompt(visible, seat)
    if not isinstance(choice, str) or choice not in menu["choices"]:
        raise ValueError("请从可用行动中选择")
    if not isinstance(text, str) or len(text) > menu.get("limit", 0) or not prompt_guard.printable_speech(text):
        raise ValueError("发言过长或含特殊字符")
    prompt_guard.require_text(text)
    return {"choice": choice, "text": text.strip()}


def _log(st, kind, text, **extra):
    st["log"].insert(0, dict(type=kind, text=text, **extra))


def _leaders(votes):
    counts = Counter(votes.values())
    return [s for s, n in counts.items() if n == max(counts.values())]


def _finish(st, leaders):
    guilty = st["culprit"]
    picked = leaders[0] if len(leaders) == 1 else None
    answers = _leaders(st["responses"])
    solution = answers[0] if len(answers) == 1 else None
    solved = solution == st["answer"]
    caught = picked == guilty
    win = caught and (solved or st["script"] != "snow")
    result = "真凶落网" if caught else "真凶脱身"
    if st["script"] == "snow":
        result += " · " + ("撤离成功" if solved else "撤离失败")
    else:
        result += " · " + ("还原成功" if solved else "还原失败")
    name = st["players"][guilty]["name"]
    b = scripts.book(st["script"])
    crime = st["private"][guilty]["crime"].replace("你为了", name + "为了", 1)
    proof = st["proof"]
    if site := st.get("forged"):
        proof += f" {name}展示的「{site}」是仿件。原件记载：" + st["cards"][site]
    st.update(phase="done", result=result, winner=",".join(s for s in SEATS if (s != guilty) == win),
              solution=dict(culprit=guilty, picked=picked, question=b["question"], answer=st["answer"],
                            chosen=solution, responses=st["responses"], proof=proof, crime=crime,
                            team="调查者" if win else "真凶"))
    _log(st, "result", f"{result}。真凶是{name}。")


def _speech(st, seat, move):
    phase = st["phase"]
    mode, _, target = move["choice"].partition(":")
    mine = st["private"][seat]
    text = move["text"] or dialogue.line(view(st, seat), seat, move["choice"], human=True)
    site = next(reversed(mine["hand"]))
    exhibit = ""
    if mode == "forge":
        st["forged"] = site
        exhibit = mine["copy"]
    elif mode == "show":
        exhibit = mine["hand"][site]
    elif phase == "defend" and mode != "keep":
        site = mode
        exhibit = mine["hand"][site]
    if exhibit:
        if site in st["evidence"] and st["evidence"][site] != exhibit:
            st["evidence"][site + " · 另一份"] = exhibit
        else:
            st["evidence"][site] = exhibit
    asker = st["log"][0]["seat"] if phase == "reply" else ""
    _log(st, "speech", text, seat=seat, suspect=target, site=site if exhibit else "", exhibit=exhibit,
         reply_to=asker)
    # Matches saved before direct replies keep their original turn budget.
    if phase == "challenge" and st.get("direct_replies"):
        st.update(phase="reply", speaker=target)
        return
    if phase == "defend":
        st.update(phase="answer", speaker=None)
        _log(st, "story", "证词封存。请独立回答：" + scripts.book(st["script"])["question"])
        return
    idx = st["order"].index(asker or seat) + 1
    if idx < len(st["order"]):
        if phase == "reply":
            st["phase"] = "challenge"
        st["speaker"] = st["order"][idx]
    else:
        st["speaker"] = None
        if phase == "speak":
            st["phase"] = "inspect"
            _log(st, "story", scripts.book(st["script"])["twist"])
        else:
            # On equal pressure the most recently challenged seat responds.
            pressure = Counter(r["suspect"] for r in st["log"] if r.get("suspect"))
            speaker = pressure.most_common(1)[0][0]
            st.update(phase="defend", speaker=speaker)
            _log(st, "story", f"{st['players'][speaker]['name']}受到最多质询，可在投票前补交证物并申辩。")


def step(state, actions):
    if state["result"] or set(actions) != set(acting(state)):
        raise ValueError("行动与当前阶段不符")
    st = deepcopy(state)
    phase = st["phase"]
    st["turn"] += 1
    before = len(st["log"])
    checked = {s: action(view(st, s), s, **move) for s, move in actions.items()}
    choices = {s: move["choice"] for s, move in checked.items()}
    if phase in ("search", "inspect"):
        for s, site in choices.items():
            st["private"][s]["hand"][site] = st["cards"][site]
            if s == st["culprit"] and phase == "inspect":
                st["private"][s]["copy"] = st["copies"][site]
        if phase == "inspect":
            st["order"].reverse()
        st.update(phase="speak" if phase == "search" else "challenge", speaker=st["order"][0])
        _log(st, "story", "搜证结束。依次陈述，可出示或保留证物。" if phase == "search" else
             "点一个人问话。对方回答后，轮到下一位提问。")
    elif phase in SPEECH:
        _speech(st, state["speaker"], checked[state["speaker"]])
    elif phase == "answer":
        st.update(responses=choices, phase="vote")
        _log(st, "story", "答案已密封。请投票指认真凶，不可投自己。")
    else:
        st["ballots"].append(choices)
        leaders = _leaders(choices)
        if len(leaders) > 1 and phase == "vote":
            st.update(phase="runoff", shortlist=leaders)
            _log(st, "story", "最高票并列，请在平票者中复投。再次平票，真凶脱身。")
        else:
            _finish(st, leaders)
    return st, st["log"][:len(st["log"]) - before]
