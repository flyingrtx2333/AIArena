// Pull the raised forearms from the original poses in the game's 3 x 2 sheets.
// Each link is in local sheet pixels. The bracelet hides the wrist articulation.
const arms = {
  openai: {
    wrist: [111, 266],
    elbow: [85, 390],
    scale: 1.36,
    rest: -0.26,
    palm: 'M96 263 Q105 243 107 234 L118 206 Q124 196 129 200 Q133 193 139 199 Q144 188 151 195 L170 156 Q174 153 177 158 Q179 161 159 204 L194 179 Q202 175 199 184 L166 216 Q158 241 137 250 L122 272 Z',
    sleeve:
      'M95 258 Q111 266 128 265 L127 280 L120 291 L116 335 L103 371 L91 396 Q73 407 70 383 Q69 340 85 303 Z',
  },
  gemini: {
    wrist: [107, 316],
    elbow: [51, 479],
    scale: 1.21,
    rest: -0.33,
    palm: 'M86 316 L93 278 Q96 255 106 257 Q111 249 119 252 Q123 247 130 253 L154 200 Q160 195 160 204 L142 256 L181 222 Q190 220 186 229 L149 269 Q152 293 128 307 L117 331 Z',
    sleeve:
      'M87 304 L115 325 L129 322 L137 331 L116 359 L108 389 L98 415 Q101 442 87 477 Q68 516 40 497 Q20 479 28 435 Q29 414 43 402 L38 391 L54 373 L70 340 L73 308 Z',
  },
}
const mix = (a, b, k) => a + (b - a) * k
const ease = (t) => {
  const k = Math.max(0, Math.min(1, t))
  return k * k * (3 - 2 * k)
}
const bump = (t, a, b, c) => ease((t - a) / (b - a)) * ease((c - t) / (c - b))
const fract = (x) => x - Math.floor(x)
const rand = (i) => fract(Math.sin(27.89 * i + 8.33) * 15664.12)

export async function prepareEntrance(cast) {
  for (const actor of cast) {
    const arm = arms[actor.name]
    if (!arm) continue
    const image = new Image()
    image.src = '/shared/actors/poses/' + actor.name + '.webp'
    await image.decode()
    const part = (path) => {
      const buffer = document.createElement('canvas')
      buffer.width = 210
      buffer.height = 512
      const ctx = buffer.getContext('2d')
      ctx.clip(new Path2D(path))
      ctx.drawImage(image, 0, image.height / 2, image.width / 3, image.height / 2, 0, 0, 418, 627)
      return buffer
    }
    actor.arm = { ...arm, palm: part(arm.palm), sleeve: part(arm.sleeve) }
  }
}

export function greeting(actor, t, stage) {
  const age = t - (actor.side ? stage.right : stage.left)
  const remaining = (actor.side ? stage.duel : stage.right) - t
  const strength = ease((age + 0.08) / 0.36) * ease(remaining / 0.32)
  const lively = actor.name === 'gemini'
  return {
    age,
    remaining,
    strength,
    nod: (lively ? 5 : 10) * bump(age, 0, 0.34, 0.68) - 4 * bump(age, 0.43, 0.83, 1.33),
    tilt: strength * ((lively ? -4 : 3) + 2 * Math.sin(4.5 * age)),
    blink: lively ? 0 : bump(age, 0.12, 0.31, 0.56),
    wink: bump(age, 0.53, 0.74, lively ? 1.48 : 1.09),
  }
}

function salute(c, actor) {
  if (!actor.arm) return
  const { age, remaining } = actor.current.greeting
  const {
    elbow: [ex, ey],
    wrist: [wx, wy],
    scale,
    palm,
    sleeve,
    rest,
  } = actor.arm
  const raised = ease((age - 0.02) / 0.39) * ease((remaining - 0.035) / 0.36)
  if (!raised) return
  const wave = Math.sin((age - 0.41) * (actor.name === 'gemini' ? 9.8 : 6.6)) * raised
  c.save()
  c.scale(actor.side ? -1 : 1, 1)
  c.translate(-158 + 8 * raised, 547 + 260 * (1 - raised) + 4 * wave)
  c.rotate(mix(0.18, rest, raised) + 0.14 * wave)
  c.scale(scale, scale)
  c.translate(-ex, -ey)
  c.shadowColor = '#2d15434c'
  c.shadowBlur = 9
  c.save()
  c.translate(wx, wy)
  c.rotate(0.155 * wave - 0.075 * raised)
  c.translate(-wx, -wy)
  c.drawImage(palm, 0, 0)
  c.restore()
  c.drawImage(sleeve, 0, 0)
  c.restore()
}

