# 暴力摩托 · Sierra Run

访客和普通玩家从大厅进入 `/games/moto` 观看比赛，在赛事记录中回放各站。新建赛事、真人对决、锦标赛管理和策略代码仅向站长开放。服务端使用与坦克编程赛相同的 macOS QuickJS 隔离进程和模型配置，浏览器需要 WebGL 2。

## 真人 VS AI

在比赛页面点「真人 VS AI」，选择对手、路线和种子。你驾驶 01 号车，02 号 AI 在隔离沙盒里运行存档原码，每 0.2 秒根据当前路况和对手位置做一次决定。双方同场碰撞、攻防，以先过终点者为胜，限时 120 秒。再战沿用同一种子。对战不写入锦标赛或历史成绩，不调用模型，不产生 Token 费用。

- 自动油门。A/D 或左右键转向，S 或下键刹车，空格加速，Q/E 向左或向右踢击，F 格挡，Esc 退出。手机可同时按住多个屏幕按钮。
- 同一模型按提供方和调用线路区分。只取已结算的正式赛事，排除缺失代码或运行出错的策略。每份代码按所有使用它的车手在各站的平均名次积分排名，扣除赏金加分。同分依次比较胜率、完赛率、参赛车次和赛事新旧。
- 没有可用存档时不提供对应对手。历史代码无法在当前对战运行时会终止本局，不会重写或替换策略。退出后返回原回放，连续两分钟没有操作数据的对战会自动回收。

## 开赛和观战

- `/games/moto` 提供单站赛。初始表演赛由四名本地车手跑出，进入页面无需启动模型或沙盒。
- 点击奖杯进入独立的锦标赛大厅 `/games/moto?cup`。新建时选择三站或六站，设置赛事名称、种子和 2–8 个席位，可混用模型和内置车手。大厅保留往届赛事、积分榜和分站回放。
- 创建后进入策略编写页，逐位显示排队、编写、就绪、复用与失败情况。可查看代码、耗时、请求数和 Token。全部就绪后可以直接开赛，或先在另一条赛道上本地试跑一站，不计分、不请求模型。
- 编写失败后，可在车手行点“重写”，也可点“重写全部失败项”。其他车手仍在编写时也能重写。按模型去重，每个选中的模型新增一次请求，累计耗时、请求数和 Token。确认框显示当前模型和赛事共同限制的输出上限。未设置上限的模型可沿用供应商默认值，或仅为本次重写指定 8K、16K、32K。已就绪策略不变。
- 本轮编写结束且至少两名车手就绪时（双人车队赛需至少两支完整车队），可以点“跳过失败并开赛”。核对跳过名单后，直接锁定其余车手的策略并开始全部分站。被跳过的席位不参赛、不计分，原调用记录保留。其余车手保留席位和车号。
- 试跑后可逐个选择模型修改策略，每个模型至多修改一次，确认后新增一次模型请求。通过基础校验的修改会在原试跑赛道复测，运行出错保留初稿。正式开赛锁定策略，同一模型的席位共用修改结果。
- 车手在每站重新排位。常规分站长 3,200、3,600、4,000 米。旧锦标赛按创建时的里程、限时和赛制续跑。种子和站次决定弯道、光照与对向车流。右侧发车，每排最多四辆。新赛道不设固定路障，历史回放保留原有赛况。第四至六站会反转轮转后的发车顺序。
- 点击排名切换跟车对象。空格控制播放，左右键换车，C 切换追车、车阵、迎面和航拍。进度条支持拖动，倍速从 0.5× 到 4×。点击站次查看分站结果和累计积分。
- “导播”自动跟拍争先和近身攻防，互踢、摔车及冠亚军相差不超过 0.35 秒的冲线在原速播放时短暂降到 0.4×。摔车片段从碰撞前持续到重新起步，远距离抛飞时会跟拍车手跑回摩托。指定车手或机位后转为手动，可点“导播”恢复。系统启用减少动态效果时默认关闭导播和自动慢镜。
- 分站积分榜可回看至多 3 段不重叠的名场面，片段结束后回到原进度并打开成绩页。宿敌统计按本站双方分别列出命中、还击、超车。还击指被击中后 3 秒内打回同一对手，同时互击不算还击。超车计双方有效前后顺序的反转，要求反转前后各领先过 2 米。历史比赛也能使用这些观战功能。
- 有碰撞或交手时，分站积分榜可切到“观众手机视角”。镜头取自路旁观众举起的手机，轻微抖动和失焦服从系统的减少动态效果设置。点“冲线之后”可回看收车、庆祝与对手反应。有车手完赛时，导播保留 10 秒赛后镜头，计时和成绩按实际比赛记录冻结。
- 引擎按站结算，网页对位置、速度、车身姿态做插值。播放暂停只影响当前浏览器。要暂停后台比赛，在赛事记录中选择“本站后暂停”。重播只读取已保存的帧。例子 `/games/moto?match=2&replay&turn=3&paused=1` 打开第 2 届第 3 站，停在起点。

