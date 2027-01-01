"""UE 5.6 Python commandlet. Import once in the isolated episode project."""

import json
from pathlib import Path

import unreal as u

root = Path(u.Paths.convert_relative_path_to_full(u.Paths.project_dir())).parent
if root.name != "crown-episode":
    raise RuntimeError("Only import in a crown-episode clone")
art = root.parent / "ue5-free-assets"
files = [art / "rigs/grab3d-arctic-wolf/grab3d-arctic-wolf.glb"]
tools = u.AssetToolsHelpers.get_asset_tools()
report = {}
for path in files:
    assert path.is_file(), path
    task = u.AssetImportTask()
    dest = "/Game/CastV2/" + path.stem.replace("-", "_")
    for key, value in {
        "filename": str(path),
        "destination_path": dest,
        "automated": True,
        "save": True,
        "replace_existing": True,
    }.items():
        task.set_editor_property(key, value)
    tools.import_asset_tasks([task])
    row = report[path.stem] = {}
    for ref in u.EditorAssetLibrary.list_assets(
        dest, recursive=True, include_folder=False
    ):
        obj = u.EditorAssetLibrary.load_asset(ref)
        if not obj:
            continue
        typ = obj.get_class().get_name()
        item = row[obj.get_name()] = {"type": typ, "path": ref}
        if typ in ("StaticMesh", "SkeletalMesh"):
            item["bounds"] = str(obj.get_bounds())
        if typ == "AnimSequence":
            item["length"] = obj.get_play_length()
    (root / "cast.json").write_text(json.dumps(report, indent=2))
    u.SystemLibrary.collect_garbage()
u.log("PREVIEW_READY imported " + str(len(report)))
