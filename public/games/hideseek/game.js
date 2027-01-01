import { startArena } from '/shared/strategy-arena.js'
import { createScene, legend } from './scene.js'

startArena({ game: 'hideseek', api: '/api/games/hideseek/', createScene, legend })
