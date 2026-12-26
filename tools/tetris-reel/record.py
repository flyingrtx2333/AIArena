"""Record short Chinese lines offline using a local VoxCPM2 installation."""

import argparse
import json
import os
from pathlib import Path


def record(model_dir, jobs, out, threads):
    # Run in a standalone worker process. Leave GPUs available to ongoing matches.
    os.environ.update(
        HF_HUB_OFFLINE="1", CUDA_VISIBLE_DEVICES="-1", TOKENIZERS_PARALLELISM="false"
    )
    import numpy as np
    import soundfile as sf
    import torch
    import voxcpm.model.voxcpm2 as v2
    from voxcpm import VoxCPM

    torch.set_num_threads(threads)
    # On this CPU the library defaults to software-emulated bfloat16.
    v2.pick_runtime_dtype = lambda *a, **kw: "float32"
    model = VoxCPM.from_pretrained(
        str(model_dir),
        local_files_only=True,
        load_denoiser=False,
        optimize=False,
        device="cpu",
    )
    rate = model.tts_model.sample_rate
    if rate != 48000:
        raise ValueError("Use the 48 kHz VoxCPM2 model")
    out.mkdir(parents=True, exist_ok=True)
    for job in jobs:
        target = out / (job["id"] + ".wav")
        if target.exists():
            raise FileExistsError(f"Use a new take ID to preserve {target}")
        kwargs = {}
        if job.get("reference"):
            kwargs["reference_wav_path"] = str(out / (job["reference"] + ".wav"))
        torch.manual_seed(job["seed"])
        samples = model.generate(
            text="(" + job["style"] + ")" + job["text"],
            cfg_value=2.0,
            inference_timesteps=10,
            max_len=135,
            normalize=False,
            retry_badcase=False,
            **kwargs,
        )
        peak = np.max(abs(samples))
        if not np.isfinite(peak) or peak < 0.001:
            raise ValueError(f"Check audio for {target}")
        sf.write(target, samples * 0.88 / peak, rate, subtype="PCM_16")
        print(target, len(samples) / rate)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("jobs", type=Path)
    parser.add_argument("--model", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--threads", type=int, default=8)
    args = parser.parse_args()
    record(
        args.model,
        json.loads(args.jobs.read_text(encoding="utf8")),
        args.out,
        args.threads,
    )