## 巡回赛玩法

在新建锦标赛或单站赛中选择一种玩法。锦标赛可固定路线，或使用世界巡回，按站次经过滨海长桥、霓虹都市、雾松公路、雷雨山路、雪山隘口和风沙大漠。雨雪、侧风和沙尘强度随比赛时间变化，回放拖动到同一秒时一致。

| 玩法 | 规则 |
| --- | --- |
| 个人竞速 | 2 至 8 人按分站积分争冠，允许复用策略添加车手。 |
| 双人车队 | 2 至 4 支车队。每个模型组一队，两名车手独立执行相同代码。两车积分合计，同分依次比总胜场和更短的累计用时。 |
| 末位淘汰 | 领跑者通过每个淘汰点时，最后一名出局，剩两人后不再淘汰。出局者本站零分。 |
| 赏金追逐 | 连续领跑 5 秒成为目标。首次成功击中目标的车手在完赛后加 2 分，目标重置。 |
| 狂野格斗 | 共 23 招，近身可夺械反击，飞踢可把车踹向护栏，后方可留机油和香蕉皮。留意水果车、对向超车的重卡和滚落的钢卷。 |
| 耐力赛 | 分站长 10、11.2、12.4 公里，限时 360 秒。两处维修区各长 100 米。在区内靠右至 `x >= 3.5` 时返回 `pit: true`，停车 4 秒恢复车况、体力及氮气。每区一次。 |

- 已完赛的锦标赛可发起复仇赛。新赛事沿用原参赛车手的代码、车型和交手记录，换种子并清零积分。原赛事保持不变。
- 积分榜中的“连播集锦”依次播放本站精选片段。解说、分析和赛后采访是策略生成的文字。缺少解说时按比赛事件播报，未交采访的车手不显示发言。
- “挑战本站”在本机新建一辆 09 号车，沿相同赛道穿越记录中的车流，对比 AI 的冲线成绩。影子车手之间没有碰撞，撞上来车或护栏会减速。自动给油，A/D 或左右方向键转向，S 或下方向键刹车，空格加速，Esc 退出。触屏可按住方向、刹车和氮气按钮。挑战不改回放和正式积分。

## 模型策略

同一模型路由在同届比赛中交一份初稿，所有使用该路由的车手共用这份代码。并发上限为 4 个模型。输出上限取参赛模型已配置的正数上限中的最小值。全部本地车手时请求数为 0。使用 4 个不同模型，无重试、无修改时单站和六站都各需 4 次生成。失败会暂停，继续时只重试缺交的模型。生成、修改和重试逐次记入站长用量审计，实际 Token 与费用以回执为准。策略源码和可用的请求详情限站长查看，用量审计只读计量元数据。

引擎每 0.2 秒向所有可行动的车手提供同一时刻的快照。每次执行使用新的 JS 上下文，无跨步状态。输入包括 `g.me`、`g.others`、`g.t`、`g.stage`、`g.length`、新赛事的单站限时 `g.timeLimit`、前方 320 米内的弯道 `g.bends` 和同一范围的社会车辆 `g.traffic`，按距离从近到远排列。每辆车的 `s` 为当前里程，`x` 为横坐标，`v` 为纵向速度，对向为负，停车时为零，同向为正。同向车辆提供类型 `vehicle` 和半车长 `half`。带 `impact` 标记的比赛还为所有社会车辆提供横向速度 `vx`、按当前计划预测的一秒后横坐标 `nextX` 和当前碰撞横距 `clearance`。预测会随新制动或碰撞改变。旧策略可继续读取空数组 `g.barriers`。车手可以读取位置、速度、耐久、氮气、冷却及倒地剩余时间。精确字段和限制见 [模型指令](../games/moto/policies.py)。

```js
function decide(g) {
  return { x: g.me.x, gas: 1, kick: 0, guard: false, boost: g.me.nitro >= 4 }
}
```

`x` 是目标横坐标，向右为正，范围为 −6 到 6 米。右侧顺行，越过双黄线可借道超车。与完好来车纵向相距 3.15 米时，横距不超过 1.31 米会发生碰撞。新比赛中已受撞的来车按变形后的车头位置判定。`gas` 范围为 −1 到 1，负数表示制动。`kick` 为 −1、0 或 1。格挡、侧踢和氮气按此顺序生效。运行中出现无效指令，该车本站退赛。沙盒本身故障则暂停，保留最后一站完整成绩。

常规比赛每站限时 120 秒，按冲线顺序得 25、18、15、12、10、8、6、4 分。相同冲线时间共享名次。超时或退赛得 0 分，用时按本站限时计。总分相同先比较分站冠军数，再比较累计用时，仍相同则并列。

### 巡回赛策略字段

