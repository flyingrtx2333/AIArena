"""The host and six AI seats submit to one barrier per market phase."""

from concurrent.futures import ThreadPoolExecutor, as_completed

from aiarena.models import model_names
from aiarena.rooms.state import _RoomPause, _desk, _settle
from games.wallstreet import engine


def after_lobby_edit(room):
    if set(room["members"]) != {"A"} or room.get("invites"):
        raise ValueError("AI华尔街仅支持房主坐 A 席，与六名 AI 对战")


def settings(room):
    after_lobby_edit(room)
    humans = {s: m["name"] for s, m in room["members"].items()}
    return {"names": humans | model_names.roster(_desk(room), reserved=humans.values())}


def live_view(room, seat, tasks, names):
    # Preserve tickers and player-authored references to seats verbatim.
    return engine.view(room["state"], seat)


def public_events(room, names, label):
    state = engine.view(room["state"])
    return label, [{"who": names.get(r.get("seat"), ""), "text": r["text"]}
                   for r in state["log"][-80:]]


def run_batch(service, room, jobs, models, task):
    # _bot owns consent checks, usage attribution and billing. Only the room
    # writer commits each sealed answer; a retry keeps the successful ones.
    bots = {s: job for s, job in jobs.items() if s in models}
    failed = []
    with ThreadPoolExecutor(max_workers=len(bots)) as pool:
        pending = {pool.submit(service._bot, room, job, models): s for s, job in bots.items()}
        for future in as_completed(pending):
            slot = pending[future]
            try:
                answer, record = future.result()
            except Exception:  # Do not expose provider errors in the room.
                failed.append(slot)
                continue
            if record and record.get("failed"):
                failed.append(slot)
                continue
            with service.lock:
                latest = service._load(room["id"])
                if not latest or latest["ticket"] != room["ticket"] or latest["paused"]:
                    return True
                latest["answers"][slot] = answer
                _settle(latest)
                service._save(latest)
    if failed:
        seats = "、".join(sorted(failed))
        raise _RoomPause(f"{seats} 席未完成操作，已保留其他选择。恢复后重试")
    return True
