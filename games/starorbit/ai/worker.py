"""Offline inference. A single copy of the weights with independent prompt caches."""

import json
import sys
import time

from aiarena.paths import MODEL_PATH
from games.starorbit.ai.grammar import Grammar


def main():
    import mlx.core as mx
    from mlx_lm import load
    from mlx_lm.generate import BatchGenerator
    from mlx_lm.sample_utils import make_sampler

    mx.set_cache_limit(96 * 1024**2)
    model, tok = load(str(MODEL_PATH))
    for query in sys.stdin:
        prompts, limit, rules = json.loads(query)
        start = time.monotonic()
        tokens = [
            tok.apply_chat_template(
                [{"role": "user", "content": p}],
                tokenize=True,
                add_generation_prompt=True,
                enable_thinking=False,
            )
            for p in prompts
        ]
        gen = BatchGenerator(
            model,
            max_tokens=limit,
            stop_tokens=[[t] for t in tok.eos_token_ids],
            sampler=make_sampler(temp=0.86, top_p=0.94),
            prefill_step_size=384,
        )
        ids = gen.insert(tokens, logits_processors=[[] if d.get("sovereign") else [Grammar(tok, d, max_tokens=limit)] for d in rules])
        results = {uid: [] for uid in ids}
        while responses := gen.next_generated():
            for r in responses:
                if r.finish_reason != "stop":
                    results[r.uid].append(r.token)
        gen.close()
        rows = []
        for uid, x in zip(ids, tokens):
            text = tok.decode(results[uid])
            cut = len(results[uid]) >= limit
            row = {
                "text": text.strip(),
                "input": len(x),
                "output": len(results[uid]),
                "seconds": round(time.monotonic() - start, 2),
                "peak": round(mx.get_peak_memory() / 1e9, 3),
            }
            if cut:
                row.update(cut=True, complete=text.rpartition("\n")[0].strip())
            rows.append(row)
        print(json.dumps(rows), flush=True)


if __name__ == "__main__":
    main()
