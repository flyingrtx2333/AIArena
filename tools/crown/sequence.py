"""Unreal 5.6 commandlet. Run only in the cloned Elderboom replay project."""

import json
import sys
from math import cos, pi, sin
from pathlib import Path

import unreal as u

root = Path(u.Paths.convert_relative_path_to_full(u.Paths.project_dir())).parent
if root.name != "crown-episode":
    raise RuntimeError("Requires an isolated crown-episode clone")
cast = json.loads((root / "cast.json").read_text())
floor = 0
folder = root / "dusk"
art = json.loads((folder / "catalog.json").read_text())
match = json.loads((folder / "match.json").read_text(encoding="utf8"))
frames = match["frames"]
sample = match.get("study")
if sample:
    from copy import deepcopy

    frames = [deepcopy(match["frames"][t]) for t in sample]
    for i, f in enumerate(frames):
        f["cam"][-1] = i
fps = 48
step = int(match["step"] * fps)
stop = len(frames) * step
level = u.get_editor_subsystem(u.LevelEditorSubsystem)
actors = u.get_editor_subsystem(u.EditorActorSubsystem)
assets = u.EditorAssetLibrary
tools = u.AssetToolsHelpers.get_asset_tools()
scene = "/Game/Episode/Sanctuary"
if assets.does_asset_exist(scene):
    assert level.load_level(scene)
else:
    assert level.new_level(scene)
    for kind in (
        u.DirectionalLight,
        u.SkyAtmosphere,
        u.SkyLight,
        u.ExponentialHeightFog,
        u.PostProcessVolume,
    ):
        actor = actors.spawn_actor_from_class(kind, u.Vector(0, 0, 160))
        assert actor
        if kind in (u.DirectionalLight, u.SkyLight):
            actor.get_editor_property("root_component").set_mobility(
                u.ComponentMobility.MOVABLE
            )

for a in actors.get_all_level_actors():
    if a.get_actor_label().startswith("Crown_"):
        actors.destroy_actor(a)
        continue
    t = a.get_class().get_name()
    if t == "DirectionalLight":
        a.set_actor_rotation(u.Rotator(0, -26, 61), False)
        sun = a.get_component_by_class(u.DirectionalLightComponent)
        sun.set_editor_property("intensity", 5.25)
        sun.set_editor_property("atmosphere_sun_light", True)
        sun.set_editor_property("light_source_angle", 2.1)
        sun.set_light_color(u.LinearColor(0.44, 0.67, 1, 1))
    if t == "SkyLight":
        sky = a.get_component_by_class(u.SkyLightComponent)
        sky.set_editor_property("intensity", 1.05)
        sky.set_editor_property("real_time_capture", True)
    if t == "ExponentialHeightFog":
        a.set_actor_location(u.Vector(2700, 0, floor + 250), False, False)
        fog = a.get_component_by_class(u.ExponentialHeightFogComponent)
        fog.set_volumetric_fog(True)
        for attr, v in {
            "fog_density": 0.066,
            "fog_height_falloff": 0.315,
            "start_distance": 25.0,
            "volumetric_fog_distance": 9200.0,
            "volumetric_fog_extinction_scale": 1.67,
            "volumetric_fog_scattering_distribution": 0.36,
            "fog_inscattering_luminance": u.LinearColor(0.034, 0.056, 0.075, 1),
        }.items():
            fog.set_editor_property(attr, v)
    if t == "PostProcessVolume":
        settings = a.get_editor_property("settings")
        for name, value in {
            "auto_exposure_method": u.AutoExposureMethod.AEM_MANUAL,
            "auto_exposure_bias": 9.27,
            "bloom_intensity": 0.385,
            "vignette_intensity": 0.46,
            "color_contrast": u.Vector4(1, 1, 1, 1.085),
            "color_saturation": u.Vector4(1, 1, 1, 0.88),
            "color_gain": u.Vector4(0.95, 1.01, 1.03, 1),
            "motion_blur_amount": 0.0 if sample else 0.174,
            "film_toe": 0.53,
            "local_exposure_shadow_contrast_scale": 0.92,
            "lumen_scene_lighting_quality": 2.0,
            "lumen_final_gather_quality": 1.75,
        }.items():
            settings.set_editor_property("override_" + name, True)
            settings.set_editor_property(name, value)
        a.set_editor_property("settings", settings)
        a.set_editor_property("unbound", True)


def spawn(kind, tag, x, y, z, angle=0):
    actor = actors.spawn_actor_from_class(
        kind, u.Vector(x, y, z + floor), u.Rotator(0, 0, angle)
    )
    actor.set_actor_label("Crown_" + str(tag))
    actor.get_editor_property("root_component").set_mobility(
        u.ComponentMobility.MOVABLE
    )
    return actor


