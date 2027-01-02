# AI游戏厅 · iPhone

最低 iOS 17，使用 SwiftUI、Canvas、SpriteKit、AVKit、AVFoundation 和 URLSession。打开 [AIArena.xcodeproj](AIArena.xcodeproj)，选 AIArena scheme。开发时使用有权限的 Apple 团队签名。工程的 Bundle ID 为 `com.flyingrtx.AIArena`。

## 工程结构

`Arena/App` 是启动入口，`Core` 保存游戏目录和本地资料库，`Networking` 实现对局与媒体请求。`Features` 分为大厅、账号、历史与房间，`Shared` 提供公共组件、形象和播放控制。每款游戏的专用视图、演出与房间棋盘放在 `Games/<游戏名>/`。Xcode 自动同步 `Arena/` 下的源码，资源仍位于 `Resources/` 和 `Assets.xcassets/`。

## 本版范围

### 大厅公告

网页站长中心 → 内容管理 → 公告管理。编辑简体中文标题和正文，按需补充繁体中文及英文，缺少的语言使用简体中文。可选公测插画、手柄、星芒或无配图。草稿不向玩家展示。上线、下线使用浏览器本地时间，留空代表立即生效或长期有效。新用户指注册未满 7 天的账号。版本号和构建号同时填写时须同时匹配。

首次初始化会员库时预置「公测期间，免费畅玩」居中卡片，面向全部用户，仅一次。启动后只在空闲大厅展示优先级最高的一条，最多等 3 秒，不阻塞操作。横幅可点开，默认 7 秒后收起。邀请链接、开始操作或进入后台会取消本次提醒。每天一次按北京时间零点重置。玩家可在「我的 → 公告中心」重看仍有效的公告。领取积分按钮打开账号页，前往游戏只切换大厅选中的游戏，不会自动开局。

公告按编号去重。编辑、撤回后再发布同一条公告不会重置已读，需要重新提醒时新建公告。游客按本机计算，账号跨设备同步。统计按每条公告去重，点击指主按钮，关闭或横幅自动收起计为已读。断网时事件可能未上报。读写接口见 [notices.py](../aiarena/lobby/notices.py)。服务端和网页更新后，已支持公告的客户端无需为修改文案重新发版。

### 观赛和对局