function ring(c, x, y, w, h, width, color) {
  c.strokeStyle = color
  c.lineWidth = width
  c.beginPath()
  c.ellipse(x, y, w, h, 0, 0, Math.PI * 2)
  c.stroke()
}

// Three tiers of independently moving spectators, banks of light and a sprung stage.
function venue(c, t, stage, { gradient, glow, rect, star, accent }) {
  const focus = t < stage.left - 0.18 || t >= stage.duel ? -1 : +(t >= stage.right - 0.16)
  const zoom = 1 + 0.16 * ease(t / 3.6)
  c.save()
  c.translate(540, 993)
  c.scale(zoom, zoom)
  c.translate(-540, -993)
  rect(
    -50,
    448,
    1180,
    1070,
    gradient(0, 448, 0, 1518, '#080e2b00', '#111552', '#08091f', '#171039', '#060819'),
  )
  for (let i = 0; i < 3; i++) {
    const y = 785 + i * 157
    const dy = (x) => y - 77 * ((x - 540) / 540) ** 2
    for (let k = 0; k < 470; k++) {
      const x = 1120 * rand(k + 500 * i) - 20
      const s = rand(2001 + k + i) * 2.7 + 1.3
      c.globalAlpha = 0.25 + 0.52 * rand(33 + k) + 0.22 * Math.sin(4 * t + 31 * k)
      rect(
        x,
        dy(x) - rand(k + 592) * 111,
        s,
        s * (1 + rand(32 + k) * 2),
        k % 5 === 0 ? '#ffffff' : accent[+(x > 540)],
      )
    }
    c.globalAlpha = 1
    for (const [width, col] of [
      [19, '#090e32'],
      [9, '#5734a9'],
      [3, '#c1baff'],
    ]) {
      c.beginPath()
      for (let x = -20; x <= 1100; x += 20) c.lineTo(x, dy(x))
      c.lineWidth = width
      c.strokeStyle = col
      c.stroke()
    }
  }
  c.globalCompositeOperation = 'lighter'
  for (let side = 0; side < 2; side++) {
    const sign = side ? 1 : -1
    const power = focus < 0 || side === focus ? 1 : 0.5
    const color = side ? '#ff3e88' : '#278aff'
    glow(540 + sign * 436, 881, 587, color + (power === 1 ? '63' : '2e'))
    for (let j = 0; j < 5; j++) {
      const x = 540 + sign * (229 + 66 * j),
        y = 1190 - 9 * j
      const aim = x - sign * (380 + 248 * Math.sin(1.5 * t + j * 0.7) + j * 32)
      c.globalAlpha = power
      c.fillStyle = gradient(x, y, x, 440, color + '8c', color + '28', color + '00')
      c.beginPath()
      c.moveTo(x - 8, y)
      c.lineTo(aim - 128, 430)
      c.lineTo(aim + 128, 430)
      c.lineTo(x + 8, y)
      c.fill()
      glow(x, y, 66, color + 'aa')
      star(x, y, 15, '#fff')
    }
  }
  c.globalAlpha = 1
  c.globalCompositeOperation = 'source-over'
  for (let j = 3; j >= 0; j--) {
    const y = 1255 + j * 21
    ring(c, 540, y, 475 + j * 40, 85 + j * 5, 24, '#100f33')
    ring(c, 540, y, 475 + j * 40, 85 + j * 5, 6, gradient(50, 0, 1030, 0, '#1a8efa', '#e0d8ff', '#ff3fbc'))
  }
  for (let k = 0; k < 27; k++) {
    const x = rand(k * 5 + 3) * 1050 + 10,
      y = 703 + rand(k + 100) * 388
    const f = Math.max(0, Math.cos(4.4 * t + k * 56)) ** 28
    if (f > 0.04) {
      glow(x, y, 56 * f, '#cfdfffa6')
      star(x, y, 19 * f, '#fff')
    }
  }
  c.restore()
}

