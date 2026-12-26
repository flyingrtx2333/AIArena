"""A fixed-clock edit of a saved two-player match. All rendering is local."""

import argparse
import hashlib
import json
import re
import sqlite3
import subprocess
import wave
from pathlib import Path

import numpy as np
from entrance import arrange, stadium

ROOT = Path(__file__).resolve().parents[2]
S = 48000
HERE = Path(__file__).resolve().parent


def checksum(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read(track):
    with wave.open(str(track)) as f:
        if f.getsampwidth() != 2 or f.getframerate() != S:
            raise ValueError(f"{track} must be 48 kHz PCM16")
        samples = np.frombuffer(f.readframes(f.getnframes()), dtype="<i2")
        return samples.reshape(-1, f.getnchannels()).astype(np.float32) / 32768


def write(path, data):
    with wave.open(str(path), "wb") as f:
        f.setparams((2, 2, S, 0, "NONE", "NONE"))
        f.writeframes((np.clip(data, -1, 1) * 32767).astype("<i2").tobytes())


def model_id(model):
    # The gateway prepends its route to the model ID in archived calls.
    name = (model or "local").split("|")[-1].split("/")[-1]
    return name.removeprefix("tencent_tokenhub:")


def decision(player, call, events, seat):
    """One short, public decision per seat. An eliminated seat may retain a stale plan."""
    placed = any(e["type"] == "place" and e["seat"] == seat for e in events)
    if not placed and not player["alive"]:
        return {"kind": "ko", "text": "无合法落点"}
    text = " ".join((player.get("plan") or "").split())
    if not text:
        return {"kind": "missing", "text": "未记录"}
    kind = call[1] if call else "plan"
    if kind in ("local", "fallback"):
        text = re.sub(r"稳控堆高（最大 (\d+)，空洞 (\d+)）", r"控高\1层·\2洞", text)
    if len(text) > 10:
        text = text[:9] + "…"
    return {"kind": kind, "text": text}


def frames(db, plan):
    with sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True) as conn:
        match = conn.execute(
            "SELECT config FROM matches WHERE id=?", (plan["match"],)
        ).fetchone()
        if not match:
            raise ValueError("Match not found")
        models = json.loads(match[0])["models"]
        plan["modelIds"] = [model_id(models[seat]) for seat in ("A", "B")]
        # The match config stores the last pair. Use each turn's actual call,
        # keeping only its model ID and status, never a raw response or error log.
        calls = {
            (turn, seat): (model_id(model), kind)
            for turn, seat, model, kind in conn.execute(
                """SELECT turn,seat,model,CASE
                      WHEN COALESCE(failed,'') != '' THEN 'fallback'
                      WHEN model='local' OR model IS NULL THEN 'local'
                      ELSE 'model' END
                   FROM calls WHERE match_id=? ORDER BY seq""",
                (plan["match"],),
            )
        }
        saved = {
            n: (json.loads(state), json.loads(events))
            for n, state, events in conn.execute(
                "SELECT turn,state,events FROM frames WHERE match_id=? ORDER BY turn",
                (plan["match"],),
            )
        }
    if (
        not saved
        or saved[0][0]["seed"] != plan["seed"]
        or saved[0][0]["seats"] != ["A", "B"]
    ):
        raise ValueError("Wrong match, seed or format")
    turns = []
    for first, last, at, dur in plan["segments"]:
        for n in range(first, last + 1):
            start = round(at + (n - first) * dur, 5)
            if n != len(turns) + 1 or (
                turns and start < turns[-1]["start"] + turns[-1]["dur"] - 1e-5
            ):
                raise ValueError("Turns must be consecutive and non-overlapping")
            state, events = saved[n]
            players = {
                s: {
                    key: p[key]
                    for key in (
                        "board",
                        "score",
                        "alive",
                        "lines",
                        "garbage_pending",
                        "taunt",
                    )
                }
                for s, p in state["players"].items()
            }
            row = {k: state[k] for k in ("turn", "winner", "result", "seats")}
            names = []
            for i, seat in enumerate(row["seats"]):
                call = calls.get((n, seat))
                mid = call[0] if call else plan["modelIds"][i]
                name = (
                    plan["names"][i]
                    if mid == plan["modelIds"][i]
                    else plan.get("modelLabels", {}).get(mid, mid)
                )
                names.append(name)
                players[seat]["decision"] = decision(
                    state["players"][seat], call, events, seat
                )
            turns.append(
                {
                    "start": start,
                    "dur": dur,
                    "names": names,
                    "state": {**row, "players": players},
                    "events": events,
                }
            )
    if (
        not turns[-1]["state"]["winner"]
        or plan["outro"] < turns[-1]["start"] + turns[-1]["dur"]
    ):
        raise ValueError("Edit must include the finish")
    plan["turns"] = turns


