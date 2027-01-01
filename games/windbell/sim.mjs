// Use exactly the browser's hearing, memory and time rules for live decisions.
import { readFileSync } from 'node:fs'
import { rebuild, view } from '../../public/games/windbell/experiment.js'
const { seats, history, scene } = JSON.parse(readFileSync(0, 'utf8'))
const data = rebuild(seats, history, history.length, scene)
process.stdout.write(JSON.stringify(Object.fromEntries(seats.map((seat, i) => [seat, view(data, i)]))))
