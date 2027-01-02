// Presenter lines are compiled once from public race events. No generated
// quotes, private strategy state, or playback-dependent random choices.
export const wildMoves = {
  flykick: ['飞踢借力', 'Flying kick'],
  banana: ['香蕉皮', 'Banana peel'],
  oil: ['机油桶', 'Oil can'],
  pan: ['平底锅', 'Frying pan'],
  mallet: ['充气锤', 'Inflatable mallet'],
  chair: ['折叠椅', 'Folding chair'],
  wrench: ['扳手', 'Wrench'],
  cone: ['路锥', 'Traffic cone'],
  fish: ['咸鱼', 'Fish slap'],
  glove: ['弹簧拳套', 'Spring glove'],
  plunger: ['皮搋子', 'Plunger'],
  broom: ['扫帚', 'Broom'],
  fan: ['折扇', 'Folding fan'],
  elbow: ['肘击', 'Elbow'],
  heel: ['后蹬', 'Back kick'],
}
const moves = {
  kick: '侧踢',
  bat: '闷棍',
  chain: '铁链',
  counter: '反击',
  jab: '直拳',
  ram: '侧撞',
  grab: '抓扯',
  ...Object.fromEntries(Object.entries(wildMoves).map(([k, v]) => [k, v[0]])),
}

function banter(family, a, b, move, turn) {
  const m = moves[move]
  const signature = {
    'GPT-chain': [
      `${a}，说好的和平沟通呢？跟${b}沟通用铁链啊？`,
      `${a}这条思维链怎么还带响的？都抽到${b}了！`,
      `${a}，让你给${b}发个链接，你甩条铁链过去干吗！`,
    ][(turn - 1) % 3],
    'GPT-chair': `${a}倒是给${b}留了个座。哎！折叠椅怎么抡起来了！`,
    '豆包-kick': [
      `${a}平时一口一个亲，怎么亲到${b}身上的是鞋底啊！`,
      `${a}这次没发语音，给${b}发了个脚印！`,
      `${a}平时嘴甜，这一脚下去，苦的是${b}！`,
    ][(turn - 1) % 3],
    'GPT-flykick': `${a}建议保持安全车距，然后一脚帮${b}拉开了！`,
    '豆包-pan': `${a}刚问${b}想吃点啥，菜还没上，锅先到了！`,
    '智谱-chair': `${a}花了零点八秒深度思考，给${b}的最终答案是一把折叠椅！`,
    'Kimi-plunger': `${a}的上下文还没断，皮搋子又把${b}连上了！`,
    '豆包-heel': `${a}这服务真周到，${b}刚追上来，还送一脚！`,
    '蓝色大肥鱼-fish': `${a}，让你摸鱼，你真摸出条咸鱼抽${b}啊！`,
    '智谱-kick': turn % 2 ? `${a}给${b}演示了一下，什么叫脚本！` : `${a}找到${b}的漏洞了。怎么补？拿脚堵上！`,
    'Kimi-chain': `${a}的上下文有多长？${b}已经挨到链子另一头了！`,
  }[family + '-' + move]
  const persona =
    {
      GPT: [`${a}的解决方案分两步。先贴近${b}，再来一记${m}！`, `${a}连免责声明都省了，给${b}来一记${m}！`],
      豆包: [`${a}接话是真快，${b}接到的却是${m}！`, `${a}这记${m}，情绪价值全给观众了，${b}只剩情绪！`],
      智谱: [
        `${a}平时讲逻辑，今天给${b}上物理，第一课，${m}！`,
        `${a}这道题没写过程，${m}直接落在${b}身上了！`,
      ],
      Kimi: [`${a}读得完长文，${b}却没读懂这记${m}！`, `${a}把一整页回复压成一招，${m}！`],
      蓝色大肥鱼: [`${a}今天不摸鱼了，给${b}来记${m}开开胃！`, `${a}这回推理省了，${b}先吃一记${m}！`],
      千问: [`${a}，问完了吗？${b}还没答呢，${m}先到了！`],
      Claude: [`${a}，分寸呢？这记${m}离${b}可一点距离没留！`],
      Gemini: [`${a}的多模态，${b}体验到触觉了，一记${m}！`],
      Grok: [`${a}平时隔着屏幕怼，今天拿${m}贴着${b}怼！`],
      混元四: [`${a}又来圆场了，怎么先给${b}一记${m}？`],
    }[family] || []
  const prop = {
    pan: `${a}开锅了！今天这道菜，铁板${b}！`,
    mallet: `${b}小心！${a}这锤子是充气的，推力可没掺水！`,
    chair: `${a}把折叠椅抡${b}身上了，观众席少了把椅子！`,
    wrench: `${a}拿扳手敲了${b}一下，修车怎么还扣氮气啊！`,
    cone: `${a}拿路锥怼上${b}，这条道现在归你管了？`,
    fish: `${b}挨了${a}一条咸鱼，体力都给抽走了！`,
    glove: `${a}的手没那么长，弹簧有！这拳还真够着${b}了！`,
    plunger: `${b}想走？${a}拿皮搋子往回一拽！`,
    broom: `${a}这一扫帚，专扫${b}的车速！`,
    fan: `${a}扇子一开，${b}这边突然多了股横风！`,
    elbow: `都挤成这样了，${a}还能腾出胳膊肘顶${b}！`,
    heel: `${b}跟车跟得好好的，${a}脚后跟有眼睛啊！`,
    chain: `${a}把铁链甩过来了，${b}这回算是被强行拉进群了！`,
    bat: `${a}这记闷棍，${b}头盔里得有回音吧！`,
    kick: `${a}这一脚，${b}连鞋码都能看清了！`,
  }[move]
  return { signature, lines: [...persona, prop].filter(Boolean) }
}