function audience(c, t, { accent, glow, rect }) {
  for (let i = 0; i < 64; i++) {
    const x = i * 18 - 32
    const y = 1382 + rand(i) * 67 - 85 * ((x - 540) / 540) ** 2 + 12 * Math.sin(t * 6 + i)
    const color = accent[+(x > 540)]
    c.save()
    c.translate(x, y)
    c.rotate(0.56 * Math.sin(t * 4 + 2 * i))
    rect(-4, -81, 8, 92, '#07071c', 4)
    glow(0, -74, 29, color + '64')
    rect(-3, -105, 6, 56, i % 5 ? color : '#eeeaff', 4)
    c.restore()
    c.fillStyle = '#080a21'
    c.beginPath()
    c.arc(x, y, 15 + 10 * rand(56 + i), Math.PI, Math.PI * 2)
    c.lineTo(x + 27, 1495)
    c.lineTo(x - 27, 1495)
    c.fill()
  }
}

// Both players are on stage on frame zero. The named player steps forward
// while the other stays in shot. Keep the two wrist joints inside the frame.
export function showEntrance(c, plan, cast, t, draw) {
  const { portrait, gradient, glow, rect, star, accent, paper, gold } = draw
  const { stage } = plan
  venue(c, t, stage, draw)
  const finalBeat = bump(t - stage.duel, -0.1, 0.16, 1.04)
  const firstBeat = bump(t - stage.round, -0.18, 0.13, 0.5)
  const focus = t < stage.right ? 0 : 1
  const positions = cast.map((actor, i) => {
    const pose = actor.current.greeting
    const front = pose.strength
    const back = cast[1 - i].current.greeting.strength
    const sign = i ? 1 : -1
    return {
      x: 540 + sign * (267 - 56 * front + 38 * back),
      y: 517 - 41 * front + 84 * back - 17 * finalBeat - 9 * firstBeat,
      size: 638 + 137 * front - 80 * back + 42 * finalBeat + 14 * firstBeat,
      front,
    }
  })
  for (const i of [1 - focus, focus]) {
    const actor = cast[i],
      { x, y, size, front } = positions[i]
    const { age } = actor.current.greeting
    glow(x, 883, 481, accent[i] + '61')
    c.save()
    c.translate(x, y)
    c.scale(size / 540, size / 540)
    portrait(actor, 0, 732, 540)
    salute(c, actor)
    c.restore()
    if (front > 0) {
      for (let j = 0; j < 5; j++) {
        const d = age * 3.6 + j * 5
        const sx = x + (i ? 1 : -1) * (193 + 62 * Math.sin(d))
        star(
          sx,
          844 + 119 * Math.cos(d),
          front * bump(age, 0.27, 0.82, 1.61) * (7 + j * 2.4),
          j % 2 ? paper : gold,
        )
      }
    }
  }
  rect(0, 1190, 1080, 280, gradient(0, 1190, 0, 1400, '#0a0a1e00', '#07091c'))
  if (finalBeat > 0) {
    for (let j = 0; j < 22; j++) {
      const u = fract(rand(j) + (t - stage.duel) * 0.87)
      const angle = j * 2.4
      const r = 116 + u * 608
      star(
        540 + Math.cos(angle) * r,
        898 + Math.sin(angle) * r * 0.69,
        finalBeat * Math.sin(Math.PI * u) * (6 + rand(j) * 11),
        j % 2 ? paper : gold,
      )
    }
  }
  audience(c, t, draw)
  rect(0, 1332, 1080, 590, gradient(0, 1332, 0, 1467, '#070a1b00', '#070a1b'))
}
