"""Anonymous spectators must be able to reconstruct every full status."""

import gzip
import io
import json
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from aiarena.matches import live


def status(turn, *older, running=True):
    return dict(running=running, busy=False, matches=[
        {"id": 3, "latest": turn, "name": '对局 ]} "测试"'},
        *({"id": mid, "config": {"models": {"A": "测试"}}} for mid in older),
    ], spectator=True)


def events(feed, *, delta=True, compressed=True):
    request = Mock(headers={"Accept-Encoding": "gzip" if compressed else ""}, wfile=io.BytesIO())
    clock = SimpleNamespace(now=100.)
    clock.monotonic = lambda: clock.now

    def advance(seconds):
        clock.now += seconds

    clock.sleep = advance
    with patch.object(live, "time", clock):
        live.stream(request, feed, delta=delta)
    raw = request.wfile.getvalue()
    if compressed:
        raw = gzip.decompress(raw)
    for packet in raw.strip().split(b"\n\n"):
        kind, data = packet.split(b"data: ")
        yield kind.removeprefix(b"event: ").strip() or b"message", json.loads(data)


class LiveUpdates(unittest.TestCase):
    def test_full_sync_after_history_changes_and_on_pause(self):
        first = dict(status(1, 2, 1), opening="preview")
        states = [first, status(2, 2, 1), status(3, 1, 2), status(4, 1), status(5, 1, running=False)]
        feed = live.Feed(iter(states).__next__, .2, immutable_matches=True)
        packets = list(events(feed))
        self.assertEqual([kind for kind, _ in packets],
                         [b"message", b"update", b"message", b"message", b"done"])
        self.assertEqual(packets[1][1], status(2))
        self.assertEqual([data for kind, data in packets if kind != b"update"], [first, *states[2:]])
        self.assertIsNone(feed.latest.tail)
        self.assertEqual(len(first["matches"]), 3)

    def test_idle_encoding_never_skips_a_status_read_or_hides_a_change(self):
        first = status(1, 2, running=False)
        sorted_again = dict(first, matches=list(first["matches"]))
        changed = dict(sorted_again, error="已中断")
        edited = dict(changed, matches=status(1, 1)["matches"])
        read = Mock(side_effect=[first, sorted_again, changed, edited, status(1, 1)])
        feed = live.Feed(read, .2, immutable_matches=True)
        initial = feed.current()[0]
        self.assertIs(feed.current()[0], initial)
        self.assertEqual(json.loads(feed.current()[0]), changed)
        self.assertEqual(json.loads(feed.current()[0]), edited)
        self.assertEqual(json.loads(feed.current(active=True)[0]), status(1, 1))
        self.assertEqual(read.call_count, 5)

    def test_legacy_clients_get_only_complete_statuses(self):
        states = [status(1, 2), status(2, 2), status(3, 2, running=False)]
        feed = live.Feed(iter(states).__next__, .2)
        self.assertEqual(list(events(feed, delta=False, compressed=False)),
                         list(zip([b"message", b"message", b"done"], states)))

    def test_late_join_skipped_updates_and_keepalive(self):
        states = [status(0, 1), *[status(1, 1)] * 3, status(2, 1), status(3, 1, running=False)]
        feed = live.Feed(iter(states).__next__, 1)
        with patch.object(live.time, "monotonic", return_value=99):
            feed.current()
        # The feed already has a baseline, but this viewer does not.
        self.assertEqual(list(events(feed)), [
            (b"message", status(1, 1)), (b"ping", 1), (b"update", status(2)),
            (b"done", status(3, 1, running=False)),
        ])

    def test_slow_viewer_skips_the_refresh_that_changed_history(self):
        states = [status(0, 1), status(1, 2), status(2, 2), status(3, 2, running=False)]
        feed = live.Feed(iter(states).__next__, 0)
        samples = [feed.sample()[0] for _ in states]
        feed.sample = Mock(side_effect=[(samples[i], 101 + i) for i in (0, 2, 3)])
        self.assertEqual(list(events(feed)), [
            (b"message", states[0]), (b"message", states[2]), (b"done", states[3]),
        ])

    def test_same_turn_edit_and_mutable_sources_refresh_the_full_body(self):
        data = status(5, 2, 1)
        feed = live.Feed(lambda: data, 0)
        old, _ = feed.sample()
        data["matches"][1]["config"]["models"]["A"] = "changed"
        self.assertEqual(json.loads(old.body), status(5, 2, 1))
        self.assertEqual(json.loads(feed.current()[0]), data)
