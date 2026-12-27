// Public dialogue only. Keep audio out of the simulation and its stored frames.
import { articulation } from '../games/tetris/actors/articulation.js'
import { fastReplay, measure } from '../games/tetris/actors/pacing.js'

const styles = {
  neutral:'自然平静', fierce:'认真地强调', doubt:'带怀疑地反问', smug:'带着笑意挑衅', wink:'俏皮地打趣',
  sweat:'有点心虚，慌张地辩解', pout:'委屈地小声抱怨', startle:'吃惊地反问', laugh:'笑着说',
  sigh:'轻叹一声，无奈地说', fury:'着急地提高音量反驳', squeeze:'不服气地回嘴', grit:'咬牙压低声音',
  cackle:'忍不住笑出声', star:'惊喜地赞叹', blank:'愣住再开口', cry:'带着哭腔', bashful:'腼腆地轻声说',
  dizzy:'迷惑地说', love:'开心地赞叹', ponder:'边想边说', wary:'警觉地试探', hesitate:'犹豫着说',
  annoyed:'不耐烦地反问', relief:'松了口气', smile:'微笑着说',
}
const voices = {
  openai: ['serena','冷静干练'], gemini: ['vivian','轻快灵动'], deepseek: ['vivian','活泼，语速稍快'],
  hunyuan: ['serena','温柔从容'], claude: ['serena','温柔细腻'], grok: ['vivian','带一点坏笑'],
  qwen: ['vivian','自信俏皮'], kimi: ['serena','慵懒放松'], doubao: ['vivian','朝气十足'],
  zhipu: ['serena','理性利落'], baichuan: ['serena','沉着稳重'], stepfun: ['vivian','果断清脆'],
  mistral: ['vivian','语气洒脱'], cohere: ['serena','亲切自然'], nvidia: ['vivian','充满干劲'],
  yi: ['serena','柔和清晰'], meta: ['vivian','开朗直爽'], minimax: ['vivian','灵巧机敏'],
}
const rate = 24000, frameSize = rate / 50

export function scriptFor(name, cue) {
  const [voice, style] = Object.hasOwn(voices, name) ? voices[name] : voices.openai
  const direction = cue.poses || [cue.line, ...(cue.line.changes || [])]
  const delivery = direction.map(p => {
    const mood = p.intensity === 0 ? 'neutral' : p.expression
    if (!Object.hasOwn(styles, mood)) return ''
    return (p.intensity < .5 ? '略微' : '') + styles[mood]
  }).filter((s,i,a) => s && s !== a[i-1]).join('，然后')
  const instructions = ('年轻女生，' + style + '。像和朋友打游戏时自然接话。' + delivery).slice(0,100)
  const text = cue.line.text.replace(/DeepSeek/gi,'蓝色大肥鱼').replace(/GLM/gi,'智谱').replace(/HY4/gi,'混元四')
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu,'').trim()
  const parts = []
  let part = ''
  for (const word of text.match(/[^。！？!?；，,]+[。！？!?；，,]*|[。！？!?；，,]+/gu) || []) {
    if (part.length + word.length > 110 && part) { parts.push(part); part = '' }
    part += word
    while (part.length > 110) {
      const end = /[\uD800-\uDBFF]/.test(part[109]) ? 109 : 110
      parts.push(part.slice(0,end))
      part = part.slice(end)
    }
  }
  if (part) parts.push(part)
  return parts.map(text => ({ voice, text, instructions }))
}

// 20 ms RMS envelope. Gate the room tone, follow short closures, smooth vowels.
export function envelope(pcm, out = []) {
  for (let i = 0; i < pcm.length; i += frameSize) {
    let power = 0
    const end = Math.min(i + frameSize, pcm.length)
    for (let j = i; j < end; j++) power += pcm[j] * pcm[j]
    const rms = Math.sqrt(power / (end-i))
    const open = Math.min(1, Math.sqrt(Math.max(0, rms - .006) * 6.3))
    out.push(open ? .78 * open + .22 * (out.at(-1) || 0) : 0)
  }
  return out
}

async function stream(body, signal, append) {
  const res = await fetch('/api/voice', { method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify(body), signal })
  if (!res.ok || res.headers.get('Content-Type') !== 'application/octet-stream') {
    throw Object.assign(Error('语音服务不可用'), {status:res.status})
  }
  const reader = res.body.getReader()
  let tail = new Uint8Array()
  while (true) {
    const {value, done} = await reader.read()
    if (done) break
    const joined = new Uint8Array(tail.length + value.length)
    joined.set(tail); joined.set(value,tail.length)
    const samples = Math.floor(joined.length / (2*frameSize)) * frameSize
    if (samples) append(new Int16Array(joined.buffer,0,samples))
    tail = joined.slice(2*samples)
  }
  if (tail.length % 2) throw Error('语音数据不完整')
  if (tail.length) append(new Int16Array(tail.buffer))
}

