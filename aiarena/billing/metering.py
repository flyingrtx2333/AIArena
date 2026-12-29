"""Prefer transport receipts. Older providers only return an action summary."""
from collections import defaultdict
from contextlib import contextmanager
import time

from aiarena.models import connections, router_pricing, usage_audit


@contextmanager
def capture(service, room):
    if not room.get("charge"):
        yield None
        return
    sends = defaultdict(list)
    actions = defaultdict(list)

    def observe(provider, model, usage, failed):
        metrics = usage_audit.token_counts(usage)
        if provider == "openrouter":
            metrics.update(router_pricing.metering(usage))
        sends[provider + "|" + model].append(dict(usage=metrics, failed=failed, received=int(time.time())))

    def record(model, row):
        actions[model].extend((*row.get("attempts", ()), row))

    token = connections.usage_observer.set(observe)
    try:
        yield record
    finally:
        connections.usage_observer.reset(token)
        for model in sends.keys() | actions.keys():
            entries = sends[model]
            results = actions[model]
            if entries:
                # HTTP success may still be a rejected move. Do not charge
                # both the transport receipt and its logical action summary.
                for entry, result in zip(reversed(entries), reversed(results)):
                    if result.get("failed"):
                        entry["failed"] = True
                for entry in entries:
                    service.meter_credit(room, model, entry)
            else:
                for entry in results:
                    service.meter_credit(room, model, {k: v for k, v in entry.items() if k != "attempts"})
