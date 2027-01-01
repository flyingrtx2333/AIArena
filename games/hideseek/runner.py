"""Two-team series and mirrored round-robin tournaments."""

import gzip
import json
from pathlib import Path

from aiarena.matches.strategy_series import StrategySeries
from games.hideseek import engine

EXHIBITION = Path(__file__).with_name("exhibition.json.gz")


class HideSeek(StrategySeries):
    game = "hideseek"
    title = "AI躲猫猫"
    engine = engine
    default_seed = 5
    lineups = [list("ABCDEFGH"[:n]) for n in (2, 4, 6, 8)]
    scoring = "胜 3 分，平 1 分，负 0 分。两队每两轮同图换边。四队及以上打双循环，每对各藏、搜一次。总积分相同则并列。"

    def initial_match(self):
        # The shared lobby can open and play this recording without a Node runtime.
        recording = json.loads(gzip.decompress(EXHIBITION.read_bytes()))
        mid = self.create(self.default_seed, self.default_models(), demo=True)
        with self.db:
            self.db.executemany("INSERT INTO frames(match_id,turn,state,events) VALUES(?,?,?,?)",
                                ((mid, state["turn"], json.dumps(state), json.dumps(events))
                                 for state, events in recording))
            last = recording[-1][0]
            self.db.execute("UPDATE matches SET latest=?,winner=?,result=? WHERE id=?",
                            (last["turn"], last["winner"], last["result"], mid))

    def create(self, *args, **options):
        if not options.get("demo") and not engine.node_path():
            raise ValueError("3D 躲猫猫需要 Node.js，请先安装运行环境")
        return super().create(*args, **options)

    def default_models(self, count=2):
        lineup = next((seats for seats in self.lineups if len(seats) == count), None)
        if not lineup:
            raise ValueError("参赛队伍数量或席位有误")
        return dict.fromkeys(lineup, "local")

    @staticmethod
    def schedule(seats, rounds):
        if len(seats) == 2:
            return [dict(seats=seats[::-1] if i % 2 else seats, map=i // 2) for i in range(rounds)]
        plan = []
        for i in range(len(seats) - 1):
            for a, b in zip(seats[:len(seats) // 2], reversed(seats)):
                plan.extend([dict(seats=[a, b], map=i), dict(seats=[b, a], map=i)])
            seats = [seats[0], seats[-1], *seats[1:-1]]
        return plan

    @staticmethod
    def points(board):
        if not board["winner"]:
            return dict.fromkeys(board["seats"], 1)
        return {s: 3 if board["winner"] == s else 0 for s in board["seats"]}


public_rules = HideSeek.rules
create_manager = HideSeek
