"""Bind explicit private interfaces only. Refresh tailnet ownership for remote access."""

import ipaddress
import json
import subprocess
import sys
import threading
import time

TS = "/Applications/Tailscale.app/Contents/MacOS/Tailscale"
_TAILNET_V4 = ipaddress.ip_network("100.64.0.0/10")
_EMPTY = (frozenset(), frozenset())


def _query_tailnet():
    proc = subprocess.run(
        [TS, "status", "--json"],
        stdin=subprocess.DEVNULL,
        timeout=25,
        capture_output=True,
        text=True,
        check=True,
    )
    data = json.loads(proc.stdout)
    own = data["Self"]
    local = frozenset(ip for ip in own["TailscaleIPs"] if ipaddress.ip_address(ip) in _TAILNET_V4)
    peers = frozenset(
        ip
        for p in data["Peer"].values()
        if p["UserID"] == own["UserID"] and own["UserID"]
        for ip in p["TailscaleIPs"]
    )
    return local, peers


class _TailnetCache:
    """Share one status query across listeners, never authorizing expired peers."""

    def __init__(self):
        self.changed = threading.Condition()
        self.refreshing = False
        self.expires = self.retry_at = self.stale_until = 0
        self.value = _EMPTY

    def _refresh(self):
        result = None
        try:
            result = _query_tailnet()
        except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError, AttributeError) as exc:
            err = getattr(exc, "stderr", "") or ""
            print("Tailnet query failed:", repr(exc), err.strip()[:200], file=sys.stderr, flush=True)
        finally:
            with self.changed:
                now = time.monotonic()
                if result is None:
                    self.retry_at = now + 5
                else:
                    self.value = result
                    self.expires = now + 120
                    self.stale_until = now + 600
                self.refreshing = False
                self.changed.notify_all()
        if result is not None:
            return result
        return self.value if time.monotonic() < self.stale_until else _EMPTY

    def read(self):
        with self.changed:
            while True:
                now = time.monotonic()
                if now < self.expires:
                    # Only active traffic near expiry triggers a background refresh.
                    if now >= self.expires - 15 and now >= self.retry_at and not self.refreshing:
                        self.refreshing = True
                        try:
                            threading.Thread(target=self._refresh, daemon=True).start()
                        except RuntimeError:
                            self.refreshing = False
                            self.retry_at = now + 5
                    return self.value
                if now < self.stale_until:
                    if now >= self.retry_at and not self.refreshing:
                        self.refreshing = True
                        try:
                            threading.Thread(target=self._refresh, daemon=True).start()
                        except RuntimeError:
                            self.refreshing = False
                            self.retry_at = now + 5
                    return self.value
                if now < self.retry_at:
                    return _EMPTY
                if not self.refreshing:
                    self.refreshing = True
                    break
                self.changed.wait()
        return self._refresh()


tailnet = _TailnetCache().read


def lan_addresses():
    result = set()
    for interface in ("en0", "en1"):
        try:
            address = subprocess.check_output(
                ["/usr/sbin/ipconfig", "getifaddr", interface],
                text=True,
                timeout=2,
                stderr=subprocess.DEVNULL,
            ).strip()
            if any(
                ipaddress.ip_address(address) in ipaddress.ip_network(net)
                for net in ["192.168.0.0/16", "172.16.0.0/12", "10.0.0.0/8"]
            ):
                result.add(address)
        except (OSError, ValueError, subprocess.SubprocessError):
            continue
    return result


def tailnet_addresses():
    """Fast local utun 100.64.0.0/10 lookup so macmini:8770 binds immediately."""
    result = set()
    try:
        out = subprocess.check_output(
            ["/sbin/ifconfig"], text=True, timeout=2, stderr=subprocess.DEVNULL
        )
    except (OSError, subprocess.SubprocessError):
        return result
    for line in out.splitlines():
        parts = line.strip().split()
        if len(parts) >= 2 and parts[0] == "inet":
            try:
                addr = ipaddress.ip_address(parts[1])
                if addr in _TAILNET_V4:
                    result.add(parts[1])
            except ValueError:
                continue
    return result


def access(bind, client):
    if bind == "127.0.0.1":
        return "owner"
    if bind.startswith("100."):
        if client == bind and bind in tailnet_addresses():
            return "owner"
        local, peers = tailnet()
        return "owner" if bind in local and (client in local or client in peers) else "deny"
    if client == bind:
        return "owner"
    return (
        "spectator"
        if ipaddress.ip_address(client)
        in ipaddress.ip_network(bind + "/24", strict=False)
        else "deny"
    )
