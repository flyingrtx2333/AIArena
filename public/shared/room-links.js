import { localPath } from './locale.js'

export function roomCode({ id, code }) {
  if (code) return '#' + code
  // Older servers still send only an id during a rolling upgrade.
  let number = 0
  for (const c of String(id)) number = (number * 31 + c.charCodeAt(0)) % 1000000
  return '#' + String(number).padStart(6, '0')
}
export const roomPath = room => localPath('/games/' + room.game + '?room=' + encodeURIComponent(room.id))
export const newRoom = (index, game) => ({ game, size: index.games[game].sizes[0], name: '房主' })
