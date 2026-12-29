import { modelId } from './model-text.js'
import cast from './model-names.json' with { type: 'json' }

export const localCast = cast.portraits
export const characters = cast.characters
export const publicCast = Object.keys(characters).filter(key => characters[key].publicName)
const actors = new Map(Object.entries(characters).flatMap(([key, row]) => row.families.map(name => [name, key])))

// Only the provider segment can carry the actor. Model IDs may contain @.
export function standIn(key) {
  if (typeof key !== 'string' || !key.includes('|')) return ''
  const actor = key.slice(0, key.indexOf('|')).split('@')
  return actor[1] && Object.hasOwn(characters, actor[0]) ? actor[0] : ''
}

export function routeKey(key) {
  return standIn(key) ? key.slice(key.indexOf('@') + 1) : key
}

export function character(key) {
  const assigned = standIn(key)
  if (assigned) return assigned
  const slug = (key || '').split('|').pop().trim().toLowerCase()
  return Object.hasOwn(characters, slug) ? slug : actors.get(family(slug)) || ''
}

export function portraitModels(seats, models) {
  return Object.fromEntries(seats.map((s, i) => [s, models?.[s] && models[s] !== 'local' ? models[s] : localCast[i]]))
}

const families = Object.entries(cast.families).map(([alias, source]) => [alias, new RegExp(source, 'i')])

export function family(key) {
  const actor = standIn(key) || key
  if (characters[actor]?.publicName) return characters[actor].publicName
  const id = modelId(actor)
  return families.find(([, re]) => re.test(id))?.[0] || id.match(/^[a-zA-Z\u4e00-\u9fff]{2,12}/)?.[0].toLowerCase() || '玩家'
}

export function modelSearchTerms(key) {
  const id = modelId(key || 'local')
  const actor = family(id)
  const aliases = Object.hasOwn(cast.searchAliases, actor) ? cast.searchAliases[actor].split(' ') : []
  const variants = Object.hasOwn(cast.variants, actor) ? cast.variants[actor] : []
  return [id, actor, ...aliases, ...variants]
}

export function roster(models) {
  const taken = new Set()
  return Object.fromEntries(Object.entries(models).sort().map(([seat, key]) => {
    const base = key && key !== 'local' ? family(key) : cast.locals[seat.charCodeAt(0)-65]
    const choices = publicCast.some(id => characters[id].publicName === base)
      ? [base, ...cast.prefixes.map((_, i) => base + (i + 2))]
      : cast.variants[base] || cast.prefixes.map(p => p + base)
    const name = choices.find(n => !taken.has(n))
    taken.add(name)
    return [seat, name]
  }))
}

const brand = new RegExp(cast.brand, 'gi')
const seatToken = new RegExp(cast.seat, 'g')

// Already named rosters (including human rooms) need no model or brand lookup.
export function seatText(names, { numbered = true, preserve } = {}) {
  function expand(raw, letters, index, offset, text) {
    let seats = letters || index.toUpperCase()
    const number = Number(index) || cast.numbers.indexOf(index) + 1
    if (number) {
      if (!numbered) return raw
      seats = String.fromCharCode(64 + number)
    }
    if (raw === seats && preserve?.(seats, text.slice(0, offset), text.slice(offset + raw.length))) return raw
    if (![...seats].every(s => names[s])) return raw
    return [...seats].map(s => names[s]).join('、')
  }
  return text => text && text.replace(seatToken, expand)
}

// Apply only to human-facing text. Some games also use letters for directions,
// map tiles or menu choices, so they can reserve ambiguous tokens in context.
export function speakerText(models, { numbered = true, preserve, human } = {}) {
  const names = roster(models)
  if (human && names[human]) names[human] = '你'
  const ids = new Map()
  for (const seat of Object.keys(names)) {
    const key = models[seat]
    if (!key || key === 'local' || standIn(key)) continue
    const id = modelId(key).toLowerCase()
    if (!ids.has(id)) ids.set(id, names[seat])
  }
  const values = Object.values(names)
  for (const [old, current] of Object.entries(cast.legacy)) {
    if (values.includes(current) && !values.includes(old)) ids.set(old, current)
  }

  const expand = seatText(names, { numbered, preserve })
  return text => text && expand(text.replace(brand, raw => {
    const key = raw.includes('|') ? modelId(raw) : raw
    return ids.get(key.toLowerCase()) || family(key)
  }))
    .replace(/(?<=[\u4e00-\u9fff]) +(?=[a-zA-Z\u4e00-\u9fff])|(?<=[a-zA-Z]) +(?=[\u4e00-\u9fff])/g, '')
}

// Legacy tank maps use B for brick and CD for cooldown. Neither is a player.
export function portraitDialogue(match, calls, turn) {
  const models = { ...match?.config?.models }
  // A paused game can change models. Read the actual lineup for historical quotes.
  if (calls && turn < match?.latest) {
    for (const row of calls) {
      if (row.turn === turn && row.model) models[row.seat] = row.cast_model || row.model
    }
  }
  const seats = match?.config?.seats || Object.keys(models)
  return speakerText(portraitModels(seats, models), {
    numbered: false,
    preserve: (token, before, after) => token === 'CD' || (token === 'B' && /^砖墙/.test(after)),
  })
}
