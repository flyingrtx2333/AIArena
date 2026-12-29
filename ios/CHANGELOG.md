# 智核竞技场 iOS 早期测试记录

[当前功能与验证方式](README.md)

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
