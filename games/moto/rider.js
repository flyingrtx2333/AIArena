// The eight local riders use fixed, inspectable driving profiles.
function decide(g) {
  const id = /*profile*/0
  const me = g.me
  const outside = [true, true, false, false, false, true, false, true][id]
  const risk = [4, -2, 2, 3, 1, 0, 3, -1][id]
  const brave = [true, false, true, true, false, true, false, false][id]
  const near = g.others.filter(o => !o.down).sort((a, b) => Math.abs(a.s - me.s) - Math.abs(b.s - me.s))
  const side = near.find(o => Math.abs(o.s - me.s) <= 2.8 && Math.abs(o.x - me.x) <= 2.25)
  const lead = near.find(o => o.s > me.s + 2.5 && o.s < me.s + (brave ? 18 : 28))
  const turn = g.bends[0]
  let x = lead ? lead.x : (outside ? 4.62 : 1.68)
  let gas = 1, boost = me.nitro > 4 && (g.length - me.s < 260 || me.nitro > 40 - risk * 3)
  if (turn) {
    const delta = turn.start - me.s
    if (delta < 65) {
      x = turn.angle > 0 ? (g.rails && id === 0 ? 5.85 : brave ? 4.8 : 4.2) : (brave ? -2.7 : 1.04)
      const u = Math.max(0, (me.s - turn.start) / (turn.end - turn.start))
      const target = turn.safe + risk + 13 * (1 - Math.sin(Math.PI * u)) + Math.max(0, delta * .12)
      gas = Math.max(-1, Math.min(1, (target - me.v) * .35 + .55))
      boost = u > .78 && me.nitro > 20
    }
  }
  if (brave && side && !me.cooldown) x = side.x - Math.sign(side.x - me.x) * 1.1
  // The late apex rider takes a tighter passing window while the tyres are fresh.
  const margin = g.rails && id === 3 && me.hp > 50 ? .54 : 1.1
  if (g.traffic.some(car => (car.s - me.s) / (me.v - car.v) < margin)) {
    x = Math.max(x, outside ? 1.5 : .77)
  }
  const guard = !!side && !side.cooldown && (!brave || me.hp <= 34)
  const kick = side && !guard ? Math.sign(side.x - me.x) : 0
  return { x: Math.max(-6, Math.min(6, x)), gas, kick, guard, boost }
}