export class VoicePlayer {
  constructor() {
    this.enabled = false
    this.retryAt = 0
    this.speed = 1
    this.sources = new Set()
  }
  async install() {
    if (!['127.0.0.1','localhost','macmini','macmini.local'].includes(location.hostname)) return
    const sound = document.getElementById('btn-sound')
    if (!sound || !window.AudioContext) return
    this.game = location.pathname.match(/\/games\/([^/]+)/)?.[1]
    const config = await fetch('/api/voice?game=' + encodeURIComponent(this.game),
      {signal:AbortSignal.timeout(2500)}).then(r => r.json()).catch(() => null)
    if (!config?.enabled) return
    if (!config.online) this.retryAt = Date.now() + 15000
    const button = this.button = document.createElement('button')
    button.type = 'button'
    button.id = 'btn-voice'
    button.className = sound.className
    button.style.cssText = 'flex-shrink:0;width:34px;min-width:34px;padding:0;display:inline-flex;align-items:center;justify-content:center'
    button.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3 10v4m4-8v12m5-15v18m5-15v12m4-8v4"/></svg>'
    this.label()
    sound.before(button)
    button.onclick = async () => {
      if (this.enabled) {
        this.enabled = false
        this.cancel()
        this.label()
        return
      }
      try {
        this.ctx ??= new AudioContext({latencyHint:'interactive'})
        await this.ctx.resume()
        this.enabled = true
        this.label()
      } catch { this.label('浏览器无法播放配音') }
    }
    window.addEventListener('pagehide', () => this.cancel())
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.cancel() })
  }
  label(error) {
    if (!this.button) return
    const b = this.button
    b.setAttribute('aria-pressed',String(this.enabled))
    b.title = error || (!this.enabled ? '开启角色配音' : fastReplay(this.speed) ? '高速回放已暂停配音'
      : this.retryAt > Date.now() ? '配音暂不可用，自动跳过' : '关闭角色配音')
    b.setAttribute('aria-label',b.title)
    b.style.color = error ? '#ff8978' : this.enabled ? '#64e4cb' : ''
  }
  setSpeed(speed) {
    if (this.speed === speed) return
    this.speed = speed
    if (fastReplay(speed)) this.cancel()
    this.label()
  }
  // Hold only the spectator's board, never the simulation. Limit catch-up
  // after a long background interval to avoid a backlog of stale lines.
  liveTurn(current, latest) {
    if (!this.enabled || this.retryAt > Date.now() || fastReplay(this.speed) || current >= latest) return latest
    if (this.busy) return current
    return latest - current <= 3 ? current + 1 : latest
  }
  get busy() {
    // HTTP, SSH and GPU startup are never reasons to hold the board. Only
    // a line with playable samples may finish before the next turn.
    return !!this.job?.playing && this.ctx.state === 'running' && this.ctx.currentTime < this.job.end + .18
  }
  cancel() {
    this.job?.controller.abort()
    this.job = null
    for (const source of this.sources) source.stop()
    this.sources.clear()
    this.event = null
  }
  skip(event, delay) {
    this.cancel()
    this.event = event
    this.retryAt = Date.now() + delay
    this.label()
  }
  play(event, cast, delay = 0) {
    if (!this.enabled || this.retryAt > Date.now() || fastReplay(this.speed) || document.hidden || this.ctx.state !== 'running') return
    if (event === this.event) {
      if (this.job) this.bind(cast, this.job)
      return
    }
    // A slow first packet can lose the race to the next move. Do not
    // immediately start another request on every frame of the replay.
    if (this.job && !this.job.playing) return this.skip(event, 3000)
    this.cancel()
    this.event = event
    const tracks = cast.filter(a => a?.current?.line.text && a.current.start != null)
      .sort((a,b) => (a.current.speechStart ?? a.current.start) - (b.current.speechStart ?? b.current.start))
      .map(a => this.prepare(a)).filter(t => t.parts.length)
    if (!tracks.length) return
    const job = this.job = {tracks, controller:new AbortController(), loading:true, end:this.ctx.currentTime+delay}
    this.bind(cast,job)
    this.run(job).catch(error => {
      if (this.job !== job) return
      this.skip(event, error.status === 429 ? 1500 : 15000)
    })
  }
  prepare(actor) {
    const {current:cue, name, seat} = actor
    const {text,span} = cue.line
    const duration = Math.max(.75,span * .2)
    const line = {...cue.line, duration, envelope:[], beats:articulation(measure(text).units,span,duration)}
    const ctx = this.ctx
    return {seat, line, parts:scriptFor(name,cue), start:Infinity, end:0, samples:0,
      seconds() { return this.start === Infinity ? -1 : ctx.currentTime - this.start - (ctx.outputLatency || 0) }}
  }
  bind(cast, {tracks, controller}) {
    for (const actor of cast) {
      if (!actor) continue
      const cue = actor.current
      const own = tracks.find(t => t.seat === actor.seat)
      const peer = tracks.find(t => t.line.text === cue.reply.text && t !== own)
      cue.audio = {own, peer, poses:cue.poses && tracks[0], signal:controller.signal}
    }
  }
  async run(job) {
    let timer
    const watchdog = () => {
      clearTimeout(timer)
      timer = setTimeout(() => job.controller.abort(), 1900)
    }
    try {
      for (const track of job.tracks) {
        for (const part of track.parts) {
          watchdog()
          await stream({...part,game:this.game},job.controller.signal,data => {
            if (this.job !== job || job.controller.signal.aborted) return
            watchdog()
            const ctx = this.ctx, source = ctx.createBufferSource()
            const buffer = ctx.createBuffer(1,data.length,rate)
            const pcm = buffer.getChannelData(0)
            for (let i=0; i<data.length; i++) pcm[i] = data[i]/32768
            envelope(pcm,track.line.envelope)
            const at = Math.max(ctx.currentTime + .012,job.end)
            if (track.start === Infinity) track.start = Math.max(at,ctx.currentTime+.062)
            else track.start += Math.max(0,at-track.end)
            source.buffer = buffer
            source.connect(ctx.destination)
            this.sources.add(source)
            source.onended = () => this.sources.delete(source)
            source.start(Math.max(track.start,at))
            job.playing = true
            track.samples += data.length
            track.end = job.end = track.start + track.samples/rate
            track.line.duration = Math.max(track.line.duration,track.samples/rate+.16)
          })
        }
        if (!track.samples) throw Error('空音频')
        track.line.duration = track.samples/rate
        job.end += .14
      }
      job.loading = false
      if (this.job === job) this.label()
    } finally { clearTimeout(timer) }
  }
}

export const voice = new VoicePlayer()
