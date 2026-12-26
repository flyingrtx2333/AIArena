import { cast, loadActor, drawActor, pose } from '../bubble/characters.js'

const ids = Object.keys(cast)
const loaded = new Set()
let atlas, ready

// The lobby and picker need just one frame per character. Fetch the large
// action sheets only for seats that actually take a turn.
export function previews() {
  if (!atlas) {
    atlas = new Image()
    atlas.src = '/games/tycoon/pawns.webp'
    ready = atlas.decode().catch(() => null)
  }
  return ready
}
export async function animateActor(id) {
  if (!loaded.has(id)) {
    await loadActor(id)
    loaded.add(id)
  }
}

export function pawn(c, id, seat, x, feet, size, motion = pose('idle')) {
  const index = ids.indexOf(id)
  if (loaded.has(id) || !atlas?.naturalWidth || index < 0) {
    drawActor(c, id, seat, x, feet, size, motion)
    return
  }
  const side = atlas.naturalWidth / 6
  c.drawImage(
    atlas,
    (index % 6) * side,
    Math.floor(index / 6) * side,
    side,
    side,
    x - size / 2,
    feet - size,
    size,
    size,
  )
}
