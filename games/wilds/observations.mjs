// Observer-only. No dependency on the model prompts, notebooks or transport.
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { origins, enact, names } from '../../public/games/wilds/origins.js'
import { grid, islandMargin } from '../../public/games/wilds/perception.js'
import { exchanges, publicHistory, retryHistory } from '../../public/games/wilds/chronicle.js'
const add = (counts, key) => (counts[key] = (counts[key] || 0) + 1)
export function analyse(record) {
  const { world, actors } = origins(record.seed, record.version === 'wilds-continuity-4216-v1')
  const { entries, pickups, readings, deliveries } = publicHistory(record.turns, record)
  const people = names.map((name, i) => ({
    name,
    model: record.models[i],
    decisions: 0,
    lastDecision: 0,
    attempted: {},
    completed: {},
    spoken: 0,
    heard: 0,
    failed: 0,
  }))
  const totals = {
    days: record.turns.length / 5,
    decisions: 0,
    slots: 0,
    empty: 0,
    rejected: record.rejected?.filter(([t]) => t <= record.turns.length).length ?? 0,
    attempted: {},
    completed: {},
    spoken: 0,
    heard: 0,
    signs: 0,
    seenSigns: 0,
    musicHeard: 0,
    failed: 0,
    blocks: 0,
    delivered: 0,
  }
  const events = [],
    conditions = [],
    voice = new Set()
  for (const [k, row] of record.turns.entries()) {
    const t = k + 1
    const starts = actors.map(grid)
    for (const i of actors.keys()) {
      if (!record.decisions[k][i]) continue
      people[i].decisions++
      people[i].lastDecision = t
      totals.decisions++
    }
    const firesBefore = world.eco.fires.length
    enact(world, actors, row, t)
    conditions.push({
      t,
      sky: world.island.previous.sky,
      firesBefore,
      firesAfter: world.eco.fires.length,
      speech: row.flatMap((d, i) =>
        [d.say, d.shout].filter(Boolean).map((text) => ({ by: names[i], text })),
      ),
    })
    for (const [i, p] of actors.entries()) {
      const d = row[i],
        h = p.history.at(-1),
        r = people[i]
      const [x, z] = grid(p)
      totals.slots++
      if (d.act === 'idle') {
        totals.empty++
        continue
      }
      const act =
        d.act === 'wait'
          ? d.shout || d.say
            ? 'speech'
            : d.sign
              ? 'sign'
              : d.eat
                ? 'eat'
                : 'stationary'
          : d.act
      const e = {
        t,
        day: Math.ceil(t / 5),
        name: p.name,
        decided: r.lastDecision,
        start: starts[i],
        end: [x, z],
        steps: h.distance,
        action: d,
        outcome: h.result,
        units: p.job.n,
      }
      events.push(e)
      for (const stats of [r, totals]) {
        add(stats.attempted, act)
        if (p.job.n > 0) add(stats.completed, act)
        if (h.failure) stats.failed++
      }
      if (d.sign) {
        const { readers } = entries.get([k, i].join())
        totals.signs++
        if (readers.size) totals.seenSigns++
        e.firstSight = Object.fromEntries(readers)
      }
      for (const kind of ['say', 'shout', 'music']) {
        if (!d[kind === 'music' ? 'tune' : kind]) continue
        const audience = actors
          .filter((q) => q !== p && q.heard.some((m) => m.turn === t && m.by === p.name && m.kind === kind))
          .map((q) => q.name)
        e[kind] = audience
        if (kind === 'music') {
          if (audience.length) totals.musicHeard++
        } else {
          voice.add(d[kind])
          for (const stats of [r, totals]) {
            stats.spoken++
            if (audience.length) stats.heard++
          }
        }
      }
    }
  }
  const retries = []
  for (const [i, p] of actors.entries()) {
    const previous = retryHistory(p.history, record.turns, record.decisions, i)
    for (const [k, j] of previous.entries()) {
      if (j === null) continue
      retries.push({
        name: p.name,
        act: record.turns[k][i].act,
        previous: j + 1,
        t: k + 1,
        completed: !p.history[k].failure,
      })
    }
    const distances = p.trail.map(([x, z]) => islandMargin(x, z))
    Object.assign(people[i], {
      edgeVisits: distances.filter((d) => d === 0).length,
      nearestEdge: Math.min(...distances),
      steps: p.trail.length - 1,
      distinctTiles: p.discovered.size,
      built: p.built,
      delivered: p.given,
    })
    totals.delivered += p.given
  }
  totals.blocks = world.owners.size
  totals.empty -= totals.rejected
  totals.distinctUtterances = voice.size
  const pairs = exchanges(actors, record.decisions)
  return { totals, people, pairs, events, retries, pickups, readings, conditions, deliveries }
}
export async function recording(key) {
  if (key === 'live') {
    const url = new URL('../../runs/wilds-continuity-4216-v1/screen.json', import.meta.url)
    const record = JSON.parse(await readFile(url, 'utf8'))
    if (record.version !== 'wilds-continuity-4216-v1') throw Error('Unknown recording')
    record.decisions = record.turns.map((row) => row.map(() => true))
    return record
  }
  if (!['genesis', 'senses', 'senses-kimi'].includes(key)) throw Error('Unknown recording')
  return (await import('../../public/games/wilds/' + key + '-record.js')).default
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const result = analyse(await recording(process.argv[2] || 'genesis'))
  console.log(JSON.stringify(result[process.argv[3] || 'totals']))
}
