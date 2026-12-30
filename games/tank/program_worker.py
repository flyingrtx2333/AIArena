"""Isolated macOS seat. A fresh QuickJS runtime per decision, even in a duel."""

import ctypes
import os
import re
import resource
import struct
import sys
import time


def diagnostic(exc, prelude):
    # Never relay JS exception text. It may be an arbitrary string from the script.
    message = str(exc)
    kind, _, detail = message.partition(": ")
    if kind == "InternalError" and detail.startswith("interrupted"):
        return b"time"
    if kind not in ("ReferenceError", "SyntaxError", "TypeError", "RangeError"):
        return b"script"
    name = re.match(r"'([a-zA-Z_$][a-zA-Z0-9_$]{0,47})' is not defined", detail)
    # The first frame may be an SDK helper. Report its caller in the submitted code.
    lines = re.findall(r"\bat [^\n]*?<input>:(\d{1,6})\b", message)
    line = next((n for n in lines if int(n) > prelude), "")
    arg = re.match(r"sdk:((?:mobility:move|(?:selfHit|shotMobility):(?:move|aim)):"
                   r"(?:-?\d{1,5}|range|NaN|noninteger|object|string|boolean|undefined|function|symbol|bigint))\n", detail)
    if arg and kind in ("TypeError", "RangeError"):
        return f"{kind}::{line}:{arg[1]}".encode()
    issue = re.fullmatch(r"sdk:(field:(?:move|shot|target|tank|bullet):[a-zA-Z_$][a-zA-Z0-9_$]{0,47}"
                         r"|score:best:NaN)", detail.split("\n", 1)[0])
    if issue and kind == "TypeError":
        return f"{kind}::{line}:{issue[1]}".encode()
    return ":".join((kind, name[1] if name else "", line)).encode()


def evaluate(quickjs, program, prelude):
    ctx = quickjs.Context()
    ctx.set_memory_limit(32 << 20)
    ctx.set_max_stack_size(512 << 10)
    ctx.set_time_limit(1.0)
    try:
        value = ctx.eval(program)
        if type(value) is str and len(value) <= 4096:
            return True, value.encode("utf-8")
    except quickjs.JSException as exc:
        return False, diagnostic(exc, prelude)
    return False, b"invalid"


def serve(quickjs):
    while header := sys.stdin.buffer.read(8):
        size, prelude = struct.unpack("!II", header)
        if size > 4 << 20:
            return
        source = sys.stdin.buffer.read(size)
        if len(source) != size:
            return
        ok, payload = evaluate(quickjs, source.decode(), prelude)
        # The OS CPU limit is cumulative. Retire before the next decision
        # could run out of its full QuickJS allowance.
        retire = not ok or time.process_time() >= 0.75
        sys.stdout.buffer.write(struct.pack("!??I", ok, retire, len(payload)) + payload)
        sys.stdout.buffer.flush()
        if retire:
            return


def main():
    if sys.platform != "darwin" or not sys.flags.isolated:
        raise RuntimeError("macOS isolated worker required")
    sys.path.insert(0, sys.argv[1])
    import quickjs

    sandbox = ctypes.CDLL("/usr/lib/libsandbox.dylib").sandbox_init
    sandbox.argtypes = [
        ctypes.c_char_p,
        ctypes.c_uint64,
        ctypes.POINTER(ctypes.c_char_p),
    ]
    resource.setrlimit(resource.RLIMIT_CPU, (2, 2))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    error = ctypes.c_char_p()
    if sandbox(b"(version 1)(deny default)", 0, ctypes.byref(error)):
        raise RuntimeError("sandbox unavailable")
    # The parent only sends the selected public view and this seat's own policy.
    if sys.argv[2] == "duel":
        return serve(quickjs)
    source = sys.stdin.buffer.read(4 << 20).decode()
    ok, payload = evaluate(quickjs, source, int(sys.argv[2]))
    os.write(1 if ok else 2, payload)
    sys.exit(0 if ok else 2)


if __name__ == "__main__":
    main()
