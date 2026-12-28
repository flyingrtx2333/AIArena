"""Shared model identifiers. Keep the same mapping across owner edits."""

import os

from aiarena.models import connections
from aiarena.paths import MODEL_PATH

MODELS = {"local": "Qwen3 1.7B · MLX"} if (MODEL_PATH / "config.json").is_file() else {}
REMOTE = {}
for key, env, url in [
    ("GPT", "OPENAI", "https://api.openai.com/v1/chat/completions"),
    ("Claude", "ANTHROPIC", "https://api.anthropic.com/v1/messages"),
    ("API", "ORBIT", ""),
]:
    url = os.getenv(env + "_URL", url)
    if os.getenv(env + "_API_KEY") and os.getenv(env + "_MODEL") and url:
        MODELS[key] = os.environ[env + "_MODEL"]
        REMOTE[key] = (url, env)


def refresh(previous):
    for key in previous:
        MODELS.pop(key, None)
    MODELS.update(connections.labels())


refresh(())
