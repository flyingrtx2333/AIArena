"""Server-side Traditional Chinese display localization using the shared OpenCC dictionary."""
import json
import re
from functools import lru_cache
from html.parser import HTMLParser

from aiarena.paths import PUBLIC

DICTIONARY = PUBLIC / "shared/zh-hant.json"
HAN = re.compile(r"[\u3400-\u9fff]")
SKIP = frozenset({"script", "style", "textarea", "pre", "code"})
VOID = frozenset({"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"})
ATTR = re.compile(r'((?<![\w:-])(?:title|aria-label|aria-valuetext|alt|placeholder|content)\s*=\s*)(["\'])(.*?)\2', re.S | re.I)


@lru_cache(maxsize=1)
def _maps():
    groups = []
    for mapping in json.loads(DICTIONARY.read_bytes()):
        maximum = {}
        for key in mapping:
            maximum[key[0]] = max(maximum.get(key[0], 0), len(key))
        groups.append((mapping, maximum))
    return groups


def convert(text):
    if not HAN.search(text):
        return text
    for mapping, maximum in _maps():
        parts = []
        i = 0
        while i < len(text):
            for length in range(min(maximum.get(text[i], 0), len(text)-i), 0, -1):
                match = text[i:i+length]
                if match in mapping:
                    parts.append(mapping[match])
                    i += length
                    break
            else:
                parts.append(text[i])
                i += 1
        text = "".join(parts)
    return text


class _DisplayHTML(HTMLParser):
    """Keep URLs, original form values, IDs, scripts and JSON payloads intact."""
    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.out = []
        self.skip = []
        self.ld = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        raw = self.get_starttag_text()
        if not self.skip:
            if tag in SKIP or attrs.get("translate") == "no" or "contenteditable" in attrs:
                self.ld = tag == "script" and attrs.get("type") == "application/ld+json"
                if tag not in VOID:
                    self.skip.append(tag)
            else:
                raw = ATTR.sub(lambda m: m[1] + m[2] + convert(m[3]) + m[2], raw)
        elif tag not in VOID:
            self.skip.append(tag)
        self.out.append(raw)

    def handle_startendtag(self, tag, attrs):
        raw = self.get_starttag_text()
        self.out.append(raw if self.skip else ATTR.sub(lambda m: m[1] + m[2] + convert(m[3]) + m[2], raw))

    def handle_endtag(self, tag):
        if self.skip and self.skip[-1] == tag:
            self.skip.pop()
            if not self.skip:
                self.ld = False
        self.out.append("</" + tag + ">")

    def handle_data(self, text):
        if self.ld:
            # The builder generates JSON-LD with escaped '<'. Convert display
            # fields only, leaving URLs and language tags unchanged.
            data = json.loads(text)
            def walk(value):
                if isinstance(value, dict):
                    return {k: convert(v) if k in ("name", "description") and isinstance(v, str)
                            else walk(v) for k, v in value.items()}
                if isinstance(value, list):
                    return [walk(v) for v in value]
                return value
            text = json.dumps(walk(data), ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")
        self.out.append(text if self.skip else convert(text))

    def handle_entityref(self, name):
        self.out.append("&" + name + ";")

    def handle_charref(self, name):
        self.out.append("&#" + name + ";")

    def handle_comment(self, data):
        self.out.append("<!--" + data + "-->")

    def handle_decl(self, decl):
        self.out.append("<!" + decl + ">")


def markup(html):
    parser = _DisplayHTML()
    parser.feed(html)
    parser.close()
    return "".join(parser.out)
