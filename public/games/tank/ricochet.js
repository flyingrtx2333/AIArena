import { BRAND_SVGS, matchModelBrand } from '/logos.js'

const logos = new Map()
function logo(label) {
  const id = matchModelBrand(label)
  if (!id) return null
  if (!logos.has(id)) {
    const img = new Image()
    img.src = 'data:image/svg+xml,' + encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 24 24" fill="white">${BRAND_SVGS[id].body}</svg>`)
    logos.set(id, img)
  }
  return logos.get(id)
}

const ink = '#20242b'
export function drawArena(ctx, st, w, h, progress, label, flashes, now) {
  const unit = Math.min((w - 36) / st.width, (h - 80) / st.height)
  const frames = st.motion || [[0, Object.fromEntries(st.seats.map(s => [s, [st.tanks[s].x, st.tanks[s].y]])), []]]
  const tick = progress * frames.at(-1)[0]
  const i = frames.findLastIndex(frame => frame[0] <= tick)
  const [start, positions, shots] = frames[i]
  const [end, next, future] = frames[i + 1] || frames[i]
  const f = (tick - start) / (end - start || 1)
  const mix = (a, b = a) => a + (b - a) * f
  ctx.save()
  ctx.fillStyle = '#f8f7f2'
  ctx.fillRect(0, 0, w, h)
  ctx.translate((w - st.width * unit) / 2, (h - st.height * unit) / 2)
  ctx.fillStyle = ink
  ctx.font = 'bold 12px monospace'
  ctx.textAlign = 'left'
  ctx.fillText('ROUND  ' + String(st.turn).padStart(2, '0'), 0, -14)
  ctx.textAlign = 'right'
  ctx.fillText(shots.length + '  IN FLIGHT', unit * st.width, -14)
  ctx.scale(unit, unit)
  ctx.lineCap = 'round'
  ctx.strokeStyle = ink
  ctx.lineWidth = .085
  ctx.beginPath()
  for (const [x,y,a,b] of st.walls) {
    ctx.moveTo(x,y)
    ctx.lineTo(a,b)
  }
  ctx.stroke()
  function disc(x,y,r,color) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(x,y,r,0,Math.PI*2)
    ctx.fill()
  }
  for (let j = Math.max(0,i-3); j < i; j++) {
    for (const [id,s,x,y] of frames[j][2]) {
      ctx.globalAlpha = .18 + (3+j-i)*.16
      disc(x,y,.045,st.tanks[s].color)
    }
  }
  ctx.globalAlpha = 1
  for (const [id,s,x,y] of shots) {
    const target = future.find(b => b[0] === id)
    const a = mix(x,target?.[2]), b = mix(y,target?.[3])
    disc(a,b,.093,ink)
    disc(a,b,.065,st.tanks[s].color)
  }
  for (const [s,[x,y]] of Object.entries(positions)) {
    const t = st.tanks[s]
    ctx.save()
    ctx.translate(mix(x,next[s]?.[0]),mix(y,next[s]?.[1]))
    ctx.save()
    ctx.rotate(t.angle*Math.PI/180)
    ctx.fillStyle = ink
    ctx.beginPath()
    ctx.roundRect(-.265,-.224,.51,.448,.066)
    ctx.fill()
    ctx.fillRect(.16,-.073,.26,.146)
    ctx.fillStyle = t.color
    ctx.fillRect(.16,-.037,.22,.074)
    for (const side of [-.19,.13]) ctx.fillRect(-.223,side,.423,.06)
    ctx.restore()
    disc(0,0,.21,ink)
    disc(0,0,.183,t.color)
    const img = logo(label(s))
    if (img?.naturalWidth) ctx.drawImage(img,-.123,-.123,.246,.246)
    else {
      ctx.textAlign = 'center'
      ctx.fillStyle = 'white'
      ctx.font = 'bold .24px sans-serif'
      ctx.fillText(s,0,.085)
    }
    ctx.restore()
  }
  for (const e of st.events) {
    if (e.type !== 'kill' || tick < e.tick) continue
    ctx.strokeStyle = st.tanks[e.seat].color
    ctx.lineWidth = .07
    ctx.beginPath()
    ctx.moveTo(e.x-.19,e.y-.19)
    ctx.lineTo(e.x+.19,e.y+.19)
    ctx.moveTo(e.x+.19,e.y-.19)
    ctx.lineTo(e.x-.19,e.y+.19)
    ctx.stroke()
  }
  for (const cue of flashes) {
    const boom = cue.kind === 'destroy'
    const age = (now - cue.start) / (boom ? 560 : 130)
    const radius = (boom ? .88 : .24) * Math.sqrt(age)
    ctx.globalAlpha = 1 - age
    ctx.strokeStyle = cue.kind === 'wall' ? '#168fa8' : '#f48116'
    ctx.lineWidth = boom ? .075 : .033
    ctx.beginPath()
    for (let n = 0; n < (boom ? 14 : 6); n++) {
      const a = n * Math.PI / (boom ? 7 : 3)
      const dx = Math.cos(a) * radius, dy = Math.sin(a) * radius
      ctx.moveTo(cue.x + dx * .55, cue.y + dy * .55)
      ctx.lineTo(cue.x + dx, cue.y + dy)
    }
    ctx.stroke()
    if (boom || cue.kind === 'fire') disc(cue.x, cue.y, radius * .5, '#ffbd38')
  }
  ctx.restore()
}