def make(name, kind, factory):
    if assets.does_asset_exist("/Game/Episode/" + name):
        assert assets.delete_asset("/Game/Episode/" + name)
    obj = tools.create_asset(name, "/Game/Episode", kind, factory())
    assert obj
    return obj


def get(model, slot):
    asset = assets.load_asset(cast[model][slot]["path"])
    assert asset, slot
    return asset


seq = make("Hunt", u.LevelSequence, u.LevelSequenceFactoryNew)
seq.set_display_rate(u.FrameRate(fps, 1))
seq.set_playback_start(0)
seq.set_playback_end(stop)


def motion(binding, keys, start=0, end=stop):
    section = binding.add_track(u.MovieScene3DTransformTrack).add_section()
    section.set_range(start, end)
    channels = section.get_channels_by_type(u.MovieSceneScriptingDoubleChannel)
    assert len(channels) == 9
    last = None
    for tick, values in keys:
        assert len(values) == len(channels)
        vals = list(values)
        vals[2] += floor
        if last is not None:
            vals[5] = last + (vals[5] - last + 180) % 360 - 180
        last = vals[5]
        for ch, v in zip(channels, vals):
            ch.add_key(
                u.FrameNumber(round(tick * step)),
                float(v),
                interpolation=u.MovieSceneKeyInterpolation.CONSTANT
                if sample
                else u.MovieSceneKeyInterpolation.LINEAR,
            )


def piece(name, tag, x=0, y=0, z=0, angle=0, scale=1):
    obj = spawn(u.StaticMeshActor, tag, x * 100, y * 100, z * 100, angle)
    comp = obj.get_component_by_class(u.StaticMeshComponent)
    mesh = assets.load_asset(art[name]["mesh"])
    assert mesh, name
    # The default Nanite fallback loses the thin metalwork on this large combined mesh.
    settings = mesh.get_editor_property("nanite_settings")
    if settings.get_editor_property("enabled"):
        settings.set_editor_property("enabled", False)
        mesh.set_editor_property("nanite_settings", settings)
        assets.save_loaded_asset(mesh, False)
    comp.set_static_mesh(mesh)
    comp.set_forced_lod_model(1)
    obj.set_actor_scale3d(u.Vector(scale, scale, scale))
    return obj


for name in ["Paving", "Sanctum", "Offering"]:
    piece(name, name)
for n, (x, y, angle, s) in enumerate(
    [
        (21.4, -8.47, -29, 3.55),
        (33.6, -8.47, 29, 3.55),
        (20.3, 6, -89, 3.48),
        (36, 29.5, -167, 3.1),
        (45, 29.5, 162, 3.3),
        (65, 10.7, 15, 4),
        (73, 25, 115, 3.94),
    ]
):
    piece("Vigil", "statue" + str(n), x, y, 1.82, angle, s)
models = ["Seat" + str(i) if i != 6 else "grab3d-arctic-wolf" for i in range(9)]
heights = [0.965, 1.02, 1.03, 0.99, 0.96, 1.095, 1.28, 1.1, 1.82]
remap = {
    "ready": "idle",
    "stride": "walk",
    "sprint": "run",
    "chop": "run",
    "slash": "run",
    "fall": "death",
    "dead": "death",
}
for i, model in enumerate(models):
    mesh = assets.load_asset(art[model]["mesh"]) if i != 6 else get(model, model)
    actor = spawn(u.SkeletalMeshActor, "pawn" + str(i), 5000, 1800, 102)
    comp = actor.get_component_by_class(u.SkeletalMeshComponent)
    comp.set_skeletal_mesh_asset(mesh)
    comp.set_animation_mode(u.AnimationMode.ANIMATION_SINGLE_NODE)
    comp.set_editor_property("bounds_scale", 2.0)
    comp.set_collision_enabled(u.CollisionEnabled.NO_COLLISION)
    binding = seq.add_possessable(actor)
    keys = []
    actions = []
    for t, frame in enumerate(frames):
        x, y, yaw, hp, move, mask, exposed = frame["units"][i]
        x, y, yaw = frame.get("blocking", frame["units"])[i][:3]
        scale = heights[i] * (1.18 if exposed else 1.0)
        z = 2
        if i == 6:
            if move == "dead":
                z = -280
            move = remap[move]
        else:
            move = "Performance"
        keys.append((t, [100 * x, 100 * y, z, 0, 0, yaw - 90, scale, scale, scale]))
        if sample or not actions or actions[-1][1] != move:
            actions.append((t, move))
    motion(binding, keys)
    track = binding.add_track(u.MovieSceneSkeletalAnimationTrack)
    for n, (t, name) in enumerate(actions):
        last = actions[n + 1][0] * step if n + 1 < len(actions) else stop
        clip = track.add_section()
        clip.set_range(t * step, last)
        params = clip.get_editor_property("params")
        anim = (
            assets.load_asset(art[model][model + "_Anim"])
            if i != 6
            else get(model, name)
        )
        params.set_editor_property("animation", anim)
        if sample and i != 6:
            params.set_editor_property(
                "start_frame_offset",
                u.FrameNumber(
                    int(sample[t] * match["step"] * seq.get_tick_resolution().numerator)
                ),
            )
        clip.set_editor_property("params", params)
    u.log("ACTOR_READY " + str(i))


