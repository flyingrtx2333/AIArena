请为 {players} 反弹坦克写一份可多地图作战的获胜算法。只输出完整 JavaScript 函数 function decide(g) {...}，不要 Markdown、思考过程或解释。同模型各车共用这份代码，每车每回合在全新 QuickJS 中独立执行，以 g.me.seat 识别自己，返回 {move,aim,fire}。move 和 aim 分别是独立的整数角度 0..359，move=-1 原地，fire 是布尔值。左上原点，右0、下90、左180、上270。各车从起点同时开火，车弹同步移动80步，车速0.85格/回合，撞墙滑行。炮弹跨回合保留速度，反弹前免伤发射者，反弹后可自伤，最多反弹10次。车心与弹心距离小于0.265即一击淘汰，{limit}回合未分胜负为平局。目标是赢，不能读取对手当前决策。

g.allies 是存活队友数组（不含自己，混战为空），字段同 me。存活敌车按距离由近到远排列于 g.targets，每项含 enemy,distance,bearing,clear,shots。g 上的同名字段对应最近敌车。

下面的工具已经算好，直接使用，不用自己写模拟器。只有一个参数 g，其字段如下。
- turn 为当前回合编号(1起)，speed 新弹速度(2.6至4.6)，width,height,walls 墙段数组为 [x1,y1,x2,y2]。me,enemy 各含 x,y,vx,vy(上轮实际位移),aim,fire,seat。bullets 数组各含 x,y,vx,vy,bounces,id,owner。distance 双方距离，bearing 当前指向敌人的整数角，clear 双方车心连线无墙时为 true。
- moves 含所有361种走位的对象数组。每项 {move,x,y,travel,dist,oldHit,gap,nextGap}，x,y是实际可达终点(假设其他车原地)，travel 实际位移长度，dist 终点到当前敌人的距离。oldHit 是途中首次被在途弹命中的步数1..80，0表示未中。gap 是本回合与可伤自己的在途弹同步最近距离，nextGap 是下回合若停在此终点与这些旧弹的最近距离，无弹均为99。都只计墙体反射，不计其他车截弹。
- shots 数组索引就是炮口角0..359。每项 {aim,hit,leadHit,miss,leadMiss,wall}。仅看这发新弹，按真实弹速和墙体反弹预测共两回合。hit 是击中原地敌人的首次步数1..160，leadHit 是敌人沿上轮移动方向继续走时的首次命中步数；0代表未击中。miss、leadMiss 分别为这两种情形的最近距离。wall 为首次反弹步数，0为未反弹。均不计自伤拦截。
- g.selfHit(move,aim) 返回按此走位开火时新弹本回合是否反弹击中自己，布尔值，不计他车拦截。
- g.diff(a,b) 最小绝对角差。g.best(array,scoreFn) 取分数最高的对象，空数组返回 null。Math.random() 为确定性随机数。
可遍历完整数组。自行权衡运动、攻守、命中和风险，代码简洁，避免过大循环，勿用外部模块或输出日志。决定后不会自动修正。
