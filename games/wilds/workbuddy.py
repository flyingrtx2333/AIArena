"""Six independent first-person residents on the site's WorkBuddy Kimi route."""

import time

from aiarena.models import connections, debug_usage
from games.wilds import continuity, guide, origins, senses

PHASE = "wilds-senses-kimi-4216-v1"
FOLDER = origins.ROOT / ".worktrees" / "wilds-senses-kimi"
MODELS = (guide.KIMI,) * 6


# Debug calls have no match seat. Keep the resident number in the phase so
# retries for one resident cannot count as decisions for a different one.
def seat_phases(phase):
    return tuple(f"{phase}-p{i + 1}" for i in range(len(MODELS)))


PHASES = seat_phases(PHASE)


def send(path, turn, route, player, messages):
    if (
        not isinstance(player, senses.Witness)
        or route != guide.KIMI
        or not route.startswith("flyingrtx|workbuddy_4080:kimi-")
        or route not in connections.labels()
    ):
        raise RuntimeError("未启用指定的 WorkBuddy Kimi 线路")
    provider, model = route.split("|", 1)
    options = connections.game_settings(provider, model, game="wilds", ceiling=4096)
    phase = seat_phases(continuity.PHASE if isinstance(player, continuity.Resident) else PHASE)[
        player.names.index(player.name)
    ]
    deadline = connections.request_deadline.set(time.monotonic() + 90)
    try:
        text, usage = debug_usage.chat(
            provider,
            connections.token_for(provider, ""),
            model,
            "",
            connections.capped(options["budget"], 4096),
            options,
            messages=messages,
            single_attempt=True,
            response_format={"type": "json_object"},
            source="wilds",
            phase=phase,
            path=path,
            turn=turn,
        )
    finally:
        connections.request_deadline.reset(deadline)
    if usage.get("_finish") in ("length", "content_filter", "max_tokens"):
        raise ValueError("生成不完整")
    if text.startswith("```") and text.endswith("```"):
        text = text.partition("\n")[2][:-3].strip()
    return text
