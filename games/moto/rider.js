// The eight local riders use fixed, inspectable driving profiles.
function decide(g) {
  const id = /*profile*/ 0 + (g.me.role === 2 ? 1 : 0)
  const me = g.me
  const outside = [true, true, false, false, false, true, false, true][id]
  const risk = [4, -2, 2, 3, 1, 0, 3, -1][id]
  const brave = [true, false, true, true, false, true, false, false][id]
  const near = g.others.filter((o) => !o.down).sort((a, b) => Math.abs(a.s - me.s) - Math.abs(b.s - me.s))
  const stunts = g.mode === 'wild' && g.arsenal === 2
  const wild = stunts || (g.mode === 'wild' && g.arsenal === 1)
  let side = near.find(
    (o) => o.seat !== g.teammate && Math.abs(o.s - me.s) <= 2.8 && Math.abs(o.x - me.x) <= 2.25,
  )
  let special
  if (wild) {
    // Reach and cost are injected from the rule table when this script is saved.
    const weapons = stunts ? /*stunts*/ [] : /*weapons*/ []
    const recent = (g.recent || []).filter((e) =>
      e.kind === 'kick' ? e.seat === me.seat : e.other === me.seat,
    )
    side = near.find((o) => {
      const dx = Math.abs(o.x - me.x)
      const ds = Math.abs(o.s - me.s)
      if (!dx) return false
      if (me.counter > 0 && dx <= 2.55 && ds <= 3 && me.stamina >= 12) {
        special = 'counter'
        return true
      }
      const options = weapons.filter(([name, x, s, cost]) =>
        !me.lost?.includes(name) && dx <= x && ds <= s && me.stamina >= cost && (name !== 'heel' || o.s < me.s),
      )
      if (!options.length) return false
      const fresh = options.filter(([name]) => !recent.some((e) => e.move === name))
      const pool = fresh.length ? fresh : options
      const pick = (id * 7 + g.stage * 3 + Math.round(g.t * 5)) % pool.length
      special = pool[pick][0]
      if (stunts) {
        const favorite = ['chair', 'fish', 'cone', 'plunger', 'glove', 'pan', 'mallet', 'chain']
        const signature = favorite[(id + g.stage - 1 + Math.floor(g.t / 4)) % favorite.length]
        const edge = Math.abs(o.x) > 5 && Math.abs(o.x) > Math.abs(me.x)
        const oncoming = o.x < me.x && g.traffic.some((c) => c.v < 0 && c.s - me.s < 42 && c.s > me.s && c.x < o.x)
        if (fresh.some(([name]) => name === signature)) special = signature
        else if ((edge || oncoming) && fresh.some(([name]) => name === 'flykick')) special = 'flykick'
      }
      return true
    })
  }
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
  const incoming = stunts && (!brave || me.hp < 55) && near.some((o) => o.swing && o.swing.remaining <= 0.21 &&
    Math.abs(me.s - o.s) < 2.2 && (me.x - o.x) * o.swing.side > 0 && Math.abs(me.x - o.x) < 2.1)
  const guard = incoming || (!!side && !side.cooldown && (!brave || me.hp <= 34))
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
    if (g.loads) {
      const danger = g.loads.find(h => h.nextS >= me.s && h.nextS < me.s + 58 &&
        Math.abs(h.nextX - me.x) < h.radius + 1)
      if (danger) {
        x = danger.nextX < 2.7 ? 5.7 : .62
        boost = false
        if (!brave && danger.kind === 'coil') gas = -1
      }
      if (g.traffic.some(c => c.overturned && c.s - me.s < 76)) x = Math.max(3.25, x)
    }
    let drop = 0
    if (stunts) {
      const hazard = g.traps.find((h) => h.seat !== me.seat && h.s > me.s &&
        h.s - me.s < 65 && Math.abs(h.x - me.x) < h.radius + 0.45)
      if (hazard) x = hazard.x > 3 ? hazard.x - 2 : hazard.x + 2
      const chase = near.find((o) => me.s - o.s > 5 && me.s - o.s < 31 && Math.abs(o.x - me.x) < 0.72)
      if (!side && chase && !hazard && (id + Math.floor(g.t / 3)) % 3 === 0 && me.stamina >= 24 && !me.cooldown && !me.swing) {
        drop = chase.x < me.x ? -1 : 1
        special = me.stamina >= 32 && (id + Math.floor(g.t)) % 2 ? 'oil' : 'banana'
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
      kick: side ? Math.sign(side.x - me.x) : drop,
      guard: incoming || (guard && me.counter <= 0),
      boost,
      move: special || move,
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
