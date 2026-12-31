"""Server telemetry stays aggregate, bounded and owner-only."""
from collections import deque
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from urllib.parse import urlsplit

from aiarena.http import lobby
from aiarena.performance import Monitor, _rate
from games.junqi import general


class ServerMetrics(unittest.TestCase):
    def test_counter_reset(self):
        self.assertIsNone(_rate(80, 100, 4))
        self.assertIsNone(_rate(80, None, 4))
        self.assertIsNone(_rate(80, 40, 0))
        self.assertEqual(_rate(80, 40, 4), 10)

    def test_window_peaks_and_bounds(self):
        monitor = Monitor()
        self.assertIsNone(monitor.snapshot(300))
        for t in range(0, 90001, 5):
            monitor.record(t, dict(cpu=98 if t == 6005 else 1, up=None), {})
        self.assertLessEqual(len(monitor.minutes), 1441)
        for span, limit in [(300, 60), (3600, 121), (86400, 145)]:
            data = monitor.snapshot(span)
            self.assertLessEqual(len(data['history']), limit)
            self.assertEqual(data['current']['cpu'], 1)
            self.assertEqual(max(r['cpu'] for r in data['history']), 98 if span == 86400 else 1)
            self.assertIsNone(data['history'][0]['up'])

    def test_access_and_no_cache(self):
        req = SimpleNamespace(send=lambda data, code=200, **kw: (code, data, kw['cache']))
        def read(role, span='300'):
            return lobby.get(req, role, 'api/hub/performance', urlsplit('/?span=' + span))
        for role in ('player', 'guest', 'deny'):
            self.assertEqual(read(role), (403, {}, 'no-store'))
        self.assertEqual(read('owner', '0')[0], 400)
        req.app = SimpleNamespace(performance=Monitor())
        self.assertEqual(read('owner')[0], 503)
        req.app.performance.record(1, {'cpu': 1}, {})
        code, data, cache = read('owner')
        self.assertEqual((code, cache), (200, 'no-store'))
        self.assertTrue(data['stale'])
        self.assertEqual(data['policy']['label'], general.LABEL)

    def test_policy_summary_does_not_load_weights(self):
        recent = deque(range(1, 101), maxlen=256)
        with patch.object(general, '_recent', recent), patch.object(general, '_session', None):
            data = general.performance()
            self.assertFalse(data['loaded'])
            self.assertEqual((data['median'], data['p95']), (50.5, 95))
            recent.clear()
            self.assertIsNone(general.performance()['p95'])