- `g.mode`、`g.world` 给出当前玩法和路线，`g.road` 提供天气、强度、抓地力和侧风。车手有车型 `bike`、体力 `stamina`、反击窗口 `counter`、轮胎磨损 `wear`、发动机温度 `heat` 和维修剩余秒数 `repair`。轻量车加速及转向快，重型车极速高、惯性大，均衡车取中间值。
- 车队模式的 `g.me.role` 为 1 或 2，`g.teammate` 是队友席位，`g.teamPoints` 是站前车队积分。返回 `radio` 发送 draft、pass、cover、attack、danger、pit、hold 之一，限每 2 秒一次。队友从下一步开始通过 `g.radio` 读取最近的信号和时间。
- `g.cuts` 列出剩余淘汰点，`g.target` 是赏金目标，`g.pits` 是维修区起点。仅在对应玩法下提供。
- 非零 `kick` 指明方向，`move` 可选 kick 侧踢、jab 拳击、ram 侧撞、grab 抓扯、feint 假动作。格挡成功后 0.8 秒内可用 counter 反击。狂野赛支持 bat 棍击、chain 甩链。新建狂野赛还开放下表的 15 招。详见[动作和车型参数](../games/moto/series.py)及[狂野赛判定](../games/moto/wild.py)。
- 模型可在同一份代码里提供 `comment(e)` 和 `interview(r)`，只读公开事件或个人分站成绩。每站前两名的脚本轮流生成解说和分析，最多生成 24 条。引擎在结算后执行，函数出错不影响名次，也不发起额外模型请求。

### 狂野格斗

新建单站赛或锦标赛，选择「狂野格斗」。新规则的策略输入带有 `g.arsenal = 2`。下表的距离为横距和纵距上限，单位为米。后蹬只打身后，陷阱向后丢，其余招式可打同侧前后方。出招即消耗体力并开始冷却，格挡可免除伤害、推拉和资源损失。

| 动作 | 横 / 纵 | 体力 | 冷却（秒） | 作用 |
| --- | --- | --- | --- | --- |
| elbow 肘击 | 1.15 / 1 | 9 | 0.6 | 贴身短打 |
| heel 后蹬 | 1.55 / 2.25 | 16 | 1.2 | 蹬开后方追车 |
| pan 平底锅 | 1.85 / 1.65 | 27 | 2 | 同车型干燥直道横推约 5 米，能撞倒邻车 |
| mallet 充气锤 | 2.1 / 2 | 23 | 1.6 | 强横推，低伤害 |
| chair 折叠椅 | 1.9 / 1.8 | 34 | 2.4 | 举椅 0.8 秒后按原方向判定，命中必倒，挥空自己减速 12 米/秒 |
| wrench 扳手 | 1.65 / 1.45 | 18 | 1.2 | 额外扣最多 20 氮气 |
| cone 路锥 | 2 / 2.4 | 22 | 2 | 套头并反转目标横向操舵 3 秒 |
| fish 咸鱼 | 1.95 / 1.9 | 17 | 1.2 | 额外扣最多 16 体力 |
| glove 弹簧拳套 | 3.5 / 2 | 29 | 2 | 横向打得最远 |
| plunger 皮搋子 | 2.45 / 2.1 | 24 | 2.4 | 吸住车尾牵引 3 秒，借尾流加速 |
| broom 扫帚 | 2.85 / 2.6 | 24 | 1.8 | 低扫减速 5.5 米/秒 |
| fan 折扇 | 2.1 / 1.65 | 13 | 1 | 低消耗推开对手 |
| flykick 飞踢借力 | 2.5 / 2.6 | 28 | 2 | 横向踹出，护栏和车流按真实碰撞判定 |
| oil 机油桶 | 后方 1.6 | 32 | 3.6 | 持续 6 秒，可让多名车手各打转 1.25 秒 |
| banana 香蕉皮 | 后方 1.6 | 18 | 2 | 持续 10 秒，首辆压中的车打转 0.9 秒后恢复 |

- 格挡手持武器有 40% 概率反抢，按比赛种子和交手双方确定。夺到武器后 0.4 秒自动按原方向打回原主，能躲能挡，不会再次被抢。拳脚、弹簧拳套和地面陷阱不可夺。原主 3 秒内不能再掏出同一件，见 `lost` 数组。
- `swing` 显示正在蓄力或即将反击的动作、方向、剩余时间及反击目标。期间不能另行攻防。路锥的 `reverse` 和陷阱的 `spin` 均以剩余秒数表示。牵引期间双方的 `tow` 标明对方席位，摔车或冲线会提前脱开。
- 陷阱由非零 `kick` 投放，落点向相应侧偏 0.28 米，投放者免疫。`g.traps` 提供身边到前方 120 米内的投放者、类型、位置、横向半径和失效时刻。打滑时降速并失去操控，后车仍可能追尾。

内置车手按距离、体力和最近交手换招。模型车手自己写策略，引擎只执行其提交的动作。旧赛事不添加新招，也不改写成绩。

