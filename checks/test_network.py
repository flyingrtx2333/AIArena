"""Only current, verified Tailscale devices may reach the login listener."""

import json
import subprocess
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

from aiarena import network


LOCAL = "100.64.0.1"
PEER = "100.64.0.2"
OTHER = "100.64.0.3"


class TailnetAccess(unittest.TestCase):
    def setUp(self):
        self.cache = network._TailnetCache()
        self.enterContext(patch.object(network, "tailnet", self.cache.read))
        self.clock = self.enterContext(patch.object(network, "time")).monotonic
        self.clock.return_value = 100
        self.cli = self.enterContext(patch.object(network.subprocess, "check_output"))
        self.cli.return_value = json.dumps({
            "Self": {"UserID": 7, "TailscaleIPs": [LOCAL, "fd00::1"]},
            "Peer": {
                "same": {"UserID": 7, "TailscaleIPs": [PEER]},
                "other": {"UserID": 8, "TailscaleIPs": [OTHER]},
            },
        }).encode()

    def test_local_and_lan_requests_do_not_query_tailscale(self):
        self.assertEqual(network.access("127.0.0.1", "127.0.0.1"), "owner")
        self.assertEqual(network.access("192.168.1.2", "192.168.1.3"), "spectator")
        self.assertEqual(network.access("192.168.1.2", "192.168.2.3"), "deny")
        self.cli.assert_not_called()

    def test_only_local_listener_and_same_user_devices(self):
        self.assertEqual(network.access(LOCAL, LOCAL), "owner")
        self.assertEqual(network.access(LOCAL, PEER), "owner")
        self.assertEqual(network.access(LOCAL, OTHER), "deny")
        self.assertEqual(network.access(OTHER, LOCAL), "deny")
        self.assertEqual(network.tailnet()[0], {LOCAL})
        self.cli.assert_called_once()

    def burst(self):
        start = threading.Barrier(12)

        def request(_):
            start.wait(timeout=5)
            return network.access(LOCAL, PEER)

        with ThreadPoolExecutor(max_workers=12) as pool:
            return list(pool.map(request, range(12)))

    def test_cold_readers_share_one_query(self):
        entered, release = threading.Event(), threading.Event()

        def query(*args, **kwargs):
            entered.set()
            self.assertTrue(release.wait(5))
            return self.cli.return_value

        self.cli.side_effect = query
        with ThreadPoolExecutor(max_workers=1) as pool:
            group = pool.submit(self.burst)
            self.assertTrue(entered.wait(5))
            release.set()
            self.assertEqual(group.result(5), ["owner"] * 12)
        self.cli.assert_called_once()

    def test_timeout_does_not_extend_access_or_retry_for_each_waiter(self):
        self.assertEqual(network.access(LOCAL, PEER), "owner")
        self.clock.return_value = 130
        self.cli.side_effect = subprocess.TimeoutExpired("status", 3)
        self.assertEqual(self.burst(), ["deny"] * 12)
        self.assertEqual(self.cli.call_count, 2)
        self.clock.return_value = 131
        self.cli.side_effect = None
        self.assertEqual(network.access(LOCAL, PEER), "owner")
        self.assertEqual(self.cli.call_count, 3)

    def test_active_readers_can_use_valid_cache_during_one_early_refresh(self):
        self.assertEqual(network.access(LOCAL, PEER), "owner")
        entered, release = threading.Event(), threading.Event()
        revoked = json.loads(self.cli.return_value)
        revoked["Peer"] = {}

        def query(*args, **kwargs):
            entered.set()
            release.wait(5)
            return json.dumps(revoked)

        self.cli.side_effect = query
        self.clock.return_value = 124
        self.assertEqual(network.access(LOCAL, PEER), "owner")
        self.cli.assert_called_once()
        self.clock.return_value = 125
        try:
            self.assertEqual(network.access(LOCAL, PEER), "owner")
            self.assertTrue(entered.wait(5))
            self.assertEqual(self.burst(), ["owner"] * 12)
            self.assertEqual(self.cli.call_count, 2)
        finally:
            release.set()
        with self.cache.changed:
            self.assertTrue(self.cache.changed.wait_for(lambda: not self.cache.refreshing, 5))
        self.assertEqual(network.access(LOCAL, PEER), "deny")

    def test_bad_early_refresh_cannot_grant_access_after_expiry(self):
        self.assertEqual(network.access(LOCAL, PEER), "owner")
        self.cli.return_value = b"invalid JSON"
        self.clock.return_value = 129.5
        self.assertEqual(network.access(LOCAL, PEER), "owner")
        with self.cache.changed:
            self.assertTrue(self.cache.changed.wait_for(lambda: not self.cache.refreshing, 5))
        self.clock.return_value = 130
        self.assertEqual(network.access(LOCAL, PEER), "deny")
        self.assertEqual(self.cli.call_count, 2)