def light(tag, x, y, z, tint, power, radius, shadows=False):
    lamp = spawn(u.PointLight, tag, x, y, z)
    c = lamp.get_component_by_class(u.PointLightComponent)
    c.set_light_color(u.LinearColor(*tint, 1))
    c.set_intensity(power)
    c.set_editor_property("attenuation_radius", radius)
    c.set_editor_property("cast_shadows", shadows)
    c.set_editor_property("source_radius", 17.0)
    # The rim lights rake the armour. Do not fill the camera path with
    # scattering when a reverse angle looks directly past the fixture.
    scattering = {"rim": 0.075, "maple": 0.28, "vault": 0.36, "halo": 0.5}
    c.set_editor_property("volumetric_scattering_intensity", scattering.get(tag, 0.77))
    return lamp


for i, (x, y) in enumerate(match["fires"]):
    light("fire" + str(i), x * 100, y * 100, 185, (1, 0.28, 0.049), 410, 740, i < 2)
light("halo", 2710, -1000, 606, (1, 0.48, 0.154), 2280, 1440)
light("vault", 2440, -530, 765, (0.465, 0.72, 1), 2190, 1420)
light("maple", 2120, -190, 390, (1, 0.18, 0.05), 732, 737, True)
light("rim", 3030, -635, 438, (0.57, 0.81, 1), 1040, 807, True)
light("arch", 3460, 1310, 406, (1, 0.26, 0.06), 851, 815)
light("gate", 7300, 1830, 408, (1, 0.49, 0.16), 2540, 1460)
light("well", 5210, 1670, 705, (0.65, 0.85, 1), 1300, 1310)
for i, tint in [(1, (0.115, 0.47, 1)), (2, (0.36, 0.82, 0.73)), (0, (1, 0.64, 0.21))]:
    lamp = light("fx" + str(i), 0, 0, -550, tint, 19 if i == 0 else 49, 213)
    keys = []
    for t, frame in enumerate(frames):
        x, y, yaw, hp, move, *_ = frame["units"][i]
        x, y, yaw = frame.get("blocking", frame["units"])[i][:3]
        show = (hp and move == "cast") or frame["holder"] == i
        a = yaw * pi / 180
        keys.append(
            (
                t,
                [
                    x * 100 + 70 * cos(a),
                    y * 100 + 70 * sin(a),
                    153 if show else -500,
                    0,
                    0,
                    0,
                    1,
                    1,
                    1,
                ],
            )
        )
    motion(seq.add_possessable(lamp), keys)

if not assets.list_assets("/Game/Cast/relic"):
    task = u.AssetImportTask()
    for key, value in {
        "filename": str(root / "relic.glb"),
        "destination_path": "/Game/Cast/relic",
        "automated": True,
        "save": True,
    }.items():
        task.set_editor_property(key, value)
    tools.import_asset_tasks([task])
crown = spawn(u.StaticMeshActor, "relic", 0, 0, -400)
relic = next(
    m
    for m in map(assets.load_asset, assets.list_assets("/Game/Cast/relic"))
    if isinstance(m, u.StaticMesh)
)
crown.get_component_by_class(u.StaticMeshComponent).set_static_mesh(relic)
keys = []
for t, f in enumerate(frames):
    if f["holder"] is not None:
        x, y = f.get("blocking", f["units"])[f["holder"]][:2]
        z = 188
        if f.get("socket"):
            i = f["holder"]
            a = f["blocking"][i]
            b = frames[min(len(frames) - 1, t + 1)]["blocking"][i]
            for j, (right, up, forward) in enumerate(f["socket"]):
                alpha = j / step if not sample else 0
                x, y, yaw = [v + alpha * (w - v) for v, w in zip(a, b)]
                angle = yaw * pi / 180
                x += forward * cos(angle) + right * sin(angle)
                y += forward * sin(angle) - right * cos(angle)
                keys.append(
                    (
                        t + j / step,
                        [
                            x * 100,
                            y * 100,
                            up * 100 + 2,
                            0,
                            0,
                            yaw,
                            0.784,
                            0.784,
                            0.784,
                        ],
                    )
                )
            continue
    elif f["drop"]:
        x, y = f.get("relic", f["drop"])
        z = 73
    else:
        x, y = f["units"][8][:2]
        z = 312 + sin(t * 0.4) * 3
    k = 0.003 if f["holder"] is None and not f["drop"] else 0.81
    keys.append((t, [100 * x, 100 * y, z, 0, 0, t * 5, k, k, k]))
