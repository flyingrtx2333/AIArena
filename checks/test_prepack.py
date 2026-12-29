"""A published web release has no Node or source-watcher dependency on requests."""

import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from aiarena.lobby import delivery, pages, prepack


class PublishedWeb(unittest.TestCase):
    def setUp(self):
        folder = self.enterContext(tempfile.TemporaryDirectory())
        self.path = Path(folder) / "web.zip"
        self.url = "/_assets/app-ABC123.js"
        self.templates = {
            route: (f'<script src="{self.url}"></script>', "hints")
            for route in pages.PAGES if route not in pages.LOCAL_ROUTES
        }
        self.build = delivery.Build({
            "lobby": delivery.Group({self.url: b"code"}, self.templates, {delivery.PACK}),
        }, {})

    def publish(self):
        with patch.object(delivery, "build", return_value=self.build):
            prepack.publish(self.path)

    def test_first_request_uses_prepared_templates_without_background_work(self):
        self.publish()
        with patch.object(delivery, "build") as build, patch.object(delivery.threading, "Thread") as thread:
            bundle = delivery.Bundles(background=True, release=prepack.load(self.path))
            with patch.object(delivery, "_mtime", side_effect=AssertionError("source poll")):
                for route, expected in self.templates.items():
                    self.assertEqual(bundle.prepare(route), expected)
                self.assertEqual(bundle.lookup(self.url), b"code")
                self.assertIsNone(bundle.lookup("/_assets/missing.js"))
            thread.assert_not_called()
            build.assert_not_called()

    def test_missing_damaged_and_stale_bundles_allow_source_fallback(self):
        self.assertIsNone(prepack.load(self.path))
        self.path.write_bytes(b"truncated")
        self.assertIsNone(prepack.load(self.path))
        self.publish()
        with patch.object(prepack, "_stamp", return_value=[0, 0]):
            self.assertIsNone(prepack.load(self.path))
        with ZipFile(self.path) as archive:
            manifest = archive.read("manifest.json")
        with ZipFile(self.path, "w") as archive:
            archive.writestr("manifest.json", manifest)
        self.assertIsNone(prepack.load(self.path))

    def test_failed_build_does_not_replace_a_working_archive(self):
        self.publish()
        saved = self.path.read_bytes()
        self.build.templates.pop("/history")
        with self.assertRaises(ValueError):
            self.publish()
        self.assertEqual(self.path.read_bytes(), saved)
        with patch.object(prepack.time, "time_ns", return_value=0), self.assertRaises(ValueError):
            self.publish()
        self.assertEqual(self.path.read_bytes(), saved)

    @unittest.skipUnless((delivery.PACK.parent / "node_modules/esbuild").is_dir(), "npm ci --prefix tools/web")
    def test_real_archive_matches_both_graphs(self):
        build = delivery.build()
        with patch.object(delivery, "build", return_value=build):
            prepack.publish(self.path)
        with ZipFile(self.path) as archive:
            manifest = json.loads(archive.read("manifest.json"))
            self.assertIn("public/shared/navigation.html", manifest["sources"])
            self.assertIn("tools/web/pack.cjs", manifest["sources"])
        release = prepack.load(self.path)
        self.assertEqual(build.files, release.files)
        self.assertEqual(build.templates, release.templates)
