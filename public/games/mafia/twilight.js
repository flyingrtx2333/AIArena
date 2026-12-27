// The sky is sampled on the same clock as the ballot, shots and dawn reveal.
// Keep the silhouette fixed across both directions, even after a resize.
const tau = Math.PI * 2
const clamp = x => Math.max(0, Math.min(1, x))
const smooth = x => clamp(x) ** 2 * (3 - 2 * clamp(x))
const random = i => (Math.sin(23.79 * i + 19) * 7142.31 % 1 + 1) % 1
const mix = (a,b,p) => a + p * (b-a)
const tint = (a,b,p) => 'rgb(' + a.map((x,i) => Math.round(mix(x,b[i],p))).join(',') + ')'

function landscape(width, layer) {
  const path = new Path2D()
  const ridge = x => 528 + layer*79 + 45*Math.cos(x/163 + layer) -
    Math.abs(x)/width*160 + 15*Math.sin(x/36 + layer*7) + 6*Math.sin(x/10)
  path.moveTo(-width,1000)
  for (let x=-width; x<=width; x+=5) path.lineTo(x,ridge(x) - random(x)*12)
  path.lineTo(width,1000)
  path.closePath()
  if (!layer) return path
  for (let x=-width; x<=width; x+=9+layer*3) {
    const y = ridge(x) + 15
    const h = layer * (19 + 52*random(x)) * (Math.min(1,Math.abs(x)/400) + .32)
    path.moveTo(x,y-h)
    for (const sign of [1,-1]) {
      for (let j=1; j<=6; j++) {
        const k = sign === 1 ? j : 7-j
        const dx = sign*k*h*.033, top = y-h+k*h/6
        if (sign < 0) path.lineTo(x+dx*.43,top-h*.084)
        path.lineTo(x+dx,top)
        if (sign > 0) path.lineTo(x+dx*.43,top-h*.084)
      }
    }
    path.closePath()
  }
  return path
}

