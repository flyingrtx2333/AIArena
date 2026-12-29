"""Prefer transport receipts. Older providers only return an action summary."""
from collections import defaultdict
from contextlib import contextmanager
import time

from .budget import day
from aiarena.models import connections, model_names, router_pricing, usage_audit


@contextmanager
def capture(service, room):
    if not room.get("charge"):
        yield None
        return
    sends = defaultdict(list)
    actions = defaultdict(list)

    live = room["charge"] == "metered"

    receipt = None

    @contextmanager
    def authorize(model, payload):
        nonlocal receipt
        with service.credit_gate.request(room, model, payload) as key:
            receipt = key
            try:
                yield
            finally:
                receipt = None

    def observe(provider, model, usage, failed):
        metrics = usage_audit.token_counts(usage)
        if provider == "openrouter":
            metrics.update(router_pricing.metering(usage))
        key = provider + "|" + model
        entry = dict(usage=metrics, failed=failed, received=int(time.time()))
        sends[key].append(entry)
        if live:
            entry["receiptId"] = receipt
            service.meter_credit(room, key, entry)

    def record(model, row):
        actions[model_names.route_key(model)].extend((*row.get("attempts", ()), row))

    gate = connections.usage_guard.set(authorize) if live else None
    token = connections.usage_observer.set(observe)
    try:
        yield record
    finally:
        connections.usage_observer.reset(token)
        if gate is not None:
            connections.usage_guard.reset(gate)
        for model in sends.keys() | actions.keys():
            entries = sends[model]
            results = actions[model]
            if entries:
                # HTTP success may still be a rejected move. Do not charge
                # both the transport receipt and its logical action summary.
                for entry, result in zip(reversed(entries), reversed(results)):
                    if result.get("failed") and not entry["failed"]:
                        entry["failed"] = True
                        if live:
                            with service.lock, service.db:
                                service.db.execute("""UPDATE credit_cost SET failed=failed+1
                                    WHERE match=? AND day=? AND model=?""",
                                    (room["matchTag"], day(entry["received"]), model))
                if not live:
                    for entry in entries:
                        service.meter_credit(room, model, entry)
            else:
                for entry in results:
                    service.meter_credit(room, model, {k: v for k, v in entry.items() if k != "attempts"})