中文回放的「吐槽」由浏览器按公开事件和模型家族编排，和策略生成的解说、采访分开。手动跟车优先播报选中车手的出招，导播从全场选择互击、防反、击倒和冲线反转。格挡后多久还手按事件时间差计算，只有单一攻击者造成受击摔车时才归因给他。决胜站只在名次积分能明确改变领先方时点出关键名次。拖动回放不会重新请求模型。

### 狂野格斗的货运路况

新建的狂野赛带有 `series.freight = 1`。旧比赛和其他模式沿用各自的车流。司机按当前车速、接近时间和预计横距反应，同一辆货车只受惊一次。货物类型和司机反应可由比赛种子和车手操作复现。

- 同向水果车遇到快速贴近的选手会急刹摇摆，后斗分批掉下 4 个西瓜和 8 个橙子。压中落地的水果会减速、打滑。水果还在轮胎上方时可从下面通过。
- 每连续三站只安排 1 辆对向大运，出现在哪一站、哪段路由种子决定。单站赛也可能全程遇不到。贴近只会触发鸣笛减速，擦过车角或轻碰不会掉货。重卡借道超车时，车速至少 12 米/秒，车手与车头实际相撞、相对速度至少 50 米/秒且横向中心偏差不超过 1 米，才会侧翻，滚下 2 卷钢材或 6 个货桶。翻倒的车仍会挡路，后续碰撞不会重复掉货。
- 钢卷可以连续碾中多辆车。骑行中命中时人车一起被压扁，摔车后分别检测人和摩托。任一被碾中就立即退出本站，得 0 分，不能扶车复赛。锦标赛下一站正常发车。其余车手继续比赛。
- `g.traffic` 中货车有 `cargo`（`fruit`、`coil`、`drum`）、`passing`（有超车路线）、`overturned`（正在侧翻或已倒地）。`g.loads` 提供身后 15 米到前方 140 米内已脱落的货物，包含 `kind`、位置 `s/x/h`、半径 `radius` 和 0.2 秒后的 `nextS/nextX`。
- 回放使用同一条货物轨迹。按 `spill`、`tip`、`scatter` 和 `out` 的 `contact` 定位，钢卷退赛记作 `cause=coil`，`part` 标明 `both`、`rider` 或 `bike`。

### 新建赛事的交锋规则

前车领先 2 至 40 米、横向相差小于 2.5 米时，可借尾流加速补氮，离开后延续 1 秒。侧踢命中损失 15 耐久，减速 3.5 米/秒，并施加横向冲量。成功格挡从本次判定起冷却 2 秒，期间仍可侧踢或加速。已建赛事保留创建时的规则，重写、试跑、跳过和续赛时也沿用原版本。仅内置表演赛随版本更新。

每步策略只读取结算前的公开数据。新规则下车手的 `guardCooldown` 是格挡剩余冷却秒数。`g.points` 按席位给出站前积分。`g.rivals[对手席位]` 记录本届累计命中 `hits`、受击 `taken`、格挡 `blocks` 和被挡 `blocked`。`g.recent` 列出本站最近 6 秒与自己有关的至多 8 次交手，按时间从早到晚排列。`kick` 表示 `seat` 击中 `other`，`block` 表示 `seat` 挡住 `other`。试跑数据不会写入正式比赛。所有反应由原策略计算，无需在比赛过程中请求模型。

### 转向与抓地力

新建赛事使用 `handling=1`。策略仍每 0.2 秒指定一次目标横坐标，`g.me.vx` 和 `g.others` 中各车的 `vx` 是当前横向速度，单位为米/秒，向右为正。引擎每 0.05 秒计算一次轮胎受力。反向转把时，车会先减小原方向的速度，再向另一侧移动。静止打方向不能平移，弯道、雨雪、磨损和侧风都会影响走线。转向和制动共享可用的抓地力。耐力赛申请进站后先减速靠右，停稳才开始计时整备。

新比赛在每个车手采样的末尾记录 `vx`。`course.contacts` 按接触时间记录秒数、席位、里程、横坐标、碰撞前后车速和碰撞前后横向速度。同一策略步内可以记录多次接触。已创建的锦标赛继续使用原规则。

### 车辆碰撞和复位

新建赛事通过 `collisions` 标记启用碰撞规则。摩托之间按椭圆车身求首次接触时间和法向冲量。与来车的相对速度和横向重叠决定撞击强度。来车受撞后减速，2 秒内恢复巡航速度，策略、地图和画面读取同一条轨迹。公开的 `g.rails` 列出前方 320 米内的护栏段，每段有起止里程 `start`、`end` 和左右方向 `side`（左 −1，右 1）。车心横向达到 ±6.86 米时按所处路段判定碰栏或冲上砂砾路肩。

