import { greeting, prepareEntrance, showEntrance } from './entrance.js'
import { prepareActors, needsFallback, renderActors, drawActor } from '/games/tetris/actors/renderer.js'
import { turnCue, dialogue } from '/games/tetris/actors/performance.js'
import { computePlacement, PIECE_COLORS } from '/games/tetris/pieces.js'
import { tile, drawWell } from '/games/tetris/stage.js'

const W = 1080,
  H = 1920,
  paper = '#f9faff',
  gold = '#ffe456',
  ink = '#0b0c22'
const accent = ['#59e8ff', '#ff879f'],
  sides = ['A', 'B']
const canvas = document.querySelector('canvas')
const c = canvas.getContext('2d', { alpha: false })
const clamp = (v) => Math.min(1, Math.max(0, v))
const smooth = (v) => clamp(v) ** 2 * (3 - 2 * clamp(v))
const pop = (t) => smooth(t / 0.15) + 0.06 * Math.sin(clamp(t / 0.28) * Math.PI)
const mod = (x, v) => ((x % v) + v) % v
const logo = new Image()
logo.src = '/mark.svg'
const rect = (x, y, w, h, col, r = 0) => {
  c.fillStyle = col
  if (!r) return c.fillRect(x, y, w, h)
  c.beginPath()
  c.roundRect(x, y, w, h, r)
  c.fill()
}
function label(s, x, y, size, color = paper, opt = {}) {
  c.save()
  c.translate(x, y)
  if (opt.lean) c.transform(1, 0, -0.12, 1, 0, 0)
  const family = opt.condensed ? 'Avenir Next Condensed' : 'Avenir Next'
  c.font = (opt.bold || 900) + ' ' + size + 'px "' + family + '", "PingFang SC",sans-serif'
  c.textAlign = opt.align || 'center'
  c.textBaseline = 'middle'
  c.lineJoin = 'round'
  const width = opt.width || W
  const paint = (dy, col, edge) => {
    c.strokeStyle = col
    c.lineWidth = edge
    c.strokeText(s, 0, dy, width)
    c.fillStyle = col
    c.fillText(s, 0, dy, width)
  }
  if (opt.edge) {
    paint(9, ink, opt.edge)
    paint(0, ink, opt.edge)
  }
  paint(0, color, opt.weight ?? (size > 54 ? Math.max(1, size * 0.035) : 0.5))
  c.restore()
}
function gradient(x, y, x1, y1, ...colors) {
  const g = c.createLinearGradient(x, y, x1, y1)
  colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color))
  return g
}
function glow(x, y, r, col) {
  const g = c.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, col)
  g.addColorStop(1, col.slice(0, 7) + '00')
  rect(x - r, y - r, 2 * r, 2 * r, g)
}
function star(x, y, r, col) {
  c.fillStyle = col
  c.beginPath()
  for (let j = 0; j < 8; j++) {
    const a = (j * Math.PI) / 4,
      d = j % 2 ? r * 0.23 : r
    c.lineTo(x + d * Math.cos(a), y + d * Math.sin(a))
  }
  c.fill()
}
function background(t, card) {
  rect(0, 0, W, H, gradient(0, 0, 0, H, '#171335', '#0a0b20', '#090b19'))
  const border = card ? 900 : 630
  glow(20, border, 830, '#165abae0')
  glow(1080, border, 830, '#ac276cce')
  glow(540, 1400, 850, '#44299052')
  c.save()
  c.transform(1, 0, -0.22, 1, 150, 0)
  for (let j = 0; j < 19; j++) {
    const x = mod(137 * j - t * 63, 1420) - 120
    rect(x, 0, j % 3 ? 2 : 8, 1300, gradient(0, 0, 0, 1300, '#ffffff00', '#ffffff13', '#ffffff00'))
  }
  c.restore()
  for (let i = 0; i < 44; i++) {
    const x = mod(i * 389 + 29, 1080),
      y = mod(i * 157 - t * (15 + (i % 3) * 15), 1770)
    star(x, y, (4 + (i % 6)) * (0.84 + 0.46 * Math.sin(i + 3 * t)), i % 3 ? '#f3efff70' : gold)
  }
}
// Model marks are sourced from the same SVGs as the game. Rasterize at
// poster resolution, then tint the monochrome silhouettes for this stage.
async function modelMark(key) {
  const img = new Image()
  img.src = '/logos/' + encodeURIComponent(key) + '.svg'
  await img.decode()
  const mark = document.createElement('canvas')
  mark.width = mark.height = 480
  const g = mark.getContext('2d')
  g.drawImage(img, 0, 0, 480, 480)
  g.globalCompositeOperation = 'source-in'
  const tint = g.createLinearGradient(50, 420, 350, 20)
  tint.addColorStop(0, '#59bcff')
  tint.addColorStop(0.48, '#ac8cff')
  tint.addColorStop(1, '#ff91b6')
  g.fillStyle = key === 'gemini' ? tint : paper
  g.fillRect(0, 0, 480, 480)
  return mark
}

