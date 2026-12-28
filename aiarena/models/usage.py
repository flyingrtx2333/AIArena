"""Storage for platform calls outside a public game."""
import sqlite3
import threading

from aiarena.paths import database_path


class UsageStore:
    def __init__(self, sources):
        self.sources = {game: (s.db, s.lock) for game, s in sources.items()}
        self.owned = "starorbit" not in sources
        if self.owned:
            path = database_path("usage", "matches.sqlite3")
            path.parent.mkdir(parents=True, exist_ok=True)
            self.db = sqlite3.connect(path, check_same_thread=False)
            self.lock = threading.RLock()
        else:
            self.db, self.lock = self.sources["starorbit"]
        self.sources["extra"] = self.db, self.lock

    def close(self):
        if self.owned:
            self.db.close()
