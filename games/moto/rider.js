// The eight local riders use fixed, inspectable driving profiles.
function decide(g) {
  const id = /*profile*/ 0 + (g.me.role === 2 ? 1 : 0)
  const me = g.me
  const outside = [true, true, false, false, false, true, false, true][id]
  const risk = [4, -2, 2, 3, 1, 0, 3, -1][id]
  const brave = [true, false, true, true, false, true, false, false][id]
  const near = g.others.filter((o) => !o.down).sort((a, b) => Math.abs(a.s - me.s) - Math.abs(b.s - me.s))
  const side = near.find(
    (o) => o.seat !== g.teammate && Math.abs(o.s - me.s) <= 2.8 && Math.abs(o.x - me.x) <= 2.25,
  )
  const lead = near.find((o) => o.s > me.s + 2.5 && o.s < me.s + (brave ? 18 : 28))
  const turn = g.bends[0]
  let x = lead ? lead.x : outside ? 4.62 : 1.68
  let gas = 1,
    boost = me.nitro > 4 && (g.length - me.s < 260 || me.nitro > 40 - risk * 3)
  if (turn) {
    const delta = turn.start - me.s
    if (delta < 65) {
      x = turn.angle > 0 ? (g.rails && id === 0 ? 5.85 : brave ? 4.8 : 4.2) : brave ? -2.7 : 1.04
      const u = Math.max(0, (me.s - turn.start) / (turn.end - turn.start))
      const target =
        turn.safe * (g.road ? g.road.grip * (1 - 0.13 * me.wear) : 1) +
        risk +
        13 * (1 - Math.sin(Math.PI * u)) +
        Math.max(0, delta * 0.12)
      gas = Math.max(-1, Math.min(1, (target - me.v) * 0.35 + 0.55))
      boost = u > 0.78 && me.nitro > 20
    }
  }
  if (brave && side && !me.cooldown) x = side.x - Math.sign(side.x - me.x) * 1.1
  // The late apex rider takes a tighter passing window while the tyres are fresh.
  const margin = g.rails && id === 3 && me.hp > 50 ? 0.54 : 1.1
  if (g.traffic.some((car) => car.v <= 0 && (car.s - me.s) / (me.v - car.v) < margin)) {
    x = Math.max(x, outside ? 1.5 : 0.77)
  }
  const guard = !!side && !side.cooldown && (!brave || me.hp <= 34)
  const kick = side && !guard ? Math.sign(side.x - me.x) : 0
  if (g.mode) {
    const mate = near.find((o) => o.seat === g.teammate)
    let radio = null
    if (mate) {
      if (mate.s > me.s + 3 && mate.s - me.s < 36) {
        x = mate.x
        radio = 'draft'
      } else if (side) radio = 'attack'
      else if (mate.s < me.s - 4) radio = 'cover'
      if (g.radio && g.t - g.radio.t < 1.2 && g.radio.signal === 'draft') boost = me.nitro > 13
      if (Math.abs(mate.s - me.s) < 3.5 && Math.abs(x - mate.x) < 1.3)
        x = mate.x + (me.x < mate.x ? -1.55 : 1.55)
    }
    if (g.target && g.target !== me.seat) {
      const mark = near.find((o) => o.seat === g.target)
      if (mark && Math.abs(mark.s - me.s) < 32) x = mark.x + 1.3
    }
    const pit =
      !!g.pits &&
      g.pits.some((s) => s < me.s + 90 && s + 100 > me.s) &&
      (me.wear > 0.38 || me.hp < 65 || me.heat > 60)
    if (pit) {
      x = 5.85
      radio = 'pit'
      boost = false
    }
    for (const c of g.traffic) {
      if (c.v > 0 && c.s - me.s < 70 && Math.min(Math.abs(x - c.x), Math.abs(x - c.nextX)) < 1.94) {
        x = c.x > 3.25 ? 1.15 : 5.35
        radio = 'danger'
        break
      }
    }
    const moves = g.mode === 'wild' ? ['bat', 'chain', 'kick'] : ['jab', 'ram', 'kick', 'grab', 'feint']
    const close = side && Math.abs(side.x - me.x) < 1.46 && Math.abs(side.s - me.s) < 1.5
    const move =
      me.counter > 0
        ? 'counter'
        : close || g.mode === 'wild'
          ? moves[(id + Math.floor(g.t)) % moves.length]
          : 'kick'
    return {
      x: Math.max(-6, Math.min(6, x)),
      gas,
      kick: side ? Math.sign(side.x - me.x) : 0,
      guard: guard && me.counter <= 0,
      boost,
      move,
      radio,
      pit,
    }
  }
  return { x: Math.max(-6, Math.min(6, x)), gas, kick, guard, boost }
}

function interview(r) {
  if (!r.time) return '这站没能冲线。摔车 ' + r.falls + ' 次，下一站得把车稳住。'
  if (r.place === 1) return '拿下这一站！' + r.time.toFixed(2) + ' 秒，' + r.points + ' 分到手。'
  if (r.falls) return '摔了 ' + r.falls + ' 次，追到第 ' + r.place + '。好在还是冲线了。'
  return '命中 ' + r.hits + ' 次，挡住 ' + r.blocks + ' 次。这站拿到 ' + r.points + ' 分。'
}

function comment(e) {
  const a = e.seat + ' 号',
    b = e.other + ' 号'
  return {
    kick: a + ' 命中 ' + b + '！',
    block: a + ' 挡住了 ' + b + '。',
    fall: a + ' 摔车！看他能否追回来。',
    out: a + ' 在淘汰点出局。',
    claim: a + ' 抢到了赏金！',
    finish: a + ' 冲过终点！',
    pit: a + ' 进入维修区，四秒后出站。',
  }[e.kind]
}
