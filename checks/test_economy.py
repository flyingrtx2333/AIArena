"""Run the supervisor on an isolated, in-memory database and fake cloud."""

import os
import subprocess
import sys
import unittest
from pathlib import Path


class Economy(unittest.TestCase):
    def test_cost_guard_and_resume(self):
        script = r"""
import threading,time
from unittest.mock import patch
import server as s
import archive,connections

name="dashscope:deepseek-v4.1-flash-1017"
key="flyingrtx|"+name
s.MODELS[key]=name
connections.profiles["flyingrtx"]={"token":"fake-secret-123","models":[name],"options":{name:{"budget":16384}}}
config={"models":{c:key for c in "ABC"},"style":"eco","limit":72,"credit":2000}
mid=archive.create(123,config)
archive.select(mid)
def step():
    with s.lock:s.control({"action":"step","id":mid})
    for _ in range(300):
        if not s.status["running"] and not s.status["busy"]:return
        time.sleep(.01)
    raise AssertionError("supervisor stalled")
def funds(value):
    with s.lock:s.control({"action":"credit","id":mid,"credit":value})
def reply(p,token,body,publish=None):
    assert body["reasoning_effort"] == "none"
    assert "enable_thinking" not in body and "thinking" not in body
    prompt=body["messages"][0]["content"]
    if "对方报价：" in prompt:
        assert body["max_tokens"]==64 and "你是B国" in prompt
        text="收 A1"
    else:
        assert body["max_tokens"]==256
        text="计划 防御\n待"
        if "你是A国" in prompt:text+="\n信 B 有意结盟\n盟 B"
    return {"choices":[{"message":{"content":text}}],"usage":{"prompt_tokens":100,"completion_tokens":20}}
with patch("connections.call",side_effect=reply) as api:
    threading.Thread(target=s.loop,daemon=True).start()
    step()
    assert api.call_count==0 and "预算" in s.status["error"],s.status
    funds(10000)
    step()
    assert api.call_count==4 and not s.status["error"],s.status
    assert archive.config(mid)["credit"]==9520
    state=archive.frame(mid,1)["state"]
    assert "AB" in state["allies"]
    assert len([e for e in state["events"] if e["kind"]=="mail"])==1
    assert sorted(r["phase"] for r in archive.calls(mid))==["confirm","joint","joint","joint"]
    with archive.db:
        for c in "AB":archive.record(mid,2,c,"joint",key,{"text":"待"})
    step()
    assert api.call_count==5 and archive.config(mid)["credit"]==9400,s.status
    assert archive.frame(mid,2)["state"]["turn"]==2
    api.side_effect=lambda *args:{"choices":[{"message":{"content":"待"}}]}
    step()
    assert api.call_count==8 and archive.config(mid)["credit"]<8500
    funds(0)
    step()
    assert api.call_count==8 and archive.config(mid)["credit"]==0
"""
        subprocess.run(
            [sys.executable, "-c", script],
            cwd=Path(__file__).resolve().parents[1],
            env={
                **os.environ,
                "ORBIT_DB": ":memory:",
                "ORBIT_PROFILES": "/dev/null/empty",
            },
            check=True,
        )
