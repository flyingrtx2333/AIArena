"""Fresh macOS seat per call. No engine, files, network or host callbacks in JS."""

import ctypes
import json
import os
import resource
import sys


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
        if type(value) is str and len(value) <= 160:
            os.write(1, value.encode("utf-8"))
            return
    except quickjs.JSException as exc:
        os.write(2, b"time" if "interrupted" in str(exc) else b"script")
    sys.exit(2)


if __name__ == "__main__":
    main()
