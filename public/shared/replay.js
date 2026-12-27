import { localPath } from './locale.js'

// A shared replay URL pins only this tab. Never select a match in the simulation.
const params = new URLSearchParams(location.search)
export const replayId = params.has('match') && params.has('replay') ? Number(params.get('match')) : null
export const replayPaused = replayId !== null && params.get('paused') === '1'

// Keep the game's presentation clock (speech, animations and catching up)
// independent of the network. Only public live status opts into this feed.
let source, latest, watchdog, retryAt = 0, fallback, refreshAt = 0
function disconnect() {
  clearTimeout(watchdog)
  source?.close()
  source = latest = fallback = null
}
function connect(game) {
  const fail = () => {
    disconnect()
    retryAt = performance.now() + 25000 + Math.random() * 10000
  }
  let feed
  try {
    feed = new EventSource('/api/live?game=' + encodeURIComponent(game))
  } catch {
    return fail()
  }
  source = feed
  const heartbeat = () => {
    if (source !== feed) return
    clearTimeout(watchdog)
    watchdog = setTimeout(fail, 5000)
  }
  heartbeat()
  feed.addEventListener('ping', heartbeat)
  feed.onmessage = event => {
    if (source !== feed) return
    latest = event.data
    heartbeat()
  }
  feed.addEventListener('done', event => {
    if (source !== feed) return
    disconnect()
    latest = event.data
  })
  feed.onerror = () => {
    if (source === feed) fail()
  }
}

export async function readStatus(request) {
  if (latest) {
    // Consumers annotate matches and mutate the status in place.
    const raw = latest
    if (!source) latest = null
    try { return JSON.parse(raw) } catch { disconnect() }
  }
  // Overflow and proxies that buffer SSE must not turn a 150 ms presentation
  // clock into a request loop. Keep the initial anonymous snapshot during handshake.
  if (fallback && performance.now() < refreshAt) return JSON.parse(fallback)
  const data = await request()
  fallback = null
  if (data.liveFeed && data.spectator && replayId === null && !document.hidden &&
      !params.has('play') && !params.has('room') && !params.has('demo')) {
    fallback = JSON.stringify(data)
    refreshAt = performance.now() + 900 + Math.random() * 300
    if (!source && performance.now() >= retryAt && typeof EventSource !== 'undefined') connect(data.liveFeed)
  }
  return data
}

document.addEventListener('visibilitychange', () => { if (document.hidden) disconnect() })
window.addEventListener('pagehide', disconnect)

// A drag previews the native slider immediately. Load only the last position
// after a short pause, and flush it on release (including keyboard changes).
export function bindScrub(input, seek, pause) {
  let timer, pending
  function flush() {
    clearTimeout(timer)
    if (pending == null) return
    const turn = pending
    pending = null
    seek(turn)
  }
  input.oninput = () => {
    pending = Number(input.value)
    pause?.()
    input.value = pending
    clearTimeout(timer)
    timer = setTimeout(flush, 90)
  }
  input.onchange = flush
}

// Share a foreground read with its one-turn lookahead. Only pinned public
// matches can reuse parsed frames. Leave live and seat-private reads untouched.
export function replayWindow(fetchFrame) {
  const recent = new Map()
  function read(id, turn) {
    if (id !== replayId || id <= 0) return fetchFrame(id, turn)
    if (!recent.has(turn)) {
      const task = fetchFrame(id, turn)
      recent.set(turn, task)
      if (recent.size > 12) recent.delete(recent.keys().next().value)
      task.catch(() => { if (recent.get(turn) === task) recent.delete(turn) })
    }
    return recent.get(turn)
  }
  function warm(id, turn, latest) {
    if (id !== replayId || id <= 0 || turn > latest || document.hidden || navigator.connection?.saveData) return
    read(id, turn).catch(() => {})
  }
  return { read, warm }
}

export function replayLink(game, id) {
  return localPath(`/games/${game}?match=${id}&replay`)
}

export function replayTurn(latest) {
  const turn = Number(params.get('turn'))
  return replayId !== null && Number.isSafeInteger(turn) ? Math.max(0, Math.min(latest, turn)) : 0
}

// Rescale only the unplayed part of a delay. While a frame is loading there
// is no timer to restart, so changing rate cannot launch a second playback loop.
export function createReplayTimer() {
  let handle, callback, deadline
  function cancel() {
    clearTimeout(handle)
    callback = null
  }
  function schedule(next, ms) {
    cancel()
    callback = next
    deadline = performance.now() + ms
    handle = setTimeout(() => {
      callback = null
      next()
    }, ms)
  }
  function rescale(previous, rate) {
    if (callback) schedule(callback, Math.max(0, deadline - performance.now()) * previous / rate)
  }
  return { schedule, cancel, rescale }
}

export function viewing(data) {
  if (replayId !== null) {
    if (!data.matches.some(m => m.id === replayId && m.latest > 0)) {
      // A deleted or stale link must not play the active match by mistake.
      location.replace(localPath('/?missing-replay'))
      throw Error('回放不可用')
    }
    if (data.cloudReplay !== false && replayId > 0) {
      const match = data.matches.find(m => m.id === replayId)
      import('./member-cloud.js').then(({ watchCloud }) => watchCloud(match)).catch(() => {})
    }
    Object.assign(data, {
      id: replayId, spectator: true, running: false, busy: false, error: '',
      streams: {}, opening: null, live_speeches: [], speed: 1,
    })
  }
  for (const id of ['btn-providers', 'btn-new']) {
    const button = document.getElementById(id)
    if (button) button.hidden = data.spectator
  }
  return data
}
