// Spectator-only reconstruction. No path, global inventory or audience is
// included in a player's next request.
import { t } from '/shared/locale.js'
import { begin, tick, steps, survey, observe } from './town.js'
import { settlement } from './settlement.js'
import { grid } from './perception.js'

const $ = (id) => document.getElementById(id)
function frame(world, actors) {
  return {
    cells: survey(world).cells,
    signs: world.life.signs.slice(),
    orchards: world.life.orchards.map((o) => ({ ...o })),
    paths: actors.map((p) => p.trail.slice()),
    players: actors.map((p) => ({ name: p.name, at: grid(p) })),
  }
}

// A sign is available to someone only on a decision boundary when it was
// actually in their view. Do not infer a reader from a later intersection.
function history(turns) {
  const { world, actors } = settlement('traces')
  const read = new Set()
  return turns.map((actions, i) => {
    const events = actors.map(() => [])
    const start = actors.map((p) => p.trail.length - 1)
    for (const [j, p] of actors.entries()) {
      const { life } = observe(world, actors, p)
      for (const s of life.眼前留言) {
        const key = [s.when, s.name, p.name].join('/')
        if (s.name === p.name || read.has(key)) continue
        read.add(key)
        events[j].push(t('看见留言') + ' · ' + t(s.name) + '「' + s.text + '」')
      }
    }
    begin(actors, actions)
    for (let k = 0; k < steps; k++) tick(world, actors, i + 1, k)
    for (const [j, p] of actors.entries()) {
      const e = p.history.at(-1)
      const peers = actors.filter((q) => q.senses.heard.includes(p.name + ' ' + p.say))
      if (p.say)
        events[j].push(
          '“' +
            p.say +
            '” ' +
            (peers.length ? '→ ' + peers.map((q) => t(q.name)).join('、') : t('附近无人听见')),
        )
      events[j].push(e.result)
      if (e.inscription)
        events[j].push(
          t(e.inscription.text ? '留字' : '擦除留言') + ' [' + e.inscription.at + '] ' + e.inscription.text,
        )
    }
    return { ...frame(world, actors), start, events }
  })
}

function paint(canvas, state, colors, selected = -1) {
  const ctx = canvas.getContext('2d')
  const pos = (x) => (x + 8.5) * 30
  const dot = (x, y, r, color) => {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(x, y, r, 0, 2 * Math.PI)
    ctx.fill()
  }
  ctx.fillStyle = '#10252a'
  ctx.fillRect(0, 0, 510, 510)
  for (let i = 0; i < 17; i++)
    for (let j = 0; j < 17; j++) {
      ctx.fillStyle = (i + j) % 2 ? '#224445' : '#234948'
      ctx.fillRect(30 * i, 30 * j, 29, 29)
    }
  for (const c of state.cells) {
    const x = pos(c.x),
      z = pos(c.z)
    ctx.fillStyle = '#505d57'
    ctx.fillRect(x - 14, z - 13, 28, 28)
    ctx.fillStyle = c.canStand ? '#517476' : '#a7a48b'
    ctx.fillRect(x - 14, z - 15, 28, 24)
    ctx.fillStyle = '#e4dcc044'
    ctx.fillRect(x - 14, z - 15, 28, 4)
  }
  for (const o of state.orchards) {
    dot(pos(o.x), pos(o.z), 14, '#528848')
    for (let i = 0; i < o.left; i++)
      dot(pos(o.x) + 6 * (i - 1), pos(o.z) + (i === 1 ? -5 : 3), 4.5, '#ff866d')
  }
  ctx.lineCap = ctx.lineJoin = 'round'
  for (const [i, path] of state.paths.entries()) {
    const offset = (i - 1) * 5
    for (const bright of [false, true]) {
      const route = bright ? path.slice(state.start?.[i] ?? 0) : path
      if (route.length < 2) continue
      ctx.globalAlpha = selected >= 0 && i !== selected ? 0.12 : bright ? 1 : 0.47
      ctx.beginPath()
      for (const [x, z] of route) ctx.lineTo(pos(x) + offset, pos(z) + offset)
      ctx.strokeStyle = colors[i]
      ctx.lineWidth = bright ? 6 : 4
      ctx.stroke()
    }
  }
  ctx.globalAlpha = 1
  for (const s of state.signs) {
    const x = pos(s.at[0]),
      z = pos(s.at[1])
    ctx.fillStyle = '#ffe4bd'
    ctx.fillRect(x - 11, z - 23, 3, 20)
    ctx.fillStyle = colors[state.players.findIndex((p) => p.name === s.name)]
    ctx.fillRect(x - 8, z - 23, 16, 10)
  }
  for (const [i, p] of state.players.entries()) {
    const [x, z] = p.at
    const same = state.players.filter((q) => q.at[0] === x && q.at[1] === z)
    const dx = (same.indexOf(p) - (same.length - 1) / 2) * 17
    const left = Math.max(12, Math.min(498, pos(x) + dx))
    ctx.globalAlpha = selected >= 0 && selected !== i ? 0.35 : 1
    dot(left, pos(z), 14, '#10232b')
    dot(left, pos(z), 10, colors[i])
    dot(left - 3, pos(z) - 3, 3, '#fffbd6')
  }
  ctx.globalAlpha = 1
}