function header(plan, n) {
  c.drawImage(logo, 58, 65, 60, 60)
  label('AI ARENA', 128, 98, 38, paper, { align: 'left', lean: true })
  label(plan.game, 1020, 97, 34, paper, { align: 'right', bold: 650, width: 290 })
  rect(355, 64, 370, 60, '#080920bc', 30)
  label('ROUND ' + String(plan.seriesRound).padStart(2, '0'), 451, 96, 32, gold, {
    bold: 800,
    condensed: true,
    width: 150,
  })
  rect(540, 80, 2, 29, '#ffffff50')
  label('第 ' + n + ' 手', 627, 96, 33, paper, { bold: 700, width: 148 })
}
function portrait(a, x, bottom, w) {
  const h = (w * 732) / 540
  if (!drawActor(c, a, x - w / 2, bottom - h, w, h)) throw Error('Missing actor ' + a.name)
}
function confetti(t) {
  for (let i = 0; i < 100; i++) {
    c.save()
    c.translate(
      mod(i * 233 + Math.sin(t * 4 + i) * 70, W),
      mod(1920 + i * 341 + (t - 25) * (122 + (i % 5) * 70), H),
    )
    c.rotate(i + t * 5)
    rect(-4, -12, 9, 24, [gold, accent[1], accent[0], paper][i % 4])
    c.restore()
  }
}
function gameTitle(game, y) {
  const s = 40,
    gap = 5
  const w = Math.min(game.length * 145, 742)
  c.save()
  c.translate((W - w - 164) / 2, y)
  c.transform(1, 0, -0.09, 1, 0, 0)
  for (const [i, j, color] of [
    [1, 0, '#968cff'],
    [0, 1, '#47d9f4'],
    [1, 1, '#54e2b7'],
    [2, 1, '#ff9562'],
  ]) {
    rect(i * (s + gap), (j - 1) * (s + gap), s, s, color, 7)
  }
  label(game, 164, 0, 141, paper, { align: 'left', weight: 6, width: w, bold: 900 })
  c.restore()
}

