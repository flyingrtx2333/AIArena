// All lengths in table units (height = 1000). The same trails land on the
// portrait's chest in six- and eight-seat games, independent of aspect ratio.
const styles = {
  wolf:   ['#ff3951','#ff9791',0],
  seer:   ['#459bff','#9ee5ff',1],
  heal:   ['#26df9e','#9effcc',2],
  poison: ['#b34aff','#e3aeff',3],
  hold:   ['#8f7ea9','#e1cdfe',2],
  hunter: ['#ff842e','#ffd494',4],
  vote:   ['#f0ac49','#ffdb96',5],
  dawn:   ['#ffb253','#ffe2a5'],
}
const { sin, cos, PI } = Math
const circle = 2 * PI
const center = {x:0,y:439}
const clamp = x => Math.max(0,Math.min(x,1))
const ease = t => t*t*(3-2*t)
const fade = (x,inTime,outTime) => clamp(x/inTime) * clamp((1-x)/outTime)
const seed = n => (sin(n*423.53+7.127)*3472.1 % 1 + 1) % 1

export function ritual() {
  const board = document.getElementById('council-table')
  const canvas = document.getElementById('spell')
  const g = canvas.getContext('2d')
  const atlas = new Image()
  function warm() {
    if (!atlas.src) atlas.src = new URL('./sigils.webp', import.meta.url).href
  }
  // A paused seek may paint only once while the full-resolution sheet loads.
  atlas.onload = () => { if (current) paint(current, progress) }
  const quiet = matchMedia('(prefers-reduced-motion:reduce)')
  let positions, current, color, light, sprite, progress
  function measure() {
    const dpr = Math.min(2, devicePixelRatio)
    const h = board.clientHeight
    canvas.width = Math.round(board.clientWidth*dpr)
    canvas.height = Math.round(h*dpr)
    const scale = canvas.height / 1000
    g.setTransform(scale,0,0,scale,canvas.width/2,0)
    positions = {}
    for (const node of board.querySelectorAll('.seat-node')) {
      const art = node.querySelector('.seat-art')
      positions[node.dataset.seat] = {
        x:(node.offsetLeft - board.clientWidth/2)*1000/h,
        y:(node.offsetTop - node.offsetHeight/2 + art.offsetHeight*.55)*1000/h,
        size:art.offsetWidth*1000/h,
      }
    }
  }
  new ResizeObserver(() => {
    if (current) { measure(); paint(current,progress) }
  }).observe(board)

  function line(x,y,tx,ty,ink,width,alpha) {
    g.globalAlpha = clamp(alpha)
    g.strokeStyle = ink
    g.lineWidth = width
    g.beginPath()
    g.moveTo(x,y)
    g.lineTo(tx,ty)
    g.stroke()
  }
  function ring(x,y,rx,ry,ink,width,alpha,angle=0,arc=circle) {
    g.globalAlpha = clamp(alpha)
    g.strokeStyle = ink
    g.lineWidth = width
    g.beginPath()
    g.ellipse(x,y,rx,ry,0,angle,angle+arc)
    g.stroke()
  }
  function glow(x,y,r,ink,alpha) {
    const fill = g.createRadialGradient(x,y,0,x,y,r)
    fill.addColorStop(0,ink)
    fill.addColorStop(.34,ink+'88')
    fill.addColorStop(1,ink+'00')
    g.globalAlpha = clamp(alpha)
    g.fillStyle = fill
    g.fillRect(x-r,y-r,r*2,r*2)
  }
  function star(x,y,r,ink,a) {
    g.globalAlpha = clamp(a)
    g.fillStyle = ink
    g.beginPath()
    for (let i=0; i<8; i++) {
      const d = i%2 ? .18*r : r
      g.lineTo(x + d*cos(i*PI/4),y + d*1.32*sin(i*PI/4))
    }
    g.fill()
  }

  // Three filaments braid around a quadratic trajectory. The tail lags behind
  // the moving tip and its free embers drift away from the curve.
  function stream(a,b,t,bend,weight=1,elixir=false) {
    if (t <= 0 || t >= 1.54 || quiet.matches) return
    const dx = b.x-a.x, dy = b.y-a.y
    const len = Math.hypot(dx,dy) || 1
    const nx = -dy/len, ny = dx/len
    const point = (u,offset) => {
      const d = 4*u*(1-u)*bend + offset
      return [a.x+dx*u+nx*d,a.y+dy*u+ny*d]
    }
    g.save()
    g.globalCompositeOperation = 'lighter'
    const alpha = weight*fade(t/1.54,.09,.42)
    for (let k=0;k<4;k++) {
      let prev
      for (let j=0;j<=32;j++) {
        const f = j/32, u = clamp(t-(1-f)*.72)
        const w = k<2 ? 0 : sin(u*10-t*6+k*PI)*16*sin(u*PI)
        const xy = point(u,w)
        if (prev) line(...prev,...xy,k===1 ? '#fff6e0':color,[13,3,1.9,1.5][k]*f+.2,alpha*f*[.25,1,.92,.84][k])
        prev = xy
      }
    }
    for (let i=0;i<32;i++) {
      const age = seed(i)
      const u = t-age*.84
      if (u<=0 || u>=1) continue
      const xy = point(u,(seed(i+50)-.5)*(10+65*age))
      star(...xy,(1-age)*6+1,i%3 ? light : '#fff7cb',alpha)
    }
    const tip = point(clamp(t),0)
    glow(...tip,46,color,alpha)
    glow(...tip,20,light,alpha)
    star(...tip,17,'#ffffff',alpha)
    if (elixir) {
      g.translate(...tip)
      g.rotate(Math.atan2(dy,dx))
      g.globalCompositeOperation = 'source-over'
      g.fillStyle = color
      g.beginPath()
      g.moveTo(-31,0)
      g.bezierCurveTo(-10,-7,9,-23,14,0)
      g.bezierCurveTo(9,23,-10,7,-31,0)
      g.fill()
      ring(1,0,9,9,'#ffffff',2,alpha,-1.4,1.28)
    }
    g.restore()
  }

  function emblem(id,x,y,w) {
    if (!atlas.naturalWidth) return
    const d = atlas.naturalWidth/3
    g.drawImage(atlas,d*(id%3),Math.floor(id/3)*d,d,d,x-w/2,y-w/2,w,w)
  }

  function seal(t) {
    g.save()
    g.translate(center.x,center.y)
    const sun = current.kind === 'dawn'
    const lift = ease(clamp(t/.24))
    const size = .7+.3*lift
    g.scale(size,size)
    glow(0,0,239,color,.27)
    g.globalCompositeOperation = 'lighter'
    g.save()
    g.scale(1,.36)
    g.rotate(.38*t)
    for (const r of [188,195,289,297]) ring(0,0,r,r,light,1.4,.48)
    for (let i=0;i<12;i++) {
      g.rotate(circle/12)
      line(0,-289,145,-252,light,1,.34)
      line(0,-289,195,-113,color,1.4,.5)
      line(0,-289,-195,-113,color,1.4,.5)
      star(0,-292,9,light,.97)
      for (let j=0;j<8;j++) {
        const angle = j*circle/96
        line(277*sin(angle),-277*cos(angle),286*sin(angle),-286*cos(angle),light,2,.46)
      }
    }
    g.restore()
    for (let i=0;i<64;i++) {
      const a = i*2.4
      const r = seed(i)*232+75
      const life = (seed(i+36)+t) % 1
      star(cos(a)*r,sin(a)*r*.46-63*life,1+seed(i+6)*6,light,fade(life,.36,.5)*.86)
    }
    ring(0,0,101,101,light,1,.42)
    for (let i=0;i<4;i++) ring(0,0,107,107,light,2,.65,i*PI/2-t,.78)
    for (const side of [-1,1]) {
      line(side*103,0,side*275,0,light,1.25,.58)
      star(side*129,0,14,'#fff2bf',.96)
      star(side*245,0,8,light,.88)
    }
    if (sun) {
      for (let i=0;i<64;i++) {
        const a = i*circle/64+t*.22, length = (80+seed(i)*170)*t
        line(37*cos(a),37*sin(a),length*cos(a),length*sin(a),light,i%4 ? 1.2:4,.42)
      }
      glow(0,0,176,color,.94)
      glow(0,0,94,light,.92)
      ring(0,0,52,52,'#fff5ce',3,.94)
      star(0,0,55,'#fffbe7',.94)
    } else {
      g.globalCompositeOperation = 'source-over'
      g.globalAlpha = lift
      if (current.self || current.kind === 'hold') {
        const { heal, poison } = current.potions || {heal:true,poison:true}
        if (heal) emblem(2,poison ? -47 : 0,0,145)
        if (poison) emblem(3,heal ? 47 : 0,0,145)
      } else {
        const y = current.kind === 'vote' ? -14 + 24*ease(clamp((t-.45)*10)) : 0
        emblem(sprite,0,y,183 + 7*sin(t*PI))
      }
      if (current.kind === 'seer') {
        g.globalCompositeOperation = 'lighter'
        glow(0,0,53,'#6abaff',sin(t*PI)*.85)
        star(0,0,10+sin(t*PI)*18,'#f8f8ff',.78)
      }
    }
    g.restore()
  }

  function impact({x,y,size}, t, kind) {
    if (t < 0) return
    const a = fade(t,.07,.38)
    g.save()
    g.translate(x,y)
    g.scale(size/190,size/190)
    g.globalCompositeOperation = 'lighter'
    const r = 42+111*(1-(1-t)**3)
    glow(0,0,161,color,.45*a)
    ring(0,0,r,r,light,3-2*t,a*.75)
    ring(0,0,r*.92,r*.92,color,1.5,a)
    if (kind === 'wolf') {
      for (let k=-1;k<=1;k++) {
        const f = clamp(4*t-.17*(k+1))
        const claw = u => [67 - 145*u + k*32 - 18*sin(u*PI),-103+u*202+k*19]
        for (let i=0;i<24;i++) {
          const u = i/24, s = sin(PI*u)
          if (u>f) break
          const p = claw(u), q = claw(u+1/24)
          line(...p,...q,color,s*16,.62*a)
          line(...p,...q,'#ffdeda',s*5,a)
        }
        glow(...claw(f),36,color,a)
      }
    } else if (kind === 'seer' || kind === 'hunter') {
      const eye = kind === 'seer'
      const y = eye ? -83+155*ease(t) : 0
      for (const k of [0,1,2,3]) {
        const angle = PI*k/2+t*.6
        ring(0,0,91,91,light,3,a,angle,1.1)
        line(78*cos(angle),78*sin(angle),114*cos(angle),114*sin(angle),light,3,a)
      }
      line(-115,y,115,y,light,2,a)
      glow(0,y,41,color,a)
      if (!eye) star(0,0,141*(1-t),'#fff7df',a)
    } else if (kind === 'heal' || kind === 'poison') {
      for (let i=0;i<3;i++) {
        const z = (t+i/3)%1
        ring(0,104-201*z,109,21,light,2,fade(z,.25,.45)*a,6*t+i,5)
      }
      for (let i=0;i<20;i++) {
        const f = (seed(i)+t)%1, b = a*sin(f*PI)
        const x = (seed(i+23)-.5)*222 + 11*cos(i+f*6), y = 135-250*f
        const w = 4+seed(i+3)*8
        if (kind === 'heal') {
          line(x-w,y,x+w,y,light,w*.46,b)
          line(x,y-w,x,y+w,light,w*.46,b)
        } else {
          ring(x,y,w,w,light,1.8,b)
          glow(x,y,w*4,color,b*.85)
        }
      }
    } else {
      for (const k of [-1,1]) {
        const f = clamp(t*5)
        line(93*k,-125,(1-2*f)*93*k,221*f-125,light,4,a)
      }
    }
    for (let i=0;i<35;i++) {
      const angle = 2.4*i
      const distance = (60+seed(i)*149)*(1-(1-t)**3)
      const dx = distance*cos(angle), dy = distance*sin(angle)+53*t*t
      line(dx,dy,dx*(1-.2*(1-t)),dy*(1-.2*(1-t)),light,2.8,a*.78)
      star(dx,dy,2+seed(i+1)*6,light,a)
    }
    g.restore()
  }

  function paint(action,p) {
    warm()
    if (!current) { canvas.hidden = false; measure() }
    if (action !== current) {
      ;[color,light,sprite] = styles[action.kind]
      board.style.setProperty('--aura',light)
    }
    current = action
    progress = p
    const t = quiet.matches ? action.hit ? .75 : .32 : p
    const alpha = fade(t,.1,.11)
    board.querySelector('#action-caption').style.opacity = alpha
    g.clearRect(-2000,0,4000,1000)
    g.save()
    g.globalAlpha = alpha
    const sources = action.sources.map(s => positions[s]).filter(Boolean)
    const targets = action.targets.map(s => positions[s]).filter(Boolean)
    const vote = action.kind === 'vote'
    if (action.kind === 'dawn') {
      g.save()
      g.globalCompositeOperation = 'lighter'
      g.scale(1,.52)
      glow(0,855,915,color,.27*sin(PI*t))
      g.restore()
    }
    for (const [i,src] of sources.entries()) {
      const k = vote ? .48 : 1
      const radius = src.size*.58
      const y = src.y+src.size*.29
      ring(src.x,y,radius,radius*.19,light,2.4,k*alpha,5*t,5.45)
      glow(src.x,y,src.size*.37,color,.58*alpha*k)
      stream({x:src.x,y:src.y+30},center,(t-.03*i)/.255,src.x<0 ? -57:57,k)
    }
    // The ballot stays sealed until the tally. Then trace each vote to its recipient.
    if (vote && action.hit) {
      for (const [from,to] of Object.entries(action.votes)) {
        if (positions[from] && positions[to]) stream(positions[from],positions[to],(t-.55)/.28,71,.55)
      }
    } else if (!vote && action.kind !== 'dawn') {
      for (const dest of targets) {
        const shot = action.kind === 'hunter'
        const origin = shot ? sources[0] : center
        const potion = action.kind === 'heal' || action.kind === 'poison'
        stream(origin,dest,shot ? (t-.44)/.11 : (t-.28)/.27,shot ? 0 : dest.x>0 ? -88:88,1,potion)
      }
    }
    if (action.hit) for (const dest of targets) impact(dest,(t-.55)/.45,action.kind)
    seal(t)
    g.restore()
    canvas.style.opacity = alpha
  }
  return {
    warm,
    paint,
    clear() {
      current = null
      canvas.hidden = true
      board.style.removeProperty('--aura')
    },
  }
}
