"""Partial and historical matches retain accounting without provider exceptions."""

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class Calls(unittest.TestCase):
    def test_orbit_metering_and_resume_ignore_historical_partial_decisions(self):
        code = """
import threading
from games.starorbit.archive import Archive
archive = Archive()
from aiarena.models import usage_audit
key="openai|test"
config={"models":dict.fromkeys("AB", key)}
mid=archive.create(121,config)
state=archive.frame(mid,0)["state"]
with archive.db:
    for seat,finish,reasoning in (("A","length",30),("B","tool_calls",0)):
        archive.record(mid, 1, seat, "command", key, dict(text="造 1 1",input=60,output=40,
                       reasoning_tokens=reasoning, diagnostics={"finish":finish,"attempt":1}))
assert list(archive.pending_phase(mid, state, config, "command")) == ["B"]
assert archive.truncated_seats(mid, state, config) == {("command", "A")}
assert not archive.truncated_seats(mid, state, {"models":{"A":"openai|other"}})
assert [r["reasoning_tokens"] for r in archive.calls(mid)] == [0,30]
assert archive.listing()[0]["usage"]["tokens"] == 200
page=usage_audit.batch({"starorbit":(archive.db,threading.Lock())})
assert [r[page["fields"].index("reasoning")] for r in page["rows"]] == [0,30]
"""
        with tempfile.TemporaryDirectory() as d:
            env = {**os.environ, "ORBIT_PROFILES": d + "/empty", "ORBIT_DB": d + "/db"}
            subprocess.run([sys.executable, "-c", code], cwd=ROOT, env=env, check=True)

    def test_calls(self):
        code = """
import threading
from games.starorbit.archive import Archive
archive = Archive()
log_lock=threading.Lock()
from unittest.mock import patch
from games.starorbit.ai.inference import Inference
from games.starorbit.simulation.world import start
config={"models":{"A":"API","B":"API"}}
mid=archive.create(123,config)
s=start(123,config)
s['turn']=1
reply={"text":"待","input":2,"output":3,"seconds":0.1}
archive.save(mid,s,{"A":{"talk":reply,"action":reply,"retry":reply}},2)
ai=Inference()
def record(c,model,result,error):
    with log_lock,archive.db:
        archive.record(mid,2,c,'talk',model,result,error)
ai.log=record
with patch("games.starorbit.ai.inference.remote",side_effect=[reply,ValueError("do not save this")]):
    try:
        ai.batch({"A":"one","B":"two"},config["models"],64,{})
    except ValueError:
        pass
rows=archive.calls(mid)
assert len(rows)==5
assert sum(r['failed']=='ValueError' for r in rows)==1
assert "do not save" not in str(rows)
assert archive.listing()[0]['usage']=={'count':5,'tokens':20,'cached':0,'missing':1}
with archive.db:
    archive.db.execute('DELETE FROM calls WHERE turn=1')
"""
        with tempfile.TemporaryDirectory() as d:
            env = {**os.environ, "ORBIT_PROFILES": d + "/empty", "ORBIT_DB": d + "/db"}
            for script in (
                code,
                "from games.starorbit.archive import Archive; assert len(Archive().calls(1))==5",
                "from games.starorbit.archive import Archive; assert len(Archive().calls(1))==5",
            ):
                subprocess.run(
                    [sys.executable, "-c", script], cwd=ROOT, env=env, check=True
                )
