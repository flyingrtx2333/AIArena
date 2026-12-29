"""Fresh macOS seat per call. No engine, files, network or host callbacks in JS."""

import ctypes
import json
import os
import re
import resource
import sys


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
    arg = re.match(r"sdk:((?:mobility:move|selfHit:(?:move|aim)):"
                   r"(?:-?\d{1,5}|range|NaN|noninteger|object|string|boolean|undefined|function|symbol|bigint))\n", detail)
    if arg and kind in ("TypeError", "RangeError"):
        return f"{kind}::{line}:{arg[1]}".encode()
    issue = re.fullmatch(r"sdk:(field:(?:move|shot|target|tank|bullet):[a-zA-Z_$][a-zA-Z0-9_$]{0,47}"
                         r"|score:best:NaN)", detail.split("\n", 1)[0])
    if issue and kind == "TypeError":
        return f"{kind}::{line}:{issue[1]}".encode()
    return ":".join((kind, name[1] if name else "", line)).encode()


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
    ctx = quickjs.Context()
    ctx.set_memory_limit(32 << 20)
    ctx.set_max_stack_size(512 << 10)
    ctx.set_time_limit(1.0)
    error = ctypes.c_char_p()
    if sandbox(b"(version 1)(deny default)", 0, ctypes.byref(error)):
        raise RuntimeError("sandbox unavailable")
    # The parent only sends the selected public view and this seat's own policy.
    program = sys.stdin.buffer.read(4 << 20).decode("utf-8")
    try:
        value = ctx.eval(program)
        # Action plus bounded private JSON memory. The parent checks both.
        if type(value) is str and len(value) <= 4096:
            os.write(1, value.encode("utf-8"))
            return
    except quickjs.JSException as exc:
        os.write(2, diagnostic(exc, int(sys.argv[2])))
    else:
        os.write(2, b"invalid")
    sys.exit(2)


if __name__ == "__main__":
    main()
