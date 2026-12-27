import { Fight, HEALTH } from './engine.js'
import { brain } from './brain.js'
import { dummyInput } from './control.js'
import { styles } from './roster.js'

export const modes = { watch: 'AI 对战', solo: '玩家挑战', versus: '双人对战', lab: '训练场' }
const tactics = { press: '近身压制', zone: '距离牵制', balanced: '均衡', counter: '防守反击' }
const historyKey = 'arena.strike.replays.v1'
export function history() {
  try {
    return JSON.parse(localStorage.getItem(historyKey) || '[]')
  } catch {
    return []
  }
}
export function player(mode, i) {
  return mode === 'versus' || (mode !== 'watch' && !i)
}
export function short(key) {
  return key.split('|').at(-1).split('/').at(-1).split(':').at(-1)
}
async function coaching(model, p, q, last) {
  if (!model) return { tactic: 'balanced' }
  const describe = (f) => ({ style: f.char.style, hp: f.hp, power: f.power })
  try {
    const res = await fetch('/api/games/strike/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, self: describe(p), enemy: describe(q), last }),
      signal: AbortSignal.timeout(12000),
    })
    if (!res.ok) throw Error()
    const reply = await res.json()
    if (!Object.hasOwn(tactics, reply.tactic)) throw Error()
    return reply
  } catch {
    return { tactic: 'balanced', fallback: true }
  }
}
export class Match {
  constructor(settings, replay) {
    this.replay = replay
    this.settings = structuredClone(replay?.settings || settings)
    this.data = { settings: this.settings, rounds: [], when: Date.now() }
    this.index = [0, 0]
    this.wins = [0, 0]
    this.round = 0
    this.done = false
    this.team = this.settings.team && this.settings.mode !== 'lab'
    this.lab = this.settings.mode === 'lab'
  }
  current(i) {
    return this.settings.teams[i][this.index[i]]
  }
  async prepare(preview = false) {
    const previous = this.sim
    const mode = this.settings.mode
    const f = (this.sim = new Fight([this.current(0), this.current(1)], this.lab))
    const record = this.replay?.rounds[this.round]
    if (this.replay && !record) throw new Error('回放缺少本回合数据')
    const decisions = []
    for (const p of f.players) {
      if (previous) {
        const last = previous.players[p.i]
        if (!this.team || previous.result.winner === p.i) p.power = last.power
        if (this.team && previous.result.winner === p.i) p.hp = p.white = Math.min(HEALTH, last.hp + 180)
      }
      if (this.lab) {
        p.x = p.i ? 755 : 655
      }
    }
    for (const p of f.players) {
      const key = !this.lab && !player(mode, p.i) && this.settings.coaches[p.i]
      const last = !previous
        ? 'first'
        : previous.result.winner === -1
          ? 'draw'
          : previous.result.winner === p.i
            ? 'win'
            : 'loss'
      decisions.push(record ? record.decisions[p.i] : coaching(!preview && key, p, f.players[1 - p.i], last))
    }
    const coaches = await Promise.all(decisions)
    this.round++
    this.tape = { decisions: coaches, events: [], ids: f.players.map((p) => p.char.id) }
    this.data.rounds.push(this.tape)
    this.cursor = 0
    this.last = [0, 0]
    this.bots = f.players.map(() => brain(Math.floor(Math.random() * 4294967296), this.settings.level))
    this.title = {
      round: this.round,
      wins: this.wins,
      index: this.index,
      team: this.team ? this.settings.teams : null,
      names: f.players.map((p) => p.char.name),
      roles: f.players.map((p, i) => {
        if (player(mode, i)) return i + 1 + 'P · ' + styles[p.char.style][0]
        if (this.lab) return '训练对手'
        if (!this.settings.coaches[i]) return '本地 AI · ' + styles[p.char.style][0]
        return coaches[i].fallback
          ? '教练未响应 · 本地 AI'
          : short(this.settings.coaches[i]) + ' · ' + (preview ? '教练' : tactics[coaches[i].tactic])
      }),
    }
  }
  step(human, dummy = 0) {
    const f = this.sim
    if (this.replay) {
      const next = this.replay.rounds[this.round - 1].events[this.cursor]
      if (next && next[0] === f.frame) {
        this.last = next.slice(1)
        this.cursor++
      }
    } else {
      const masks = f.players.map((p, i) =>
        player(this.settings.mode, i)
          ? human[i]
          : this.lab
            ? dummyInput(dummy, f)
            : this.bots[i](f, i, this.tape.decisions[i].tactic),
      )
      if (!this.lab && masks.some((v, i) => v !== this.last[i])) this.tape.events.push([f.frame, ...masks])
      this.last = masks
    }
    f.step(this.last)
    if (f.result) {
      const winner = f.result.winner
      this.tape.winner = winner
      this.tape.hp = f.players.map((p) => p.hp)
      if (winner >= 0) this.wins[winner]++
      this.done = this.team
        ? winner === -1
          ? this.index.some((n) => n === 2)
          : this.index[1 - winner] === 2
        : this.wins.some((n) => n === 2) || this.round >= 5
      if (this.team && winner === -1 && this.done) {
        this.winner = this.index[0] === this.index[1] ? -1 : this.index[0] < this.index[1] ? 0 : 1
      } else this.winner = this.wins[0] === this.wins[1] ? -1 : Number(this.wins[1] > this.wins[0])
      if (this.done && this.team && winner >= 0) this.winner = winner
      if (this.done && !this.replay) {
        this.data.winner = this.winner
        this.data.wins = this.wins
        try {
          localStorage.setItem(historyKey, JSON.stringify([this.data, ...history()].slice(0, 12)))
        } catch {
          this.noStorage = true
        }
      }
    }
  }
  advance() {
    if (this.team) {
      for (const p of this.sim.players) if (p.i !== this.sim.result.winner) this.index[p.i]++
    }
    return this.prepare()
  }
}
