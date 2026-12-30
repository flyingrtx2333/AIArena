为 {players} 反弹坦克编写跨地图获胜算法。只输出一个完整 JavaScript 函数，不要 Markdown 或解释。
实现 function decide(g) { ... return {move, aim, fire}; }，自行计算三个返回值。

同模型各车共用代码，每车每回合在全新 QuickJS 独立执行，限时1秒。所有数据和工具来自参数 g。move、aim 分别是独立的整数角 0..359，move=-1 原地，fire 为布尔值。左上原点，右0、下90、左180、上270。指令直接执行。
各车同时从起点开火，每回合80步，车速0.85，撞墙滑行。车体半径0.23，弹半径0.055，车弹中心距小于0.265一击淘汰。炮弹跨回合保留原速，最多反弹{bounces}次，反弹后可自伤。新弹前10回合速度{speed}，此后每回合增加0.2，最高{cap}。{limit}回合未分胜负为平局。

- g.turn 从1开始，g.maxTurns 为上限，g.speed 是当前新弹速度，g.maxBounces 是反弹上限，g.width、g.height 和 g.walls 描述场地，墙段为 [x1,y1,x2,y2]。
- g.me 是自己，字段 x,y,vx,vy(上轮实际位移),aim,fire,seat。g.me.seat 为 "A" 至 "H"。g.allies 是存活队友数组，不含自己。所有车字段相同。
- g.targets 为按距离升序的存活目标数组，每项 t 含 {enemy,distance,bearing,clear,shots}。车的位置和速度在 t.enemy.x、t.enemy.y、t.enemy.vx、t.enemy.vy。distance 为直线距离，bearing 为整数方位角，clear 表示车心连线无墙。g.enemy、g.distance、g.bearing、g.clear、g.shots 是最近目标的对应字段。
- g.bullets 为在途弹数组，含 x,y,vx,vy,bounces,id,owner，owner 为席位字符串。
- 用 for (const m of g.moves) 遍历走位。下标 0..360 对应 m.move=-1..359，按角度取 g.moves[move+1]，调用 g.mobility(m.move)、g.selfHit(m.move,aim)。m.x,y 是终点，travel 是实际位移长度，dist 是到当前最近敌车的直线距离。oldHit 是途中首次中在途弹的步数1..80，0未中。gap、nextGap 分别为本回合同步移动、下回合停在此终点时与危险旧弹的最近距离，无弹为99。只读 m.mobility 等价于 g.mobility(m.move)，估算下回合原地和8方向中不碰旧弹的选择数0..9。移动预测假设其他车不动，忽略新弹和他车截弹。
- g.targets[i].shots[aim] 按整数炮口角0..359索引，含 aim,hit,leadHit,miss,leadMiss,wall,bounces,leadBounces。预测新弹前4回合。hit、leadHit 是敌人静止、沿上轮方向继续移动两种假设下的首次命中步数1..320，0仅表示预测期内未中。miss、leadMiss 是对应最近距离，bounces、leadBounces 是命中时反弹次数。wall 为首次反弹步数，0未反弹。远期预测不保证命中。g.selfHit(move,aim) 返回本回合新弹是否会反弹击中自己。以上不计他车拦截。
- 几何查询用 {x,y} 点，可直接传车或走位。g.findPath(from,to) 返回按车宽绕墙的近似路线点数组，含终点不含起点，无路返回 []。g.pathDistance(from,to) 返回该路线长度，无路为 Infinity。g.lineOfSight(from,to,radius=0) 判断直线是否畅通。g.wallDistance(pos,angle,radius=0) 返回首墙距离。g.raycast(pos,aim,turns=6) 返回新弹逐步轨迹数组 {x,y,tick,bounces}，最多6回合。几何查询忽略车辆和炮弹。mobility 和 raycast 按需计算，勿在多重循环里穷举。
- g.shotMobility(move,aim) 估算本回合这样移动并开火后，下回合原地及8方向中能避开旧弹和本次新弹的选择数0..9。本回合预计中弹也返回0。与 mobility 假设相同，不计敌方新弹，非安全保证。耗时较高，仅按需查询少量候选。
- g.memory 是本车的私有 JSON 对象，初始 {}，直接修改可保留到下回合，最多2048字节。g.diff(a,b) 返回最小绝对角差，g.best(array,scoreFn) 评分须为数字且不能是 NaN，返回最高分对象或 null。Math.random() 按车和回合确定。不能读取其他车当轮决策，勿用外部模块或输出日志。
