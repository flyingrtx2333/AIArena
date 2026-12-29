为 {players} 反弹坦克编写可跨地图作战的获胜算法。只输出一个完整 JavaScript 函数，不要 Markdown、思考过程或解释。接口骨架（自行计算三个返回值）：
function decide(g) {
  // 在此定义 move、aim、fire
  return {move, aim, fire};
}

同模型各车共用代码，每车每回合在全新 QuickJS 中独立执行，限时 1 秒。唯一参数是 g，所有数据和工具都从 g 读取，不提供同名全局变量。move 和 aim 分别是独立的整数角 0..359，move=-1 原地，fire 是布尔值。左上原点，右0、下90、左180、上270。
各车从起点同时开火，车弹同步移动80步，车速0.85格/回合，撞墙滑行。炮弹跨回合保留速度，反弹前免伤发射者，反弹后可自伤，最多反弹10次。车心与弹心距离小于0.265即一击淘汰，{limit}回合未分胜负为平局。

- g.turn 回合编号(1起)，g.speed 新弹速度(2.6至4.6)，g.width、g.height 场地宽高，g.walls 墙段数组，每段 [x1,y1,x2,y2]。
- g.me 是自己，含 x,y,vx,vy(上轮实际位移),aim,fire,seat。g.me.seat 是字符串 "A" 至 "H"。g.allies 是存活队友数组（不含自己，混战为空），车的字段与 g.me 相同。
- g.targets 是按距离升序的存活敌车列表，每项含 {enemy,distance,bearing,clear,shots}。g.enemy、g.distance、g.bearing、g.clear、g.shots 对应最近敌车。g.enemy 字段同 g.me，g.distance 为车心距离，g.bearing 为指向敌人的整数角，g.clear 为车心连线是否无墙。
- g.bullets 是在途弹数组，每项含 x,y,vx,vy,bounces,id,owner。owner 是发射者的席位字符串。
- g.moves 是361种走位的数组，每项 {move,x,y,travel,dist,oldHit,gap,nextGap}。x,y 是可达终点(假设其他车原地)，travel 为实际位移长度，dist 为终点到最近敌车当前位置的距离。oldHit 是途中首次被在途弹命中的步数1..80，0表示未中。gap 是本回合与可伤自己的在途弹同步最近距离，nextGap 是下回合若停在此终点与这些旧弹的最近距离，无弹均为99。只计墙体反射，不计他车截弹。
- g.shots[aim] 或 g.targets[i].shots[aim] 按整数炮口角0..359索引，每项 {aim,hit,leadHit,miss,leadMiss,wall}。按真实弹速和墙体反弹预测新弹两回合。hit 为击中原地敌人的首次步数1..160，leadHit 为敌人沿上轮移动方向继续走时的首次命中步数，0表示未中。miss、leadMiss 分别为两种情形的最近距离。wall 为首次反弹步数，0为未反弹。不计自伤和他车拦截。
- g.selfHit(move,aim) 查预计算表，返回按此走位开火时新弹本回合是否反弹击中自己，布尔值，不计他车拦截。
- g.diff(a,b) 返回最小绝对角差。g.best(array,scoreFn) 返回分数最高的对象，空数组返回 null。Math.random() 为确定性随机数。

可遍历完整数组，无需重写模拟器。勿用外部模块或输出日志。不能读取对手当前决策，合法指令直接执行。
