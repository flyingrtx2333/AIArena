"""Test-only model boundary for exercising standard dark tables offline."""

from games.mafia import engine, player, protocol, room

POOL = (
    "openai|gpt-6-luna",
    "gemini|models/gemini-3.5-flash-lite",
    "openrouter|tencent/hy4.1-flash",
    "openrouter|deepseek/deepseek-v4.1-flash-1214",
    "flyingrtx|volcengine_ark:doubao-seed-2-2-turbo-261215",
    "flyingrtx|dashscope:qwen4-35b-a3b",
)


def spec(state, seat, phase, extra=None):
    view = engine.agent_view(state, seat, phase=phase)
    return protocol.bind(view, seat, phase, extra)


def validate(state, seat, phase, data, extra=None):
    return spec(state, seat, phase, extra).validate(data)[0]


def messages(state, seat, phase="day_vote", **extra):
    view = engine.agent_view(state, seat, phase=phase)
    return player.build_messages(view, seat, phase, extra)


def request(state, seat, phase="day_vote", **extra):
    return messages(state, seat, phase, **extra)[1]["content"]


def discussion(state, seat, thread):
    return request(state, seat, "debrief", thread=thread)


def pass_floor(state):
    while state["phase"] == "day_speech":
        tasks = room.pending(state, {})
        assert len(tasks) == 1
        seat, phase, _ = next(iter(tasks.values()))
        assert phase == "day_speech"
        room.resolve(state, {seat: {"speech": ""}})


def reply(state, seat, model, phase, models, *, extra=None, **kwargs):
    row = dict(seat=seat, model=model, phase=phase, seconds=0, failed="")
    if phase in ("day_speech", "debrief"):
        return {"speech": f"fixture {seat}"}, row
    if phase in ("whisper", "farewell"):
        return {"speech": ""}, row
    if phase == "direction":
        return {"direction": "cw"}, row
    if phase == "day_vote":
        return {"target": engine.vote_targets(state, seat)[0]}, row
    if phase == "night":
        role = state["players"][seat]["role"]
        if role == "wolf":
            return {"target": engine.alive_seats(state, team="good")[0]}, row
        if role == "seer":
            return {"target": engine.seer_targets(state, seat)[0]}, row
        return {"action": "save" if (extra or {}).get("wolf_target") else "pass"}, row
    if phase == "signup":
        return {"run": seat == "A"}, row
    if phase in ("badge", "hunter_shot"):
        return {"target": ""}, row
    raise AssertionError(phase)


if __name__ == "__main__":
    # Browser tests start this isolated server instead of using provider credentials.
    from unittest.mock import patch

    from aiarena.main import main

    with patch("games.mafia.ai._call_model", reply):
        main()
