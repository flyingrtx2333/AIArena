import { localPath } from './locale.js'
import { matchModelBrand } from '../logos.js'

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

// Scene setup can take another round trip for the map, turn and commentary.
// Reuse the same CORS image requests as the renderer while those are in flight.
let warmedMatch
function warmCast(data) {
  const atlases = import.meta.arenaAtlases
  if (!atlases || warmedMatch === data.id) return
  warmedMatch = data.id
  if (navigator.connection?.saveData || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const match = data.matches?.find((m) => m.id === data.id)
  if (!match || match.roomSeats) return
  const brands = new Set(Object.values(match.config?.models || {}).map(matchModelBrand))
  for (const brand of brands) {
    if (!atlases[brand]) continue
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.src = atlases[brand]
  }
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
  warmCast(data)
  for (const id of ['btn-providers', 'btn-new']) {
    const button = document.getElementById(id)
    if (button) button.hidden = data.spectator
  }
  return data
}
