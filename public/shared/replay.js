import { localPath } from './locale.js'

// A shared replay URL pins only this tab. Never select a match in the simulation.
const params = new URLSearchParams(location.search)
export const replayId = params.has('match') && params.has('replay') ? Number(params.get('match')) : null
export const replayPaused = replayId !== null && params.get('paused') === '1'

// Keep the game's presentation clock (speech, animations and catching up)
// independent of the network. Only public live status opts into this feed.
let source, latest, update, watchdog, retryAt = 0, fallback, refreshAt = 0
function disconnect() {
  clearTimeout(watchdog)
  source?.close()
  source = latest = update = fallback = null
}
function connect(game) {
  const fail = () => {
    disconnect()
    retryAt = performance.now() + 25000 + Math.random() * 10000
  }
  let feed
  try {
    feed = new EventSource('/api/live?game=' + encodeURIComponent(game) + '&delta=1')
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
    update = fallback = null
    heartbeat()
  }
  feed.addEventListener('update', event => {
    if (source !== feed) return
    if (!latest) return fail()
    update = event.data
    heartbeat()
  })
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
    try {
      const full = JSON.parse(raw)
      if (!update) return full
      // The first match and all live fields are replaced, never merged.
      // Older matches belong to the last complete snapshot on this connection.
      const data = JSON.parse(update)
      full.matches[0] = data.matches[0]
      data.matches = full.matches
      return data
    } catch { disconnect() }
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

// The initial frame and manual seeks keep their single-frame URLs (also used
// by HTML preload). Only continuous playback can start a bounded range read.
let finishedReplay = false
export function replayWindow(fetchFrame, { game, speed, rail, maxFrames = 4 } = {}) {
  const recent = new Map()
  let pending, singleOnly = false
  function remember(turn, task) {
    recent.set(turn, task)
    if (recent.size > 16) recent.delete(recent.keys().next().value)
  }
  function read(id, turn) {
    if (id !== replayId || id <= 0) return fetchFrame(id, turn)
    if (!recent.has(turn)) {
      if (pending && turn >= pending.start && turn < pending.end)
        return pending.task.then(() => read(id, turn))
      const task = fetchFrame(id, turn)
      remember(turn, task)
      task.catch(() => { if (recent.get(turn) === task) recent.delete(turn) })
    }
    return recent.get(turn)
  }
  async function load(id, start, count) {
    const extra = rail?.() ? '&rail=1' : ''
    const res = await fetch(`/api/games/${game}/frames?id=${id}&turn=${start}&count=${count}${extra}`, {
      signal: AbortSignal.timeout(6000),
    })
    if (!res.ok) throw Error('Unavailable replay range')
    const frames = await res.json()
    if (!Array.isArray(frames) || frames.length !== count ||
        frames.some((frame, i) => frame?.turn !== start + i || !frame.state))
      throw Error('Invalid replay range')
    frames.forEach(frame => remember(frame.turn, Promise.resolve(frame)))
  }
  function warm(id, turn, latest) {
    if (id !== replayId || id <= 0 || turn > latest || document.hidden || navigator.connection?.saveData) return
    if (!game || !finishedReplay || singleOnly) {
      read(id, turn).catch(() => {})
      return
    }
    if (pending) return
    const rate = speed()
    const size = Math.min(maxFrames, rate >= 6 ? 8 : rate >= 2 ? 4 : 2)
    // At high rates start the next request while the last few turns play.
    let start = turn
    while (start <= latest && recent.has(start)) start++
    if (start > latest || start - turn > Math.min(size - 1, Math.floor(rate * .8))) return
    let count = 1
    while (count < size && start + count <= latest && !recent.has(start + count)) count++
    if (count === 1) {
      read(id, start).catch(() => {})
      return
    }
    // Old servers, timeouts and oversized ranges fall back only on demand.
    // Never turn one failed request into a burst of speculative retries.
    const task = load(id, start, count).catch(() => { singleOnly = true })
      .finally(() => { pending = null })
    pending = { start, end: start + count, task }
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

let trackingEnd = false
function trackEnd(match) {
  const game = location.pathname.split('/').filter(Boolean).at(-1)
  const bar = document.getElementById('scrub') || document.getElementById('seek')
  if (!bar || trackingEnd) return
  trackingEnd = true
  const check = () => {
    if (!(Number(bar.max) > 0 && Number(bar.value) === Number(bar.max))) return
    try { localStorage.setItem('arena.finished.' + [game, match.id, match.created, match.latest].join('.'), '1') } catch {}
    clearInterval(timer)
    window.removeEventListener('pagehide', check)
  }
  const timer = setInterval(check, 1000)
  window.addEventListener('pagehide', check)
}

export function viewing(data) {
  if (replayId !== null) {
    const match = data.matches.find(m => m.id === replayId && m.latest > 0)
    if (!match) {
      // A deleted or stale link must not play the active match by mistake.
      location.replace(localPath('/?missing-replay'))
      throw Error('回放不可用')
    }
    finishedReplay = replayId > 0 && !!match.result && match.result !== 'null' && !match.config?.demo
    if (finishedReplay && !match.roomSeats) trackEnd(match)
    if (data.cloudReplay !== false && replayId > 0) {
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
