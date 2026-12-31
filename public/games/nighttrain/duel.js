// Only act() may reveal a shell. The conductor reasons from counts and its own notes.
function assess(notes, live, blank) {
  for (const round of notes) {
    if (round === 'live') live--
    if (round === 'blank') blank--
  }
  const known = notes[0] ?? (!live ? 'blank' : !blank ? 'live' : null)
  return { known, live, blank }
}

export class Duel {
  #random
  #leg = 0
  #turn = 0
  #tickets = [3, 3]
  #winner = null
  #rounds
  #live
  #notes
  #tools

  constructor(random = Math.random) {
    this.#random = random
    this.#load()
  }

  #load() {
    this.#leg++
    const size = this.#leg === 1 ? 5 : 4 + Math.floor(this.#random() * 3)
    this.#live = this.#leg === 1 ? 2 : 1 + Math.floor(this.#random() * (size - 1))
    const rounds = Array(size).fill('blank').fill('live', 0, this.#live)
    for (let i = size - 1; i > 0; i--) {
      const j = Math.floor(this.#random() * (i + 1))
      ;[rounds[i], rounds[j]] = [rounds[j], rounds[i]]
    }
    this.#rounds = rounds
    this.#notes = [Array(size).fill(null), Array(size).fill(null)]
    this.#tools = [{ peek: true, ring: true }, { peek: true, ring: true }]
  }

  view(seat = 0) {
    if (seat !== 0 && seat !== 1) throw new RangeError('无效席位')
    const blank = this.#rounds.length - this.#live
    return {
      turn: this.#turn,
      leg: this.#leg,
      tickets: [...this.#tickets],
      live: this.#live,
      blank,
      known: this.#rounds.length ? assess(this.#notes[seat], this.#live, blank).known : null,
      tools: this.#tools.map((tool) => ({ ...tool })),
      winner: this.#winner,
    }
  }

  act(action) {
    if (this.#winner !== null) throw new Error('对局已结束')
    const actor = this.#turn
    const tool = this.#tools[actor]
    const event = { actor, action, reload: false }
    if (action === 'peek') {
      if (!tool.peek) throw new Error('本段已经验过弹')
      tool.peek = false
      this.#notes[actor][0] = this.#rounds[0]
    } else if (action === 'ring') {
      if (!tool.ring || this.#rounds.length < 2) throw new Error('当前无法鸣铃')
      tool.ring = false
      for (const queue of [this.#rounds, ...this.#notes]) queue.push(queue.shift())
    } else if (action === 'self' || action === 'other') {
      event.target = action === 'self' ? actor : 1 - actor
      event.round = this.#rounds.shift()
      for (const notes of this.#notes) notes.shift()
      if (event.round === 'live') {
        this.#live--
        if (--this.#tickets[event.target] === 0) this.#winner = 1 - event.target
      }
      if (event.round === 'live' || action === 'other') this.#turn = 1 - actor
      if (!this.#rounds.length && this.#winner === null) {
        this.#load()
        event.reload = true
      }
    } else {
      throw new RangeError('无效动作')
    }
    return event
  }

  choose() {
    const seat = this.#turn
    const { tools, tickets, live, blank, winner } = this.view(seat)
    if (winner !== null) throw new Error('对局已结束')
    const odds = assess(this.#notes[seat], live, blank)
    if (odds.known === 'live') return 'other'
    if (odds.known === 'blank') {
      // Park a verified blank at the back to keep the true remaining odds private.
      if (tools[seat].ring && !tools[1 - seat].peek && live && blank > 1) return 'ring'
      return 'self'
    }
    if (tools[seat].peek) return 'peek'
    return tickets[seat] > 1 && odds.blank > 2 * odds.live ? 'self' : 'other'
  }
}