export function twilight() {
  const layer = document.getElementById('twilight')
  const canvas = layer.querySelector('canvas')
  const g = canvas.getContext('2d')
  const title = layer.querySelector('div')
  let width, ridges, last
  function draw(action, progress, reduced) {
    const night = action.kind === 'dusk'
    const t = reduced ? .69 : progress
    layer.hidden = false
    layer.dataset.sky = action.kind
    const w = layer.clientWidth, h = layer.clientHeight
    if (!w || !h) return
    const scale = Math.min(1.6, devicePixelRatio, 1800/w)
    const size = Math.round(h*scale)
    if (canvas.width !== Math.round(w*scale) || canvas.height !== size) {
      canvas.width = Math.round(w*scale)
      canvas.height = size
      width = canvas.width / size * 1000
      ridges = [0,1,2,3].map(i => landscape(Math.ceil(width*.56)+120,i))
      last = null
    }
    if (last?.action === action && last.t === t) return
    last = { action, t }
    g.setTransform(size/1000,0,0,size/1000,canvas.width/2,0)
    const half = width/2
    const light = smooth((t-.06)/.52)
    const day = night ? 1-light : light
    const sky = g.createLinearGradient(0,0,0,1000)
    sky.addColorStop(0,tint([5,9,31],[61,95,157],day))
    sky.addColorStop(.29,tint([25,52,109],[244,156,109],day))
    sky.addColorStop(.55,tint([100,139,183],[255,229,153],day))
    sky.addColorStop(1,'#0b1020')
    g.fillStyle = sky
    g.fillRect(-half,0,width,1000)
    function disc(x,y,r,col) {
      g.fillStyle = col
      g.beginPath()
      g.arc(x,y,r,0,tau)
      g.fill()
    }
    function glow(x,y,r,col) {
      const fill = g.createRadialGradient(x,y,0,x,y,r)
      fill.addColorStop(0,col)
      fill.addColorStop(1,col.slice(0,7)+'00')
      g.fillStyle = fill
      g.fillRect(x-r,y-r,2*r,2*r)
    }
    for (let i=0; i<175; i++) {
      g.globalAlpha = (1-day)*(.55+.42*Math.sin(i+7*t))
      const x = (random(i)-.5)*width, y = random(i+257)*486
      disc(x,y,random(i+186)*2+.4,'#ffffff')
      if (i%13 === 0) {
        g.fillRect(x-6,y-.6,12,1.2)
        g.fillRect(x-.6,y-8,1.2,16)
      }
    }
    g.globalAlpha = 1
    // One body sets behind the ridge as the other rises. The last stretch
    // leaves the valley still enough for the names to be read.
    const height = 573 - 284*smooth((t-.14)/.51) - t*40
    const x = (t-.65)*103
    glow(x,height,460,night ? '#8caeff80' : '#ffe284fa')
    glow(x,height,190,night ? '#c6e0ffab' : '#ffeec3fa')
    disc(x,height,night ? 94 : 84,night ? '#e2eaff' : '#fffbd9')
    if (night) {
      for (let j=0; j<100; j++) {
        const r = 76 * Math.sqrt(random(j)), a = random(j+713)*tau
        disc(x+r*Math.cos(a),height+r*Math.sin(a),random(j+43)**2*18+1,'#7189b317')
      }
    }
    g.lineWidth = 1.5
    g.strokeStyle = '#fff5d8a6'
    g.beginPath()
    g.arc(x,height,113,0,tau)
    g.stroke()
    for (let j=0; j<60; j++) {
      const a = tau*(j/60 + t/34)
      g.beginPath()
      g.moveTo(x+118*Math.cos(a),height+118*Math.sin(a))
      const radius = j%5 ? 123 : 137
      g.lineTo(x+radius*Math.cos(a),height+radius*Math.sin(a))
      g.stroke()
    }
    if (t<.42) disc(120+90*t,276+320*smooth(t/.42),77,night ? '#fffbd9' : '#e2eaff')
    for (let i=0; i<9; i++) {
      const x = (random(i+35)-.5)*width + t*175
      const y = 119 + random(i+105)*322
      g.save()
      g.translate(x,y)
      g.scale(1,.075)
      glow(0,0,165+random(i)*161,'#fff5de56')
      g.restore()
    }
    for (let i=0; i<8; i++) {
      const x = width*(.08+random(i)*.27) + 175*(.5-t)
      const y = 260+random(i+320)*135-55*t
      const flap = Math.sin(22*t+i)*9
      g.lineWidth = 2.8
      g.strokeStyle = '#1b1a35be'
      g.beginPath()
      g.moveTo(x-15,y+flap)
      g.quadraticCurveTo(x-6,y-4,x,y+4)
      g.quadraticCurveTo(x+6,y-4,x+15,y+flap)
      g.stroke()
    }
    const tones = [
      [[41,64,107],[172,102,99]], [[30,46,82],[126,71,86]],
      [[18,29,58],[72,49,73]], [[9,15,36],[39,29,52]],
    ]
    ridges.forEach((path,i) => {
      g.save()
      g.translate((t-.5)*i*37,0)
      g.fillStyle = tint(...tones[i],day)
      g.fill(path,'nonzero')
      g.restore()
      if (i===1) {
        g.save()
        g.translate(-Math.min(half*.58,350),480)
        g.fillStyle = tint([26,38,71],[103,64,82],day)
        for (const [x,y,w] of [[-59,15,31],[-32,-24,24],[-8,6,44],[34,-61,25],[52,30,25]]) {
          g.fillRect(x,y,w,193)
          g.beginPath()
          g.moveTo(x-5,y)
          g.lineTo(x+w/2,y-w*2)
          g.lineTo(x+w+5,y)
          g.fill()
          const tone = g.fillStyle
          g.fillStyle = '#ffda8b'
          for (let j=0; j<3; j++) g.fillRect(x+w/2-2,y+8+j*17,4,8)
          g.fillStyle = tone
        }
        g.restore()
      }
    })
    const veil = g.createLinearGradient(0,430,0,930)
    veil.addColorStop(0,'#06091a00')
    veil.addColorStop(.56,'#06091a9e')
    veil.addColorStop(1,'#06091afa')
    g.fillStyle = veil
    g.fillRect(-half,430,width,570)
    layer.style.opacity = reduced ? 1 : smooth(t/.17)*smooth((1-t)/.145)
    title.style.opacity = reduced ? 1 : smooth((t-.1)/.2)
    title.style.transform = 'translateY('+ (reduced ? 0 : 22*(1-smooth(t/.44))) +'%)'
  }
  return { draw, clear() { layer.hidden = true; last = null } }
}
