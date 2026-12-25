"""Partial and historical matches retain accounting without provider exceptions."""

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class Calls(unittest.TestCase):
    def test_calls(self):
        code = """
import archive,threading
log_lock=threading.Lock()
from unittest.mock import patch
from provider import Inference
from world import start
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
with patch("provider.remote",side_effect=[reply,ValueError("do not save this")]):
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
                "import archive; assert len(archive.calls(1))==5",
                "import archive; assert len(archive.calls(1))==5",
            ):
                subprocess.run(
                    [sys.executable, "-c", script], cwd=ROOT, env=env, check=True
                )
