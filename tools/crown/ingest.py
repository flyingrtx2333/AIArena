"""UE 5.6 isolated project asset import. Cache each immutable set by content."""

import hashlib
import json
from pathlib import Path

import unreal as u

root = Path(u.Paths.convert_relative_path_to_full(u.Paths.project_dir())).parent
if root.name != "crown-episode":
    raise RuntimeError("An isolated clone is required")
folder = root / "dusk"
index = folder / "catalog.json"
catalog = json.loads(index.read_text()) if index.is_file() else {}
assets = u.EditorAssetLibrary
tools = u.AssetToolsHelpers.get_asset_tools()
for path in sorted(folder.glob("*.glb")):
    revision = hashlib.sha256(path.read_bytes()).hexdigest()[:10]
    if catalog.get(path.stem, {}).get("key") == revision:
        continue
    dest = "/Game/Abbey/R" + revision
    existing = (
        assets.list_assets(dest, recursive=True, include_folder=False)
        if assets.does_directory_exist(dest)
        else []
    )
    if not existing:
        task = u.AssetImportTask()
        for k, v in {
            "filename": str(path),
            "destination_path": dest,
            "automated": True,
            "save": True,
        }.items():
            task.set_editor_property(k, v)
        tools.import_asset_tasks([task])
    row = {"key": revision}
    for ref in assets.list_assets(dest, recursive=True, include_folder=False):
        obj = assets.load_asset(ref)
        if not obj:
            continue
        typ = obj.get_class().get_name()
        if typ in ("StaticMesh", "SkeletalMesh"):
            row["mesh"] = ref
            row["bounds"] = str(obj.get_bounds())
            row["kind"] = typ
        if typ == "AnimSequence":
            row[obj.get_name()] = ref
            row["seconds"] = obj.get_play_length()
        if typ == "Texture2D" and "_nor_dx_" in obj.get_name().lower():
            obj.set_editor_property("flip_green_channel", False)
            assets.save_loaded_asset(obj, False)
    if "mesh" not in row:
        raise RuntimeError("Could not import " + str(path))
    catalog[path.stem] = row
    index.write_text(json.dumps(catalog, indent=2))
    u.log("STAGED " + path.stem)
    u.SystemLibrary.collect_garbage()
u.log("PREVIEW_READY " + str(len(catalog)))