function splash(plan, cast, t, finish) {
  const last = plan.turns.at(-1).state
  const k = finish ? t - plan.outro : t
  const win = sides.indexOf(last.winner)
  const drift = Math.min(k, 3)
  const stage = !finish && plan.stage
  const walking = Boolean(stage)
  const focus = walking && t >= stage.left && t < stage.duel ? Number(t >= stage.right) : -1
  if (walking) {
    showEntrance(c, plan, cast, t, { portrait, gradient, glow, rect, star, label, accent, paper, gold })
  } else {
    // A single lit diagonal separates the two sides all the way through the portraits.
    for (let i = 0; i < 2; i++) {
      const x = i * W
      glow(x, 470, 960, i ? '#a91a6a99' : '#074ecbaa')
      glow(x, 930, 770, i ? '#f8398270' : '#3fa9ff6d')
    }
    c.save()
    c.translate(540, 754)
    c.rotate(0.139)
    for (const [width, alpha] of [
      [96, '0a'],
      [54, '15'],
      [18, '44'],
      [5, 'bb'],
    ]) {
      rect(
        -width / 2,
        -820,
        width,
        1650,
        gradient(0, -820, 0, 770, '#ffffff00', '#fffaff' + alpha, '#ffffff00'),
      )
    }
    c.restore()
    if (finish) confetti(t)
    for (let i = 0; i < 2; i++) {
      const x = 254 + 572 * i + (i ? 1 : -1) * 62 * (1 - smooth(k / 0.26))
      glow(x, 1055, 580, accent[i] + '48')
      portrait(cast[i], x, 1485, 706 + drift * 15 + (finish && win === i ? 20 : 0))
    }
    rect(0, 1230, W, 690, gradient(0, 1230, 0, 1490, '#070a1b00', '#070a1b'))
  }
  for (let i = 0; i < 2; i++) {
    const a = cast[i],
      x = i ? 824 : 256
    c.save()
    c.translate(x, 226 + (1 - smooth(k / 0.25)) * 24)
    c.shadowColor = accent[i] + '77'
    c.shadowBlur = 45
    const size =
      (a.name === 'gemini' ? 238 : 208) *
      (0.94 + 0.06 * pop(k)) *
      (focus === i ? 1 + 0.12 * a.current.greeting.strength : 1)
    c.drawImage(a.mark, -size / 2, -size / 2, size, size)
    c.restore()
    label(plan.names[i], x, 437, 68, focus === i ? accent[i] : paper, {
      width: 465,
      bold: 700,
      condensed: true,
      weight: 1.35,
      lean: true,
    })
  }
  c.save()
  c.translate(540, 242)
  const zoom = 0.83 + 0.17 * pop(k - 0.12)
  c.scale(zoom, zoom)
  label('VS', 0, 0, 114, gold, { lean: true, edge: 13, weight: 2, width: 173 })
  c.restore()

  if (finish) {
    for (const [i, s] of sides.entries()) {
      label(last.players[s].score, 259 + 562 * i, 1284, 126, i === win ? gold : paper, {
        lean: true,
        edge: 20,
        width: 405,
      })
    }
    const result = plan.winStreak > 1 ? plan.winStreak + ' 连胜' : '胜'
    label(result, 259 + 562 * win, 1161, 67, gold, { edge: 13, lean: true, width: 364 })
    label(':', 540, 1275, 82, paper, { edge: 13 })
  }

  const y = 1482
  c.save()
  if (walking) {
    const beat = 1 + 0.28 * Math.exp(-(((t - stage.round - 0.12) / 0.23) ** 2))
    c.translate(540, y)
    c.scale(beat, beat)
    c.translate(-540, -y)
  }
  for (const i of [-1, 1]) {
    const left = 540 + i * 201,
      right = 540 + i * 475
    const col = accent[Number(i > 0)]
    rect(Math.min(left, right), y - 3, 274, 5, gradient(left, 0, right, 0, col, col + '00'))
    star(left, y, 13, col)
  }
  c.letterSpacing = '5px'
  label('ROUND ' + String(plan.seriesRound).padStart(2, '0'), 540, y + 3, 50, gold, {
    lean: true,
    weight: 0.9,
    width: 346,
  })
  c.restore()
  gameTitle(plan.game, 1660 + 16 * (1 - smooth(k / 0.33)))
}
const X = [79, 581],
  Y = 904,
  cell = 42
