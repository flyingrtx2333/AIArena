"""One website transport for live public dialogue and offline recording."""
import io
import json
import os
import time
import wave
import zipfile
from http.client import HTTPSConnection
from pathlib import Path

from aiarena.models import debug_usage, usage_audit

MODEL = "voxcpm2"
CAST = {
    "N": "host", "A": "doubao", "B": "qwen", "C": "gpt", "D": "gemini",
    "E": "hunyuan", "F": "deepseek-calm", "GLM": "glm", "KIMI": "kimi",
    "MINIMAX": "minimax", "MIMO": "mimo",
}
_KEY = Path.home() / ".config/flyingrtx/tts/aiarena.key"
_MIME = {"voices": "application/json", "pcm": "application/octet-stream",
         "wav": "audio/wav", "batch": "application/zip"}


def _key():
    return os.environ.get("FLYINGRTX_TTS_API_KEY") or _KEY.read_text().strip()


def _request(fmt, data=None):
    path = {"voices": "voices", "batch": "speech/batch"}.get(fmt, "speech")
    client = HTTPSConnection("api.flyingrtx.com", timeout=6 if data is None else 210)
    try:
        client.request("GET" if data is None else "POST", "/v1/audio/" + path, data, {
            "Authorization": "Bearer " + _key(), "Content-Type": "application/json",
        })
        with client.getresponse() as result:
            if result.status != 200 or result.headers.get_content_type() != _MIME[fmt]:
                raise ValueError(f"语音接口异常 HTTP {result.status}")
            limit = 36_000_000 if fmt == "batch" else 9_000_000
            audio = result.read(limit + 1)
            if not 0 < len(audio) <= limit or int(result.getheader("Content-Length", len(audio))) != len(audio):
                raise ValueError("语音响应不完整")
            return audio
    finally:
        client.close()


def health():
    info = json.loads(_request("voices"))
    if info.get("model") != MODEL or info.get("status") != "ready" or info.get("sample_rate") != 48000:
        raise ValueError("语音服务未就绪")
    labels = {v["id"]: v["name"] for v in info["data"]}
    return {**info, "voices": {k: labels[v] for k, v in CAST.items() if v in labels}}


def _wav(data):
    with wave.open(io.BytesIO(data)) as audio:
        n = audio.getnframes()
        if ((audio.getframerate(), audio.getnchannels(), audio.getsampwidth()) != (48000, 1, 2)
                or not 9000 < n <= 48000 * 90 or len(audio.readframes(n)) != 2 * n):
            raise ValueError("无效的录音")
    return data


def _recording(jobs):
    data = json.dumps(jobs[0] if len(jobs) == 1 else jobs, ensure_ascii=False).encode()
    if len(jobs) == 1:
        return [_wav(_request("wav", data))]
    with zipfile.ZipFile(io.BytesIO(_request("batch", data))) as archive:
        if archive.namelist() != [f"{i:03d}.wav" for i in range(len(jobs))]:
            raise ValueError("返回的录音顺序有误")
        if any(f.compress_type != zipfile.ZIP_STORED for f in archive.infolist()):
            raise ValueError("无效的录音包")
        return [_wav(archive.read(f)) for f in archive.infolist()]


def _line(job):
    if set(job) - {"speaker", "text", "style", "cfg", "steps", "seed", "limit"}:
        raise ValueError("未知录音参数")
    actor = job["speaker"]
    voice = CAST.get(actor, actor)
    if voice not in CAST.values():
        raise ValueError("请明确指定已登记的声线")
    return dict(model=MODEL, input=job["text"], instructions=job.get("style", ""),
                voice=voice, response_format="wav",
                **{k: job[k] for k in ("cfg", "steps", "seed", "limit") if k in job})


def measured(send, source, phase):
    # The audit adapter observes one transport attempt. Only the completion
    # marker passes through chat parsing. Audio, scripts and keys stay outside.
    def transport(*_):
        nonlocal result
        result = send()
        return {"choices": [{"message": {"content": "ok"}, "finish_reason": "stop"}]}

    result = None
    debug_usage.chat("flyingrtx", "", MODEL, "", None, source=source, phase=phase,
                     single_attempt=True, transport=transport)
    return result


def call_batch(jobs, *, source="视频配音·VoxCPM2", phase="网站录音 v1"):
    if len(jobs) not in (1, 2, 4):
        raise ValueError("每批支持 1、2 或 4 句")
    lines = [_line(job) for job in jobs]
    return measured(lambda: _recording(lines), source, phase)


def call(job=None, **kwargs):
    return health() if job is None else call_batch([job], **kwargs)[0]


def pcm(data, *, preview=False):
    def send():
        audio = _request("pcm", data)
        if len(audio) % 2 or len(audio) > 48_000 * 55:
            raise ValueError("无效的配音数据")
        return audio

    if preview:
        return measured(send, "站长试听·VoxCPM2", "公开台词 v1")
    with debug_usage.ledger() as db:
        started, created = time.monotonic(), time.time()
        failed = True
        try:
            result = send()
            failed = False
            return result
        finally:
            with db:
                usage_audit.insert_extra(db, "游戏配音", "flyingrtx|" + MODEL, None,
                                         time.monotonic() - started, failed, int(created))
