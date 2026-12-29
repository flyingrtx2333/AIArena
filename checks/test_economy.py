"""Run the supervisor on an isolated, in-memory database and fake cloud."""

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


class Economy(unittest.TestCase):
    def test_unlimited_cloud_and_resume(self):
        script = r"""
import json,threading,time
from unittest.mock import patch
from aiarena.models import connections
from aiarena.models.catalog import MODELS
from games.starorbit.runner import create_manager
s = create_manager()
archive = s.archive

name="dashscope:deepseek-v4.1-flash-1017"
key="flyingrtx|"+name
MODELS[key]=name
connections.profiles["flyingrtx"]={"token":"fake-secret-123","models":[name],"options":{name:{"budget":16384}}}
config={"models":{c:key for c in "ABC"},"style":"eco","limit":72,"credit":0}
from checks.test_first_contact import introduce
from games.starorbit.simulation.world import start
mid=archive.create(123,config,initial=introduce(start(123,config), "AB"))
archive.select(mid)
def step():
    with s.lock:s.control({"action":"step","id":mid})
    for _ in range(300):
        if not s.status["running"] and not s.status["busy"]:return
        time.sleep(.01)
    raise AssertionError("supervisor stalled")
def reply(p,token,body,publish=None):
    assert body["reasoning_effort"] == "low"
    assert "enable_thinking" not in body and "thinking" not in body
    assert body["messages"][0]["role"] == "system"
    assert body["tools"], "cloud empires must receive agent tools"
    payload = json.loads(body["messages"][1]["content"])
    if payload.get("incoming_offers"):
        assert body["max_tokens"]==64 and payload["seat"]=="B"
        calls=[{"id":"c1","type":"function","function":{"name":"accept_offer","arguments":json.dumps({"offer_id":"A1"})}}]
    else:
        assert body["max_tokens"]==256
        calls=[
            {"id":"c1","type":"function","function":{"name":"set_plan","arguments":json.dumps({"summary":"防御"})}},
            {"id":"c2","type":"function","function":{"name":"hold","arguments":"{}"}},
        ]
        if payload["seat"]=="A":
            calls.extend([
                {"id":"c3","type":"function","function":{"name":"send_message","arguments":json.dumps({"to":"B","message":"有意结盟"})}},
                {"id":"c4","type":"function","function":{"name":"propose_alliance","arguments":json.dumps({"target":"B"})}},
            ])
    return {"choices":[{"finish_reason":"tool_calls","message":{"content":"","tool_calls":calls}}],"usage":{"prompt_tokens":100,"completion_tokens":20}}
with patch("aiarena.models.connections.call",side_effect=reply) as api:
    s.start()
    step()
    assert api.call_count==4 and not s.status["error"],s.status
    state=archive.frame(mid,1)["state"]
    assert "AB" in state["allies"]
    assert len([e for e in state["events"] if e["kind"]=="mail"])==1
    assert sorted(r["phase"] for r in archive.calls(mid))==["confirm","joint","joint","joint"]
    with archive.db:
        for c in "AB":archive.record(mid,2,c,"joint",key,{"text":"待"})
    step()
    assert api.call_count==5 and not s.status["error"],s.status
    assert archive.frame(mid,2)["state"]["turn"]==2
    # Config without any credit field also runs without pausing.
    archive.update_config(mid, credit=None)
    api.side_effect=lambda *args:{"choices":[{"message":{"content":"待"}}]}
    step()
    assert api.call_count==8 and not s.status["error"],s.status
    # Switching an empire's model while paused updates config and versions and clears errors.
    alt_name="dashscope:qwen3-max"
    alt_key="bailian|"+alt_name
    MODELS[alt_key]=alt_name
    s.status["error"]="previous failure"
    with s.lock:
        s.control({"action":"seat_model","id":mid,"seat":"A","model":alt_key})
    assert archive.config(mid)["models"]["A"]==alt_key
    assert archive.config(mid)["versions"]["A"]==alt_name
    assert s.status["error"]==""
    # Reject invalid model key
    try:
        with s.lock:
            s.control({"action":"seat_model","id":mid,"seat":"A","model":"missing|model"})
        raise AssertionError("expected ValueError for invalid model")
    except ValueError:
        pass
    # Keep the simulated running flag private to this check. Otherwise the
    # background loop can consume it and finish a single step before control().
    with s.lock:
        s.status["running"]=True
        try:
            s.control({"action":"seat_model","id":mid,"seat":"A","model":key})
            raise AssertionError("expected ValueError while running")
        except ValueError:
            pass
        finally:
            s.status["running"]=False
"""
        # Provider and per-game settings are sibling files. Both must resolve
        # under a real, empty directory for the mock profile.
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        subprocess.run(
            [sys.executable, "-c", script],
            cwd=Path(__file__).resolve().parents[1],
            env={
                **os.environ,
                "ORBIT_DB": ":memory:",
                "ORBIT_PROFILES": str(Path(folder.name) / "providers.json"),
            },
            check=True,
        )