带 `impact` 标记的新比赛按撞击偏心距与冲量计算对向车辆的侧滑和偏航，记录为 `kicks`。偏航会扩大横向碰撞范围。摔车时还会纳入可能经过的行驶车辆，后续制动或再受撞会更新摔车轨迹。旧版 `handling` 存档在回放时按最后一次撞击估算车身摆动，分开穿入车身的车手和摩托，保留原始事件与成绩。

严重碰撞、同时被两名对手从同侧踢中或耐久归零都会导致摔车。倒地期间不调用策略。摩托和车手分别落地、滑行直至停稳，车手自动起身并跑回摩托，扶正上车，耐久恢复后从静止起步。复位时间由落点和距离决定。无人摩托滑过终点不能直接得分，重新上车后才判定完赛。

新建比赛同时记录 `ragdoll` 版本。服务器按接触时间结算。摔车时，Rapier 以 120 Hz 模拟车架、轮胎等组成的单个复合刚体，以及由关节连接的 15 个车手刚体。局部路面、护栏、撞击的来车和先倒下车手的轨迹提供接触面。连撞会限制额外的向上速度和旋转速度。没有此标记的赛事保留原有规则，试跑、跳过失败席位和中途续赛也沿用建赛时的版本。

扶车前，后车仍可能撞上倒地摩托。服务器沿 30 Hz 轨迹分段检测接触，记录 `pileup`，并把新冲量作用于被撞摩托。策略可读取 `g.wrecks` 中附近倒地摩托的席位 `seat`、里程 `s`、横坐标 `x` 和预计距离扶车的秒数 `remaining`。摩托再次被撞走时，车手会改变回追方向。

`fall` 事件保存撞击时刻、肢体和车身姿态、触地、起身、回追及复赛时间。回放按比赛时间插值，依据俯卧、仰卧或侧卧姿态过渡到撑地、起身和扶车动作。回追和推车按移动距离计算步幅。扶车时按轮胎、车把和车身相对地面的最低点调整车身高度。

新建比赛还会记录 `soft`。发生碰撞时，服务器在车体局部坐标系中以 180 Hz 求解共旋有限元软体。汽车用 990 个四面体，摩托用 120 个。底盘内部有固定支点，撞击物按等效质量、接触位置和法线速度加载。车身可以回弹，超过材料屈服阈值会留下塑性形变。来车的回弹参与车速结算，车头横向七个采样点的压溃量用于更新接触面和后续碰撞判定。摩托的护栏擦撞、追尾和翻滚落地按时间顺序累积形变。行驶和摔车仍由道路运动与复合刚体求解，车损不会额外扣减极速。

`state.deformation` 按来车序号和车手席位保存本站车损。每个关键帧按毫秒以下精度记录比赛秒数，位移相对于完好车体，以毫米为单位稀疏存储。浏览器插值后驱动车壳、灯组、轮毂和前叉，薄板褶皱按局部压缩量细化。倒拖到碰撞前或换站时复原。旧回放缺少软体数据时仍使用原有撞击记录，不重新结算成绩。

新建赛事还带有 `reactions` 标记，试跑和跳过失败席位后沿用相同规则。旧赛事保留原版本。

- 对向车按每步开始前的位置判断危险。司机在预计不到 0.78 秒接近时可能鸣笛、闪灯、制动并横移避让 0.54 米。近距离跟车在约 0.4 秒后跟刹。碰撞求解、模型视野、雷达和实景都按相同的制动与回正曲线取样。
- 加长赛道的比赛带有 `extended` 标记。对向车辆会为起身、回追和扶车预留空间。同车道的让行区重叠时合并，后车依次停车和起步。来车的 `waits` 记录制动时间、初速度、停稳时间、停车位置和起步时间。排队车辆也参与倒地摩托被再次撞飞时的碰撞计算。
- 车手会下脚尝试稳住侧滑，连续冲击导致的车把摆动可能引发摔车。冲击强度影响起身和点火耗时。重摔第一次点火失败，0.6 秒后重试。重摔后若停在距终点 12 米以内且尚未过线，车手改为扶车后以每秒 2.25 米推行，按实际到线时刻计分，仍受本站限时约束。
- `fall` 的 `run`、`lift` 和 `mount` 相对碰撞时刻计时。`ignition`、`push`、`cross` 和 `end` 使用本站绝对秒数，可直接对齐回放。

## 离线验证

从仓库根目录执行。服务端需要 Node.js 和 `tools/web` 锁定的 Rapier 依赖。首次安装使用 `npm ci --prefix tools/web`。浏览器测试使用隔离的站长、临时数据库和模拟模型传输，要求安装 Playwright 与 Chrome。

```sh
.venv/bin/python -m unittest -q checks.test_moto checks.test_moto_handling
node --test checks/moto-{combat,motion,recovery,traffic}.mjs
PYTHON="$PWD/.venv/bin/python" TEST_PACK=1 node --test checks/moto-browser.mjs
```

修改引擎或内置车手后，需确认表演赛与实际脚本仍然一致。需要同步表演赛时，使用以下本地命令重新生成，再运行上述测试。

