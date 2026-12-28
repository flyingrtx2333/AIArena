"""Private named deployments. The HTTP layer resolves the session under the member lock."""

import json
import secrets

from games.junqi import engine


def handle(store, actor, body):
    action = body.get("action")
    if not actor:
        if action == "list":
            return {"ref": None}
        raise ValueError("登录已失效，请重新登录")
    ref = store.tag("junqi-formations", actor)
    db = store.db
    if action == "list":
        rows = db.execute(
            "SELECT name, revision FROM junqi_formations WHERE player=? ORDER BY rowid DESC",
            (actor,),
        )
        return {"ref": ref, "items": [dict(row) for row in rows]}
    if body.get("ref") != ref:
        raise ValueError("账号已切换，请重新打开阵型列表")
    name = body.get("name")
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 24 or not name.isprintable():
        raise ValueError("阵型名称需为 1 至 24 个可见字符")
    key = actor, name.strip()
    with db:
        old = db.execute(
            "SELECT revision, pieces FROM junqi_formations WHERE player=? AND name=?", key
        ).fetchone()
        if (old and old["revision"] != body.get("revision")) or (
            not old and (action != "save" or body.get("revision") is not None)
        ):
            raise ValueError("阵型已变更，请重新打开列表")
        if action == "load":
            return {"pieces": json.loads(old["pieces"])}
        if action == "delete":
            db.execute("DELETE FROM junqi_formations WHERE player=? AND name=?", key)
        elif action == "save":
            pieces = body.get("pieces")
            engine.validate(pieces)
            if not old and db.execute(
                "SELECT count(*) FROM junqi_formations WHERE player=?", (actor,)
            ).fetchone()[0] >= 50:
                raise ValueError("最多保存 50 套阵型，请覆盖或删除已有阵型")
            db.execute(
                "INSERT OR REPLACE INTO junqi_formations(player,name,pieces,revision) VALUES(?,?,?,?)",
                (*key, json.dumps(pieces, ensure_ascii=False), secrets.token_hex(12)),
            )
        else:
            raise ValueError("不支持的阵型操作")
    return {"ok": True}
