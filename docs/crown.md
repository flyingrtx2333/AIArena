# 众生纪：无王之境 · 第一章《恶灵同行》

[本机观战](http://127.0.0.1:18776/games/crown) 使用独立预览服务。主站入口为 `/games/crown`，按站长权限开放。预览进程只绑定本机回环地址，本机其他用户也能访问，不能转发给公网。

```sh
.venv/bin/python -m games.crown
```

默认加载外置盘的 `runs/crown/premiere.json` 和 `premiere.mp4`。缺少视频时仍可看战术地图和网页 3D，缺少对局数据时进入本地推演。网页的名牌、台词、血条和事件音效按回放时间生成。开启声音后，按出刀和命中时刻播放破风、武器碰撞、法术和重击声。MP4 本身为无声的 UE5 渲染画面。VoxCPM2 未启用。

## 怎么看

- 默认悬疑模式。看六名冒险者的路线、发言和异常痕迹，点「猜恶灵」选人。切到全知、恶灵显形或终局时锁定选择。全知模式显示隐藏身份和暗中施法记录。
- 首局链接末尾加 `?t=25` 可从第 25 秒开始。点击冒险者进入网页 3D 跟随，拖动换角度，滚轮调整距离。「分屏」在 UE5 或跟随画面中加入同步小地图。点章节或战局记录定位时间，空格暂停，左右键移动五秒。
- 「本地推演」使用规则 AI，重新抽取身份和路线，不请求模型。「六模型开局」在站长确认后产生实际调用，按轮次更新网页 3D 和地图，结束后可从「最近试局」回看。新局不会自动占用 Windows 渲染节点。
- 单局时限 110 秒。霜狼或墓卫死亡解除王城封印。亡灵之王掉落断冠，持冠者可以移交，死亡后掉落。带冠穿过东门的阵营获胜。超时或全灭归王城。

## 对局与用量

`games/crown/engine.py` 每 0.25 秒推进一次。每约 15 秒以及王冠易主、首次内斗等事件触发一轮决策，最多九轮。六席并发，模型只收到自己的身份、可见人物、附近发言、痕迹和全图钟声。攻击、追逐、治疗、碰撞、技能冷却和结算由引擎执行。无效回复由推进指令接管，不补写模型台词。观战者有权读完整回放，悬疑模式仅控制界面显示。

首局使用六个不同模型，种子为 12631。主站 AI 用量审计中可按「众生纪调试 · 恶灵同行 v1 · 12631」查询。38 次请求均成功，输入 20,909、输出 2,247，共 23,156 Token。重看不增加模型用量。每局至多 54 次席位决策，实际请求以审计为准。站长试局使用 `aiarena.models.debug_usage.chat`，审计只保留计量元数据。局内公开台词、技能及事件在独立回放中保存。

以下命令只用本地规则生成一局，不需要模型或显卡。要复现首局画面，请直接用首局存档，模型输出无法由随机种子复原。

```sh
mkdir -p .worktrees/crown-test
.venv/bin/python -m games.crown.record .worktrees/crown-test/local-72.json --seed 72
.venv/bin/python tools/crown/director.py .worktrees/crown-test/local-72.json .worktrees/crown-test/local-camera.json
```

命令行录制只有显式加入 `--usage-db` 才会调用模型。运行前核对主站实际用量库，严禁在实验工作树另建库。结束后用 `aiarena.models.usage_audit.batch` 读取相应来源的总请求、失败数和 Token。站长试局存于 `runs/crown/<种子>.json`。

## 素材与渲染

外置盘的 `asset-library/packs/medieval` 保留源资产。本章采用 Grab3D 人物和霜狼、素材库的头盔和武器、Poly Haven 的石材、金属、皮革、雕像、崖壁、苔岩、树根和枯木。王庭的地砖、拱廊、天球环、红枫、烛台、披风和王甲由几何脚本构造。网页用的模型在 `asset-library/games/crown`，本次首局高精度模型在它的 `ue5/sanctuary` 子目录。原始素材、生成模型、存档和视频均不进入公共静态目录。

- `director.py` 保留判定坐标，用 `blocking` 单独记录表演位置。首局按动作轨迹校验，采用 22 组机位。其余录像自动跟随。战术地图使用原始坐标。
- `duel.py` 使用俄亥俄州立大学 ACCAD [Open Motion Project](https://accad.osu.edu/research/motion-lab/mocap-system-and-data) 的 Male 2 数据，按 [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) 署名。跑步、直拳、低位直拳、勾拳、上勾拳和转身踢经裁切、变速和骨骼重定向，按兵器重新解算手腕、肘部和落脚位置。素材在 `motion/ACCAD/BVH`。倒地动作来自 KayKit。
- `armory.py` 绑定武器、护甲和五段披风。`choreography.py` 每秒采样 48 次，导出头盔的断冠挂点和每刀的握点、刃尖轨迹。首局 60 秒共 2,880 帧，骨骼轨道另含一个结束采样点。战局判定仍以事件时间为准，刀刃和卡位没有独立的物理碰撞判定。
- `sequence.py` 使用独立的 `/Game/Episode/Sanctuary` 关卡。冷色主光、火盆、逆光、体积雾和曝光在 UE 中设定。`impacts.py` 在世界坐标中生成刀光、法术、箭、火星、落叶和余烬，按命中时刻安排飞行轨迹。
- 首局网页跟随使用同一段骨骼动画。其他对局复用动捕片段，按角色和出手次数轮换招式。网页将骨骼局部轨迹变换到实际对局坐标。一次横扫对多人的命中共用同一招、刀光和破风声。亡灵之王一击打中多人时，贴地冲击扩散至约 3.6 米。网页保留法线和金属粗糙度贴图，石板低洼处用镜像相机绘制人物、刀光与建筑的实时倒影。跟随视角使用简化模型和近处光源，光影与 UE 离线回放有差别。
- `web_cast.py` 对整座拱廊单独限制简化误差，避免小尺寸的雕像底座和金属环消失。`verify_cast.py` 检查七座底座的上下圈、水面朝向、两套骨骼采样和实战武器轨迹。

可单独导出带游戏音效的本地审片。网页回放保留无声视频，声音由播放器生成，避免重叠。

```sh
node tools/crown/score.mjs runs/crown/premiere.json .worktrees/crown-test/effects.wav
ffmpeg -i runs/crown/premiere.mp4 -i .worktrees/crown-test/effects.wav -map 0:v -map 1:a -c:v copy -c:a aac -b:a 192k -movflags +faststart .worktrees/crown-test/duel.mp4
```

### 重建首局

本次用 Python 3.12、NumPy 2.6.0、SciPy 1.18.1、meshoptimizer 0.2.30a0 和 FFmpeg。在本机工作区根目录运行以下命令。素材构建不请求模型。网页模型导出会更新游戏素材库里的同名文件。

```sh
work=.worktrees/crown-test
py="$work/env/bin/python"
mkdir -p "$work/dusk"
"$py" tools/crown/rig.py "$work/cast"
"$py" tools/crown/relic.py "$work"
"$py" tools/crown/precinct.py "$work/art"
"$py" tools/crown/choreography.py "$work/cast" "$work/dusk" runs/crown/premiere.json "$work/dusk/match.json"
"$py" tools/crown/web_cast.py "$work/cast" "$work/art" runs/crown/premiere.json
```

Windows 节点用 UE 5.6，启用了 PythonScriptPlugin、SequencerScripting、EditorScriptingUtilities 和 MovieRenderPipeline。仅使用 `.worktrees\crown-episode\Project\ElderBoomHollowMassiveMed.uproject` 隔离副本。生成器会重写本关卡、序列、渲染配置和副本中的视频。

1. 在 `crown-episode\dusk` 中放入 `tools/crown` 的渲染脚本、`art` 的四个 GLB、`dusk` 的八个角色 GLB 和同一局的 `match.json`。将 `relic.glb` 放在 `crown-episode` 下。首次导入还需要 `.worktrees\ue5-free-assets\rigs\grab3d-arctic-wolf\grab3d-arctic-wolf.glb`。
2. 在 `crown-episode` 下执行 `.\dusk\replay.ps1 -ValidateOnly`。首次导入将 `-ImportCast` 同时传给验证和渲染命令。节点有足够内存和显存时，用 `.\dusk\replay.ps1` 处理完整回放。脚本按内容缓存素材，保留前一次帧目录。资源压力过大只停止本次渲染进程。
3. 编码脚本检查帧数、编号和时间，产物为 `dusk\premiere.mp4`。确认时长、首尾帧、镜头和事件后，成对更新本机 `runs/crown/premiere.mp4` 和 `runs/crown/premiere.json`。首次录制以外的录像不能复用首局的角色长动画。新对局需要重新执行 `choreography.py`，保留首局网页模型。


## 验证

```sh
.worktrees/crown-test/env/bin/python tools/crown/verify_cast.py runs/crown/premiere.json asset-library/games/crown
.venv/bin/python -m unittest -q checks.test_crown
node checks/crown-browser.mjs
```

浏览器测试需要本机预览、首局素材和 Chrome。它只允许本地推演请求，在 `.worktrees/crown-test` 留下桌面与移动视口截图。
