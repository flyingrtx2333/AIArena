import { localPath } from './locale.js'

// A shared replay URL pins only this tab. Never select a match in the simulation.
const params = new URLSearchParams(location.search)
export const replayId = params.has('match') && params.has('replay') ? Number(params.get('match')) : null
export const replayPaused = replayId !== null && params.get('paused') === '1'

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
