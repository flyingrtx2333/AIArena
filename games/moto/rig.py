"""Authoritative, fixed-step wrecks. One lazy Rapier worker per race, never per replay."""

import json
import math
import os
import select
import shutil
import subprocess
import time
from copy import deepcopy
from pathlib import Path

from games.moto import physics


class SimulationError(RuntimeError):
    pass


class Solver:
    def __init__(self, *, soft=False):
        self.worker = None
        self.launches = {}
        self.soft = soft
        self.car_hits = {}
        self.cars = {}
        self.noses = {}

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        if self.worker:
            self.worker.stdin.close()
            self.worker.stdout.close()
            if self.worker.poll() is None:
                self.worker.kill()
            self.worker.wait()

    def _compute(self, request):
        try:
            if self.worker is None:
                node = shutil.which("node") or "/opt/homebrew/bin/node"
                self.worker = subprocess.Popen([node, str(Path(__file__).with_suffix(".cjs"))],
                                               stdin=subprocess.PIPE, stdout=subprocess.PIPE)
            self.worker.stdin.write(json.dumps(request, allow_nan=False).encode() + b"\n")
            self.worker.stdin.flush()
            deadline = time.monotonic() + 10
            result = bytearray()
            pipe = self.worker.stdout
            while select.select([pipe], [], [], max(0, deadline - time.monotonic()))[0]:
                block = os.read(pipe.fileno(), 65536)
                if not block:
                    break
                result.extend(block)
                if result.endswith(b"\n"):
                    return json.loads(result)
        except (OSError, ValueError) as exc:
            raise SimulationError("碰撞模拟器启动或计算失败") from exc
        raise SimulationError("碰撞模拟器中断或超时")

    def car_contact(self, index, model, when, offset, speed):
        hits = self.car_hits.setdefault(index, [])
        hits.append(dict(t=when, x=physics.clamp(offset, -.88, .88), y=.62 + .04 * model,
                         z=2.35, nx=0, ny=0, nz=1, speed=speed))
        shell = self._compute(dict(deform=dict(model=model, hits=hits)))
        self.noses[index] = shell.pop("nose")
        self.cars[str(index)] = shell
        return physics.clamp(shell["contacts"][-1]["rebound"], 0., .45)

    def front_delta(self, index, t, offset):
        rows = self.noses.get(index)
        if not rows or t <= rows[0][0]:
            return 0.
        x = physics.clamp(offset / .32 + 3, 0., 6.)
        i = min(5, int(x))

        def depth(row):
            return row[1 + i] + (row[2 + i] - row[1 + i]) * (x - i)

        for k in range(len(rows) - 1, -1, -1):
            a = rows[k]
            if a[0] <= t:
                if k == len(rows) - 1:
                    return depth(a)
                b = rows[k + 1]
                return depth(a) + (depth(b) - depth(a)) * (t - a[0]) / (b[0] - a[0])

    def deformation(self, events):
        # Wait until chain collisions have settled before sampling each bike.
        # A later crash can change which part of the bike hits the ground.
        by_seat = {}

        def hit(seat, x, y, z, nx, nz):
            by_seat.setdefault(seat, []).append(dict(t=e["contact"], x=x, y=y, z=z,
                                                      nx=nx, ny=0, nz=nz, speed=e["strength"]))

        for e in events:
            seat, kind = e["seat"], e["kind"]
            if kind == "fall":
                for patch in e.pop("impacts", ()):
                    patch["t"] += e["contact"]
                    by_seat.setdefault(seat, []).append(patch)
            elif kind == "traffic":
                hit(seat, -.13 * e["side"], .57, -1.04, 0, -1)
            elif kind == "rail":
                side = -e["side"]
                hit(seat, .32 * side, .56, -.22, side, 0)
            elif kind in ("bump", "pileup"):
                ns, nx = e["normal"]
                hit(seat, .32 * nx, .54, -1.04 * ns, nx, -ns)
                hit(e["other"], -.32 * nx, .54, 1.01 * ns, -nx, ns)
        bikes = {seat: self._compute(dict(deform=dict(hits=sorted(hits, key=lambda h: h["t"]))))
                 for seat, hits in by_seat.items()}
        return dict(cars=self.cars, bikes=bikes)

    @staticmethod
    def _queue(request, traffic, when, distance, step):
        # A following rider can knock a parked bike into cars that arrived
        # after the original crash. Add their bodies only at the new impulse.
        for i, car in enumerate(traffic):
            if i == request.get("primary"):
                continue
            gap = physics.traffic_at(car, when)[0] - distance
            if request.get("impact"):
                # A pileup has no primary car. Include traffic crossing the
                # whole nine-second integration window, even before it brakes.
                if not -100 - max(0, car["v"]) * 9 <= gap <= 100 - min(0, car["v"]) * 9:
                    continue
            elif not car.get("waits") or abs(gap) > 60:
                continue
            queue = request.setdefault("queue", {})
            if i not in queue:
                queue[i] = dict(step=step, car=deepcopy(car))
            elif request.get("impact"):
                queue[i]["car"] = deepcopy(car)
            elif car.get("handling"):
                # A secondary crash can prolong a hold. Change only the future
                # release of the same stop, preserving the original spawn step
                # and every motion already observed by the rigid-body solver.
                hold = queue[i]["car"]["waits"][-1]
                latest = car["waits"][-1]
                if hold[:4] == latest[:4] and when <= hold[4] < latest[4]:
                    hold[4] = latest[4]

    def refresh(self, wrecks, traffic, when, now):
        """A new brake or impulse invalidates future contacts in a precomputed fall."""
        for bike in wrecks:
            c = bike.crash
            if not c or when >= c["contact"] + c["rise"]:
                continue
            request = self.launches[bike.seat]
            changed = False
            for i, entry in request.get("queue", {}).items():
                if entry["car"] != traffic[i]:
                    entry["car"] = deepcopy(traffic[i])
                    changed = True
            i = request.get("primary")
            if i is not None and request["car"] != traffic[i]:
                request["car"] = deepcopy(traffic[i])
                if "nose" in request:
                    request["nose"] = self.noses[i]
                changed = True
            if changed:
                for key in ("push", "cross", "ignition"):
                    c.pop(key, None)
                c.update(self._schedule(request, c["cause"], c["strength"]))
                physics.recover(bike, now)

    def launch(self, track, m, cause, side, strength, contact, car=None, fallen=()):
        b = m.bike
        motion = physics.launch(m, cause, side, strength)
        rails = [r for r in track["rails"] if r["start"] < b.s + 100 and r["end"] > b.s - 100]
        # Earlier riders provide moving collision surfaces until they get up.
        # Only send their physical pose, never the event or strategy record.
        bodies = []
        for other in fallen:
            c = other.crash
            if c and contact < c["contact"] + c["rise"] and abs(other.s - b.s) < 45:
                bodies.append(dict(age=max(0., contact - c["contact"]), rise=c["rise"],
                                   pose=[row[5:7] + row[13:20] + row[24:36] + row[40:52]
                                         for row in c["frames"][:round(c["rise"] * physics.FPS) + 1]]))
        request = dict(s=b.s, x=b.x, rails=rails, side=side, contact=round(contact, 5), hits=[], bodies=bodies,
                       car=deepcopy(car), **motion)
        if track.get("reactions"):
            request["length"] = track["length"]
        if car and "traffic" in track:
            request["primary"] = track["traffic"].index(car)
        if self.soft:
            request["soft"] = True
            if car and car["v"] <= 0 and not car.get("cargo"):
                index = request["primary"]
                request["nose"] = self.noses[index]
                request["gap"] = 3.15 + self.front_delta(index, contact, b.x - physics.lane_at(car, contact))
        if track.get("impact"):
            request["impact"] = True
        if "timeLimit" in track or track.get("impact"):
            self._queue(request, track["traffic"], contact, b.s, 0)
        self.launches[b.seat] = request
        return self._schedule(request, cause, strength)

    def hit(self, bike, when, impulse, ns, nx, traffic=()):
        c = bike.crash
        request = self.launches[bike.seat]
        # Reintegrate the same initial-value problem, adding the new impulse
        # only at contact. Previously observed frames cannot change.
        request["hits"].append(dict(step=math.ceil((when - c["contact"]) * 120),
                                    x=impulse * nx, s=impulse * ns, up=min(510, .18 * impulse),
                                    dx=-nx * .36, ds=ns * .56))
        self._queue(request, traffic, when, bike.s, request["hits"][-1]["step"])
        age = when - c["contact"]
        if age >= c["rise"]:
            # Preserve the preceding run up to the impact, then redirect
            # the runner. The old prone ragdoll is no longer on the road.
            request["leave"] = round(c["rise"] * 120)
            if age > c["run"]:
                s, x, _, yaw = c["frames"][-1][:4]
                c.setdefault("redirects", []).append(dict(at=round(age, 5), lift=c["lift"],
                                                           s=s, x=x, yaw=yaw, side=c["side"]))
        for key in ("push", "cross", "ignition"):
            c.pop(key, None)
        c.update(self._schedule(request, c["cause"], c["strength"], c if "leave" in request else None))

    def _schedule(self, request, cause, strength, previous=None):
        result = self._compute(request)
        frames = result["frames"]
        s, x, _, yaw, _, rs, rx = frames[-1][:7]
        qx, qy, qz, qw = frames[-1][9:13]
        side = -1 if qw * qz + qx * qy > 0 else 1
        if abs(x + side * math.cos(yaw) * 1.24) > 7.08:
            side *= -1
        distance = math.hypot(rs - s - math.sin(yaw) * side * 1.24, rx - x - math.cos(yaw) * side * 1.24)
        stop = (len(frames) - 1) / physics.FPS
        run = stop + {"front": .96, "back": 1.48}.get(result["rest"], 1.19) + .16 * request["energy"]
        if "length" in request:
            result["severity"] = round(request["energy"], 3)
            run += .59 * request["energy"] ** 2 - .22
        rise = stop
        if previous:
            rise, run, result["rest"] = previous["rise"], previous["run"], previous["rest"]
        lift = max(stop + .26, run + max(.4, distance / 5.5 + .32))
        if previous and previous.get("redirects"):
            last = previous["redirects"][-1]
            # Bound the extra running time by the displacement of the bike.
            detour = math.hypot(last["s"] - s, last["x"] - x)
            lift = max(stop + .26, last["lift"] + detour / 5.5)

        mount = lift + 1.08
        result.update(physics.restart(request.get("length"), s, request["contact"], mount,
                                      request["frontal"], request["energy"]))
        return dict(**result, cause=cause, strength=round(strength, 3), contact=request["contact"],
                    fps=physics.FPS, side=side, rise=round(rise, 4), run=round(run, 4),
                    lift=round(lift, 4), mount=round(mount, 4))
