"""Model-side syntax constraints. No selection of strategies, targets, or actions by the engine."""

import math
import re
from collections import Counter
from functools import lru_cache
from itertools import combinations

from orders import Invalid, issue


@lru_cache(maxsize=1)
def name_tokens(tok):
    import mlx.core as mx

    chars = list(range(33, 127)) + list(range(161, 173)) + list(range(174, 256))
    table = {chr(b): b for b in chars}
    i = 256
    for b in range(256):
        if b not in chars:
            table[chr(i)] = b
            i += 1
    valid = []
    for word, idx in tok.get_vocab().items():
        try:
            decoded = bytes(table[ch] for ch in word).decode()
        except (KeyError, UnicodeDecodeError):
            continue
        if re.fullmatch("[一-龥]{1,4}", decoded):
            valid.append(idx)
    return mx.array(valid)


def spec(s, c, phase, offers=None):
    n = s["nations"][c]
    return {
        "me": c,
        "phase": phase,
        "found": not s["turn"],
        "choices": n.get("choices"),
        "land": [x["id"] for x in s["stars"] if x["owner"] == c],
        "links": [x["links"] for x in s["stars"]],
        "units": [f for f in s["ships"] if f["of"] == c],
        "parties": [d for d, v in s["nations"].items() if d != c and not v["dead"]],
        "wars": [k.replace(c, "") for k in s["wars"] if c in k],
        "allies": [k.replace(c, "") for k in s["allies"] if c in k],
        "bank": n["bank"],
        "tech": n["tech"],
        "known": list(n["known"]),
        "offers": [k for k, v in (offers or {}).items() if v[1] == c],
    }