```sh
.venv/bin/python - <<'PY'
import gzip
import json
from games.moto import engine, policies
from games.moto.runner import MotoManager

seats = list(MotoManager.default_models())
state = engine.initial(MotoManager.default_seed, seats, 1)
race = MotoManager.simulate(state, {s: policies.local_code(s) for s in seats})
assert all(r["time"] for r in race[0]["scores"][0])
raw = json.dumps(race, ensure_ascii=False, separators=(",", ":")).encode()
(policies.HERE / "exhibition.json.gz").write_bytes(gzip.compress(raw, mtime=0))
PY
```

## 回放与美术素材

骑行服沿人体截面生成，车手共用裁片网格。转身和俯身时，肩背的褶皱随躯干转动。肘、膝弯曲时按肢体伸展程度混合褶皱形状与法线。手套随握把和手势切换指形，护膝随小腿转动。摔车落地后按回放记录的侧身方向或摔车方向逐渐显出擦痕，拖动进度条会同步还原。

胸背和四肢共用缝线、打孔和粗糙度贴图。背号和模型标志使用颜色贴图的透明通道区分印花与底布。皮革、织物、肩甲和印花分别计算反光与湿润效果。皮纹加载失败时使用平面法线，保留裁片与缝线。

摩托的胎纹随轮速调整过滤强度，湿路会改变胎面和座垫的反光。两侧尾灯独立响应刹车和车损，喷焰跟随排气管偏移。头盔外壳与烟色镜片共享赛道反射，细小水珠只扰动外层高光。三种公路车辆由 `coachwork.js` 生成。支持 HDR 的桌面端从跟拍车位采集 128 像素的立方体环境贴图，行驶中分帧更新各面，大幅跳转或倒放时刷新六面。车漆和镜片按表面粗糙度混合局部反光与天空环境光，近处骑行服使用同一贴图估计周围的反射光。桌面 HDR 渲染将人车轮廓写入颜色缓冲的透明通道，避免路边的速度模糊拖过并排的车手。移动端省略额外的立方体采集和速度模糊。

回放在相邻采样和实际接触点之间按位置与速度做三次插值。车头朝向跟随行驶方向，倾角取决于道路曲率、速度和横向加速度。开局和近身攻击只驱动车手动作，车身沿物理轨迹行驶。旧录像缺失横向速度时，仅在显示时平滑异常位移，保留碰撞、落地、复位和冲线记录。拖动进度条不改变赛果。

车手回头、受击、挑衅、压弯擦地、点火和赛后动作由赛况驱动。车身刮痕、后视镜和尾灯破损、排气变形、护栏凹陷等按接触时间和方向重建。观众、路边动物、气流、积水飞溅和泥印只影响表现，不额外改变抓地力、判罚或模型输入。

比赛默认静音，首次开启声音时按需加载原创合成音效和配乐。调音台分别保存主音量、引擎、环境、动作音效和背景音乐的设置。跟拍车手的引擎随车型、挡位和负荷变化，收油时排气回火，轮胎摩擦声随弯道曲率和横向加速度变化。轿车和重型车使用不同的引擎声，鸣笛、擦肩气流和碰撞按相对方位混音。海浪、桥索风声、林鸟、风沙、雨雪、雷声和路边观众随赛道与位置变化。海岸和森林、雨夜和雪地、沙漠和峡谷各有一首主题曲。近身缠斗、加速和最后冲刺会增强配乐，重击时音乐短暂降低，赛后镜头使用独立尾奏。暂停、拖动进度条或切到后台会停止发声。

沥青、轮迹、裂缝、标线和积水共用赛道坐标。雨夜街区和雷雨山路根据主车处的坡度渲染一次低分辨率镜像，混合强度由积水深浅、法线和视角决定。高空机位省略此渲染，移动端将镜像宽度限制在 336 像素。路灯沿街分布，只有附近的四盏参与动态照明。森林按 112 米分段裁剪，近处分别构建枝叶、树干和林下植被，远山用成组树冠补全林线。新贴图按赛道加载，在当前页面内复用。

