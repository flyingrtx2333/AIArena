const button = document.getElementById('btn-sound')
const clips = {}
let context, master
let enabled = localStorage.getItem('tank-muted') !== 'yes'
let lastPing = -Infinity
const sources = new Set()

function display() {
  button.textContent = enabled ? '音效 开' : '音效 关'
  button.setAttribute('aria-pressed', String(enabled))
}

function unlock() {
  if (!enabled || !window.AudioContext) return
  if (!context) {
    context = new AudioContext()
    master = context.createGain()
    master.connect(context.destination)
    for (const name of ['fire', 'wall', 'destroy', 'win']) {
      fetch(new URL('./' + name + '.wav', import.meta.url))
        .then(r => r.arrayBuffer())
        .then(bytes => context.decodeAudioData(bytes))
        .then(buffer => { clips[name] = buffer })
        .catch(() => { button.title = '部分音效加载失败，请刷新页面' })
    }
  }
  if (context.state === 'suspended') context.resume()
}
display()
document.addEventListener('pointerdown', unlock)
document.addEventListener('keydown', unlock)
button.onclick = () => {
  enabled = !enabled
  localStorage.setItem('tank-muted', enabled ? 'no' : 'yes')
  if (enabled) unlock()
  else silence()
  display()
}

export function silence() {
  for (const source of sources) source.stop()
  sources.clear()
}

export function playCue(cue, width) {
  const { kind, x, id } = cue
  if (!enabled || !clips[kind] || document.hidden) return
  const now = context.currentTime
  if (kind === 'wall') {
    if (now - lastPing < .085) return
    lastPing = now
  }
  const src = context.createBufferSource()
  src.buffer = clips[kind]
  src.playbackRate.value = cue.expired ? .72 : kind === 'wall' ? .89 + (id % 5) * .063 : kind === 'fire' ? .95 + id * .045 : 1
  const pan = context.createStereoPanner()
  pan.pan.value = (x / width - .5) * 1.35
  const gain = context.createGain()
  gain.gain.value = {fire: .36, wall: .19, destroy: .78, win: .34}[kind]
  src.connect(pan).connect(gain).connect(master)
  sources.add(src)
  src.onended = () => sources.delete(src)
  src.start(now + (kind === 'win' ? .54 : 0))
}

export function cuesFor(st, previous) {
  const cues = []
  const end = st.motion.at(-1)[0]
  Object.entries(st.motion[0][1]).forEach(([seat,[x,y]],id) => {
    if (st.tanks[seat]?.fired === false) return
    const angle = st.tanks[seat].angle * Math.PI / 180
    cues.push({kind:'fire', seat, at:0, x:x+.51*Math.cos(angle), y:y+.51*Math.sin(angle), id})
  })
  if (st.impacts) {
    for (const {tick, id, x, y, expired} of st.impacts) {
      cues.push({kind:'wall', at:tick/end, x, y, id, expired})
    }
  } else {
    inferRebounds(cues, st, previous, end)
  }
  for (const e of st.events) {
    if (e.type === 'kill') cues.push({kind:'destroy', x:e.x,y:e.y,at:e.tick/end, event:e})
  }
  if (st.winner) cues.push({kind:'win',x:st.width/2,at:1})
  return cues
}

// Older recordings store sampled positions only. Detect direction changes.
function inferRebounds(cues, st, previous, end) {
  const track = new Map()
  for (const b of previous?.shells || []) track.set(b.id, {x:b.x,y:b.y,dx:b.vx,dy:b.vy,at:0})
  for (const [tick,,shots] of st.motion) {
    for (const [id,,x,y] of shots) {
      const p = track.get(id)
      const dx = p ? x-p.x : 0, dy = p ? y-p.y : 0
      if (p && (dx*p.dx < -.0001 || dy*p.dy < -.0001)) {
        cues.push({kind:'wall', at:p.at, x:p.x, y:p.y, id})
      }
      track.set(id, {x,y,dx:Math.abs(dx)>.001 ? dx : p?.dx || 0,
        dy:Math.abs(dy)>.001 ? dy : p?.dy || 0,at:tick/end})
    }
  }
}
