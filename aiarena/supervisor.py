"""Lifecycle shared by the independently scheduled game loops."""

import threading


class Supervisor:
    _thread = None
    _closing = False

    def start(self):
        with self.lock:
            if self._closing:
                raise RuntimeError("Game has already been closed")
            if self._thread is None:
                self._thread = threading.Thread(target=self._loop, name=type(self).__name__, daemon=True)
                self._thread.start()

    def close(self):
        with self.lock:
            if self._closing:
                return
            self._closing = True
            self.status["running"] = False
            self.lock.notify_all()
        if self._thread is not None:
            self._thread.join()
        self.db.close()
