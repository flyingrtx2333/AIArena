"""One sampler shared by all listeners. No identifiers, paths or request data."""
from collections import deque
import logging
import os
from pathlib import Path
import shutil
import threading
import time

from aiarena.paths import database_path

INTERVAL = 5
SPANS = {300: 5, 3600: 30, 86400: 600}


def _rate(current, previous, elapsed):
    if previous is None or current < previous or elapsed <= 0:
        return None
    return round((current - previous) / elapsed)


def _peak(rows):
    result = {}
    for key in rows[0]:
        numbers = [r[key] for r in rows if r[key] is not None]
        result[key] = max(numbers, default=None)
    return result


def _volumes():
    seen = set()
    for name, path in [('system', Path.home()), ('data', database_path('starorbit').parent)]:
        try:
            device = path.stat().st_dev
            if device in seen:
                continue
            total, used, free = shutil.disk_usage(path)
            seen.add(device)
            yield dict(name=name, total=total, used=used, free=free)
        except OSError:
            continue


class Monitor:
    def __init__(self):
        self.lock = threading.Lock()
        self.live = deque(maxlen=3600 // INTERVAL + 1)
        self.minutes = deque(maxlen=1441)
        self.pending = []
        self.stop = threading.Event()
        self.latest = None
        self.worker = threading.Thread(target=self._run, name='server-metrics', daemon=True)

    def start(self):
        self.worker.start()

    def close(self):
        self.stop.set()
        self.worker.join(timeout=2)

    def _run(self):
        try:
            import psutil
        except ImportError:
            return
        process = psutil.Process()
        previous = None
        while not self.stop.is_set():
            try:
                now = time.monotonic()
                net = psutil.net_io_counters()
                mem = psutil.virtual_memory()
                metrics = dict(cpu=psutil.cpu_percent(), service=process.cpu_percent(),
                               rss=process.memory_info().rss, memory=mem.total - mem.available,
                               down=None, up=None)
                if previous:
                    stamp, counters = previous
                    if counters and net:
                        metrics['down'] = _rate(net.bytes_recv, counters.bytes_recv, now - stamp)
                        metrics['up'] = _rate(net.bytes_sent, counters.bytes_sent, now - stamp)
                else:
                    metrics['cpu'] = metrics['service'] = None
                previous = now, net
                self.record(int(time.time()), metrics, dict(total=mem.total, cores=os.cpu_count(),
                            started=int(process.create_time()), threads=process.num_threads(),
                            volumes=list(_volumes())))
            except (OSError, psutil.Error):
                logging.exception("Server metrics unavailable")
            self.stop.wait(INTERVAL)

    def record(self, stamp, metrics, info):
        with self.lock:
            if self.live and stamp // 60 != self.live[-1][0] // 60:
                self.minutes.append((self.live[-1][0], _peak(self.pending)))
                self.pending.clear()
            self.pending.append(metrics)
            self.live.append((stamp, metrics))
            self.latest = dict(at=stamp, current=metrics, **info)

    def snapshot(self, span):
        with self.lock:
            if not self.latest:
                return None
            info = self.latest.copy()
            rows = list(self.live) if span <= 3600 else [*self.minutes, (info['at'], _peak(self.pending))]
        step = SPANS[span]
        buckets = {}
        for stamp, row in rows:
            if info['at'] - span < stamp <= info['at']:
                buckets.setdefault(stamp // step * step, []).append(row)
        info['history'] = [dict(at=at, **_peak(group)) for at, group in buckets.items()]
        info['step'] = step
        info['since'] = rows[0][0] if rows[0][0] > info['at'] - span else info['at'] - span
        return info
