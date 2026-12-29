# 智核竞技场 · iPhone

最低 iOS 17，使用 SwiftUI、Canvas、SpriteKit、AVKit、AVFoundation 和 URLSession。打开 [AIArena.xcodeproj](AIArena.xcodeproj)，选 AIArena scheme。开发时使用有权限的 Apple 团队签名。工程的 Bundle ID 为 `com.flyingrtx.AIArena`。

## 工程结构

`Arena/App` 是启动入口，`Core` 保存游戏目录和本地资料库，`Networking` 实现对局与媒体请求。`Features` 分为大厅、账号、历史与房间，`Shared` 提供公共组件、形象和播放控制。每款游戏的专用视图、演出与房间棋盘放在 `Games/<游戏名>/`。Xcode 自动同步 `Arena/` 下的源码，资源仍位于 `Resources/` 和 `Assets.xcassets/`。

## 本版范围

- 钢铁防线的公开观赛、已结算回合回放、倍速、逐步播放、击毁跳转、前后台切换与横屏。支持炮口闪光、弹道反弹、左右声像与击毁慢镜，旧局从轨迹转折推断反弹点。画面根据存档中的运动采样插值，胜负直接读取服务端数据。
- [大厅](Arena/Features/Lobby/Lobby.swift)用 SwiftUI 实现。左右滑动场景或点游戏栏切换，右上角四格图标打开全部游戏。全站和分游戏榜单、最近完赛回放、集锦取自[公开大厅](https://arena.flyingrtx.com/api/hub/summary)。首屏按每款游戏最多 12 场展示最近对局。打开回放历史后分批读取完整公开索引，失败时保留已有结果并允许重试。 首页展示最新三部集锦，点「全部」进入回放页；回放页提供「历史记录」与「精彩集锦」两个入口，集锦列表和远端封面随公开接口刷新，无需为新视频重新发版。
- 大厅游戏卡片和观赛工具栏的时钟图标打开[历史对局](Arena/Features/History/HistoryDialog.swift)。十款游戏分别从公开状态接口加载[完整对局列表](Arena/Features/History/MatchHistory.swift)。当前局置顶，可以按完赛状态筛选、按模型名和种子搜索，用 `#6` 精确查找第 6 局。展开一局可看各席战果。观赛中切换对局从头开始。大厅的历史搜索、单游戏历史和排行榜跳转沿用同一份续看进度。加载失败时提供已有记录和重试按钮。
- [通用弹窗](Arena/Shared/Components/ArenaDialog.swift)用于历史、战绩榜、游戏目录、席位、视角、角色、倍速、确认及加载错误。打开观赛弹窗时暂停，正常关闭时恢复此前的播放状态。狼人杀公开视角和军棋单军视角下，当前局的胜负和席位统计不会在弹窗中提前显示，战绩榜也排除该局。费用估算和站主管理操作未接入。使用 `node ios/Tools/render_lobby.cjs --logos-only` 可从仓库内的网页标志生成原生图标。
- [游戏目录](Arena/Core/Catalog.swift)和[观赛控制](Arena/Shared/Playback/Theater.swift)只路由到本机 Swift 视图。官网 HTTPS 链接用于分享与接收系统跳转。运行时不加载 HTML、不执行脚本，也没有浏览器兜底。站主专用的巅峰格斗和未上线的国际象棋未纳入游客目录。
- [对局接口](Arena/Networking/MatchService.swift)读取公开 JSON，按游戏、局号、开局时间和回合缓存。集锦通过 [FilmStream](Arena/Networking/FilmStream.swift) 分段读取 MP4，交给系统播放器。短期媒体地址和军棋会话只在内存里使用。收藏和续看沿用前两版的本机键。
- [狼人杀](Arena/Games/Mafia/Council.swift)按完整时间线保存进度与末节点。已看完的对局可重新观看。第 6 局含开局共 58 个节点。[回放时序](Arena/Games/Mafia/CouncilDirector.swift)把一个节点内的多个事件依次播放，例如先计票、再放逐、最后才轮到遗言。行动前使用上阶段的座次和状态，生死、验人结果与实录在相应事件生效时更新。公开视角剔除秘密行动。
- [圆桌镜头](Arena/Games/Mafia/CouncilStage.swift)与[技能动画](Arena/Games/Mafia/CouncilEffects.swift)共用坐标，先交代行动人和目标，再对关键动作推近、拉回。自动运镜覆盖首轮密议、发言、关键技能与遗言。点摄像机可固定全景，系统“减弱动态效果”会关闭推镜。点下方回转箭头重播当前节点，点人物可暂停查看历史。拖动进度条后显示动作结果，点播放从本段开头开始。播放中暂停则保留当前画面。“下一步”只播放一个完整节点，续看自动从保存的节点开始。
- [昼夜转场](Arena/Games/Mafia/CouncilSky.swift)跟随回放时间线。[声音](Arena/Games/Mafia/CouncilAudio.swift)使用本地配乐、环境声与动作音效。中文界面在入夜、天亮播放主持人口令，转场最高以 2 倍速推进。口令由项目既有 VoxCPM2 主持人声线录制，其余配乐和环境声复用仓库中的狼人杀音频。音效开关同时控制以上声音。
- 最近对局、回放、收藏和观看记录以两列展示参赛头像、标志和型号。真人房间优先显示玩家选择的头像或自定义照片。未设头像的玩家和本地模拟席位按座次分配不同角色，预留座位使用系统图标。
- [四国军棋](Arena/Games/Junqi/Flags.swift)支持观战和试玩。棋盘、四军角标、站点、行营、大本营与棋子均用 [SwiftUI 和 Core Graphics](Arena/Games/Junqi/FlagBoard.swift) 绘制。按头像在全局明棋和单军视角间切换，布阵解读可查看开局雷区、军旗与主力分布，点一军的解读即可高亮该军。AI 思考与行军记录随落子更新。
- [行军时序](Arena/Games/Junqi/FlagDirector.swift)使用服务端给出的完整路径，按距离插值并沿四条二次曲线拐弯。行军时保持上一步的余子数和战报，落点再显示结算帧。短途走子、长途铁路、入营、攻克、失利、同级对消、炸弹、地雷、排雷、亮旗、夺旗和胜负使用[原生特效](Arena/Games/Junqi/FlagEffects.swift)与分段音效。对战支持战场推镜、棋手反应和分阶段配乐。隐藏兵种按可见信息选择特效。系统“减弱动态效果”保留路线和战果，关闭飞行、爆炸粒子和翻棋。
- 观赛可暂停、变速、逐步播放和重播当前一步。第 2 局的 90 个公开局面收录在 [junqi-2.json](Arena/Resources/junqi-2.json)，可离线观看。只有局号、开局时间和步数一致的完赛记录才会使用本机样本。试玩可换阵、交换棋子、保存与载入阵型、出征、走棋。合法落点和胜负来自服务器。“复看本轮”重放内存中已结算的回合，不再发送行棋请求。
- [三国烽火](Arena/Games/Sanguo/SignalFires.swift)支持选将、选择身份、出牌、抵御和救援。试玩、公开回放和真人房间共用原生牌桌，试玩和真人房间只使用本席数据。更新服务端时需同时部署 aiarena/identity/player_identity.py 和 public/shared/member-cloud.js 以支持三国收藏及进度同步。
- [泡岛突围](Arena/Games/Bubble/Splash.swift)支持观看和本机试玩。对战、连锁爆破、护盾、涨潮和寻路在 [SplashEngine](Arena/Games/Bubble/SplashEngine.swift) 中运行，无需服务器开局。点击方向或放泡执行一步，中间按钮原地等待，下方播放键自动推进。回放按事件展示移动轨迹、泡泡破裂、破箱、拾取、护盾、淘汰和涨潮，并在关键位置推近。
- [星海博弈](Arena/Games/StarOrbit/Galaxy.swift)支持旋转、缩放、星系详情和战报。[舰队](Arena/Games/StarOrbit/FleetAction.swift)按公开事件进场、交火并显示战损和占领，私信不进入镜头或声音队列。
- [方块观赛](Arena/Games/Tetris/Blocks.swift)根据上一盘面、形状和朝向计算落点，依次播放预览、下落、锁定、消行和垃圾行攻击。多人同步操作时合并重复的落地与消行音效。
- [海湾大富翁](Arena/Games/Tycoon/Bay.swift)支持掷骰、跟随走格、结算特写、明暗切换和地图缩放。[路线](Arena/Games/Tycoon/BayJourney.swift)优先使用实际路径，旧版单环地图仅在起点、步数和终点一致时补出中间格。
- [天道争锋](Arena/Games/Tiandao/Ascension.swift)演示可点「天门之战」直达第 10 轮。满足相同阵容、地点、背叛、合击和打断条件时，开启自动运镜会播放[官网过场](Arena/Games/Tiandao/SummitFilm.swift)和原声，最高 2 倍速。其余场景按实际事件在地图上表现。网络不可用时，演示回退到公开接口 `/api/games/tiandao/demo?seed=1` 的[本地快照](Arena/Resources/summit-1.json)。
- [三国出牌](Arena/Games/Sanguo/GeneralDuel.swift)展示攻守双方、牌面和命中反应。[剧本杀](Arena/Games/Mystery/MysteryReplay.swift)展示发言、搜证翻牌、指认、投票和结案，点角色可筛选相关记录。两款游戏的本地演示由[样本工具](Tools/pack_table_demos.py)使用电脑策略生成，只保留观众可见字段，和线上比赛分开。
- [回放时序](Arena/Shared/Playback/RoundPlayback.swift)按回合推进动作和声音，支持单步、暂停、变速、静音和切换自动运镜。系统“减弱动态效果”关闭推镜。海湾和天道以预渲染布景叠加原生动画，保留平移缩放或俯瞰切换。网页的自由三维镜头、完整角色骨骼动画和本机语音服务未移植。界面支持中英文，模型发言和部分动态战报保留原文。
- [线上接口](https://arena.flyingrtx.com/api/games/tank/status)仅进行访客读取。钢铁防线内含第 13、14、19 局，可在无网冷启动时观看。除四场比赛样本和内置演示外，其他比赛需要网络。公开观赛不会触发开局或模型计费，登录后会同步回放进度。
- 官网的 [关联文件](https://arena.flyingrtx.com/.well-known/apple-app-site-association) 需与仓库的 [apple-app-site-association](apple-app-site-association) 同步。仓库包含十款游戏的中英文路径，带房间或邀请参数的链接留在网页。1.0 (12) 发布时，线上关联文件尚未包含剧本杀路径。用 [第 19 局第 55 回合](https://arena.flyingrtx.com/games/tank?match=19&replay&turn=55) 验证开场定位。
- 在开发机仓库根目录运行 `node ios/Tools/render_lobby.cjs` 可重绘大厅美术，`node ios/Tools/render_scenery.cjs` 可从项目自有模型导出天道、海湾的布景、角色和坐标。这些离线工具只读取本地公开资源，使用 Playwright 和 Chrome，不随 App 分发。随包的 `showcase.json` 仅含已公开的近期对局与集锦元数据，用于首屏加载。集锦封面来自 `public/highlights`。

## 玩家账号与真人房间

- 在「我的」用 Apple 账户登录或注册。已有网页玩家账号先用邮箱登录，再验证密码并绑定 Apple。登录凭证保存于本机钥匙串，公开观赛请求不携带玩家凭证。
- 站主在「邮箱或站主账号」输入网页站主用户名和密码。登录后可修改游戏昵称和头像、创建或加入房间。站主的收藏和观看进度单独保存在本机，与游客记录分开。
- 在 [网页大厅](https://arena.flyingrtx.com) 用同一邮箱的验证码登录。网页新账号可在网页个人中心设置密码，再用邮箱和密码登录 App。
- 普通玩家登录后同步昵称、头像、收藏、观看记录和回放进度。游客记录保留在本机，退出登录后恢复。云端保留最多 500 条对局记录，收藏优先。清空观看记录会作用于所有设备。
- 从首页或「我的」打开真人房间，可建房、开放座位、用六位房间号选座和返回已加入的房间。军棋可布阵、选子并按高亮的合法落点行军。狼人杀显示本人身份、发言席和药剂。三国显示本人的手牌和武将，其他席位遵循服务端可见范围。
- 四国军棋将本人一侧转到底边。棋桌消息独立滚动，输入栏固定在键盘上方。输入 `@` 可按头像选人，点消息可引用回复。聊天始终全桌可见。点暗子可私人标注至多三个军衔，聊天引用暗子只发送棋子标识。已选中己方棋子时，点合法目标优先走棋。试玩也可标注和清除。
- 狼人杀夜间等待时可预写发言，草稿只保留在当前房间视图中。白天轮到本人公开发言时可手动插入。进入下一夜或离开房间后清空。
- 服务端在运行服务的 Python 环境执行 `python -m pip install -r requirements-identity.txt`。会员数据库启动时自动加表。Apple 授权须由服务端使用 Apple 公钥验证签名、发行方、客户端、有效期和一次性随机数。
- 可选的网页直接授权需将 Services ID 关联到 `com.flyingrtx.AIArena`，配置返回地址 `https://arena.flyingrtx.com/api/member/apple-return`。将 team、kid、key（专用私钥路径）及 service（Services ID）写入部署机独立的 `~/.config/star-orbit/apple.json`，配置文件及密钥权限均为 0600。未配置时隐藏网页 Apple 按钮，App 注销会删除站内账号和云端记录，需在 [Apple 账户](https://account.apple.com/) 手动停止授权。已配密钥时，服务端在注销前用本次授权码换取令牌并向 Apple 撤销。

[使用帮助](Store/support.html)、[隐私政策](Store/privacy.html)和[简体中文商店资料](Store/zh-Hans.json)存放于 Store 目录。静态页面由官网提供，不打入 App。

## 验证

[房间界面测试](ArenaUITests/RoomTests.swift)在 Debug 模拟器使用[离线房间](Arena/App/RoomPreview.swift)，覆盖 40 条消息下的横竖屏输入、选人和表情、私有标注与公开引用、走棋和夜间预写。联网试玩用 `ArenaUITests/ArcadeTests/testDeploy` 检查军棋行军、标注、清除和复看。多人同步仍需独立联机验证。

[历史测试](ArenaTests/HistoryTests.swift)覆盖按局号搜索、当前局置顶、联盟胜负、多席使用同一模型、离线记录和从头播放。[弹窗界面测试](ArenaUITests/ArcadeTests.swift)检查第 6 局跳转至第 5 局、公开视角、键盘输入、军棋横竖屏、泡岛角色和坦克播放速度。

从仓库根目录运行。替换为本机可用模拟器，首次启动时等待模拟器就绪。

```sh
xcodebuild test -project ios/AIArena.xcodeproj -scheme AIArena \
  -destination 'platform=iOS Simulator,name=iPhone 17' \
  -derivedDataPath "$PWD/build/ios-tests" -parallel-testing-enabled NO
```

[单元测试](ArenaTests/ArenaTests.swift) 遍历 91 个样本帧并核对终局和击毁回合，还覆盖链接解析、乱序跳转、收藏和进度。[界面测试](ArenaUITests/ReplayTests.swift) 通过指定应用打开链接，核对决胜回合、续看、四人局横屏和全屏绘制。系统从其他应用分发通用链接的行为还需独立真机验证。

[目录测试](ArenaTests/CatalogTests.swift)检查资源、路径、战绩和相同局号的进度隔离。[联网测试](ArenaUITests/ArcadeTests.swift)使用当前公开赛事，覆盖搜索、所有非坦克入口的原生视图检查、回放步进、隐藏身份、军棋布阵走子、泡岛操作、海湾选路和集锦章节跳转。[原生规则测试](ArenaTests/NativeTests.swift) 用种子 274201 与官网电脑策略对照 80 回合，并检查棋盘约束和秘密事件过滤。仅跑离线测试可在上面的命令后加 `-skip-testing:ArenaUITests/ArcadeTests`。

[样本导出工具](Tools/pack_replays.py) 以只读方式读取指定的钢铁防线数据库，重写三场精选数据。运行前确认局号对应已发布且可以分发的比赛。只提取画面和公开发言所需字段，不打包调用记录、原始数据库或账号文件。角色图、音效和图标来自本项目。

[狼人杀测试](ArenaTests/CouncilTests.swift)覆盖旧局狼刀的结算、落点与实录同步、公开视角、双死与猎人开枪、警长加权票和镜头边界。音频测试在播放器运行时检测两个口令的电平，并检查暂停与停止。联网回归使用第 5 局检查双药、横屏，第 6 局检查昼夜口令、袭击、查验、发言、全景、重播、拖动定位及放逐与遗言顺序，第 22 局检查八人阵容、密议特写、单步播放和静音。

[军棋测试](ArenaTests/FlagTests.swift)覆盖弯道和长途铁路、棋子落地前后、暗棋视角与音效、炸弹夺旗、地雷攻防以及布阵解读。联网界面测试用第 2 局回看第 3 步弯道攻克、第 8 步爆炸亮旗、第 10 步长途工兵、第 88 步排雷和第 89 步终局，并通过南军试玩验证本轮复看。

[回放测试](ArenaTests/RoundPlaybackTests.swift)核对落点、合并音效、路线、公开信息、过场阵容、反弹点及音频解码和停止。[九款游戏的界面测试](ArenaUITests/RoundTests.swift)覆盖实战回放与演示。运行 `node ios/Tools/pack_replay_audio.mjs` 可从网页方案生成方块朝向表及方块、泡岛和海湾音效。军棋三段音乐和天道过场沿用项目媒体。

## TestFlight 1.0 (18)

2026-12-29 从提交 `685c302` 构建。四国军棋真人房间的聊天栏固定在底部，支持 @ 选人、引用暗子和私人标注，更新行军与交战特效。狼人杀支持夜间预写发言，三国、海湾和泡岛更新试玩动效。67 项单元测试与 4 项模拟器房间界面测试通过，真机体验待验证。

Apple 交付编号 `30560fa7-1e10-49e0-8940-4934bbef86ed`，`BUILD-STATUS: VALID`，`ARTIFACT_MATCH`。内部组 `flyingrtx` 状态为 `IN_BETA_TESTING`。中英文说明已核对，记录见 `build/TestFlight-1.0-18/testflight.json`。

## TestFlight 1.0 (17)

2026-12-29 修复四国军棋顶栏换行挤压，补齐 AI 思考中跳动动画/计时与布阵进度，新增棋桌聊天/行军记录双标签及实时发消息/19 表情栏，完善行军记录详情；狼人杀房间全面接入原生议会圆桌引擎（金边圆桌、昼夜天空转场、法阵技能特效、人物特写、投票连线、实录/席位/票型三栏与配乐音效）。交付编号 `9baa98f1-6835-44e3-9267-0dae34628f89`。Apple 已确认 `VALID`，内部组 `flyingrtx` 状态为 `IN_BETA_TESTING`，中英文说明已核对，记录见 `build/TestFlight-1.0-17/testflight.json`。

## TestFlight 1.0 (16)

2026-12-29 重构真人房间为独立全屏大厅（对齐网页端房间列表、游戏卡片与房号加入），狼人杀房间升级为议会圆桌界面并补齐 AI 模型选择、换座、举手发言、退水与自爆，四国军棋真人房间与单人练习统一为单顶栏星空布局（四角指挥官、快捷布阵定位、AI 选模与投降）。交付编号 `70b9b00f-c094-4ca1-b776-6203546542be`。Apple 已确认 `VALID`，内部组 `flyingrtx` 状态为 `IN_BETA_TESTING`，中英文说明已核对，记录见 `build/TestFlight-1.0-16/testflight.json`。

## TestFlight 1.0 (15)

2026-12-28 从提交 `1a2fbf2` 发布新版「我的」和站主用户名登录。交付编号 `deb25e92-3414-4910-b0c5-ed8530dcd891`。Apple 已确认 `BUILD-STATUS: VALID`，内部组 `flyingrtx` 状态为 `IN_BETA_TESTING`。安装包及中英文说明已核对，记录见 `build/TestFlight-1.0-15/`。

## TestFlight 1.0 (14)

2026-12-28 从提交 `ec75a75` 构建，统一狼人杀名称，增加回放筛选、时间和赛果显示。54 项单元测试与 2 项界面测试通过。公网已验证赛果与暂停局隐藏。

Apple 交付编号 `d0a75861-9aed-4782-b999-1cadd205ffd0`，`BUILD-STATUS: VALID`，内部组 `flyingrtx` 已进入 `IN_BETA_TESTING`。安装包及中英文说明已核对，记录见 `build/TestFlight-1.0-14/verified.json`。

## TestFlight 1.0 (13)

2026-12-28 从提交 `9a1b961` 归档，已分发至 [TestFlight 内部组 flyingrtx](https://appstoreconnect.apple.com/apps/6852446983/testflight/ios)。Delivery UUID 为 `c7757f12-8cc5-40f4-8f71-fa26212d2899`。Apple 回读 `BUILD-STATUS: VALID`、`APP_STORE_ELIGIBLE` 和 `IN_BETA_TESTING`，已确认组关联和中英文测试说明。

- 俄罗斯方块第 26 局可看下落、消行、攻击、决策和结算。坦克大战第 19 局可看弹道、反弹、击毁和选手反应。两款回放用 `node ios/Tools/pack_duel_cast.cjs` 生成的 21 套角色表情。
- 狼人杀第 6 局可看双人对质、昼夜转场、查验、放逐及遗言。点选席位翻看决策，在终局复盘中跳转关键回合。背景音乐、环境声和动作音效可分别调节。用 `node ios/Tools/pack_council.cjs` 同步音频。胜率与复盘在 Swift 中计算，第 5、6、22 局的 187 个局面及 6 条复盘事件与官网计算结果一致。
- iPhone 17 模拟器通过 53 项单元测试和 4 项联网界面测试。已核对 259 项发布输入、13 项测试输入、199 个包内资源和导出签名。Apple 接收的 IPA 共 50,836,184 字节，大小及 MD5 与本地一致。交付目录为 `build/TestFlight-1.0-13/`，详见 `verified.json`、`receipt.json`、`native-audit.json`、`replay-parity.json`、`test-coverage.json` 和 `screenshots/`。
- App Store 1.0 草稿仍关联构建 9，未提交审核。真机安装和外放尚待验收。

## TestFlight 1.0 (12)

2026-12-28 已分发至 [TestFlight 内部组 flyingrtx](https://appstoreconnect.apple.com/apps/6852446983/testflight/ios)。功能提交 `7e5438b`，修复小屏遮挡后从 `58d8a87` 归档。Delivery UUID 为 `933eadc1-fbab-4509-aeec-470b9a375e7c`。Apple 确认 `BUILD-STATUS: VALID`、`APP_STORE_ELIGIBLE` 和 `IN_BETA_TESTING`。已核对内测组关联和中英文测试说明。

- 狼人杀以外九款公开游戏补充回放动作、镜头和声音。新增剧本杀观赛入口、三国与剧本杀演示、天道「天门之战」过场。测试时从游戏大厅打开对应演示，或在历史对局中选择军棋第 2 局第 8 步、星海第 6 局第 5 轮、泡岛第 3 局第 5 轮和方块第 26 局最后一轮。
- 交付目录为 `build/TestFlight-1.0-12/`。已核对 223 项发布输入、11 项测试输入和 IPA 内 170 个资源。25 个新增音频文件和过场原声均通过解码与电平检查。Apple 接收的 IPA 与本地包 MD5 和大小一致，共 41,235,640 字节。记录见 `receipt.json`、`verified.json`、`native-audit.json` 和 `audio-levels.json`。
- 最终提交在 iPhone 17 模拟器上通过 47 项单元测试、九款游戏的回放测试、坦克续看和狼人杀昼夜回归，共 58 项。iPhone SE（第三代）模拟器分批通过 47 项单元测试和 9 项回放测试。此前并行测试时星海单步和剧本杀入口各超时一次，均已通过复测。详见 `test-coverage.json` 和 `Replay-1.0-12.html`。
- App Store 1.0 草稿仍关联构建 9，未提交审核。未更改官网部署，未验证真机安装和外放。

## TestFlight 1.0 (11)

2026-12-28 已分发至 [TestFlight 内部组 flyingrtx](https://appstoreconnect.apple.com/apps/6852446983/testflight/ios)。归档来自提交 `d2391df`，Delivery UUID 为 `d27ff1dd-6878-4b1e-93fd-ee71d0acf1a1`。Apple 确认 `BUILD-STATUS: VALID`、`APP_STORE_ELIGIBLE` 和 `IN_BETA_TESTING`。已回读中英文测试说明与内测组关联。

- 最近对局和回放列表补齐逐席头像、模型标志与名称，真人房间显示玩家头像。狼人杀新增昼夜动画和中文主持人口令，补齐配乐、动作音效、密议与发言特写。下一步播放整个节点，公开视角过滤秘密行动。
- 交付目录为 `build/TestFlight-1.0-11/`。已核对 177 项发布输入、9 项测试输入和 11 个狼人杀音频文件。Apple 接收的 IPA 与本地签名包 MD5 和大小一致，共 30,629,043 字节。核验结果见 `receipt.json` 和 `verified.json`。
- iPhone 17 模拟器通过 38 项单元测试和 8 项专项界面测试。单步与静音用例首次在首页搜索按钮处点击失败，同一编译包单独复测通过。iPhone SE（第三代）模拟器使用独立包名和临时账号通过 2 项阵容及房间测试。结果、截图和口令试听见 `test-coverage.json` 和 `Council-1.0-11.html`。
- App Store 1.0 草稿仍关联构建 9，未提交审核。真机安装与外放效果未验证。

## TestFlight 1.0 (10)

2026-12-27 已分发至 [TestFlight 内部组 flyingrtx](https://appstoreconnect.apple.com/apps/6852446983/testflight/ios)。归档来自提交 `1cb4feb`，Delivery UUID 为 `93104f95-ed49-41c7-bf73-3e34f8be5daa`。Apple 已确认 `BUILD-STATUS: VALID`、`APP_STORE_ELIGIBLE` 和 `IN_BETA_TESTING`，中英文测试说明均已核对。

- 小米 MiMo 现可设为个人头像，也可在泡岛突围试玩中选用。第 22 局狼人杀回放和席位详情展示 MiMo 角色，历史对局与战绩榜使用小米标志。修正了泡岛棋盘上沿遮住角色的问题。
- 交付目录为 `build/TestFlight-1.0-10/`。已核对 163 项发布输入和 9 项测试输入。Apple 接收的 IPA 与本地签名包的 MD5 和大小一致，共 28,521,038 字节。核验结果见 `receipt.json` 和 `verified.json`。
- iPhone 17 模拟器通过 34 项单元测试、4 项界面测试，另用独立包名通过 3 项专项测试。临时账号更换头像后重启，选中状态和资料页头像均保留。服务端通过 74 项测试。结果和截图见 `test-coverage.json` 和 `MiMo-1.0-10.html`。
- App Store 1.0 草稿仍关联构建 9，未提交审核。真机安装未验证。

## TestFlight 1.0 (9)

2026-12-27 已向 [TestFlight](https://appstoreconnect.apple.com/apps/6852446983/testflight/ios) 的内部组 `flyingrtx` 分发。归档来自提交 `bca2b9c`，Delivery UUID 为 `354c0f3a-e1ff-487f-b378-6519f21ca0e2`。Apple 确认 `BUILD-STATUS: VALID`、`APP_STORE_ELIGIBLE`、`IN_BETA_TESTING`，中英文测试说明已核对。

- 交付目录为 `build/TestFlight-1.0-9/`。归档前后 161 项发布输入和 9 项测试输入相符。Apple 收到的 IPA 为 28,162,979 字节，与本地签名包的 MD5 和大小一致。核验记录见 `receipt.json`、`verified.json` 和 `testflight.json`。
- 商店 1.0 草稿已选择构建 9，简体中文描述、关键词、支持网址、隐私网址和 5 张截图已核对。状态仍为 `PREPARE_FOR_SUBMISSION`，未提交审核。
- 33 项单元测试、29 项界面测试在开发和复测中分批通过，按用例去重。早期大屏测试的切局和换将失败已在修复后通过小屏测试。磁盘空间紧张时停止了大屏追加复测。归档提交的独立副本通过 74 项服务端测试。分批结果见 `test-coverage.json`，截图见 `AIArena-iOS-1.0-9.html`。
- 房间专项使用独立包名和临时账号。网页 Apple 直登及注销时自动撤销授权暂缓。TestFlight 真机安装、Apple 账号操作、网页唤起与真实直播跟播仍待验收。

## TestFlight 1.0 (8)

2026-12-27 已向 [TestFlight](https://appstoreconnect.apple.com/apps/6852446983/testflight/ios) 内部组 `flyingrtx` 分发在线集锦与回放双入口更新，构建来源 `319f69e`，交付编号 `9d424af2-5807-408a-ab89-de68b9cff376`。

- Apple 回读 `VALID`、`INTERNAL_ONLY`、`IN_BETA_TESTING`，组关联与中英文内测说明均已核对。实际 IPA 26,779,804 字节；分发签名保留 Apple 登录权限和关联域名。
- iPhone 17 模拟器通过 4 项目录单元测试、3 项界面测试，包括最新狼人杀第二期从线上加载封面与原生播放器、回放两入口、历史搜索及旧片播放。验收截图见 `build/TestFlight-1.0-8/screenshots/`；未在实体手机安装，未提交 App Store 审核。
- 发布输入 153 项校验值与归档前一致；交付资料见 `build/TestFlight-1.0-8/` 的 `source-commit.json`、`source-sha256.json`、`catalog-verified.xcresult`、`upload.log`、`testflight.json`。

## TestFlight 1.0 (7)

2026-12-27 已向 [TestFlight](https://appstoreconnect.apple.com/apps/6852446983/testflight/ios) 内部组 `flyingrtx` 分发账号互通、云端回放与真人房间入口。构建来源为 `b9e73e9`，交付编号 `6fd28fed-43c6-4d44-8500-1b5a2787796d`。

- `build/TestFlight-1.0-7/` 保存交付记录。154 个发布输入与提交一致。分发签名及描述文件均含 Apple 登录权限。Apple 收到的 IPA 为 26,718,329 字节，大小和 MD5 与本地一致。状态为 `VALID`、`INTERNAL_ONLY`、`IN_BETA_TESTING`，已回读测试组和中英文说明。
- 模拟器通过 28 项单元测试和 2 项界面测试。使用独立标识及本地数据库的测试包额外验证了邮箱登录、冷启动恢复、建房、预留座位和退出。浏览器验证了登录码、收藏、清空记录和网页房间互通。官网已验证访客权限、原生授权参数和狼人杀节点定位。
- Apple 身份验签测试使用本地测试密钥。真机系统授权、新用户注册与老账号绑定待实测。网页直接 Apple 授权和自动撤销仍待配置 Services ID 和专用密钥。

## TestFlight 1.0 (6)

2026-12-27 已向 [TestFlight](https://appstoreconnect.apple.com/apps/6852446983/testflight/ios) 的 `flyingrtx` 内部组分发原生通用弹窗更新。交付编号 `c4f1d79f-2cc9-468c-8c6c-93ec8fafa144`。Apple 回读 `BUILD-STATUS: VALID`、`INTERNAL_ONLY` 和 `IN_BETA_TESTING`，中英文内测说明与组关联均已核对。

- 交付目录为 `build/TestFlight-1.0-6/`。Apple 收到 26,321,082 字节，大小和 MD5 与本地签名 IPA 一致。归档前后 151 个发布文件均与提交 `fffc558` 一致。详见 `source-commit.json`、`receipt.json`、`testflight.json` 和 `native-audit.json`。
- iOS 26.5 的 iPhone SE 第三代模拟器通过狼人杀历史、军棋横竖屏和大厅跨游戏切换 3 项界面测试。结果见 `compact-tests.json`，截图见 `screenshots/SE/`。未在真机验收，未提交 App Store 审核。
- iPhone 17 模拟器首次组合测试中，切换到钢铁防线后立即点击历史按钮未打开弹窗。仅将测试改为等待大厅显示所选游戏并确认按钮可点击，独立复测已通过。该改动不随安装包分发。原始结果和复测结果见 `phone-tests.json` 和 `phone-lobby-retest.json`。
- iPhone 17 再次组合测试时，6 项界面测试全部通过，模拟器加载单元测试包失败，因此 `phone-final.json` 的整体状态为失败。单独重新构建并运行后，25 项单元测试全部通过，见 `phone-unit.json`。

## TestFlight 1.0 (5)

2026-12-27 已向 [TestFlight](https://appstoreconnect.apple.com/apps/6852446983/testflight/ios) 内部组 `flyingrtx` 分发四国军棋回放与试玩更新。交付编号 `4c3cd255-59a9-4d30-8270-10514c1cc625`，Apple 回读 `BUILD-STATUS: VALID`、`INTERNAL_ONLY` 和 `IN_BETA_TESTING`。测试组和中英文说明已核对。

- 交付目录为 `build/TestFlight-1.0-5/`。Apple 收到 26,051,459 字节，大小和 MD5 与本地签名 IPA 一致。归档前后 134 个工程文件、源文件与资源的校验值一致。详见 `receipt.json`、`source-sha256.json`、`testflight.json` 和 `native-audit.json`。
- iOS 26.5 的 iPhone 17 模拟器最终通过 21 项单元测试和 6 项界面测试，iPhone SE 第三代模拟器另通过 4 项军棋界面测试。第 2 局 89 步按 5 个视角和 4 档速度完成 1,780 次时序校验。详见 `phone-tests.json`、`compact-tests.json` 和 `series-check.json`。
- 早一轮回归期间官网曾短暂返回 404。该轮未通过的试玩复看、狼人杀和集锦测试均已在最终版本复测通过。两段模拟器静音录屏为 `Four-Flags-Replay.mp4` 和 `Four-Flags-Victory.mp4`，网页与原生对照图在 `screenshots/`。未在实体设备验收，未提交 App Store 审核。

## TestFlight 1.0 (4)

2026-12-27 已向 [TestFlight](https://appstoreconnect.apple.com/apps/6852446983/testflight/ios) 内部组 `flyingrtx` 分发狼人杀回放更新。交付编号 `d9a3ab00-2fdc-4c9c-93c7-2d1f43414593`，Apple 回读 `BUILD-STATUS: VALID`、`IN_BETA_TESTING` 和 `INTERNAL_ONLY`。测试组和中英文说明已核对。

- 交付目录为 `build/TestFlight-1.0-4/`。Apple 收到 25,513,948 字节，大小及校验值与本地签名包一致。归档前后 118 个文件的校验值一致。详见 `receipt.json`、`testflight.json`、`source-sha256.json` 和 `native-audit.json`。
- iOS 26.5 的 iPhone 17 模拟器通过 15 项单元测试与 16 项界面测试，iPhone SE 第三代模拟器另通过 4 项狼人杀专项测试。详见 `phone-tests.json`、`compact-tests.json` 和 `screenshots/`。第 6 局静音录屏见 `Council-Replay.mp4`、`Council-Voting.mp4`。
- 猎人开枪和警长加权票由单元测试覆盖。未在实体设备或真实 12 人局验收，未提交 App Store 审核。

## TestFlight 1.0 (3)

2026-12-27 已向 [TestFlight](https://appstoreconnect.apple.com/apps/6852446983/testflight/ios) 内部组 `flyingrtx` 分发原生版。交付编号 `eb77e834-c0cc-4754-9d33-e79be8534d30`，Apple 状态 `VALID`、`IN_BETA_TESTING`，范围 `INTERNAL_ONLY`。已回读测试组和中英文说明。Apple 记录的 24,879,411 字节和校验值与本地签名 IPA 一致。

- 发布目录为 `build/TestFlight-1.0-3/`。其中 `source-sha256.json` 校验 113 个工程、源文件和资源，`native-audit.json` 记录二进制依赖与网页资源检查。签名包没有 HTML、CSS、JavaScript、WebAssembly 文件，主程序未链接 WebKit、SafariServices 或 JavaScriptCore。
- iOS 26.5 模拟器上，iPhone 17 通过 10 项单元测试与 13 项界面测试，iPhone SE 第三代另通过 7 项专项检查。详见 `phone-tests.json`、`compact-tests.json`、`screenshots/` 和 `screenshots/SE/`。官网旧版内嵌页面与新版原生界面对照在本地 `output/pdf/AIArena-iOS-1.0-3.pdf`。
- 本次未在实体设备安装，未验收真实直播、系统通用链接跨应用分发或真机能耗。当前状态为内部测试，未提交 App Store 审核。

## TestFlight 1.0 (2)

2026-12-26 已向 [TestFlight 内部组](https://appstoreconnect.apple.com/apps/6852446983/testflight/ios) `flyingrtx` 分发八款游戏的版本。交付编号 `59786287-8ca5-40fd-9a98-e254aec78fed`，`BUILD-STATUS: VALID`，`IN_BETA_TESTING`。已回读中英文说明及测试组关联。Apple 收到 6,906,879 字节，大小和 MD5 与本地 IPA 一致。

发布目录为 `build/TestFlight-1.0-2/`。其中 `screenshots/` 为界面测试截图，`receipt.json`、`testflight.json` 和 `source-sha256.json` 记录交付、分发和源码信息。iPhone 17 模拟器通过 7 项单元测试、13 项界面测试。iPhone SE 第三代模拟器通过 4 项专项复测，覆盖大厅、搜索、军棋回放、确认出征和泡岛放泡。本构建尚未通过 TestFlight 在实体手机上验收。

## TestFlight 1.0 (1)

2026-12-26 发布到 [App Store Connect](https://appstoreconnect.apple.com/apps/6852446983/testflight/ios)。分发范围为内部测试，组名 `flyingrtx`，中英文测试说明已回读。Apple 处理状态为 `VALID`，内部状态为 `IN_BETA_TESTING`。交付编号为 `32d4a20d-6552-4aad-928d-46314a93f9cc`。

本地发布目录为 `build/TestFlight-1.0-1/`，含归档、IPA、源文件摘要、截图、`receipt.json` 和 `testflight.json`。Apple 记录的 IPA 为 5,392,887 字节，与本地包大小和 MD5 一致。此构建使用内部测试专用导出设置。

iPhone 17、iPhone SE（第 3 代）模拟器最终各通过 4 项单元测试和 2 项界面测试。小屏有一次全屏按钮测试超时，单项和整套复测均通过。iPhone 16 Pro Max 已安装并启动开发包，已确认进程运行。通过 TestFlight 安装、跨应用链接跳转与进行中比赛仍待真机验收。结果见发布目录的 `phone-tests.json`、`compact-tests.json` 和 `device-launch.json`。
