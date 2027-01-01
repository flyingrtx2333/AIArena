// Room chat includes move dialogue in delivery order. Public matches and
// older frames can also supply just the newest-first move log.
function moveLines(log) {
  const lines = []
  for (const { turn, seat, report, replies } of log.slice().reverse()) {
    if (report?.quip) lines.push({ turn, seat, quip: report.quip })
    for (const reply of replies || []) {
      if (reply.quip) lines.push({ turn, seat: reply.seat, quip: reply.quip })
    }
  }
  return lines
}

function duration(text) {
  return Math.min(8000, Math.max(4000, 3000 + 200 * Array.from(text).length))
}

export function createBubbles(root) {
  const seen = new Set()
  const active = new Map()
  let match, turn, timer

  function paint() {
    clearTimeout(timer)
    const now = performance.now()
    let next = Infinity
    for (const [seat, line] of active) {
      if (line.until <= now) active.delete(seat)
      else next = Math.min(next, line.until)
    }
    for (const el of root.children) {
      const bubble = el.querySelector('.quip')
      const text = active.get(el.dataset.side)?.text || ''
      if (bubble.textContent !== text) bubble.textContent = text
      bubble.hidden = !text
    }
    if (next < Infinity) timer = setTimeout(paint, Math.ceil(next - now))
  }

  function render(gameId, state, messages, live, deferred) {
    const reset = turn == null || gameId !== match || state.turn < turn ||
      state.phase === 'lobby' || state.phase === 'deploy'
    if (reset) {
      seen.clear()
      active.clear()
    }
    const now = performance.now()
    // The last entry per speaker wins, including when a late move reaction
    // was inserted before a chat reply that we have already displayed.
    const latest = new Map()
    for (const row of messages ?? moveLines(state.log)) {
      if (row.turn > state.turn) continue
      const key = row.id || `${row.turn}:${row.seat}`
      if (seen.has(key) || deferred?.has(key)) latest.delete(row.seat)
      else latest.set(row.seat, row)
      seen.add(key)
    }
    // A poll may deliver a reply and the following move together. Seeking
    // a replay should not play all the dialogue from the skipped turns.
    const since = reset ? state.turn : live ? turn : Math.max(turn, state.turn - 1)
    for (const [seat, row] of latest) {
      // In a live public game a reply may finish several plies after
      // the event. Keep its real turn when displaying it and when seeking.
      const late = !live && messages && !reset && state.turn - turn <= 1 && state.turn - row.turn <= 6
      if ((!late && row.turn < since) || active.get(seat)?.until === Infinity) continue
      if (!row.quip) {
        active.delete(seat)
        continue
      }
      const age = reset && live && row.sentAt ? Math.max(0, Date.now() - row.sentAt) : 0
      const text = late && row.turn < since ? '#' + row.turn + ' ' + row.quip : row.quip
      active.set(seat, { text, until: now + duration(row.quip) - age })
    }
    match = gameId
    turn = state.turn
    paint()
  }

  // A spoken line belongs to the audio source, even across board updates.
  render.speak = (row, signal) => {
    const line = { text: row.quip, until: Infinity }
    active.set(row.seat, line)
    paint()
    signal.addEventListener('abort', () => {
      if (active.get(row.seat) !== line) return
      active.delete(row.seat)
      paint()
    }, { once: true })
  }
  return render
}
