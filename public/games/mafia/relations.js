// The vote and the next night share a saved frame. Keep the ballots in the
// journal and replay data, but retire the daytime overlays at nightfall.
export function tableVotes(state) {
  if (state.phase === 'night' || state.finish_phase === 'night') return {}
  return state.last_votes || {}
}

// Only route visible decisions. An action can already contain the full ballot
// while the director is still showing the sealed envelope.
export function tableLinks({action,speech,state,reveal},secrets=true) {
  if (action) {
    const {kind,hit,sources,targets,votes} = action
    if (!hit) return []
    if (kind === 'vote') return Object.entries(votes || {})
    if (kind === 'hunter' || (reveal && secrets && ['wolf','seer','heal','poison'].includes(kind))) {
      return targets.length ? sources.map(seat=>[seat,targets[0]]) : []
    }
    return []
  }
  if (speech) return speech.reply_to || speech.suspect ? [[speech.seat,speech.reply_to || speech.suspect]] : []
  return Object.entries(tableVotes(state))
}

const { sin, cos, atan2, PI } = Math
const angle = p => atan2((p.y-50)/35,(p.x-50)/40)
const xy = (x,y) => Math.round(x) + ' ' + Math.round(y)

function sample([a,b,c,d],t) {
  const u = 1-t
  return a.map((n,i)=>u**3*n + 3*u*u*t*b[i] + 3*u*t*t*c[i] + t**3*d[i])
}

// Prefer the last third of the curve. Move upstream if a crossing, a
// neighbouring arrow or the common endpoint would obscure the direction.
function arrows(curves) {
  const obstacles = curves.map(p=>Array.from({length:25},(_,i)=>sample(p.curve,i/24)))
  const heads = []
  return curves.map(({curve,...route},index)=>{
    let t = 1, best = -Infinity
    if (curves.length > 1) {
      const other = obstacles.flatMap((points,i)=>i===index ? [points[0],points.at(-1)] : points)
      for (const pos of [.67,.56,.77,.45,.34]) {
        const [x,y] = sample(curve,pos)
        let space = 36
        for (const [a,b] of other) space = Math.min(space,Math.hypot(x-a,y-b))
        for (const [a,b] of heads) space = Math.min(space,Math.hypot(x-a,y-b)-15)
        const score = space-20*Math.abs(pos-.67)
        if (score > best) { best=score; t=pos }
      }
    }
    const [x,y] = sample(curve,t), [px,py] = sample(curve,t-.025)
    heads.push([x,y])
    return {...route,tip:xy(x,y),rotation:atan2(y-py,x-px)*180/PI}
  })
}

// Stay between the caption and the portraits. Longer routes take the inside
// lane, leaving the outside clear for the two neighbours of a popular target.
export function routes(positions, pairs, action=false, speech=false) {
  const seats = Object.keys(positions).length
  const large = seats === 12
  const rx = large ? 340 : 319, ry = large ? 227 : 182
  function point(a,r) {
    // Clear the six-seat vertical nameplates and the left player's vote badge.
    const vertical = seats === 6 && Math.abs(sin(a)) > .9
    const badge = !large && cos(a)<-.8 && sin(a)>0
    return [500 + rx*r*cos(a) + (badge ? 42 : 0),515 + (vertical ? 160 : ry)*r*sin(a)]
  }
  const paths = []
  for (const [from,to] of pairs) {
    if (from === to || !Object.hasOwn(positions,from) || !Object.hasOwn(positions,to)) continue
    const start = angle(positions[from]), end = angle(positions[to])
    const delta = atan2(sin(end-start),cos(end-start))
    const sweep = Math.abs(delta) > PI-.02 ? PI : delta
    paths.push({from,to,start,end,sweep})
  }
  const curves = paths.map(({from,to,start,end,sweep}) => {
    const multi = paths.length > 1
    const reverse = paths.some(p=>p.from === to && p.to === from)
    const receives = paths.some(p=>p.to === from)
    const [ax,ay] = point(start,receives ? .85 : .94)
    const [tx,ty] = point(end,multi ? 1.01 : 1.04)
    const mid = start+sweep/2
    const span = Math.abs(sweep)/PI
    // A public reply needs the outer lane to clear the speech bubble.
    const lane = multi ? .98-.39*span + (reverse && from > to ? .12 : 0) : speech ? 1.02 : .8-.24*span
    // Set the cubic's midpoint explicitly so even a diametric vote goes
    // around the title. Each endpoint keeps a tangent towards its portrait.
    const bend = (lane-.73*cos(sweep/2)) * 4/3
    // The two-line action caption sits below the spell, lower than the day label.
    const lower = Math.min(1,Math.max(0,4*sin(mid)))
    const clearance = lower * (action ? (large ? 38 : 70) : large ? 0 : 24*span)
    const cx = 500 + rx*bend*cos(mid), cy = 515 + ry*bend*sin(mid) + clearance
    const x1 = cx + .64*(ax-500), y1 = cy + .64*(ay-515)
    const x2 = cx + .64*(tx-500), y2 = cy + .64*(ty-515)
    const origin = xy(ax,ay), target = xy(tx,ty)
    const curve = [[ax,ay],[x1,y1],[x2,y2],[tx,ty]]
    const d = 'M'+origin+' C'+xy(x1,y1)+' '+xy(x2,y2)+' '+target
    return {from,to,d,origin,target,curve}
  })
  return arrows(curves)
}

export function relationMarkup(positions,pairs,colors,action=false,speech=false) {
  const links = routes(positions,pairs,action,speech)
  const color = seat => colors?.[seat] || 'inherit'
  const lines = links.map(({from,d}) =>
    `<g class="seat-route" style="color:${color(from)}">
      <path class="route-shadow" d="${d}"/><path class="route-line" d="${d}"/>
      <path class="route-flow" d="${d}"/></g>`).join('')
  const arrows = links.map(({from,origin,tip,rotation}) =>
    `<g class="route-ends" style="color:${color(from)}">
      <ellipse transform="translate(${origin})" rx="6" ry="6"/>
      <path class="route-arrow" transform="translate(${tip}) rotate(${rotation})" d="M5 0 -16 -13 -12 0 -16 13 Z"/>
    </g>`).join('')
  const targets = new Set(links.map(p=>p.target))
  const rings = links.length > 1 ? [...targets].map(p=>
    `<ellipse class="route-ring" transform="translate(${p})" rx="10" ry="10"/>`).join('') : ''
  return lines+arrows+rings
}
