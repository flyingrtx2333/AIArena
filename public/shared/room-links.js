import { localPath } from './locale.js'

// Short labels distinguish parallel tables. Links and actions always use the full id.
export function roomCode(id) {
  let number = 0
  for (const c of String(id)) number = (number * 31 + c.charCodeAt(0)) % 1000000
  return '#' + String(number).padStart(6, '0')
}
export const roomPath = room => localPath('/games/' + room.game + '?room=' + encodeURIComponent(room.id))
export const newRoom = (index, game) => ({ game, size: index.games[game].sizes[0], name: '房主' })