export function atlas(game, rows, stamp, jump) {
  const colors = rows.map((row) => getComputedStyle(row).getPropertyValue('--mark').trim())
  let last, revision
  return {
    update(world, actors, turn, live) {
      const button = $('trail')
      button.hidden = !world.life?.signs
      if (button.hidden) return
      button.disabled = live && turn === 1
      const key = [
        turn,
        world.owners.size,
        world.life.signs.length,
        ...actors.map((p) => p.trail.length),
        ...world.life.orchards.map((o) => o.left),
      ].join('/')
      if (world === last && revision === key) return
      last = world
      revision = key
      paint($('mini'), frame(world, actors), colors)
    },
    open(turns, turn, live, focus) {
      if (!turns.length) return
      const frames = history(turns)
      const slider = $('trailTime')
      let selected = focus
      slider.max = frames.length
      slider.value = Math.min(turn, frames.length)
      function show() {
        const n = Number(slider.value)
        const state = frames[n - 1]
        $('trailWhen').textContent = stamp(n)
        $('trailPrev').disabled = n === 1
        $('trailNext').disabled = n === frames.length
        $('trailWatch').disabled = live
        paint($('routes'), state, colors, selected)
        $('trailPeople').replaceChildren()
        $('trailNotes').replaceChildren()
        for (const [i, { name, at }] of state.players.entries()) {
          const button = document.createElement('button')
          const distance = state.paths[i].length - 1
          button.style.setProperty('--mark', colors[i])
          button.textContent = t(name) + '  ' + distance + ' ' + t('步')
          button.setAttribute('aria-pressed', selected === i)
          button.onclick = () => {
            selected = selected === i ? -1 : i
            show()
          }
          $('trailPeople').append(button)
          if (selected >= 0 && selected !== i) continue
          const entry = document.createElement('div')
          const head = document.createElement('b')
          head.style.color = colors[i]
          head.textContent = t(name) + '  [' + at + ']'
          entry.append(head, document.createTextNode(state.events[i].join('\n')))
          $('trailNotes').append(entry)
        }
      }
      slider.oninput = show
      $('trailPrev').onclick = () => {
        slider.stepDown()
        show()
      }
      $('trailNext').onclick = () => {
        slider.stepUp()
        show()
      }
      $('trailWatch').onclick = () => {
        if (live) return
        $('sheet').close()
        jump(Number(slider.value), selected)
      }
      show()
      game.open('journey')
      $('sheet').scrollTop = 0
    },
  }
}