骑行服、路面、林地和峡谷使用 [Poly Haven 的 CC0 扫描材质](https://polyhaven.com/license)，已转为 WebP 随游戏分发。

- [Leather Red 02](https://polyhaven.com/a/leather_red_02) 用于骑行服[皮革微表面法线](../public/games/moto/leather_red_02_nor_gl.webp)。
- [Asphalt 04](https://polyhaven.com/a/asphalt_04) 用于沥青颜色、法线、[环境遮蔽与粗糙度](../public/games/moto/asphalt_04_arm.webp)。
- [Forest Ground 04](https://polyhaven.com/a/forest_ground_04) 用于林地[颜色](../public/games/moto/forest_ground_04_diff.webp)和[法线](../public/games/moto/forest_ground_04_nor_gl.webp)。
- [Cliff Side](https://polyhaven.com/a/cliff_side) 用于砂岩颜色和法线。
- [Sandy Gravel 02](https://polyhaven.com/a/sandy_gravel_02) 用于路肩砂砾。

车手、摩托、公路、护栏、来车、沿途商铺、电线杆、热气球和路面标线由 Three.js 与 Canvas 在运行时构建。下列静态贴图由内置 imagegen 生成并转为 WebP。大厅封面取自实际赛道渲染。

### [山谷远景](../public/games/moto/sierra.webp)

```text
Use case: photorealistic-natural. A cinematic panoramic background texture for an original open-air high-speed desert motorcycle racing game. Ultra wide 3:1 panoramic aspect ratio, maximum native resolution. An extraordinarily realistic clear landscape photograph from the valley floor in the wild Baja peninsula of Mexico in late afternoon. Top 65 percent luminous vast rich azure blue sky, high white sunlit cumulus clouds scattered across the sky with beautiful scale, airy wispy streaks. A gentle pale warm bloom at far upper right from the sun OUT OF FRAME. Lowest 35 percent distant rugged sunlit volcanic mountain range and a distant layered reddish sienna mesa canyon valley, amber sandstone striations, distant blue atmospheric haze separating the ridges, peach highlights and cool shadow contrast. Largest distinct peak left of center, low saddle center. Deep focus, infinite distance, high dynamic range, extreme lifelike geological detail, HDR, clear air, vivid natural travel photography. Composition absolutely all far scenery, no foreground at all. Absolutely NO road, no traffic, no vehicles, no people, no city or structures, no plants near camera, no writing, no overlays, no borders or UI, no lens flare, no frame. This is a background skybox plate only.
```

### [沙漠植被和岩石](../public/games/moto/baja.webp)

```text
A square game vegetation atlas on transparent background, four separate ultra photorealistic nature photographer cutout assets arranged in an exact evenly spaced 2 columns x 2 rows grid. Each asset centered inside its quadrant leaving small transparent margins on all sides. No overlap and no clipping. All viewed from the side at ground level in the sunlit Baja Mexico desert. Beautiful warm late afternoon sunlight from the upper right, detailed natural leaves, vivid natural colors, high detail accurate silhouettes, no ground plane. Upper left quadrant: one spreading mature green desert mesquite tree, airy fine small green leaves in a wide multilayered crown, visible gnarled trunk underneath. Upper right: a group of three tall upright branching multi arm green saguaro cacti of varying heights, fluted ridges. Bottom left: One dense round grouping of spiky blue green agaves, sunlit straw colored dry brush and a few yellow wildflowers with realistic thin blades. Bottom right: a large grouping of angular orange sienna sandstone boulders sharply stratified, weathered cliffs and small rocks. All isolated on alpha, each separate item with space all around. Textures for realistic 3D racing game. No borders, grid lines, text, people, labels, background or drop shadows.
```

### [针叶、灌木与林下草丛](../public/games/moto/canopy.webp)

```text
A production vegetation texture atlas, square image with genuinely transparent alpha, made of 4 separate photorealistic plant cutouts centered individually in an evenly spaced 2 by 2 grid. Each plant fills its quadrant with small clear margins on all sides, no overlap or clipping. Extreme botanical realism, natural muted forest greens with slight color variation, flat diffuse outdoor daylight, fine irregular silhouettes, high resolution. UPPER LEFT is a single wide heavy Norwegian spruce bough with multiple densely needled fan-shaped side branchlets. Seen flat from above, cut base at bottom center of its quadrant, long central twig pointing straight to the top, dark green silvery needles radiating out. UPPER RIGHT is the same spread of fir boughs with uneven clumps of fresh alpine snow dusting the needles from above, stem points down and all tips radiate up. LOWER LEFT is a whole wild roadside alder shrub, airy green sunlit leaves on a mass of brown twisted branches, seen in elevation at ground level, wider than tall. LOWER RIGHT a wide dense clump of wild mountain grasses with straw-colored seed heads interspersed with a few tiny white flowers, many thin wisps, side elevation, no soil. All 4 distinct separated assets on transparent alpha. No scenery, ground, shadows, vignette, words, labels, borders, frames, grid lines, background, icons, or objects from other quadrants.
```

### [针叶林线、覆雪林线与阔叶树](../public/games/moto/treeline.webp)

```text
A professional square vegetation texture atlas on genuinely transparent alpha, for an original high fidelity 3D environment. Four beautiful fine detailed natural photo cutouts arranged in a precise, even 2x2 grid. In each quadrant a complete separate botanical subject framed with a narrow fully transparent margin all around it. Never touch the next image. FRONT VIEW straight level, realistic diffuse daytime lighting, very subtle contrast, no shadows on the ground, each trunk base visible. The top left quadrant: a dense GROVE of three or four tall naturally irregular alpine conifers on a common ground line, some with bare trunks, asymmetrical canopy, drooping needles, forest green forest firs of varied height. Top right quadrant: grove of tall alpine firs draped in heavy fresh powder snow on boughs, on a common ground line, side-lit, cool blue shadows in snow, varied heights. Lower left quadrant: a beautiful tall deciduous mountain aspen with a branching pale trunk and an uneven crown of sunlit yellow-green leaves and grey-green dense foliage. Lower right quadrant: one spreading mature dusty green mesquite tree with gnarled brown multiple branches, airy open sage green feathery foliage at tips, arid and natural. Each cutout fills its quadrant as much as possible without clipping. Transparent between individual branches. No vignettes or halos, no landscape, no roots, no textures behind them and no sky, no ground plane, grass, labels, people, frames, border or grid.
```

### [高山远景](../public/games/moto/ridge.webp)

```text
A wide 3:1 panoramic skybox background photograph for an original open-road racing simulation. Photographic alpine mountain landscape seen from the floor of a wooded valley. EXACT composition: the top 70 percent of the image is a vast natural daylight sky, pale blue near horizon and desaturated deeper blue at the top with broken banks of layered grey-white cumulus clouds, delicate wisps and atmospheric moisture, and a patch of clear blue. Small fluffy clouds on horizon. The bottom 30 percent is a sweeping chain of very distant alpine granite peaks and a saddle of deep green evergreen forested mountain slopes. A distinctive sharp main summit off center with seams of snow in the gullies, rich detail on eroded rock, receding layers of mountains separated by blue luminous haze. Side-light filtered through broken clouds, soft patches of warm light on slopes. Extremely realistic sharp natural mountain photography, deep focus, subtle atmospheric perspective, absolutely no oversaturation or illustration. No sun in frame, no foreground, no near trees or buildings, no roads, no lakes, no people, no signs, no text or borders. Horizon level.
```

### [夜间店铺和楼宇立面](../public/games/moto/district.webp)

```text
A professional square architectural facade texture atlas for an original 3D driving game, made of EXACTLY FOUR uniform rectangular photographic building texture samples packed in an exact 2 by 2 grid. Breathtaking real night urban photography, tack sharp aged physical materials, flat front-facing orthographic elevations, absolutely parallel vertical and horizontal lines, no perspective or corner views. Each square filled to its edges with facade, all four quadrants touch exactly, no gutters or frames. Upper left square a detailed modern deep navy glass office skyscraper curtain wall, a repeating grid of around 10 floors of narrow elegant cool blue-gray office windows with visible white fluorescent strips, venetian blinds, indoor ceilings and desks, only some rooms lit, most windows dark with night city reflections. Upper right square dense modern apartment building facade at night, a regular stack of 8 floors of slightly weathered concrete balconies with glass railings, deep shadow and random tungsten-lit interiors, AC units, curtains and plants. Lower left quadrant a warm amber glow late night commercial corner cafe facade strictly front view, two stories with many large illuminated windows divided by dark metal frames, espresso counters and furniture visible inside, striped fabric awning, wet red brick, vintage warm incandescent details. Lower right quadrant a dark contemporary blue steel and glass two-storey street shop facade with an inset entrance trendy motorcycle showroom, bright cool cyan lighting strips over door, workshop objects behind lit windows, subtle touches of deep red neon. No sky, no rooftop, no ground, no people, no cars, no typography, NO lettering, branding or signs. Every quadrant is a flat detailed real-world photo for UV mapping, cropped flush at the facade edges.
```

### [山间木屋与沙漠沿街建筑](../public/games/moto/village.webp)

```text
Create a square high definition photographic building facade texture atlas for an original 3D racing game. Exact evenly spaced 2x2 grid of FOUR edge-to-edge square photographs of realistic sun-faded roadside buildings, flat front elevations only. Orthographic architectural material scans in diffuse daylight, strictly parallel horizontal and vertical lines, no perspective. Every quadrant completely filled with textured wall from pavement level to just below the eaves, no roofs, no sky, no ground, no trees, no people, no vehicles, no legible text or brands. TOP LEFT Mexican desert adobe workshop facade, weathered pale ochre stucco with hairline cracks and stains, large faded muted green corrugated roller garage door, wooden side door and two narrow dirty windows, exposed electrical conduits. TOP RIGHT sun-faded turquoise painted two-story stone and plaster house, deep-set multipane windows, wooden shutters, wrought iron grilles, electric meter, grime and warm cream trim. BOTTOM LEFT alpine mountain lodge facade, rough-hewn dark brown plank timber top floor with carved wooden balcony, irregular warm granite stone masonry lower walls with 3 windows and timber entry door. BOTTOM RIGHT second mountain village house facade, pale weather-stained cream plaster two stories, small windows with charming muted red wooden shutters, flower boxes, downspouts, aged gray stone foundation. Aim for maximum photographic realism, natural colors, fine surface detail, soft ambient shadows. NO border, no gaps, no margins or dividing lines. No labels. Each facade exactly the same square dimensions.
```
