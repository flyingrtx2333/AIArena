"""Run python -m ios.Tools.catalog_snapshot to refresh the offline guest snapshot."""
import json
from pathlib import Path

from aiarena.http.lobby import game_catalog
from aiarena.registry import PLAYER_CATALOG

OUTPUT = Path(__file__).resolve().parents[1] / "Arena/Resources/mobile-catalog.json"


def snapshot():
    keys = ("id", "status", "title", "en_title", "mobile", "player", "sync", "roomHistory", "sizes")
    return [{key: card[key] for key in keys}
            for card in game_catalog(PLAYER_CATALOG) if "mobile" in card and card["id"] not in {"bubble", "tycoon"}]


if __name__ == "__main__":
    OUTPUT.write_text(json.dumps(snapshot(), ensure_ascii=False, indent=2) + "\n")