- 钢铁防线的公开观赛、已结算回合回放、倍速、逐步播放、击毁跳转、前后台切换与横屏。支持炮口闪光、弹道反弹、左右声像与击毁慢镜，旧局从轨迹转折推断反弹点。画面根据存档中的运动采样插值，胜负直接读取服务端数据。
- [人物动画](Arena/Shared/Actors/StagePortrait.swift)和[钢铁防线](Arena/Games/Tank/TankDisplay.swift)复用 21 套分层人物资源，由 Metal 按显示区域的像素尺寸绘制。缺少分层资源时使用帧图或头像。[回放时钟](Arena/Shared/Playback/GameFrameClock.swift)根据屏幕、低电量模式、温度和「减弱动态效果」调节刷新率，最高 120 Hz。
- [大厅](Arena/Features/Lobby/Lobby.swift)用 SwiftUI 实现。左右滑动场景或点游戏栏切换，右上角四格图标打开全部游戏。全站和分游戏榜单、最近完赛回放、集锦取自[公开大厅](https://arena.flyingrtx.com/api/hub/summary)。首屏按每款游戏最多 12 场展示最近对局。首页展示最新三部集锦，点「全部」进入回放页；回放页提供「历史记录」与「精彩集锦」两个入口，集锦列表从公开接口刷新，封面用本地场景和原创角色组合，新视频无需重新发版。
- 大厅游戏卡片和观赛工具栏的时钟图标打开[历史对局](Arena/Features/History/HistoryDialog.swift)。[完整对局列表](Arena/Features/History/MatchHistory.swift)通过 `/api/hub/history?details=1` 一次读取公开索引和战果。旧版服务缺少游戏明细时，每批最多并行补取三款游戏的公开状态。当前局置顶，可以按完赛状态筛选、按模型名和种子搜索，用 `#6` 精确查找第 6 局。展开一局可看各席战果。观赛中切换对局从头开始。大厅的历史搜索、单游戏历史和排行榜跳转沿用同一份续看进度。加载失败时提供已有记录和重试按钮。
- [通用弹窗](Arena/Shared/Components/ArenaDialog.swift)用于历史、战绩榜、游戏目录、席位、视角、角色、倍速、确认及加载错误。打开观赛弹窗时暂停，正常关闭时恢复此前的播放状态。狼人杀公开视角和军棋单军视角下，当前局的胜负和席位统计不会在弹窗中提前显示，战绩榜也排除该局。观赛弹窗不提供费用估算和站主管理操作。使用 `node ios/Tools/render_lobby.cjs --logos-only` 可从仓库内的网页标志生成原生图标。
- [游戏目录](Arena/Core/Catalog.swift)和[观赛控制](Arena/Shared/Playback/Theater.swift)只路由到本机 Swift 视图。官网 HTTPS 链接用于分享与接收系统跳转。坦克锦标赛列表使用原生视图，点选赛事后由系统 Safari 视图打开官网赛事详情。游戏渲染不加载网页或远程脚本。JavaScriptCore 执行随包分发的人物动作代码。站主专用的巅峰格斗和未上线的国际象棋未纳入游客目录。
- [对局接口](Arena/Networking/MatchService.swift)读取公开 JSON，按游戏、局号、开局时间和回合缓存。集锦通过 [FilmStream](Arena/Networking/FilmStream.swift) 分段读取 MP4，交给系统播放器。短期媒体地址和军棋会话只在内存里使用。收藏和续看沿用前两版的本机键。
- [狼人杀](Arena/Games/Mafia/Council.swift)按完整时间线保存进度与末节点。已看完的对局可重新观看。第 6 局含开局共 58 个节点。[回放时序](Arena/Games/Mafia/CouncilDirector.swift)把一个节点内的多个事件依次播放，例如先计票、再放逐、最后才轮到遗言。行动前使用上阶段的座次和状态，生死、验人结果与实录在相应事件生效时更新。公开视角剔除秘密行动。
- [圆桌镜头](Arena/Games/Mafia/CouncilStage.swift)与[技能动画](Arena/Games/Mafia/CouncilEffects.swift)共用坐标，先交代行动人和目标，再对关键动作推近、拉回。自动运镜覆盖首轮密议、发言、关键技能与遗言。点摄像机可固定全景，系统“减弱动态效果”会关闭推镜。点下方回转箭头重播当前节点，点人物可暂停查看历史。拖动进度条后显示动作结果，点播放从本段开头开始。播放中暂停则保留当前画面。“下一步”只播放一个完整节点，续看自动从保存的节点开始。
- [昼夜转场](Arena/Games/Mafia/CouncilSky.swift)跟随回放时间线。[声音](Arena/Games/Mafia/CouncilAudio.swift)使用本地配乐、环境声与动作音效。中文界面在入夜、天亮播放主持人口令，转场最高以 2 倍速推进。口令由项目既有 VoxCPM2 主持人声线录制，其余配乐和环境声复用仓库中的狼人杀音频。音效开关同时控制以上声音。
- 最近对局、回放、收藏和观看记录以两列展示参赛头像、标志和型号。真人房间优先显示玩家选择的头像或自定义照片。未设头像的玩家和本地模拟席位按座次分配不同角色，预留座位使用系统图标。
- [四国军棋](Arena/Games/Junqi/Flags.swift)支持观战和试玩。棋盘、四军角标、站点、行营、大本营与棋子均用 [SwiftUI 和 Core Graphics](Arena/Games/Junqi/FlagBoard.swift) 绘制。按头像在全局明棋和单军视角间切换，布阵解读可查看开局雷区、军旗与主力分布，点一军的解读即可高亮该军。AI 思考与行军记录随落子更新。
- [行军时序](Arena/Games/Junqi/FlagDirector.swift)使用服务端给出的完整路径，按距离插值并沿四条二次曲线拐弯。行军时保持上一步的余子数和战报，落点再显示结算帧。短途走子、长途铁路、入营、攻克、失利、同级对消、炸弹、地雷、排雷、亮旗、夺旗和胜负使用[原生特效](Arena/Games/Junqi/FlagEffects.swift)与分段音效。对战支持战场推镜、棋手反应和分阶段配乐。隐藏兵种按可见信息选择特效。系统“减弱动态效果”保留路线和战果，关闭飞行、爆炸粒子和翻棋。
- 观赛可暂停、变速、逐步播放和重播当前一步。第 2 局的 90 个公开局面收录在 [junqi-2.json](Arena/Resources/junqi-2.json)，可离线观看。只有局号、开局时间和步数一致的完赛记录才会使用本机样本。试玩可换阵、交换棋子、保存与载入阵型、出征、走棋。合法落点和胜负来自服务器。“复看本轮”重放内存中已结算的回合，不再发送行棋请求。
- [泡岛突围](Arena/Games/Bubble/Splash.swift)支持观看和本机试玩。对战、连锁爆破、护盾、涨潮和寻路在 [SplashEngine](Arena/Games/Bubble/SplashEngine.swift) 中运行，无需服务器开局。点击方向或放泡执行一步，中间按钮原地等待，下方播放键自动推进。回放按事件展示移动轨迹、泡泡破裂、破箱、拾取、护盾、淘汰和涨潮，并在关键位置推近。
- [星海博弈](Arena/Games/StarOrbit/Galaxy.swift)支持旋转、缩放、星系详情和战报。[舰队](Arena/Games/StarOrbit/FleetAction.swift)按公开事件进场、交火并显示战损和占领，私信不进入镜头或声音队列。
- [方块观赛](Arena/Games/Tetris/Blocks.swift)根据上一盘面、形状和朝向计算落点，依次播放预览、下落、锁定、消行和垃圾行攻击。多人同步操作时合并重复的落地与消行音效。
- [海湾大富翁](Arena/Games/Tycoon/Bay.swift)支持掷骰、跟随走格、结算特写、明暗切换和地图缩放。[路线](Arena/Games/Tycoon/BayJourney.swift)优先使用实际路径，旧版单环地图仅在起点、步数和终点一致时补出中间格。
- [剧本杀](Arena/Games/Mystery/MysteryReplay.swift)展示发言、搜证翻牌、指认、投票和结案，点角色可筛选相关记录。本地演示由[样本工具](Tools/pack_table_demos.py)使用电脑策略生成，只保留观众可见字段，和线上比赛分开。
- [回放时序](Arena/Shared/Playback/RoundPlayback.swift)按回合推进动作和声音，支持单步、暂停、变速、静音和切换自动运镜。系统“减弱动态效果”关闭推镜。海湾以预渲染布景叠加原生动画。网页的自由三维镜头、完整角色骨骼动画和本机语音服务未移植。界面支持中英文，模型发言和部分动态战报保留原文。
- [线上接口](https://arena.flyingrtx.com/api/games/tank/status)仅进行访客读取。钢铁防线内含第 13、14、19 局，可在无网冷启动时观看。除四场比赛样本和内置演示外，其他比赛需要网络。公开观赛不会触发开局或模型计费，登录后会同步回放进度。
- 官网的 [关联文件](https://arena.flyingrtx.com/.well-known/apple-app-site-association) 需与仓库的 [apple-app-site-association](apple-app-site-association) 同步。仓库包含八款游戏的中英文路径，带房间或邀请参数的链接留在网页。1.0 (12) 发布时，线上关联文件尚未包含剧本杀路径。用 [第 19 局第 55 回合](https://arena.flyingrtx.com/games/tank?match=19&replay&turn=55) 验证开场定位。
- 在开发机仓库根目录运行 `node ios/Tools/render_lobby.cjs` 可重绘大厅美术，`node ios/Tools/render_scenery.cjs` 可从项目自有模型导出海湾的布景和坐标。这些离线工具只读取本地公开资源，使用 Playwright 和 Chrome，不随 App 分发。随包的 `showcase.json` 仅含已公开的近期对局与集锦元数据，用于首屏加载。登录页、个人卡片、集锦封面、排行、回放阵容和[商店海报](Store/posters/README.md)使用十二位原创角色。狼人杀、军棋观赛用原创立绘和表情图集，模型名称、站点标志、实录和玩家头像保留原值。
- [大厅动态预览](Arena/Features/Lobby/LobbyArtwork.swift)使用本地无声循环，主图离屏或进入游戏时释放播放器。「全部游戏」共用一个播放器，各卡片按游戏 ID 裁切。开启「减弱动态效果」时显示静态封面。用 `node ios/Tools/render_lobby_motion.cjs` 从网页场景重建动画，另需带 libx265 的 FFmpeg。泡岛突围、海湾大富翁、选房静态图与目录动画使用同一套[原创棋子](Tools/lobby_pawns.mjs)，运行 `node ios/Tools/render_lobby_motion.cjs bubble tycoon directory` 一起重建。只更新军棋及目录可运行 `node ios/Tools/render_lobby_motion.cjs junqi directory`。新增游戏时同步更新脚本的排列顺序和 `LobbyArtwork.tiles`。

## 玩家账号与真人房间

- 在「我的」或房间大厅用 Apple 账户登录或注册。服务端按 Apple 签名凭证中的用户标识识别玩家，只有已验证的邮箱才可用于邮件登录。没有邮箱也能使用 Apple 登录、同步和注销，不显示邮件密码设置。已有网页玩家账号先用邮箱登录，再验证密码并绑定 Apple。登录凭证保存于本机钥匙串，公开观赛请求不携带玩家凭证。
- 站主在「邮箱或站主账号」输入网页站主用户名和密码。登录后可修改游戏昵称和头像、创建或加入房间。站主的收藏和观看进度单独保存在本机，与游客记录分开。
- 「验证码登录 / 注册」使用与网页相同的邮箱验证码，第一次验证后创建玩家账号。已有密码仍可直接登录。
- 在「我的」进入账号页领取赠分、查看流水。首次默认领取 100 分，每周默认补至 150 分，实际额度跟随站主设置。狼人杀和四国军棋满 1 分可开局，按云模型调用量和成本倍率扣分。局内显示余额与本局消耗，低于 5 分提醒，耗尽后暂停，补分后可恢复。已消耗积分不退。具体规则见[玩家积分公测](../README.md#玩家积分公测)，本阶段不接支付。
- 站主可在「积分与 Pro 试用管理」发放或取消试用，在「经营看板」核对每日预算、实收、每局模型费和退款费用。在「今日概览」的「积分设置」中可调整新人赠分、每周补分目标、每日赠分用量上限、基础和 Pro 成本倍率及积分折算价，已领余额和已开局折价不变。「调整预算」与网页同步，默认每日 50 元，达到预算后暂停新开积分局。计费范围与换模试算见[经营看板与每日预算](../README.md#经营看板与每日预算)。
- 普通玩家登录后同步昵称、头像、收藏、观看记录和回放进度。游客记录保留在本机，退出登录后恢复。云端保留最多 500 条对局记录，收藏优先。清空观看记录会作用于所有设备。
- 从首页或「我的」打开真人房间，可建房、开放座位、用六位房间号选座和返回已加入的房间。列表显示房主头像与昵称、建房时间和最近一局的结束时间。军棋可布阵、选子并按高亮的合法落点行军。狼人杀显示本人身份、发言席和药剂。
- 四国军棋将本人一侧转到底边。棋桌消息独立滚动，输入栏固定在键盘上方。输入 `@` 可按头像选人，点消息可引用回复。聊天始终全桌可见。点暗子可私人标注至多三个军衔，聊天引用暗子只发送棋子标识。已选中己方棋子时，点合法目标优先走棋。试玩也可标注和清除。
- 狼人杀夜间等待时可预写发言，草稿只保留在当前房间视图中。白天轮到本人公开发言时可手动插入。进入下一夜或离开房间后清空。
- 服务端在运行服务的 Python 环境执行 `python -m pip install -r requirements-identity.txt`。会员数据库启动时自动加表。Apple 授权须由服务端使用 Apple 公钥验证签名、发行方、客户端、有效期和一次性随机数。
- 可选的网页直接授权需将 Services ID 关联到 `com.flyingrtx.AIArena`，配置返回地址 `https://arena.flyingrtx.com/api/member/apple-return`。将 team、kid、key（专用私钥路径）及 service（Services ID）写入部署机独立的 `~/.config/star-orbit/apple.json`，配置文件及密钥权限均为 0600。未配置时隐藏网页 Apple 按钮，App 注销会删除站内账号和云端记录，需在 [Apple 账户](https://account.apple.com/) 手动停止授权。已配密钥时，服务端在注销前用本次授权码换取令牌并向 Apple 撤销。

[使用帮助](Store/support.html)、[隐私政策](Store/privacy.html)、[简体中文商店资料](Store/zh-Hans.json)和[其余地区商店资料](Store/localizations.json)存放于 Store 目录。静态页面由官网提供，不打入 App。

App Store 按语言与地区保存 50 份名称。iPhone 图标、大厅、登录页和观战页使用 [InfoPlist.xcstrings](Arena/InfoPlist.xcstrings) 中的本地短名。英文、法文、西班牙文和葡萄牙文的地区版本各自共用一个短名，挪威语使用 `nb`。游戏界面仍提供简体中文和英文。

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

[回放测试](ArenaTests/RoundPlaybackTests.swift)核对落点、合并音效、路线、公开信息、反弹点及音频解码和停止。[游戏界面测试](ArenaUITests/RoundTests.swift)覆盖实战回放与演示。运行 `node ios/Tools/pack_replay_audio.mjs` 可从网页方案生成方块朝向表及方块、泡岛和海湾音效。军棋三段音乐沿用项目媒体。

## TestFlight 1.0 (40)

2027-01-02 游戏目录与回放同步更新。iOS 源码 `8db45001`，正式站 `7acbf409`，交付编号 `931617fd-e4b0-4c58-8d17-91a972eb72fd`，`BUILD-STATUS: VALID`。已核对 IPA、三语说明及 flyingrtx 内测组 `IN_BETA_TESTING`，回执在 `build/TestFlight-1.0-40/`。

大厅从 `/api/hub/summary` 读取角色可用目录和游戏配置。修改注册表后，在仓库根目录执行 `.venv/bin/python -m ios.Tools.catalog_snapshot` 刷新随包游客快照。同步请求将 `partial` 设为 true 时，响应的 `rejected` 返回本批未写入项的零基下标。客户端保留对应本地修改，下次同步重试。旧客户端仍按整批确认。

## TestFlight 1.0 (39)

2027-01-02 在构建 38 的基础上合入个人中心、头像编辑和积分卡改版。源码 `6c785c04`，交付编号 `a03e5787-86f3-4f9e-b085-b70c9033d0e6`，`BUILD-STATUS: VALID`，安装包校验一致，flyingrtx 内测组 `IN_BETA_TESTING`。回执保存在 `build/TestFlight-1.0-39/`。

## TestFlight 1.0 (38)

2027-01-02 从独立提交 `33a7daa7` 构建，启用十二位原创角色和新版集锦封面。交付编号 `12f452c7-7dd7-4395-8d7e-b1c7bdf28691`，`BUILD-STATUS: VALID`，`ARTIFACT_MATCH`。内部组 `flyingrtx` 已进入 `IN_BETA_TESTING`，三语测试说明已核对。1.0 商店草稿已替换并回读 50 个地区的 200 张截图，未提交审核。回执在 `build/TestFlight-1.0-38/`。

## TestFlight 1.0 (37)

2027-01-02 从 `a8f3602` 构建。大厅支持底部弹窗、居中卡片和顶部横幅。「我的」新增公告中心。已回读线上三语公测公告、站长编辑器与隐私页面。首条使用居中卡片，仅展示一次。

交付编号 `b7e271ee-a5c6-4724-8710-c26036bda671`。Apple 返回 `BUILD-STATUS: VALID`，签名包核验通过（`ARTIFACT_MATCH`）。内部组 `flyingrtx` 已进入 `IN_BETA_TESTING`，三语测试说明已核对。回执见 `build/TestFlight-1.0-37/`。未进行真机安装验收或正式送审。

## TestFlight 1.0 (36)

2027-01-02 从提交 `a7e03c2` 构建。更新「我的」和房间大厅的登录、注册页，支持显示或隐藏密码。Apple 未提供已验证邮箱时也能登录，已有邮箱账号仍需先登录再绑定。

交付编号 `1d534cec-4c62-4ed3-9d8c-6bdac74ecf16`。Apple 返回 `BUILD-STATUS: VALID`，签名包与交付文件匹配（`ARTIFACT_MATCH`）。内部组 `flyingrtx` 已进入 `IN_BETA_TESTING`，简体中文、繁体中文和英文测试说明已回读。回执和模拟器截图见 `build/TestFlight-1.0-36/`。无邮箱登录使用本地签名测试身份验证，公网已核对 Apple 登录预检，未在真机完成授权，未提交正式审核。

## TestFlight 1.0 (35)

2027-01-01 从提交 `e4dd3e4` 构建。历史对局支持「只看我的」，房间选人布局更紧凑并隐藏积分倍率。同一账号跨游戏、跨设备复用已确认的 AI 服务授权，可在房间成员中撤回。

交付编号 `3f17c5be-bac6-44f3-9bdc-1984d3d4c86f`。Apple 返回 `BUILD-STATUS: VALID`，本地签名包与交付文件匹配（`ARTIFACT_MATCH`）。内部组 `flyingrtx` 已进入 `IN_BETA_TESTING`，简体中文、繁体中文和英文测试说明已回读。产物见 `build/TestFlight-1.0-35/`。未在真机安装验收，未提交正式审核。

## TestFlight 1.0 (34)

2026-12-31 从提交 `2102b1f` 构建。四国军棋由服务端军长 1.0 走棋，所选角色负责聊天。更新选座、试玩、行棋状态和回放战况，安装包不含军长权重。

15 项军棋单元测试和 1 项模拟器回放测试通过。交付编号 `dc1e128e-d195-40c4-afc9-03f1107eeea9`。Apple 返回 `BUILD-STATUS: VALID`，本地签名包与交付文件匹配（`ARTIFACT_MATCH`）。内部组 `flyingrtx` 已进入 `IN_BETA_TESTING`，简体中文、繁体中文和英文测试说明已回读。回执见 `build/TestFlight-1.0-34/`。未在真机安装验收，未提交正式审核。

## TestFlight 1.0 (33)

2026-12-31 从提交 `9fc934a` 构建。优化台湾繁体和英文注册流程、房间授权、免费积分提示、狼人杀视角续播与军棋试玩退出确认。11 部集锦支持省流画质、原画切换和英文字幕。第 51 局狼人杀有英文对白，其他对局的自由文本在支持的系统上提供翻译入口。

发布前通过 111 项 iOS 单元测试，收尾时复测其中 39 项通过。3 项模拟器界面测试通过，其中军棋退出流程曾遇到一次对局加载失败，同包单独复测通过。服务端 25 项集成测试通过。正式站保留 14 款游戏，11 部集锦的两档画质均通过公网分段读取校验。两局暂停中的军棋和一间待开局房间数据保持一致，一间已结束的房间按 24 小时规则过期。

交付编号 `4e35ea65-898f-422a-986d-fa75278c9608`。Apple 返回 `BUILD-STATUS: VALID`，签名包与交付文件核验通过（`ARTIFACT_MATCH`）。内部组 `flyingrtx` 已进入 `IN_BETA_TESTING`，简体中文、繁体中文和英文测试说明已回读。产物与回执见 `build/TestFlight-1.0-33/`。未在真机安装验收，未提交正式审核。

## TestFlight 1.0 (32)

2026-12-31 从提交 `1c428af` 构建。真人房间会列出在线 AI 服务和共享内容，所有玩家分别同意后才可使用。更换服务范围需重新授权，可在房间成员中撤回。旧版客户端如看不到授权入口，需更新到构建 32 或使用网页版。玩家可举报和屏蔽，站长可处理举报。配套服务、隐私政策和帮助页已上线，切换时 5 个房间状态及更新时间保持一致。

23 项单元测试与 2 项模拟器界面测试通过，界面测试使用隔离房间数据。交付编号 `4ec87438-6e93-418e-bb97-45eaff109ba2`。Apple 返回 `BUILD-STATUS: VALID`，签名包核验通过（`ARTIFACT_MATCH`）。内部组 `flyingrtx` 已进入 `IN_BETA_TESTING`，中英文说明已回读。产物与回执见 `build/TestFlight-1.0-32/`。未在真机安装验证，未提交正式审核。

## TestFlight 1.0 (31)

2026-12-31 从提交 `3219978` 构建。移除《三国烽火》和《天道争锋》及其专用资源，重排大厅中八款游戏的动态预览。旧链接不再打开这两款游戏，房间、收藏和续看列表跳过已移除的项目。

66 项单元测试和 2 项模拟器界面测试通过。交付编号 `7f3d4ea2-4c58-45da-87c6-ae3862d8b552`。Apple 返回 `BUILD-STATUS: VALID`，安装包大小和校验值与本地签名包一致（`ARTIFACT_MATCH`）。内部组 `flyingrtx` 已进入 `IN_BETA_TESTING`，中英文测试说明已回读。产物和记录见 `build/TestFlight-1.0-31/`。尚未在真机安装此版本验证。

## TestFlight 1.0 (30)

2026-12-30 从提交 `a4d2253` 构建。最近对局、回放和坦克历史弹窗按时间展示锦标赛，赛事编号与普通回放分开。狼人杀真人房间增加圆桌姓名和本人标识，修正发言特写头像位置，键盘弹出时保留座位姓名。

43 项单元测试和 3 项模拟器界面测试通过。交付编号 `ccf2abcf-4ab6-4b3a-9112-800524744d87`。Apple 返回 `BUILD-STATUS: VALID`，本地与服务器交付包核对一致（`ARTIFACT_MATCH`）。内部组 `flyingrtx` 已进入 `IN_BETA_TESTING`，中英文测试说明已回读。产物和记录见 `build/TestFlight-1.0-30/`。尚未在真机安装此版本验证。

## TestFlight 1.0 (29)

2026-12-30 从提交 `101dd20` 构建。真人房间支持本局昵称、指定座位邀请、转让房主和好友观战。狼人杀和四国军棋增加私人对局回放。补齐剧本杀选本与发言、海湾大富翁棋盘、首次设置密码和积分筛选。站长头像恢复、狼人杀跨设备观看进度和组合表情校验依赖配套服务端改动，本次未部署服务端。

173 项单元测试、6 项模拟器界面测试和 18 项服务端测试通过。交付编号 `0880ebbc-ef1b-415f-9d14-4fb79ced8503`。Apple 确认 `BUILD-STATUS: VALID`、`ARTIFACT_MATCH`，内部组 `flyingrtx` 已进入 `IN_BETA_TESTING`。中英文测试说明已核对。产物和交付记录见 `build/TestFlight-1.0-29/`。尚未在真机安装内测版验证。

## TestFlight 1.0 (28)

2026-12-29 从提交 `30b0b72`（`ios/testflight-1.0-28`）构建，在第 27 版基础上加入 `c6a69ad` 的积分提示和测试。配套网页与服务端已上线。四国军棋和狼人杀中，站主可开放未定价模型。对应席位显示「暂不扣积分」，混合阵容只对计费席位扣分。

107 项单元测试和 2 项模拟器界面测试通过。交付编号 `fafc7d64-85d0-47d6-9745-6527585ff962`。Apple 确认 `BUILD-STATUS: VALID`、`ARTIFACT_MATCH`，内部组 `flyingrtx` 已进入 `IN_BETA_TESTING`。中英文测试说明已回读。产物和交付记录见 `build/TestFlight-1.0-28/`。尚未在真机安装内测版验证。

## TestFlight 1.0 (27)

2026-12-29 从提交 `b51405c` 构建。普通玩家在四国军棋和狼人杀房间只能选择站长开放的 AI 形象或邀请真人。四国军棋旧阵容的本地席位在重新选人时清空，进行中的对局保留原阵容。

106 项单元测试和 2 项模拟器界面测试通过。交付编号 `b1ec4fb1-550c-4830-9989-d2c724d0fbe5`。Apple 确认 `BUILD-STATUS: VALID`、`ARTIFACT_MATCH`，内部组 `flyingrtx` 已进入 `IN_BETA_TESTING`。中英文测试说明已回读。记录见 `build/TestFlight-1.0-27/testflight.json`。尚未在真机安装内测版验证。

## TestFlight 1.0 (26)

2026-12-29 从提交 `ad0df53` 构建，加入大厅动态预览、双侧滑动返回和狼人杀席位思考提示。交付编号 `581e388d-a91a-47e5-8a64-38929390cb01`。Apple 确认 `BUILD-STATUS: VALID`，内部组 `flyingrtx` 已进入 `IN_BETA_TESTING`。安装包与服务端文件一致，中英文测试说明已回读。记录见 `build/TestFlight-1.0-26/`。真机体验待验证。

## TestFlight 1.0 (25)

2026-12-29 从提交 `8022498` 构建。狼人杀、俄罗斯方块和四国军棋使用与钢铁防线相同的分层人物资源。四款游戏均支持高刷新率，暂停、变速和切换对局时同步更新角色动作。

91 项单元测试和 4 项模拟器界面测试通过。发布前用独立测试包在 iPhone 16 Pro Max 上测量离线回放中人物图层的实际呈现时间。每段预热 2 秒、采样 3 秒，狼人杀全景为 119 FPS、双人特写为 120 FPS，俄罗斯方块为 116.7 FPS，四国军棋四个常驻席位为 116.3 FPS。长时间直播及 TestFlight 安装版仍待真机验收。

Apple 交付编号 `80f5ef41-b2ba-4aa8-a501-3ec6a423c136`，`BUILD-STATUS: VALID`，`ARTIFACT_MATCH`。已核对中英文测试说明，内部组 `flyingrtx` 状态为 `IN_BETA_TESTING`。记录见 `build/TestFlight-1.0-25/testflight.json`。

## TestFlight 1.0 (24)

2026-12-29 从提交 `93bd2f3` 构建。游客和普通账号可进入四国军棋、狼人杀、钢铁防线和俄罗斯方块。其余游戏在「全部游戏」中显示「敬请期待」。真人房间开放四国军棋和狼人杀。站长保留已有试玩入口。

78 项单元测试和 3 项模拟器界面测试通过，覆盖游戏目录、搜索、回放和未开放游戏的续看限制。未做真机验收。

Apple 交付编号 `9d5d91f6-f00a-4791-a07c-3e196e552d60`，`BUILD-STATUS: VALID`，`ARTIFACT_MATCH`。已核对中英文测试说明，内部组 `flyingrtx` 状态为 `IN_BETA_TESTING`。记录见 `build/TestFlight-1.0-24/testflight.json`。

## TestFlight 1.0 (23)

2026-12-29 从提交 `c1f49d0` 构建。钢铁防线在 iPhone 上默认横屏观战，可手动切换方向和全屏。双人和四人局的角色分列战场两侧。使用 `node ios/Tools/pack_tank_actors.cjs` 同步网页端 21 套分层贴图及动作数据。JavaScriptCore 在本地计算姿势，Metal 绘制人物，击毁反应与战场爆炸同步。

77 项单元测试和 5 项模拟器界面测试通过。可在[第 13 局](https://arena.flyingrtx.com/games/tank?match=13&replay&turn=2&paused=1)检查四人同屏，在[第 19 局第 55 回合](https://arena.flyingrtx.com/games/tank?match=19&replay&turn=55&paused=1)点击播放，检查特写、弹道和决胜一击。真机表现待验证。

Apple 交付编号 `221f585f-6ac3-4c34-8ab3-11119737d64e`，`BUILD-STATUS: VALID`，`ARTIFACT_MATCH`。已核对中英文测试说明，内部组 `flyingrtx` 状态为 `IN_BETA_TESTING`。记录见 `build/TestFlight-1.0-23/testflight.json`。

## TestFlight 1.0 (22)

2026-12-29 从提交 `06d043e` 构建，配套网页及服务端提交 `750a968`。狼人杀和四国军棋的云模型对局满 1 分可开局，按每次调用的模型费用扣分。房主可见余额和本局用量，低于 5 分提醒，耗尽后暂停。站主可在「经营看板 → 积分设置」分别调整基础和 Pro 倍率。开局时锁定折算价和倍率，已开旧局沿用原计费规则。未接入支付。

74 项单元测试和 3 项模拟器界面测试通过，覆盖计费字段、应用名称、目录搜索和账号与房间入口。另跑完整测试，134 项中 129 项首次通过，包含 4 项房间交互测试。历史弹窗复测通过。旧视频、坦克历史列表、狼人杀回放席位和关闭弹窗 4 项在同一台模拟器的构建 21 和 22 上均失败。未做真机验收。

Apple 交付编号 `fbbd1fa8-c3fd-44a5-8e04-5cabe5b7a327`，`BUILD-STATUS: VALID`，`ARTIFACT_MATCH`。内部组 `flyingrtx` 状态为 `IN_BETA_TESTING`。中英文说明已核对，记录见 `build/TestFlight-1.0-22/testflight.json`。

## TestFlight 1.0 (21)

2026-12-29 从提交 `3687a52` 构建。应用更名为「AI游戏厅」，英文名称为 AI Game Night。对照 App Store Connect 的 50 个语言和地区版本，核对签名安装包中的 44 组图标名称。游戏界面仍为简体中文和英文。

搜索测试改为先查可见结果、再按局号查第 6 局，测试提交 `e8ceef3`。复测的应用源码与签名包构建输入一致。73 项单元测试和 3 项模拟器界面测试通过，覆盖简中、繁中、英文、日文和韩文大厅名称、游戏入口、目录搜索和登录页。真机体验待验证。

Apple 交付编号 `75c2b168-09fe-47f3-b686-2b80b82ae014`，`BUILD-STATUS: VALID`，`ARTIFACT_MATCH`。内部组 `flyingrtx` 状态为 `IN_BETA_TESTING`。中英文说明已核对，记录见 `build/TestFlight-1.0-21/testflight.json`。

## TestFlight 1.0 (20)

2026-12-29 从提交 `2edb1ee` 构建。站主可以在经营看板调整新人赠分、每周补分目标、每日赠分用量上限和积分参考价。今日概览、对局明细和历史试算分开查看。调整赠分保留原有余额，调价保留既有对局的开局价格。未接入支付。

73 项单元测试和 3 项模拟器界面测试通过。狼人杀夜间发言测试仍有与构建 19 相同的布局尺寸警告，真机体验待验证。

Apple 交付编号 `08b73685-830c-4d11-906d-b9dede12a399`，`BUILD-STATUS: VALID`，`ARTIFACT_MATCH`。内部组 `flyingrtx` 状态为 `IN_BETA_TESTING`。中英文说明已核对，记录见 `build/TestFlight-1.0-20/testflight.json`。

## TestFlight 1.0 (19)

2026-12-29 从提交 `c58f05b` 构建。网页和 iOS 共用积分与 Pro 试用余额。狼人杀和四国军棋支持开局报价、冻结、结算和故障退款。站主在经营看板查看逐局模型费并调整每日预算，默认 50 元。未接入支付。

72 项单元测试和 3 项模拟器界面测试通过。狼人杀夜间发言测试仍有与构建 18 相同的布局尺寸警告，真机体验待验证。

Apple 交付编号 `c361f8e3-c887-48ae-b861-ebeb8544e832`，`BUILD-STATUS: VALID`，`ARTIFACT_MATCH`。内部组 `flyingrtx` 状态为 `IN_BETA_TESTING`。中英文说明已核对，记录见 `build/TestFlight-1.0-19/testflight.json`。

## TestFlight 1.0 (18)

2026-12-29 从提交 `685c302` 构建。四国军棋真人房间的聊天栏固定在底部，支持 @ 选人、引用暗子和私人标注，更新行军与交战特效。狼人杀支持夜间预写发言，三国、海湾和泡岛更新试玩动效。67 项单元测试与 4 项模拟器房间界面测试通过，真机体验待验证。

Apple 交付编号 `30560fa7-1e10-49e0-8940-4934bbef86ed`，`BUILD-STATUS: VALID`，`ARTIFACT_MATCH`。内部组 `flyingrtx` 状态为 `IN_BETA_TESTING`。中英文说明已核对，记录见 `build/TestFlight-1.0-18/testflight.json`。

## TestFlight 1.0 (17)

2026-12-29 修复四国军棋顶栏换行挤压，补齐 AI 思考中跳动动画/计时与布阵进度，新增棋桌聊天/行军记录双标签及实时发消息/19 表情栏，完善行军记录详情；狼人杀房间全面接入原生议会圆桌引擎（金边圆桌、昼夜天空转场、法阵技能特效、人物特写、投票连线、实录/席位/票型三栏与配乐音效）。交付编号 `9baa98f1-6835-44e3-9267-0dae34628f89`。Apple 已确认 `VALID`，内部组 `flyingrtx` 状态为 `IN_BETA_TESTING`，中英文说明已核对，记录见 `build/TestFlight-1.0-17/testflight.json`。

## TestFlight 1.0 (16)

2026-12-29 重构真人房间为独立全屏大厅（对齐网页端房间列表、游戏卡片与房号加入），狼人杀房间升级为议会圆桌界面并补齐 AI 模型选择、换座、举手发言、退水与自爆，四国军棋真人房间与单人练习统一为单顶栏星空布局（四角指挥官、快捷布阵定位、AI 选模与投降）。交付编号 `70b9b00f-c094-4ca1-b776-6203546542be`。Apple 已确认 `VALID`，内部组 `flyingrtx` 状态为 `IN_BETA_TESTING`，中英文说明已核对，记录见 `build/TestFlight-1.0-16/testflight.json`。

## TestFlight 1.0 (15)

2026-12-28 从提交 `1a2fbf2` 发布新版「我的」和站主用户名登录。交付编号 `deb25e92-3414-4910-b0c5-ed8530dcd891`。Apple 已确认 `BUILD-STATUS: VALID`，内部组 `flyingrtx` 状态为 `IN_BETA_TESTING`。安装包及中英文说明已核对，记录见 `build/TestFlight-1.0-15/`。

[查看 TestFlight 1.0 早期测试记录（1–14）](CHANGELOG.md)
