// The stage placeholder is in the HTML, so it also covers a slow module graph.
const initial = document.getElementById('game-loading')
const english = document.documentElement.lang === 'en'
const query = new URLSearchParams(location.search)
if (initial) {
  const room = query.has('room') || query.has('play')
  const replay = query.has('replay')
  initial.querySelector('span').textContent = room ? (english ? 'Joining room' : '正在进入房间')
    : replay ? (english ? 'Loading replay' : '正在载入回放')
    : (english ? 'Loading match' : '正在载入对局')
}

export function gameReady() {
  if (initial?.isConnected) initial.remove()
}

export function gameFailed() {
  if (!initial?.isConnected) return
  initial.classList.add('failed')
  initial.querySelector('span').textContent = english ? 'Could not load' : '加载失败'
}

// Keep the previous frame visible. Only the latest foreground seek owns the
// indicator, never the status poll, a cache fill or a superseded request.
let waiting
export async function waitForFrame(request) {
  if (initial?.isConnected) return request
  waiting?.bar?.remove()
  const task = {}
  waiting = task
  const timer = setTimeout(() => {
    if (waiting !== task) return
    const bar = document.createElement('div')
    task.bar = bar
    bar.id = 'game-buffering'
    bar.setAttribute('role', 'status')
    bar.setAttribute('aria-label', english ? 'Loading frame' : '正在载入画面')
    document.body.append(bar)
  }, 300)
  try {
    return await request
  } finally {
    clearTimeout(timer)
    task.bar?.remove()
    if (waiting === task) waiting = null
  }
}

// Keep the live cadence for in-progress matches. Refresh an idle table on
// visibility changes, and stop scheduling fixed replay links after frame one.
export function matchPoll(read, delay) {
  let timer, pending, started = false
  async function refresh() {
    started = true
    while (pending) await pending
    clearTimeout(timer)
    const task = read()
    pending = task
    try {
      await task
    } finally {
      if (task === pending) {
        pending = null
        const ms = delay()
        if (ms && !document.hidden) timer = setTimeout(refresh, ms)
      }
    }
  }
  document.addEventListener('visibilitychange', () => {
    clearTimeout(timer)
    if (started && !document.hidden && !pending && delay()) refresh()
  })
  return refresh
}

// A slow activity log should never hold up the next board poll. A new match
// replaces its rows array, invalidating replies from all earlier visits.
export function activityLog(game, update) {
  let pending, task
  return function refresh(id, rows, expected) {
    if (pending === rows) return task
    return task = load(id, rows, expected)
  }
  async function load(id, rows, expected) {
    if (rows.length === expected) {
      pending = null
      update(0)
      return
    }
    pending = rows
    try {
      const after = rows.at(-1)?.seq || 0
      const response = await fetch(`/api/games/${game}/calls?id=${id}&after=${after}`, {
        cache: 'no-store', signal: AbortSignal.timeout(15000),
      })
      if (!response.ok) throw Error('HTTP ' + response.status)
      const data = await response.json()
      if (pending !== rows) return
      rows.push(...data.rows)
      update(data.rows.length)
    } catch (e) {
      if (pending === rows) console.warn(game, 'calls', e)
    } finally {
      if (pending === rows) pending = null
    }
  }
}