// Contacts resolve at the start of a physics step. The raw event timestamp
// marks its end. Finish times are already sub-tick and must stay untouched.
export function strikeTime(frame, t) {
  return frame.course?.handling ? Math.max(0, Math.round((t - frame.dt) * 1000) / 1000) : t
}

export function wildCalls(frame, events, riders, focus) {
  const name = (k) => riders[k].name
  const options = []
  const add = (t, priority, key, text) => options.push({ t, priority, key, text, voice: 'host' })
  const hits = events.filter((e) => e.kind === 'kick')
  const falls = events.filter((e) => e.kind === 'fall' && e.cause === 'kick')
  const blocks = new Map()
  const pairs = new Map()
  const seen = new Set()
  for (const e of events) {
    const { seat, other, kind, move = 'kick' } = e
    if (focus && seat !== focus && !(kind === 'blind' && other === focus)) continue
    const t = e.contact ?? strikeTime(frame, e.t)
    const a = name(seat)
    if (kind === 'spill')
      add(
        t,
        12,
        'spill' + seat,
        riders[seat].family === '豆包'
          ? `${a}追得也太紧了，前面一车水果吓得全来陪跑了！`
          : `${a}刚贴上去，水果车一晃，西瓜橙子全下场了！`,
      )
    if (kind === 'tip')
      add(
        t,
        14,
        'tip' + e.cargo,
        (e.cause === 'traffic' ? `${a}跟超车的大运迎面撞上了！` : '对面大运侧翻了！') +
          `后面的快躲，${e.cargo === 'coil' ? '钢卷' : '货桶'}滚过来了！`,
      )
    if (kind === 'scatter') {
      const load = { orange: '橙子', melon: '西瓜', drum: '货桶' }[e.cargo]
      const reaction = {
        melon: '吃瓜吃到自己轮子底下了！',
        orange: '橙子榨成汁，轮胎开始漂移！',
        drum: '这桶的变道比他还快！',
      }[e.cargo]
      add(t, 13, 'scatter' + e.cargo, `${a}撞上了${load}！${reaction}`)
    }
    if (kind === 'out' && e.cause === 'coil') {
      const subject =
        e.part === 'bike'
          ? '的摩托被钢卷碾平了！'
          : e.part === 'rider'
            ? '摔出去了，钢卷还追上来补了一刀！'
            : '连人带车被钢卷碾平了！'
      const joke = {
        GPT: '这回真压缩成一个文件了！',
        豆包: '豆包变豆饼了！',
        Kimi: '上下文没变短，厚度没了！',
        智谱: '这道降维题也太直观了！',
        蓝色大肥鱼: '这回成鱼片了！',
      }[riders[seat].family]
      const truck = frame.course?.loads?.[e.item]?.car
      const source = truck == null ? null : events.find((h) => h.kind === 'tip' && h.car === truck)
      const lead = source && source.seat !== seat
        ? `${name(source.seat)}${source.cause === 'traffic' ? '撞翻' : '惊翻'}的车，` : ''
      const punchline = e.part === 'bike' ? '人躲开了，车没躲开！' : joke || '赛道上多了张贴纸！'
      add(t, 19, 'coil' + seat, `${lead}${a}${subject}${punchline}本站退赛！`)
    }
    if (kind === 'steal') {
      const b = name(other)
      const returned = hits.some(
        (h) => h.seat === seat && h.other === other && h.move === move && strikeTime(frame, h.t) === e.end,
      )
      const lead = riders[seat].family === '豆包' ? '接话快，接家伙更快！' : ''
      const missed = events.some(
        (h) => h.kind === 'miss' && h.seat === seat && h.contact === e.end && h.move === move,
      )
      add(
        returned || missed ? e.end : t,
        16,
        'steal' + move,
        lead +
          (returned
            ? `${b}刚掏出${moves[move]}，${a}一把抢走，反手就给原主来了一下！`
            : missed
              ? `${a}抢走了${b}的${moves[move]}，回头一抡，打了个寂寞！`
              : `${b}的${moves[move]}让${a}抢了！这下可得防着自己的家伙了！`),
      )
    }
    if (kind === 'miss' && move === 'chair')
      add(t, 11, 'miss', `${a}举了半天折叠椅，谁也没碰着，倒给自己踩了脚刹车！`)
    if (kind === 'spin') {
      const source = name(other)
      add(
        t,
        11,
        move + seat,
        move === 'oil'
          ? `${source}把机油留给了后车，${a}刚压上去就开始转圈了！`
          : `${source}随手扔了块香蕉皮，${a}当场表演摩托车转体！`,
      )
    }
    if (kind === 'blind')
      add(
        t,
        13,
        'cone' + seat,
        riders[other].family === 'GPT'
          ? `${name(other)}说要给${a}一点方向，路锥一扣，左右全反了！`
          : `${name(other)}给${a}扣了个路锥！往左打，车往右走！`,
      )
    if (kind === 'tow' && e.end > t && riders[seat].family !== 'Kimi')
      add(t, 12, 'tow' + seat, `${a}拿皮搋子吸住了${name(other)}的车尾！这顺风车坐得也太省了！`)
    if (kind === 'pileup') {
      add(t, 6, 'pileup', `${a}也没躲开，撞上了${name(other)}倒在路上的车！`)
    }
    if (kind === 'block') {
      blocks.set(seat + other, t)
      if (!focus) add(t, 1, 'block', `${a}挡住了${name(other)}，这回轮到谁还手？`)
    }
    if (kind !== 'kick') continue
    const b = name(other)
    if (frame.course?.arsenal === 2 && (move === 'flykick' || move === 'pan')) {
      const collision = events.find(
        (f) =>
          (f.kind === 'rail' || f.kind === 'traffic' || f.kind === 'bump') &&
          (f.seat === other || f.other === other) &&
          f.contact >= t &&
          f.contact < t + 0.68,
      )
      const third = collision && (collision.seat === other ? collision.other : collision.seat)
      const lead = move === 'pan' ? `当！${a}这锅把${b}横着扇出去了！` : `${a}一记飞踢，${b}横着冲了出去！`
      const extra =
        collision?.kind === 'rail'
          ? '撞上护栏了！'
          : collision?.kind === 'traffic'
            ? '还撞上车了！'
            : third && third !== seat
              ? `旁边的${name(third)}也遭殃了！`
              : ''
      add(t, extra ? 14 : 9, move + extra, lead + extra)
    }
    const pair = seat + other
    const count = (pairs.get(pair) || 0) + 1
    pairs.set(pair, count)
    const delay = t - blocks.get(pair)
    const down = falls.some((f) => f.t === e.t && f.seat === other)
    const solo = !hits.some((h) => h.t === e.t && h.other === other && h.seat !== seat)
    if (delay > 0 && delay <= 0.801) {
      add(
        t,
        down && solo ? 15 : 7,
        down ? 'parryFall' : 'parry',
        `${a}挡住${b}，${delay.toFixed(1)} 秒${move === 'counter' ? '就反击得手' : '就还了记' + moves[move]}！${down && solo ? b + '摔了！' : ''}`,
      )
      blocks.delete(pair)
    }
    if (down && solo) add(t, 12, 'down', `${a}这一记${moves[move]}，${b}连人带车摔出去了！`)
    const reply = hits.find((h) => h.t === e.t && h.seat === other && h.other === seat)
    if (reply && (focus || seat < other))
      add(t, 9, 'trade', `${a}的${moves[move]}，${b}的${moves[reply.move || 'kick']}，同时到！谁也没让谁！`)
    if (count >= 3 && !focus) {
      const kicks = hits.filter(
        (h) => h.seat === seat && h.other === other && h.t <= e.t && h.move === 'kick',
      )
      const summary =
        kicks.length === count ? `${a}已经踹了${b} ${count} 脚！` : `${b}已经挨了${a} ${count} 下！`
      add(t, 8.6, 'count' + pair, (move === 'bat' ? '再补一闷棍！' : '又来了！这站') + summary)
    }
    const family = riders[seat].family
    const fresh = !seen.has(move)
    seen.add(move)
    const { signature, lines } = banter(family, a, b, move, frame.turn)
    const v2Line = (move === 'chair' && family === '智谱') || (move === 'plunger' && family === 'Kimi')
    if (signature && (!v2Line || frame.course?.arsenal === 2))
      add(t, move === 'kick' ? 8.75 : move === 'chair' ? 13 : 10, family + move, signature)
    if (frame.turn % 2 === 0 && lines.length > 1) lines.unshift(lines.pop())
    for (const [i, line] of lines.entries()) {
      const key = line.replaceAll(a, '@').replaceAll(b, '#').replaceAll(moves[move], '*')
      add(t, (fresh && move !== 'counter' ? 8 : 4) + (i === 0 ? 0.5 : 0), key, line)
    }
    add(t, 2, pair + move, `${a}一记${moves[move]}打中${b}！`)
  }

  const board = frame.scores.at(-1)
  const [first, second] = board
  if (first.time && first.place !== second.place) {
    const a = name(first.seat)
    const taken = pairs.get(second.seat + first.seat)
    if (second.time && taken && second.time - first.time >= 0.005)
      add(
        second.time,
        11,
        'margin',
        `${a}挨了${name(second.seat)} ${taken} 下，照样快了 ${(second.time - first.time).toFixed(2)} 秒拿第一！`,
      )
    const total = frame.riders[first.seat].points
    add(first.time, 9, 'win', `${a}率先冲线！${frame.turn > 1 ? '总分 ' + total + '！' : '拿下首站！'}`)
  }
  // Only call a lost title place once the actual finisher crosses. Require a
  // strict points swing so no hypothetical tie-break or extra point is assumed.
  if (frame.turn > 1 && frame.winner && frame.winner === first.seat && first.time) {
    const total = frame.riders[first.seat].points
    for (const f of falls) {
      const blows = hits.filter((h) => h.t === f.t && h.other === f.seat)
      if (blows.length !== 1) continue
      const victim = board.find((r) => r.seat === f.seat)
      const rival = board.find((r) => r.seat === blows[0].seat)
      if (!rival?.time || rival.place <= 1 || rival.place >= victim.place) continue
      const next = board[rival.place]
      if (!next?.time || next.place !== rival.place + 1) continue
      const before = frame.riders[f.seat].points - victim.points
      if (before + rival.points <= total || before + next.points >= total) continue
      add(
        first.time,
        14,
        'stakes',
        `${name(first.seat)}冲线，${total} 分！${name(f.seat)}进前 ${rival.place} 就能反超！`,
      )
      add(
        rival.time,
        16,
        'denied',
        `第 ${rival.place} 名还是${name(rival.seat)}！放倒了${name(f.seat)}，又抢走了能反超${name(first.seat)}的名次！`,
      )
    }
  }
  const calls = []
  const used = new Set()
  // Manual follow stays with one rider. Let a new hit update the line,
  // but leave a short reading window before calling the next one.
  const order = focus
    ? (a, b) => Math.max(11, b.priority) - Math.max(11, a.priority) || a.t - b.t || b.priority - a.priority
    : (a, b) => b.priority - a.priority || a.t - b.t
  for (const cue of options.sort(order)) {
    if (used.has(cue.key) || calls.some((c) => Math.abs(c.t - cue.t) < (focus ? 0.95 : 2.55))) continue
    used.add(cue.key)
    calls.push(cue)
  }
  for (const cue of frame.commentary || []) {
    if (
      (focus && cue.seat !== focus) ||
      ['kick', 'block', 'finish'].includes(cue.kind) ||
      calls.some((c) => Math.abs(c.t - cue.t) < 3.6)
    )
      continue
    calls.push(cue)
  }
  return calls.sort((a, b) => a.t - b.t)
}
