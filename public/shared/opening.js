// Independent of Three.js. Read the initial status while the scene modules
// are loading and overlap the first dependent GETs with scene construction.
const path = location.pathname.replace(/^\/(?:en|zh-hant)\//, '/')
const game = path === '/index.html' ? 'starorbit' : path.split('/')[2]
const params = new URLSearchParams(location.search)
const orbit = game === 'starorbit'
const base = '/api/games/' + game + '/'
const requests = new Map()
export const practiceSeed = Math.floor(100000 + Math.random() * 900000)
const demo = params.get('demo')
export const demoSeed = /^\d{1,9}$/.test(demo) ? +demo : Math.floor(Math.random() * 999999999)

function start(path) {
  const url = base + path
  // Speculation must never trigger a write, a provider request or an
  // unhandled rejection if the page closes before the renderer starts.
  const task = fetch(url, { cache: path === 'status' ? 'no-store' : 'default', signal: AbortSignal.timeout(20000) }).catch(() => null)
  requests.set(url, task)
  return task
}

export async function openingGet(url, options) {
  await primed
  const task = requests.get(url)
  requests.delete(url)
  return (task && await task) || fetch(url, options)
}

async function warm() {
  const response = await start('status')
  if (!response?.ok || navigator.connection?.saveData) return
  const data = await response.clone().json()
  const pinned = params.has('replay') && params.has('match')
  const match = data.matches.find(m => m.id === (pinned ? Number(params.get('match')) : data.id))
  if (!match) return
  if (orbit && (pinned || match.result) && match.latest) {
    const wanted = params.has('turn') || params.has('replay') ? Math.trunc(Number(params.get('turn'))) || 0 : match.latest
    start('frame?id=' + match.id + '&turn=' + Math.max(0, Math.min(match.latest, wanted)))
    start('timeline?id=' + match.id)
  } else if (params.has('replay')) return
  else if (orbit) {
    for (let turn = 0; turn <= Math.min(5, match.latest); turn++) {
      start('frame?id=' + match.id + '&turn=' + turn)
    }
  } else if (game === 'tiandao' && (demo !== null || (data.spectator && !data.running && !match.latest))) {
    start('demo?seed=' + demoSeed)
  } else if (game === 'tycoon' && !data.busy && !data.running && !data.joinedRoom && !sessionStorage.getItem('tycoon.trail')) {
    start('practice?seed=' + practiceSeed + '&moves=')
  }
}

const primed = !params.has('play') && !params.has('room') ? warm().catch(() => {}) : null
