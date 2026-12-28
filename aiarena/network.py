"""Bind explicit private interfaces only. Refresh tailnet ownership for remote access."""

import ipaddress
import json
import subprocess
import time

TS = "/Applications/Tailscale.app/Contents/MacOS/Tailscale"
cache = (0, {}, set())


def tailnet():
    global cache
    if time.monotonic() >= cache[0]:
        try:
            data = json.loads(
                subprocess.check_output(
                    [TS, "status", "--json"], timeout=3, stderr=subprocess.DEVNULL
                )
            )
            own = data["Self"]
            local = {ip for ip in own["TailscaleIPs"] if ":" not in ip}
            peers = {
                ip
                for p in data["Peer"].values()
                if p["UserID"] == own["UserID"] and own["UserID"]
                for ip in p["TailscaleIPs"]
            }
            cache = (time.monotonic() + 30, local, peers)
        except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError):
            return set(), set()
    return cache[1:]


def addresses():
    result = set(tailnet()[0])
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


def access(bind, client):
    if bind == "127.0.0.1":
        return "owner"
    if bind.startswith("100."):
        local, peers = tailnet()
        return "owner" if bind in local and client in local | peers else "deny"
    if client == bind:
        return "owner"
    return (
        "spectator"
        if ipaddress.ip_address(client)
        in ipaddress.ip_network(bind + "/24", strict=False)
        else "deny"
    )