def validate_names(plan):
    def key(text):
        return "".join(c for c in text.casefold() if c.isalnum())

    for i, name in enumerate(plan["names"]):
        if not key(name) or name.splitlines() != [name]:
            raise ValueError("Provide a single line with the full model name")
        if "modelIds" in plan and key(name) != key(plan["modelIds"][i]):
            raise ValueError(f"Expected the full model name for {plan['modelIds'][i]}")
    for mid, label in plan.get("modelLabels", {}).items():
        if label.splitlines() != [label] or key(label) != key(mid):
            raise ValueError(f"Expected the full model name for {mid}")


def voices(plan, assets, out):
    plan["sources"] = {}
    n = round(S * plan["duration"])
    voice = np.zeros((n, 2), dtype=np.float32)
    duck = np.ones(n, dtype=np.float32)
    last = 0
    for v in plan["voices"]:
        path = assets / (v["track"] + ".wav")
        plan["sources"][path.name] = checksum(path)
        lo, hi = [round(t * S) for t in v["cut"]]
        x = read(path).mean(axis=1)[lo:hi]
        start = round(S * v["at"])
        if lo < 0 or start < last or len(x) != hi - lo:
            raise ValueError(f"Check speech cut {v['track']} at {v['at']}")
        # Work backwards so skip times always refer to the original WAV.
        for a, b in reversed(v.get("skip", [])):
            i, j = round(a * S) - lo, round(b * S) - lo
            if not 240 <= i < j <= len(x) - 240:
                raise ValueError(f"Invalid pause in {v['track']}")
            x[i - 240 : i] *= np.linspace(1, 0, 240)
            x[j : j + 240] *= np.linspace(0, 1, 240)
            x = np.concatenate((x[:i], x[j:]))
        stop = start + len(x)
        if stop > n or len(x) < 2880 or np.max(abs(x)) < 0.01:
            raise ValueError(f"Check speech cut {v['track']} at {v['at']}")
        last = stop
        v["duration"] = len(x) / S
        # 50 Hz mouth envelopes follow the actual recording, including pauses.
        padded = np.pad(x, (0, -len(x) % 960)).reshape(-1, 960)
        levels = np.sqrt(np.mean(padded**2, axis=1))
        rms = np.sqrt(np.mean(levels[levels > levels.max() * 0.08] ** 2))
        env = np.convolve(np.minimum(1, levels / rms), [0.18, 0.64, 0.18], mode="same")
        v["envelope"] = np.round(env, 3).tolist()
        if "turn" in v:
            turn = plan["turns"][v["turn"] - 1]
            quote = turn["state"]["players"][v["seat"]]["taunt"]
            v["caption"] = v.get("excerpt", quote)
            if v["caption"] not in quote:
                raise ValueError(f"Excerpt must come from turn {v['turn']}")
            if v["turn"] < len(plan["turns"]):
                following = plan["turns"][v["turn"]]
                boundary = following["start"] + 0.56 * following["dur"]
            else:
                boundary = plan["outro"]
            if stop / S > boundary:
                raise ValueError(f"Speech overlaps next lock at turn {v['turn']}")
            if not v["caption"] or v["at"] < turn["start"] + 0.56 * turn["dur"] - 0.02:
                raise ValueError("Speech missing or earlier than lock")
        # Preserve consonants and natural dynamics. Match active speech, excluding pauses.
        x *= min(0.142 / rms, 0.78 / np.max(abs(x)))
        x[:240] *= np.linspace(0, 1, 240)
        x[-480:] *= np.linspace(1, 0, 480)
        pan = {"A": -0.065, "B": 0.065}.get(v.get("seat"), 0)
        voice[start:stop] += x[:, None] * [1 - pan, 1 + pan]
        a, b = max(0, start - 7200), min(n, stop + 18000)
        duck[a:b] = np.minimum(
            duck[a:b],
            np.interp(np.arange(a, b), [a, start, stop, b], [1, 0.34, 0.34, 1]),
        )
    return voice, duck


