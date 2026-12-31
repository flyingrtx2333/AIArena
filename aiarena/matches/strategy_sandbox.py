"""Bounded, private QuickJS execution shared by programming games."""

import importlib.util
import json
import re
import socket
import struct
import subprocess
import sys
import time
from functools import lru_cache
from pathlib import Path

HERE = Path(__file__).resolve().parent
MAX_CODE = 32000


class BadStrategy(Exception):
    """Only fixed, safe messages are displayed by the control API."""

    seat = None


class ScriptError(BadStrategy):
    """An executed policy failed. Only the author receives the diagnostic."""

    def __init__(self, message, diagnostic=None):
        super().__init__(message)
        self.diagnostic = diagnostic or message


@lru_cache(maxsize=1)
def _worker():
    package = importlib.util.find_spec("quickjs")
    if sys.platform != "darwin" or not package or not importlib.util.find_spec("numpy"):
        raise BadStrategy("编程沙盒不可用")
    return (
        sys.executable,
        "-I",
        "-S",
        "-B",
        str(HERE / "program_worker.py"),
        str(Path(package.origin).resolve().parent.parent),
    )


class DuelSeat:
    """One private sandbox per side of one duel. Never retry a failed action."""

    def __init__(self):
        self.process = None

    def close(self):
        if self.process is not None:
            self.channel.close()
            self.process.kill()
            self.process.wait()
            self.process = None

    def _receive(self, count, deadline):
        data = bytearray()
        while len(data) < count:
            self.channel.settimeout(max(0, deadline - time.monotonic()))
            chunk = self.channel.recv(count - len(data))
            if not chunk:
                raise EOFError
            data.extend(chunk)
        return bytes(data)

    def run(self, source, prelude):
        deadline = time.monotonic() + 5
        if self.process is None:
            parent, child = socket.socketpair()
            try:
                with child:
                    self.process = subprocess.Popen(
                        (*_worker(), "duel"), stdin=child, stdout=child,
                        stderr=subprocess.DEVNULL, env={}, cwd="/")
            except BaseException:
                parent.close()
                raise
            self.channel = parent
        try:
            self.channel.settimeout(max(0, deadline - time.monotonic()))
            self.channel.sendall(struct.pack("!II", len(source), prelude) + source)
            ok, retire, size = struct.unpack("!??I", self._receive(6, deadline))
            if size > 16384:
                raise EOFError
            payload = self._receive(size, deadline)
        except TimeoutError:
            self.close()
            raise BadStrategy("策略执行超时") from None
        except (EOFError, OSError):
            self.close()
            raise BadStrategy("策略执行失败") from None
        if retire:
            self.close()
        return subprocess.CompletedProcess((), 0 if ok else 2, payload if ok else b"", b"" if ok else payload)


def evaluate_json(source, prelude_lines=0, sandbox=None):
    """Run an isolated strategy and decode its bounded JSON result before game validation."""
    try:
        run = sandbox.run(source.encode(), prelude_lines) if sandbox else subprocess.run(
            (*_worker(), str(prelude_lines)),
            input=source.encode(),
            capture_output=True,
            env={},
            cwd="/",
            timeout=5,
        )
    except subprocess.TimeoutExpired:
        raise BadStrategy("策略执行超时") from None
    except OSError:
        raise BadStrategy("编程沙盒未启动") from None
    if run.returncode:
        if run.stderr == b"time":
            raise ScriptError("策略执行超时", "QuickJS 执行超过 1 秒")
        if run.stderr == b"invalid":
            raise ScriptError("策略未返回指令")
        if run.stderr == b"script":
            raise ScriptError("策略执行失败", "QuickJS 运行异常")
        match = re.fullmatch(
            rb"(ReferenceError|SyntaxError|TypeError|RangeError):([a-zA-Z0-9_$]{0,48}):(\d{0,6})"
            rb"(?::(mobility|selfHit|shotMobility|field|score):([a-z]{1,8}):([a-zA-Z0-9_$-]{1,48}))?", run.stderr)
        if match:
            kind, name, line, tool, arg, value = match.groups()
            detail = kind.decode()
            if name:
                detail += f": {name.decode()} is not defined"
            if tool == b"field":
                detail += f" · {arg.decode()} 没有字段 {value.decode()}，请核对 SDK 字段名"
                # For proxy traps QuickJS can point to the next statement.
                # Only cite a location when it names the offending property.
                lines = source.splitlines()
                at = int(line) if line else 0
                line = next((i for i in (at, at - 1) if prelude_lines < i <= len(lines)
                             and value.decode() in lines[i - 1]), None)
            elif tool == b"score":
                detail += " · g.best 评分必须为数字，不能为 NaN"
            elif tool:
                low = -1 if arg == b"move" else 0
                detail += f" · g.{tool.decode()} 的 {arg.decode()}={value.decode()}，应为 {low}..359 的整数"
            if line and int(line) > prelude_lines:
                detail += f"（第 {int(line) - prelude_lines} 行）"
            raise ScriptError(f"策略执行失败 · {kind.decode()}", detail)
        raise BadStrategy("策略执行失败")
    try:
        return json.loads(run.stdout)
    except (ValueError, RecursionError):
        raise ScriptError("策略未返回指令") from None


def parse_code(text, token):
    text = text.strip()
    fenced = re.fullmatch(r"`{3}(?:javascript|js)?\s*(.*?)\s*`{3}", text, re.S | re.I)
    if fenced:
        text = fenced[1]
    if (token and token in text) or not re.search(r"\bdecide\b", text):
        raise BadStrategy("未返回 decide 函数")
    return text