class Grammar:
    """Token trie with free-text fields for diplomacy, plans and invention names."""

    def __init__(self, tok, data):
        self.tok = tok
        self.previous = []
        self.moving = {}
        self.sim = {
            "serial": 100000,
            "events": [],
            "ships": data["units"],
            "nations": {
                data["me"]: {"bank": data["bank"], "tech": data["tech"], "scans": []}
            },
            "stars": [
                {
                    "links": v,
                    "guard": 0,
                    "works": [],
                    "owner": data["me"] if i in data["land"] else None,
                }
                for i, v in enumerate(data["links"])
            ],
        }
        self.d = data
        self.eos = tok.eos_token_id
        self.space = tok.encode(" ", add_special_tokens=False)[0]
        self.nl = tok.encode("\n", add_special_tokens=False)[0]
        self.tokens = []
        self.first = True
        self.encode = lru_cache(maxsize=1024)(
            lambda v: tuple(tok.encode(str(v), add_special_tokens=False))
        )
        self.roster = data["parties"]
        self.group = [
            "".join(v)
            for m in range(1, len(self.roster) + 1)
            for v in combinations(self.roster, m)
        ] + ["全"]

    def fields(self, op, p, prev):
        d = self.d
        if op == "国名" and d.get("choices"):
            if d["choices"].get("marks"):
                return ["name", d["choices"]["colors"], d["choices"]["marks"]]
            return ["name", d["choices"]["colors"]]
        if op in ("国名", "计划"):
            return ["name" if op == "国名" else "goal"]
        if op == "信":
            return [self.group, "free"]
        if op == "换":
            gifts = ["星" + str(k) for k in d["land"] if len(d["land"]) > 1] + [
                "图" + k for k in d["tech"]
            ]
            gifts += ["舰" + str(f["id"]) for f in d["units"]] + [
                "报" + i for i in d["known"]
            ]
            asks = (
                ["无"]
                + ["星" + str(k) for k in range(len(d["links"]))]
                + ["报" + str(k) for k in range(len(d["links"]))]
            )
            asks += ["舰" + str(k) for k in range(1, 101)] + [
                "图" + k for k in d["tech"]
            ]
            for i, kind in enumerate("矿能晶"):
                gifts += [kind + str(j) for j in range(1, min(d["bank"][i], 999) + 1)]
                asks += [kind + str(j) for j in range(1, 101)]
            if len(p) > 2:
                asks = [
                    x
                    for x in asks
                    if x != p[2] and "换 " + p[1] + " " + p[2] + " " + x not in prev
                ]
            return [self.roster, gifts, asks]
        if op in ("盟", "战", "和"):
            done = [
                l.split()[1]
                for l in prev
                if len(l.split()) > 1 and l.split()[0] in ("盟", "和", "战", "解")
            ]
            targets = [x for x in self.roster if x not in done]
            if op == "和":
                targets = [x for x in targets if x in d["wars"]]
            if op == "战":
                targets = [x for x in targets if x not in d["wars"]]
            if op == "盟":
                targets = [x for x in targets if x not in d["allies"]]
            return [targets]
        if op == "解":
            return [d["allies"]]
        if op == "收":
            return [[k for k in d["offers"] if "收 " + k not in prev]]
        if op == "探":
            return [range(len(d["links"]))]
        if op == "研":
            m, e, z = d["bank"]
            cap = min(m, e // 2, math.isqrt(z * 24))
            return ["label"] + [
                range(
                    1,
                    min(
                        5,
                        cap
                        - sum(int(t) for t in p[2 : 2 + i] if t.isdigit())
                        - (4 - i),
                    )
                    + 1,
                )
                for i in range(5)
            ]
        if op == "建":
            m, e, z = d["bank"]
            cap = min(m // 3, e // 2, math.isqrt(z * 24))
            return [d["land"], "label"] + [
                range(
                    int(i == 2 and p[3:5] == ["0", "0"]),
                    min(5, cap - sum(int(t) for t in p[3 : 3 + i] if t.isdigit())) + 1,
                )
                for i in range(3)
            ]
        if op == "造":
            m, e, z = d["bank"]
            can = {
                k: min(
                    12, m // sum(v), e // 2, z // (sum(v) - 10) if sum(v) > 10 else 12
                )
                for k, v in d["tech"].items()
            }
            need = int(p[2]) if len(p) > 2 and p[2].isdigit() else 1
            return [
                d["land"],
                range(1, max(can.values()) + 1),
                [k for k, v in can.items() if v >= need],
            ]
        if op == "进":
            num = Counter()
            energy = Counter()
            for f in sorted(d["units"], key=lambda f: -f["stats"][2]):
                if f["id"] in self.moving:
                    continue
                energy[f["at"]] += max(1, 4 - f["stats"][2])
                if energy[f["at"]] <= d["bank"][1]:
                    num[f["at"]] += 1
            i = int(p[1]) if len(p) > 1 and p[1].isdigit() else 0
            return [
                [k for k, v in num.items() if v > 0],
                d["links"][i],
                range(1, num[i] + 1),
            ]
        return []

    def allowed(self):
        text = self.tok.decode(self.tokens)
        *prev, last = text.split("\n")
        d = self.d
        if d["phase"] != "talk" and len(prev) > len(self.previous):
            for line in prev[len(self.previous) :]:
                if line.strip():
                    try:
                        issue(self.sim, d["me"], line, self.moving)
                    except Invalid:
                        pass
            self.previous = prev
            d["bank"] = self.sim["nations"][d["me"]]["bank"]
        if d["phase"] == "talk":
            if not any(prev) and d["found"]:
                ops = ["国名"]
            elif not any(l.startswith("计划") for l in prev):
                ops = ["计划"]
            else:
                ops = ["信", "换", "盟", "和", "待"]
        else:
            ops = ["待", "信", "盟", "和", "战", "研", "建", "探"]
            if self.fields("收", [], prev)[0]:
                ops.append("收")
            if d["allies"] and not any(q.startswith("解 ") for q in prev):
                ops.append("解")
            if self.fields("造", [], prev)[1]:
                ops.append("造")
            m, e, z = d["bank"]
            if z < 1 or e < 3:
                ops.remove("探")
            if z < 2 or m < 5 or e < 10:
                ops.remove("研")
            if z < 1 or e < 2 or m < 3:
                ops.remove("建")
            if self.fields("进", [], prev)[0] and d["bank"][1] > 0:
                ops.append("进")
        ops = [
            v for v in ops if v not in ("盟", "战", "和") or self.fields(v, [], prev)[0]
        ]
        if len(prev) >= 8 or (prev and prev[-1] == "待"):
            return {self.eos}
        p = last.split(" ")
        offset = len(self.tokens)
        while offset and self.tokens[offset - 1] not in (self.space, self.nl):
            offset -= 1
        frag = self.tokens[offset:]
        if len(p) == 1:
            choices = ops
            end = self.space
        else:
            if p[0] in ("计划", "信") and len(p) > (1 if p[0] == "计划" else 2):
                body = last.split(" ", 1 if p[0] == "计划" else 2)[-1]
                if p[0] == "计划" and not body:
                    return ("label", None)
                if len(body) > (46 if p[0] == "计划" else 180):
                    return {self.nl}
                return None
            fields = self.fields(p[0], p, prev)
            index = len(p) - 2
            if index >= len(fields):
                return {self.nl, self.eos}
            choices = fields[index]
            end = self.space if index < len(fields) - 1 else self.nl
            if choices in ("name", "label"):
                if p[0] == "研" and p[-1] in d["tech"] and len(p[-1]) < 10:
                    return ("label", None)
                if p[0] == "国名" and len(p[-1]) < 2:
                    return ("label", None)
                if len(p[-1]) >= 5:
                    return {end}
                return ("label", end if p[-1] else None)
            if isinstance(choices, str):
                if choices == "goal" and not p[-1]:
                    return ("label", None)
                # Free text may contain spaces. Never supply content for these slots.
                if choices in ("free", "goal", "name"):
                    prefix = last.split(" ", 2 if choices == "free" else 1)[-1]
                    if len(prefix) >= {"free": 90, "goal": 36, "name": 7}[choices]:
                        return {self.nl}
                elif len(p[-1]) >= 5:
                    return {self.space}
                return None
        allowed = set()
        if not frag and len(p) == 1 and prev and "计划" not in ops:
            allowed.add(self.eos)
        for v in choices:
            path = self.encode(v)
            if tuple(frag) != path[: len(frag)]:
                continue
            if len(path) > len(frag):
                allowed.add(path[len(frag)])
            elif len(p) == 1 and v == "待":
                allowed.add(self.eos)
            else:
                allowed.add(end)
                if end == self.nl:
                    allowed.add(self.eos)
        return allowed or {self.nl}

    def __call__(self, context, logits):
        import mlx.core as mx

        if not self.first:
            self.tokens.append(int(context[-1].item()))
        self.first = False
        allow = self.allowed()
        if allow is None:
            # Discourage exact continuations of a repeated trigram, without choosing any strategy.
            recent = self.tokens
            repeat = {
                recent[k + 3]
                for k in range(len(recent) - 3)
                if recent[k : k + 3] == recent[-3:]
            }
            if repeat:
                idx = mx.array(list(repeat))
                logits[:, idx] = logits[:, idx] - 2.5
            return logits
        if isinstance(allow, tuple):
            ids = name_tokens(self.tok)
            if allow[1] is not None:
                ids = mx.concatenate([ids, mx.array([allow[1]])])
        else:
            ids = mx.array(list(allow))
        out = mx.full(logits.shape, -float("inf"), dtype=logits.dtype)
        out[:, ids] = logits[:, ids]
        return out


def choices(values):
    import json

    return (
        "(" + " | ".join(json.dumps(str(x), ensure_ascii=False) for x in values) + ")"
    )


def lan_talk(data):
    menu = data.get("choices")
    first = ""
    if menu:
        mark_rule = (
            ' " " ' + choices(menu["marks"]) if menu.get("marks") else ""
        )
        first = (
            '"国名 " [一-龥]{2,5} " " '
            + choices(menu["colors"])
            + mark_rule
            + r' "\n" '
        )
    return (
        "\n".join(
            [
                "root ::= " + first + r'"计划 " [^\n\r]{1,90} ("\n" message){0,8}',
                "party ::= " + choices(data["parties"]),
                r'message ::= "信 " ("全" | party+) " " [^\n\r]{1,100} | ("盟 " | "和 ") party | "换 " party " " item " " (item | "无")',
                r'item ::= [矿能晶星舰报] [0-9]{1,5} | "图" [一-龥]{1,12}',
            ]
        )
        + "\n"
    )


def lan_orders(data, quality):
    """llama.cpp GBNF for the seat's own observations, without choosing actions."""
    ships = Counter(f["at"] for f in data["units"])
    stars = choices(range(len(data["links"])))
    land = choices(data["land"])
    tech = choices(data["tech"])
    party = choices(data["parties"])
    ops = [
        '"待"',
        '"探 " star',
        '"研 " name (" " [1-5]){5}',
        '"建 " land " " name (" " [0-5]){3}',
        '"造 " land " " ([1-9] | "1" [0-2]) (" " tech)?',
    ]
    for i, count in ships.items():
        ops.append(
            f'"进 {i} " {choices(data["links"][i])} " " {choices(range(1, min(count, 999) + 1))}'
        )
    future = ["order", '"造 " star " " [1-9] (" " name)?']
    for i in sorted(map(int, data["known"])):
        future.append(f'"进 {i} " {choices(data["links"][i])} " " [1-9] [0-9]{{0,2}}')
    repair = data.get("repairs", 0)
    if repair:
        root = r"order" + r' ("\n" order)' * (repair - 1)
    else:
        root = r'command ("\n" command){0,7}'
        if quality:
            root += r' (("\n明日 " future){1,8} ("\n后日 " future){0,8} ("\n重议 " condition)?)?'
    command = r'order | ("战 " | "盟 " | "和 " | "解 ") party | "信 " (party | "全") " " [^\n\r]{1,90}'
    if data["offers"]:
        command += ' | "收 " ' + choices(data["offers"])
    return (
        "\n".join(
            [
                "root ::= " + root,
                "order ::= " + " | ".join(ops),
                "command ::= " + command,
                "star ::= " + stars,
                "land ::= " + land,
                "tech ::= " + tech,
                "party ::= " + party,
                r"name ::= [一-龥]{1,8}",
                r'condition ::= [矿能晶] [<>] [0-9]{1,5} | "敌到 " star',
                # Future fleets can have moved and new systems may be controlled.
                "future ::= " + " | ".join(future),
            ]
        )
        + "\n"
    )