motion(seq.add_possessable(crown), keys)

# The same world-space particles are visible from any camera in the edit.
sys.path.insert(0, str(folder))
from impacts import LUMEN, sample_keys, tracks


def emission(name, tint):
    asset = "/Game/Episode/" + name
    if assets.does_asset_exist(asset):
        return assets.load_asset(asset)
    mat = make(name, u.Material, u.MaterialFactoryNew)
    mat.set_editor_property("shading_model", u.MaterialShadingModel.MSM_UNLIT)
    expr = u.MaterialEditingLibrary.create_material_expression(
        mat, u.MaterialExpressionConstant3Vector, -280, 25
    )
    expr.set_editor_property("constant", u.LinearColor(*tint, 1))
    assert u.MaterialEditingLibrary.connect_material_property(
        expr, "", u.MaterialProperty.MP_EMISSIVE_COLOR
    )
    u.MaterialEditingLibrary.recompile_material(mat)
    assert assets.save_loaded_asset(mat, False)
    return mat


palette = {key: emission("Cinder_" + key, value) for key, value in LUMEN.items()}
sphere = assets.load_asset("/Engine/BasicShapes/Sphere.Sphere")


def fleck(tag, color, keys):
    o = spawn(u.StaticMeshActor, "trail" + str(tag), 0, 0, -800)
    comp = o.get_component_by_class(u.StaticMeshComponent)
    comp.set_static_mesh(sphere)
    comp.set_material(0, palette[color])
    comp.set_editor_property("cast_shadow", False)
    comp.set_collision_enabled(u.CollisionEnabled.NO_COLLISION)
    comp.set_editor_property("affect_distance_field_lighting", False)
    motion(seq.add_possessable(o), keys)


for j, (color, path) in enumerate(tracks(match)):
    keys = sample_keys(path, sample)
    if not any(k[1][-1] for k in keys):
        continue
    if sample:
        keys = [
            key
            for k, key in enumerate(keys)
            if any(r[1][-1] for r in keys[max(0, k - 1) : k + 2]) or k == 0
        ]
    fleck(j, color, keys)
u.log("TRAILS_READY")

track = seq.add_track(u.MovieSceneCameraCutTrack)
for index in sorted({frame["cam"][-1] for frame in frames}):
    keys = []
    for t, frame in enumerate(frames):
        x, y, z, r, p, yaw, fov, idx = frame["cam"]
        if idx != index:
            continue
        lens = fov
        keys.append((t, [x * 100, y * 100, z * 100, r, p, yaw, 1, 1, 1]))
    start, end = keys[0][0] * step, (keys[-1][0] + 1) * step
    cam = spawn(u.CameraActor, "cam" + str(index), *keys[0][1][:3])
    comp = cam.get_component_by_class(u.CameraComponent)
    comp.set_field_of_view(lens)
    comp.set_aspect_ratio(16 / 9)
    comp.set_constraint_aspect_ratio(True)
    pp = comp.get_editor_property("post_process_settings")
    for name, value in [
        (
            "depth_of_field_focal_distance",
            sum(frames[k].get("focus", 520) for k, _ in keys) / len(keys),
        ),
        ("depth_of_field_fstop", 3.05 if 7 <= index <= 15 else 2.5),
    ]:
        pp.set_editor_property("override_" + name, True)
        pp.set_editor_property(name, value)
    comp.set_editor_property("post_process_settings", pp)
    comp.set_editor_property("post_process_blend_weight", 1.0)
    binding = seq.add_possessable(cam)
    motion(binding, keys, start, end)
    cut = track.add_section()
    cut.set_range(start, end)
    cut.set_camera_binding_id(seq.get_binding_id(binding))

cfg = make("Capture", u.MoviePipelinePrimaryConfig, u.MoviePipelinePrimaryConfigFactory)
cfg.find_or_add_setting_by_class(u.MoviePipelineDeferredPassBase)
cfg.find_or_add_setting_by_class(u.MoviePipelineImageSequenceOutput_PNG)
aa = cfg.find_or_add_setting_by_class(u.MoviePipelineAntiAliasingSetting)
aa.engine_warm_up_count = 14
aa.render_warm_up_frames = True
aa.render_warm_up_count = 7
out = cfg.find_or_add_setting_by_class(u.MoviePipelineOutputSetting)
out.output_resolution = u.IntPoint(1920, 1080)
out.file_name_format = "hunt_{frame_number}"
out.zero_pad_frame_numbers = 5
out.output_directory = u.DirectoryPath("{project_dir}/Hunt")
out.override_existing_output = True
for obj in (seq, cfg):
    assert assets.save_loaded_asset(obj, only_if_is_dirty=False)
assert level.save_current_level()
u.log("PREVIEW_READY " + str(stop))
