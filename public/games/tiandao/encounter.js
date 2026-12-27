// Stage only the participants in the logged encounter. A simultaneous second
// duel must never lend attackers to the one being filmed.
export function encounter(frame) {
  const { state, events } = frame
  const event =
    events.find((e) => e.type === 'ascend') || events.find((e) => e.type === 'interrupt' || e.type === 'thunder')
  if (!event || state.players[event.seat]?.location !== '天门') return null
  const defender = event.seat
  const duel = events.find((e) => e.type === 'fight' && e.target === defender)
  const group = duel?.group || []
  const traitor = events.find((e) => e.type === 'betray' && e.target === defender && group.includes(e.seat))?.seat
  const attackers = traitor ? [traitor, ...group.filter((s) => s !== traitor)] : [...group]
  return {
    defender,
    attackers,
    traitor,
    event,
    breaks: event.type !== 'ascend',
    winner: event.type === 'ascend',
    interrupted: event.type === 'interrupt' && duel?.success === true,
  }
}

// The captured sequence depicts a very specific betrayal. Other casts, plans
// and outcomes are performed by the actual models on the WebGL stage.
export function matchesFilm(story, team) {
  if (!story?.interrupted || !story.traitor || story.attackers.length !== 3) return false
  const [lead, ...rest] = story.attackers.map((s) => team[s].id)
  return (
    team[story.defender].id === 'openai' &&
    lead === 'claude' &&
    rest.includes('gemini') &&
    rest.includes('deepseek')
  )
}

export function projection() {
  const video = document.getElementById('betrayal')
  const map = document.getElementById('map')
  const sound = document.getElementById('film-sound')
  const change = document.getElementById('film-view')
  let muted = true
  let timeout
  let realTime = new URLSearchParams(location.search).get('view') === '3d'
  let epoch = 0
  const volume = () => {
    video.muted = muted
    sound.setAttribute('aria-pressed', String(!muted))
    sound.textContent = muted ? '开启原声' : '静音'
  }
  sound.onclick = () => {
    muted = !muted
    volume()
  }
  function stop() {
    ++epoch
    clearTimeout(timeout)
    video.onplaying = video.onerror = null
    video.pause()
    video.hidden = change.hidden = sound.hidden = true
    map.removeAttribute('data-shot')
  }
  const supported = !!video.canPlayType('video/mp4; codecs="avc1.42E01E"')
  function play({ available, rate, hasStage, replay, onStart, onError }) {
    const token = ++epoch
    map.dataset.shot = 'summit'
    if (!available || !supported) return
    change.hidden = !hasStage
    change.textContent = realTime ? '看过场' : '看 3D'
    change.onclick = () => {
      realTime = !realTime
      replay()
    }
    if (realTime && hasStage) return
    map.dataset.shot = 'loading'
    const fallback = () => {
      if (token !== epoch) return
      ++epoch
      clearTimeout(timeout)
      video.pause()
      sound.hidden = video.hidden = change.hidden = true
      map.dataset.shot = 'summit'
      if (!hasStage) onError()
    }
    video.onplaying = () => {
      if (token !== epoch) return
      clearTimeout(timeout)
      video.onplaying = null
      map.dataset.shot = 'film'
      sound.hidden = video.hidden = false
      onStart(((video.duration - video.currentTime) * 1000) / rate)
    }
    video.onerror = fallback
    if (!video.src || video.error) video.src = '/games/tiandao/betrayal.mp4'
    video.currentTime = 0
    video.playbackRate = rate
    volume()
    if (hasStage) timeout = setTimeout(fallback, Math.min(1400, 2000 / rate))
    video.play().catch(fallback)
  }
  function freeze(paused) {
    if (map.dataset.shot !== 'film') return
    if (paused) video.pause()
    else video.play().catch(video.onerror)
  }
  return { play, stop, supported, freeze }
}
