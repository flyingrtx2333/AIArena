"""MLX local weights and one zero-priced OpenRouter route. All sends use debug_usage."""

import os
import time
from functools import lru_cache

from aiarena.models import connections, debug_usage
from games.wilds import freedom, origins, senses

FOLDER = origins.ROOT / ".worktrees" / "wilds-genesis"
MODELS = (
    origins.guide.FREE,
    "mlx|Qwen3.5-2B-4bit",
    "mlx|LFM2.5-1.2B-Instruct-4bit",
    "mlx|Qwen3-1.7B-4bit",
    "mlx|Qwen2.5-1.5B-Instruct-4bit",
    "mlx|Qwen3.5-0.8B-4bit",
)


LOCAL_MODELS = ("mlx|gemma-3-1b-it-4bit", *MODELS[1:])


@lru_cache(maxsize=6)
def weights(model, others, immediate=False):
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TOKENIZERS_PARALLELISM"] = "false"
    import mlx.core as mx
    import mlx_lm
    from llguidance import LLMatcher, LLTokenizer

    mx.set_cache_limit(96 * 1024**2)
    path = origins.ROOT / "model" if model == "Qwen3-1.7B-4bit" else FOLDER / model
    if not (path / "model.safetensors").is_file():
        raise FileNotFoundError(model)
    net, tok = mlx_lm.load(str(path), tokenizer_config={"trust_remote_code": False})
    decoder = LLTokenizer(tok.backend_tokenizer.to_str(), eos_token=tok.eos_token_id)
    grammar = LLMatcher.grammar_from_json_schema(
        freedom.schema(others, immediate=immediate), overrides={"whitespace_flexible": False}
    )
    matcher = LLMatcher(decoder, grammar, log_level=0)
    if matcher.is_error():
        raise RuntimeError(matcher.get_error())
    return net, tok, matcher


def local_transport(others, immediate=False):
    def generate(platform, token, body):
        import numpy as np
        from llguidance.mlx import apply_token_bitmask
        from mlx_lm import stream_generate
        from mlx_lm.sample_utils import make_sampler

        net, tok, initial = weights(body["model"], others, immediate)
        messages = body["messages"]
        if body["model"].startswith("gemma-"):
            messages = [{"role": "user", "content": "\n".join(m["content"] for m in messages)}]
        prompt = tok.apply_chat_template(
            messages, tokenize=True, add_generation_prompt=True, enable_thinking=False
        )
        matcher = initial.deep_copy()
        started = False

        def mask(ids, logits):
            nonlocal started
            if started and not matcher.consume_token(int(ids[-1].item())):
                raise RuntimeError("语法状态异常")
            started = True
            bits = np.frombuffer(matcher.compute_bitmask(), dtype=np.int32)
            return apply_token_bitmask(logits, bits)

        parts = []
        for step in stream_generate(
            net,
            tok,
            prompt=prompt,
            sampler=make_sampler(temp=0.88, top_p=0.94),
            max_tokens=body["max_tokens"],
            logits_processors=[mask],
        ):
            parts.append(step.text)
        n = step.generation_tokens
        return {
            "choices": [{"message": {"content": "".join(parts)}, "finish_reason": step.finish_reason}],
            "usage": {
                "prompt_tokens": len(prompt),
                "completion_tokens": n,
                "total_tokens": len(prompt) + n,
            },
        }

    return generate


def send(path, phase, t, route, player, messages):
    immediate = isinstance(player, senses.Witness)
    if route not in (LOCAL_MODELS if immediate else MODELS):
        raise ValueError("不在本实验免费名单内")
    platform, model = route.split("|")
    kwargs = {}
    token = ""
    others = tuple(name for name in player.names if name != player.name)
    if platform == "openrouter":
        if not model.endswith(":free") or route not in connections.labels():
            raise ValueError("免费模型未启用")
        token = connections.token_for(platform, "")
        # The original eleven days used unconstrained JSON. From day twelve
        # both transports have the same syntax, including optional fields.
        kwargs["response_format"] = (
            {"type": "json_object"}
            if t <= 55
            else {
                "type": "json_schema",
                "json_schema": {"name": "island", "strict": True, "schema": freedom.schema(others)},
            }
        )
    else:
        kwargs.update(transport=local_transport(others, immediate))
    deadline = connections.request_deadline.set(time.monotonic() + 75)
    try:
        text, usage = debug_usage.chat(
            platform,
            token,
            model,
            "",
            512,
            {"mode": "off", "budget": 512},
            messages=messages,
            single_attempt=True,
            source="wilds",
            phase=phase,
            path=path,
            turn=t,
            **kwargs,
        )
    finally:
        connections.request_deadline.reset(deadline)
    if usage.get("_finish") in ("length", "content_filter", "max_tokens"):
        raise ValueError("生成不完整")
    return text
