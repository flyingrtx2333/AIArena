import { startArena } from '/shared/strategy-arena.js'
import { draw, legend } from './scene.js'

startArena({ game: 'island', api: '/api/games/island/', draw, legend })