function blocks(board, x, y) {
  board.forEach((row, j) =>
    row.forEach((v, i) => {
      if (v) tile(c, x + i * cell, y + j * cell, cell, PIECE_COLORS[v])
    }),
  )
}
function board(i, frame, prev, p, t) {
  const seat = sides[i],
    old = prev.players[seat],
    player = frame.state.players[seat]
  const e = frame.events.find((e) => e.type === 'place' && e.seat === seat)
  const hit = frame.events.find((e) => e.type === 'garbage_in' && e.seat === seat)
  const pl = e && computePlacement(old.board, e.piece, e.rot, e.x)
  const x = X[i] + (hit && p > 0.8 ? 9 * Math.sin((p - 0.8) * 70) * (1 - p) * 5 : 0)
  const y = Y + Math.sin(Math.PI * clamp((p - 0.56) / 0.17)) * 7
  const shown = p < 0.56 ? old : player
  drawWell(c, x, y, 420, 840, shown.alive ? accent[i] : '#fe5353')
  c.save()
  c.beginPath()
  c.rect(x, y, 420, 840)
  c.clip()
  if (p < 0.56 && pl) {
    blocks(old.board, x, y)
    const col = PIECE_COLORS[pl.pid],
      u = 1 - (1 - clamp(p / 0.28)) ** 3,
      drop = clamp((p - 0.28) / 0.28) ** 2
    for (const [dx, dy] of pl.cells) {
      const tx = x + cell * (pl.ox + dx),
        ty = y + cell * (pl.landY + dy)
      rect(tx + 2, ty + 2, cell - 4, cell - 4, col + '54', 5)
      if (drop > 0)
        rect(
          tx,
          y,
          42,
          (pl.spawnY + (pl.landY - pl.spawnY) * drop + dy) * cell,
          gradient(0, y, 0, ty, '#00000000', col + 'ad'),
        )
    }
    for (const [dx, dy] of u < 0.45 ? pl.spawnCells : pl.cells) {
      const tx = x + cell * (pl.spawnX + (pl.ox - pl.spawnX) * u + dx)
      tile(c, tx, y + (pl.spawnY * u + (pl.landY - pl.spawnY) * drop + dy) * cell, cell, col)
    }
  } else if (p < 0.8 && pl) {
    blocks(pl.preClearBoard, x, y)
    c.globalAlpha = 0.8 * (1 - clamp((p - 0.56) / 0.16))
    for (const [dx, dy] of pl.landedCells) rect(x + dx * cell, y + dy * cell, cell, cell, paper, 4)
    c.globalAlpha = 1
    for (const row of pl.clearedRows) {
      const shrink = clamp((p - 0.63) / 0.17)
      rect(x, y + (row + shrink / 2) * cell, 420, (1 - shrink) * cell, shrink ? gold : paper)
    }
  } else {
    const shift = hit ? hit.count * cell * (1 - smooth((p - 0.8) / 0.2)) : 0
    blocks(player.board, x, y + shift)
  }
  c.restore()
  if (!shown.alive) {
    rect(x, y, 420, 840, '#150f268c')
    label('K.O.', x + 210, y + 404, 138, '#ff6378', { lean: true, edge: 20 })
  }
  const v = t - frame.start - frame.dur * 0.56
  const clear = frame.events.find((e) => e.type === 'clear' && e.seat === seat)
  if (v >= 0 && v < 0.67 && (clear || hit)) {
    c.save()
    c.globalAlpha = 1 - smooth((v - 0.41) / 0.26)
    const msg = hit
      ? '受击 +' + hit.count
      : clear.combo > 1
        ? clear.combo + ' 连击'
        : '消 ' + clear.lines + ' 行'
    label(msg, x + 210, y + 300 - 125 * v, 70 * (0.88 + 0.12 * pop(v)), hit ? '#ff9098' : gold, {
      lean: true,
      edge: 16,
    })
    const rows = pl?.clearedRows || []
    for (const r of rows)
      for (let j = 0; j < 24; j++) {
        const u = v / 0.67
        star(
          x + 17 * j + Math.sin(j * 9) * u * 60,
          y + cell * (r + 0.5) - u * (120 + 210 * Math.abs(Math.sin(j))) + 160 * u * u,
          10 * (1 - u),
          gold,
        )
      }
    c.restore()
  }
  return shown
}

// Keep the entire line visible even during a six-frame turn. Only the meter moves.
function decisionBar(decision, i, turn, progress) {
  const { kind, text } = decision
  const title = {
    model: '思考',
    local: '本地',
    fallback: '本地托管',
    ko: '出局',
    plan: '策略',
    missing: '记录',
  }[kind]
  const color = kind === 'fallback' ? '#ffd48b' : kind === 'ko' ? '#ff8398' : accent[i]
  const x = X[i] - 12,
    y = 844,
    w = 444
  rect(x, y - 37, w, 74, color + '39', 17)
  rect(x + 2, y - 35, w - 4, 70, i ? '#29192f' : '#10263c', 15)
  if (kind === 'model') {
    for (let k = 0; k < 5; k++) {
      const u = k * 0.92 + turn * 2.4 + i + Math.min(progress, 1) * 6.3
      const h = 6 + (0.5 + 0.5 * Math.sin(u)) * (k === 2 ? 32 : 22)
      rect(x + 18 + k * 7, y - h / 2, 4.7, h, color, 2)
    }
  }
  label(title, x + (kind === 'model' ? 95 : 73), y + 2, 31, color, { bold: 700, width: 119 })
  rect(x + 145, y - 17, 2, 34, color + '4f')
  label(text, x + 294, y + 2, 36, paper, { bold: 600, width: 266, weight: 0.5 })
}