def mix(plan, assets, out, voice, duck):
    path = assets / (plan["music"] + ".wav")
    music = read(path)
    n = len(voice)
    bed = np.zeros_like(voice)
    offset = round(plan.get("stage", {}).get("delay", 0) * S)
    length = min(n, offset + len(music))
    bed[offset:length] = music[: length - offset] * (0.077 / np.sqrt(np.mean(music**2)))
    bed[length - S : length] *= np.linspace(1, 0, S)[:, None]
    fx = np.fromfile(out / "effects.f32", dtype="<f4").reshape(-1, 2)
    track = voice + bed * duck[:, None] + fx * (0.33 + 0.38 * duck[:, None])
    if "stage" in plan:
        crowd = read(assets / (plan["entrance"]["crowd"] + ".wav"))
        room = stadium(plan["stage"], crowd, voice, duck)
        track[: len(room)] += room
        if plan["entrance"].get("cheer"):
            # Ring out the result over the stands, even past the end of the music.
            begin = round((plan["outro"] - 0.35) * S)
            size = n - begin
            stands = crowd[:size].mean(axis=1)
            if len(stands) != size:
                raise ValueError("Crowd recording is shorter than the result card")
            t = np.arange(size) / S
            fade = np.interp(t, [0, 0.4, t[-1] - 0.55, t[-1]], [0, 1, 0.7, 0])
            gain = 0.066 * fade * duck[begin:] / np.sqrt(np.mean(stands**2))
            track[begin:] += gain[:, None] * np.column_stack(
                (stands, np.roll(stands, 3873))
            )
    # Only bend isolated peaks when loud effects coincide with speech.
    peaks = abs(track) > 0.70
    track[peaks] = np.sign(track[peaks]) * (
        0.70 + 0.12 * np.tanh((abs(track[peaks]) - 0.70) / 0.12)
    )
    write(out / "mix.wav", track)


def main():
    arg = argparse.ArgumentParser()
    arg.add_argument("edit", type=Path)
    arg.add_argument("--db", type=Path, default=ROOT / "runs/tetris.db")
    arg.add_argument("--assets", type=Path, default=ROOT / "evidence/reels/voices")
    arg.add_argument("--out", type=Path)
    arg.add_argument(
        "--series-round",
        type=int,
        help="1-based bout in the series, independent of the archive ID",
    )
    mode = arg.add_mutually_exclusive_group()
    mode.add_argument(
        "--audition",
        action="store_true",
        help="Check timing and export dry voices only",
    )
    mode.add_argument("--proof", action="store_true")
    mode.add_argument("--remix", action="store_true")
    args = arg.parse_args()
    plan = json.loads(args.edit.read_text())
    # Older edits only have full model names. Never infer the bout from a database ID.
    plan.setdefault("game", "俄罗斯方块")
    plan.setdefault("seriesRound", 1)
    plan.pop("headlines", None)  # Legacy split labels never appear on screen.
    if args.series_round is not None:
        plan["seriesRound"] = args.series_round
    if type(plan["seriesRound"]) is not int or plan["seriesRound"] < 1:
        raise ValueError("seriesRound must be a positive integer")
    if not plan.get("game") or not all(
        len(plan.get(k, [])) == 2 for k in ("names", "actors")
    ):
        raise ValueError("Specify the game, names and actors for both seats")
    out = args.out or ROOT / "evidence/reels" / str(plan["match"])
    if args.proof:
        out = out / "proof"
    out.mkdir(exist_ok=True, parents=True)
    # A saved plan can be rebuilt after the original match has been deleted.
    frozen = plan.get("sources")
    if "turns" not in plan:
        frames(args.db, plan)
    validate_names(plan)
    arrange(plan)
    voice, duck = voices(plan, args.assets, out)
    if args.audition:
        write(out / "audition.wav", voice)
        print(out / "audition.wav")
        return
    music = args.assets / (plan["music"] + ".wav")
    plan["sources"][music.name] = checksum(music)
    if "entrance" in plan:
        crowd = args.assets / (plan["entrance"]["crowd"] + ".wav")
        plan["sources"][crowd.name] = checksum(crowd)
    if frozen and plan["sources"] != frozen:
        raise ValueError("Voice or music source differs from the approved edit")
    encoded = json.dumps(plan, ensure_ascii=False, separators=(",", ":"))
    if args.remix and (out / "plan.json").read_text() != encoded:
        raise ValueError("Changed timeline or stems require a full render")
    write(out / "dialogue.wav", voice)
    if not args.remix:
        (out / "plan.json").write_text(encoded)
        subprocess.run(
            ["node", HERE / "capture.cjs", out] + (["--proof"] if args.proof else []),
            check=True,
        )
    mix(plan, args.assets, out, voice, duck)
    if args.proof:
        return
    target = out / f"AIArena-{plan['match']:02d}.mp4"
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-v",
            "error",
            "-i",
            out / "picture.mp4",
            "-i",
            out / "mix.wav",
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-b:a",
            "256k",
            "-movflags",
            "+faststart",
            target,
        ],
        check=True,
    )
    probe = json.loads(
        subprocess.check_output(
            ["ffprobe", "-v", "error", "-show_streams", "-of", "json", target]
        )
    )
    video, audio = probe["streams"]
    if (
        (video["width"], video["height"]) != (1080, 1920)
        or int(video["nb_frames"]) != round(plan["fps"] * plan["duration"])
        or audio["channels"] != 2
        or abs(float(audio["duration"]) - plan["duration"]) > 0.04
    ):
        raise RuntimeError("Unexpected stream length, resolution or channel count")
    print(target)


if __name__ == "__main__":
    main()
