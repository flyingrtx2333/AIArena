"""Script selection remains host-only, with validation by the script book."""

from games.mystery import scripts


def settings(room):
    return {"script": room.get("script", scripts.DEFAULT)}


def options(room, data):
    data.update(settings(room))


def script(room, body):
    key = body.get("script")
    scripts.book(key)
    if key != room.get("script", scripts.DEFAULT):
        room["script"] = key
        return True


lobby_actions = {"script": script}
