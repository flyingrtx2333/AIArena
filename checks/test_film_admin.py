import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from aiarena.media import film_admin, gallery


class FilmAdmin(unittest.TestCase):
    def test_release_lifecycle(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            catalog = root / "catalog.json"
            catalog.write_bytes(gallery.CATALOG.read_bytes())
            with patch.multiple(gallery, CATALOG=catalog, ASSETS=root, LOCAL=False):
                original = gallery.published_films()[0]
                slug = original["id"]
                for field in ("src", "cover"):
                    (root / original[field]).touch()
                play = {"id": slug, "opening": "a"*32}
                film_admin.record(play)
                film_admin.record(play)
                data = film_admin.manage({})
                self.assertEqual(data["films"][0]["plays"], 1)
                old = data["version"]

                def save(action, **extra):
                    nonlocal data
                    data = film_admin.manage(dict(action=action, id=slug, version=data["version"], **extra))

                fields = dict(title="新标题", episode="第一期", game="狼人杀")
                save("edit", **fields)
                self.assertEqual(gallery.lobby_films()[0]["title"], "新标题")
                with self.assertRaises(ValueError):
                    film_admin.manage(dict(action="hide", id=slug, version=old))
                save("hide")
                self.assertIsNone(gallery.asset_path(f"/media/{slug}.mp4"))
                with self.assertRaises(ValueError):
                    film_admin.record(play)
                save("publish")
                self.assertEqual(gallery.published_films()[0]["id"], slug)
                save("delete")
                self.assertEqual(data["available"][0]["id"], slug)
                self.assertNotIn(slug, [f["id"] for f in gallery.lobby_films()])
                save("add", **fields)
                self.assertFalse(data["available"])
                self.assertEqual(data["films"][0]["uploadDate"], original["uploadDate"])
                self.assertEqual(data["films"][0]["day"], 1)
                self.assertEqual(json.loads(catalog.read_text())[0]["title"], "新标题")
