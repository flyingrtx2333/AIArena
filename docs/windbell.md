# 风铃镇

站长登录大厅，搜索「风铃镇」，进入 `/games/windbell`。加上 `?new` 可直接打开选人界面。

## 清水河校园

新局默认选清水河校园。南门朝南，经过主楼广场和中央通道可到银杏大道，西侧是图书馆和时间广场，北侧是食堂与宿舍。两湖走桥面通行。人物可到 12 个室外地点活动，暂不开放建筑内部。

布局参考电子科技大学[清水河校区平面图，第 5 页](https://www.gla.uestc.edu.cn/__local/7/E7/39/B87356E6A6DDBB229F9151A964F_3CF4AC39_B4C02.pdf?e=.pdf#page=5)、[校园影像](https://news.uestc.edu.cn/info/1013/5994.htm)和[主楼资料](https://news.uestc.edu.cn/info/1003/8799.htm)。按可玩距离做了压缩，主楼宽约 126 个场景米。通道、双湖步桥、南门岗亭与雕塑均为游戏化设计。人物和活动为虚构。

- 镜头菜单可到各活动地点、图书馆门厅外、天鹅水岸或俯瞰全校。选中居民后切到「人物近景」可绕着该居民查看。
- 直接打开 `?view=portrait&resident=小禾&light=7` 可看晨光下的小禾，居民须在当前阵容中，`?view=porch&light=7` 可查看图书馆玻璃幕墙。左拖旋转、右拖或 Shift 加拖动平移、滚轮或双指缩放。点人可跟随。按 P 隐藏界面，点画面、按 P 或 Esc 返回。
- 光线可随时间，也可固定为晨光、正午、日落、夜色，不推进实验。网址可加 `?view=ginkgo&light=7&photo`。镜头以当前对局的场景为准。
- 旧对局按风铃海港打开，开新局也可切回海港。回放读取对局保存的场景，未含场景字段的旧记录按海港解析。

## 创建实验

- 从 25 位居民中选 2 至 25 人，可以指定或随机。选入云姐时，开场只有她计划在第二天 18:00 举办活动。校园为时间广场的银杏音乐会，海港为旅舍的风铃晚会。未选云姐时为自由生活。
- 「模型数量」按不同模型线路统计。选择数量后轮流分配，也可逐人更换、应用到全员或撤销。选 0 时全员按种子在本地散步，不发言、不调用模型。
- 新局默认暂停。每天 07:00 至 20:00，每整点每人决定一次，共两天。完整运行预计请求 28 × AI 托管人数，25 人全部托管为 700 次。多人共用模型仍逐人调用，失败重试另计。选人、创建对局和回放均不发起模型请求。
- 「推进一小时」或「连续运行」在涉及模型时要求确认。**连续运行由主站服务执行，关闭页面仍会继续。** 要停止后续请求，请点暂停，已发出的请求仍可能完成。服务重启后手动继续。
- 主站按对局保存进度。请求失败时暂停，已保存的决定会保留，继续时只处理本时段尚未完成的居民。暂停后可为尚未决定的居民换模型。新建对局会保留旧局，可从对局列表切回。

## 观察与回放

同一时段的所有居民以时段开始时的状态决策，收齐后先说话再移动。听众按地点判定，校园按小时展示到达目的地前的最后一段行走，双人生活可走完全程。点「发言」核对时间、说话人、地点和听众。选中居民可查看日程和记忆。

- 模型只接收个人资料、计划、同地点人名和检索到的个人记忆。取最近三条，再按新近程度、重要程度、线索字符重合选取五条旧记录。听闻初始重要度为 5。计划和反思合并在一次请求中。与 Stanford Smallville 在场景、检索、时间粒度和指标上均有差异。
- 校园匹配音乐会、演奏会、音乐节，海港匹配晚会、聚会、派对、风铃夜，按听众去重统计。关键词可能误计其他活动或漏掉间接转述。第二天 18:00 按发言前位置统计活动地点人数，含主人、员工和路人，无法据此判断是否受邀或赴约。
- 「AI 用量」可查看按居民、时段和模型拆分的调用，已结算决定可核对计划和行动。主站审计阶段为 `windbell-campus-v1` 或 `windbell-party-v2`，只记录用量元数据，不保存提示词、原始回复或原始思考。
- 从当前局或对局列表进入「回放」，可逐时查看、拖动进度或以 0.5 至 4 倍速播放。链接形如 `/games/windbell?match=2&replay&turn=1`。回放不改变运行中的对局。
- 导出记录包含居民个人记忆和计划，分享前请检查。旧版 `windbell-party-v1` 存档保留在原浏览器和站点，可通过「旧版存档回放」查看或导出。

## 双人生活

校园入口为 `?mode=duo&scene=campus`。点小禾或阿岚接管、跟随和交谈，可整理笔记、拍照、收集素材、合作布展。海港入口为 `?mode=duo`，保留原 TinyIsland 的采集与造长椅玩法。两种场景独立存档。默认本地规则，可分别选模型托管，刷新后恢复本地规则。存档在当前浏览器，回放使用最近 180 条事件中带快照的记录。用量按存档查询，审计阶段为 `windbell-campus-duo-v1-<存档标识>-p1` 或 `p2`，海港前缀为 `windbell-duo-v2`。

## 画面与资源

- 校园和海港共用基于物理的材质、动态日照、环境反射与水面镜像。有浮点颜色缓冲的桌面端额外使用多重采样、屏幕空间环境光遮蔽和高光泛光。触控端减少树冠与阴影细节，直接渲染场景。
- 天空及扫描材质来自 [Poly Haven](https://polyhaven.com/license)，按 CC0 使用，转为本地 WebP。校园地面使用 asphalt_02、concrete_pavement_02、leafy_grass。共用 kloppenheim_05_puresky、weathered_brown_planks、rock_wall_06。海港另用 roof_tiles、white_stucco_02、seaworn_sandstone_brick、cobblestone_pavement、grass_ground、seaworn_stone_tiles。
- 校园外墙采用 Poly Haven 的 [concrete_wall_004](https://polyhaven.com/a/concrete_wall_004) 和 [white_plaster_02](https://polyhaven.com/a/white_plaster_02)。玻璃优先反射镜头前一面主要立面对应的街景，其他窗户保留环境光、室内照明和百叶窗。
- 树皮使用 [japanese_camphor_bark](https://polyhaven.com/a/japanese_camphor_bark) 和 [metasequoia_bark](https://polyhaven.com/a/metasequoia_bark)，枝叶使用 [tree_small_02](https://polyhaven.com/a/tree_small_02) 和 [fir_tree_01](https://polyhaven.com/a/fir_tree_01) 的透明枝叶贴图。银杏扇叶由程序生成，桌面近景增加单叶。
- 校园采用 25 个独立的 [Mint 成品角色](windbell-students.md)，按姓名匹配。开局先加载远景网格，靠近角色再按需载入精细网格与颜色、法线、粗糙度。双人生活与实验回放共用同一套映射。
- 海港角色及校园资源加载失败时的备用角色基于 Grab3D 的 [Man Base Character](https://grab3d.com/models/characters/man-base-character/) 和 [Woman Base Character](https://grab3d.com/models/characters/woman-base-character/) 两套 CC0 成人模型、贴图与骨骼动作。运行时按人物搭配服装、发型及配饰，按移动距离驱动步态。近景网格每套 38,400 个三角形，未加载完成时使用内嵌远景网格。备用校园角色使用原角色的法线、粗糙度贴图，衣物纹理来自 [cotton_jersey](https://polyhaven.com/a/cotton_jersey) 和 [denim_fabric_03](https://polyhaven.com/a/denim_fabric_03)。人物近景的背景虚化仅在支持浮点缓冲的非触控设备启用。

## 本机预览和验证

运行 `.venv/bin/python -m games.windbell` 后打开[本机预览](http://127.0.0.1:8796/games/windbell?new)。独立预览可查看阵容和模型选择，只能运行本地规则，数据存放在 `.worktrees/windbell/preview.sqlite`。以下测试使用模拟模型响应。

```sh
.venv/bin/python -m unittest -q checks.test_windbell
TEST_PACK=1 PYTHON=.venv/bin/python node --test checks/windbell*.mjs
```