function arena(plan, cast, t, frame, prev, p) {
  const n = frame.state.turn
  const labels = frame.names || plan.names
  const line = plan.voices.find((v) => v.at <= t + 0.045 && t <= v.at + v.duration + 0.02)
  const seat = line?.seat,
    side = sides.indexOf(seat)
  for (let i = 0; i < 2; i++) {
    const x = X[i] + 210
    const boost =
      i === side
        ? smooth((t - line.at + 0.05) / 0.18) * (1 - smooth((t - line.at - line.duration + 0.18) / 0.21))
        : 0
    glow(x, 544, 395, accent[i] + (i === side ? '96' : '40'))
    portrait(cast[i], x, 765, 386 + boost * 21)
  }
  rect(0, 590, W, 310, gradient(0, 590, 0, 730, '#0a0c2000', '#0a0c20'))
  rect(0, 729, W, 170, '#0b0c21f5')
  for (let i = 0; i < 2; i++) {
    const x = X[i],
      shown = board(i, frame, prev, p, t)
    const pulse = 1 - clamp((p - 0.56) / 0.35)
    const cx = x + 210
    label(shown.score, cx, 682, 72 + (p > 0.56 ? pulse * 7 : 0), paper, { width: 270, lean: true, edge: 11 })
    c.font = '700 46px "Avenir Next Condensed", "PingFang SC", sans-serif'
    const width = Math.min(382, c.measureText(labels[i]).width)
    // Long left-hand names need space before the central VS.
    const groupX = i ? cx + 19 : Math.min(cx + 8, 490 - (width + 58) / 2)
    c.drawImage(cast[i].mark, groupX - (width + 58) / 2, 736, 46, 46)
    label(labels[i], groupX + 29, 763, 46, accent[i], {
      width: 382,
      condensed: true,
      bold: 700,
      weight: 0.5,
    })
    const decision = frame.state.players[sides[i]].decision
    if (decision) decisionBar(decision, i, n, p)
    label('消行  ' + shown.lines, x + 5, 1794, 34, '#c5c5df', { align: 'left', bold: 600 })
    label('累计攻击  ' + frame.totals[i][p >= 0.56 ? 1 : 0], x + 417, 1794, 33, '#c5c5df', {
      align: 'right',
      bold: 600,
    })
  }
  label('VS', 539, 760, 39, gold, { lean: true, edge: 6 })
  if (line) {
    const hot = seat ? accent[side] : gold
    const age = t - line.at + 0.05
    const x = seat ? 540 + (side ? 1 : -1) * 22 : 540
    const notch = side === 0 ? 304 : 776
    c.save()
    c.translate(x, 208 + 13 * (1 - pop(age)))
    const dim = Math.min(924, Math.max(495, Array.from(line.caption).length * 62 + 80))
    if (seat) {
      rect(-dim / 2 - 5, -64, dim + 10, 138, ink, 40)
      rect(-dim / 2, -60, dim, 124, paper, 36)
      c.beginPath()
      c.moveTo(notch - x - 38, 58)
      c.lineTo(notch - x + 38, 58)
      c.lineTo(notch - x, 95)
      c.fillStyle = paper
      c.fill()
      label(line.caption, 0, 6, 57, ink, { width: dim - 63, bold: 700, weight: 1.3 })
    } else {
      const parts = line.caption.split('，')
      const phrase = parts.length === 2 ? parts[Number(age > line.duration * 0.48)] : line.caption
      label(phrase, 0, 6, 68, hot, { edge: 12, width: 960, lean: true })
    }
    c.restore()
  } else {
    const gap = frame.state.players.B.score - frame.state.players.A.score
    const prevGap = prev.players.B.score - prev.players.A.score
    const lead = p >= 0.56 ? gap : prevGap
    const leader = Number(lead > 0)
    const decision = frame.state.players[sides[leader]].decision
    const subject = decision?.kind === 'fallback' ? ['左侧', '右侧'][leader] : labels[leader]
    const msg = lead ? subject + '  领先 ' + Math.abs(lead) + ' 分' : '双方平分'
    label(msg, 540, 222, 54, lead ? accent[Number(lead > 0)] : paper, {
      edge: 10,
      lean: true,
      width: 948,
      condensed: true,
    })
  }
  // Light streak crosses the center as garbage is sent.
  const attack = frame.events.find((e) => e.type === 'clear' && e.garbage && e.target)
  if (attack && p > 0.56 && p < 0.92) {
    const u = (p - 0.56) / 0.36,
      x = 290 + 500 * (attack.seat === 'A' ? u : 1 - u)
    glow(x, 1150 - 140 * Math.sin(u * Math.PI), 110, '#ffce43ea')
    star(x, 1150 - 140 * Math.sin(u * Math.PI), 48, paper)
  }
  rect(78, 1857, 924, 7, '#363653', 4)
  rect(
    78,
    1857,
    (924 * (n - 1 + p)) / plan.turns.length,
    7,
    gradient(78, 0, 1002, 0, accent[0], accent[1]),
    4,
  )
}
export async function setup(plan) {
  const names = plan.actors
  const marks = await Promise.all(names.map(modelMark))
  const cast = names.map((name, side) => ({ name, side, seat: sides[side], attention: 0, mark: marks[side] }))
  const zero = {
    turn: 0,
    seats: sides,
    players: Object.fromEntries(
      sides.map((s) => [
        s,
        {
          score: 0,
          lines: 0,
          alive: true,
          garbage_pending: 0,
          board: Array.from({ length: 20 }, () => Array(10).fill(0)),
        },
      ]),
    ),
  }
  const totals = [0, 0]
  for (const row of plan.turns) {
    row.totals = sides.map((s, i) => {
      const prev = totals[i]
      for (const e of row.events) if (e.type === 'clear' && e.seat === s) totals[i] += e.garbage
      return [prev, totals[i]]
    })
  }
  // The shared renderer allocates seat viewports on the first draw.
  for (const actor of cast) actor.current = turnCue({ state: zero, events: [] }, actor.seat, null, false)
  if (plan.stage) await prepareEntrance(cast)
  await logo.decode()
  await document.fonts.ready
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('Actor initialization timed out')), 15000)
    function ready() {
      if (names.some(needsFallback)) return reject(Error('WebGL2 actor failed'))
      renderActors(cast, -100, 608)
      if (cast.every((a) => drawActor(c, a, 0, 0, 1, 1))) {
        clearTimeout(timeout)
        resolve()
      }
    }
    prepareActors(names, ready)
    ready()
  })
  return (t) => {
    const idx = plan.turns.findLastIndex((r) => r.start <= t)
    const intro = idx < 0,
      finish = t >= plan.outro
    const row = plan.turns[Math.max(idx, 0)]
    const prev = idx <= 0 ? zero : plan.turns[idx - 1].state
    const p = clamp((t - row.start) / row.dur)
    const at = p >= 0.56 ? row : plan.turns[idx - 1]
    for (const actor of cast) {
      const current = at || { state: zero, events: [], start: -3, dur: 0 }
      const cue = turnCue(
        current,
        actor.seat,
        { start: 1000 * current.start, dur: 1000 * current.dur },
        false,
      )
      const voice = plan.voices.find((v) => v.turn === current.state.turn && v.seat === actor.seat)
      const reply = plan.voices.find((v) => v.turn === current.state.turn && v.seat !== actor.seat)
      const words = (v) => {
        if (!v) return dialogue('')
        const player = current.state.players[v.seat]
        const acting = v.expression || player?.taunt !== v.caption ? v : player
        return { ...dialogue(v.caption, v.duration, acting), duration: v.duration, envelope: v.envelope }
      }
      cue.line = words(voice)
      cue.reply = words(reply)
      cue.speechStart = voice?.at * 1000 || null
      cue.replyStart = reply?.at * 1000 || null
      if (intro) {
        cue.start = 165 + (plan.stage?.duel || 0) * 1000
        if (plan.stage) cue.greeting = greeting(actor, t, plan.stage)
        cue.effect = actor.side ? 'clear' : 'lock'
      }
      if (finish) {
        cue.start = plan.outro * 1000 - 230
        cue.effect = 'lock'
      }
      actor.current = cue
      actor.attention = idx >= 0 && p < 0.56 ? 0.33 * Math.sin((p / 0.56) * Math.PI) : 0
    }
    renderActors(cast, t * 1000, 608)
    background(t, finish || intro)
    const wipe = Math.min(Math.abs(t - plan.turns[0].start), Math.abs(t - plan.outro))
    if (wipe < 0.14) {
      const delta = t - (t < plan.outro - 1 ? plan.turns[0].start : plan.outro)
      c.save()
      c.globalAlpha = 0.36
      c.translate(540 + delta * 11300, 960)
      c.rotate(0.28)
      rect(-192, -1400, 384, 2800, paper)
      rect(-325, -1400, 108, 2800, gold)
      rect(210, -1400, 65, 2800, accent[0])
      c.restore()
    }
    if (intro || finish) splash(plan, cast, t, finish)
    else {
      arena(plan, cast, t, row, prev, p)
      header(plan, row.state.turn)
    }
    return canvas.toDataURL('image/jpeg', 0.963)
  }
}
