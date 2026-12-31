import * as T from '/three.module.min.js'
import { paint, seeded } from './textures.js'

// One suit atlas. Red in the linear surface map stores relief, green stores roughness.
// The upper half wraps the torso. Each strip below runs from a joint to the next.
let surface
const ink = '#17191e',
  hide = '#292b32',
  trim = '#dedcd3'
const hideRG = '#809300',
  weaveRG = '#62d000',
  guardRG = '#966400',
  stripeRG = '#8e8400'

function pattern(c, color, number, linear) {
  const dark = linear ? hideRG : ink
  const grey = linear ? weaveRG : hide
  const white = linear ? stripeRG : trim
  const armour = linear ? guardRG : '#3b3e45'
  const team = linear ? hideRG : '#' + new T.Color(color).multiplyScalar(0.66).getHexString()
  const stitch = linear ? '#a19700' : '#aea89e88'
  const channel = linear ? '#468600' : '#07080c'
  function rect(x, y, w, h, fill) {
    c.fillStyle = fill
    c.fillRect(x, y, w, h)
  }
  function patch(d, fill, seam = false) {
    const p = new Path2D(d)
    c.fillStyle = fill
    c.fill(p)
    if (!seam) return
    c.strokeStyle = channel
    c.lineWidth = 4
    c.stroke(p)
    c.lineWidth = 1.4
    c.setLineDash([3, 2])
    c.strokeStyle = stitch
    c.stroke(p)
    c.setLineDash([])
  }
  rect(0, 0, 1024, 1024, dark)
  rect(0, 0, 1024, 152, team)
  for (const side of [-1, 1]) {
    c.save()
    if (side === -1) {
      c.translate(1024, 0)
      c.scale(-1, 1)
    }
    // The stretch panels are let into the side seams of the jacket.
    patch('M0 40 L120 55 Q180 150 300 165 L406 152 L341 362 L210 400 L0 275Z', grey, true)
    patch('M0 58 L130 66 L162 137 L32 203 L0 198Z', team, true)
    patch('M8 174 L156 121 L161 136 L8 195Z', white)
    patch('M223 51 L384 52 L407 165 L362 323 L299 382 L251 324 L275 196Z', team, true)
    patch('M269 112 L386 73 L393 96 L274 152Z', white)
    patch('M283 154 L391 106 L380 124Z', dark)
    patch('M393 127 L434 168 L414 286 L289 366 L289 346 L385 255Z', white)
    patch('M368 289 L422 264 L420 275 L326 326Z', team)
    patch('M155 337 Q287 395 414 410 L462 545 L228 549Z', grey, true)
    patch('M300 401 L398 432 L382 496 L279 440Z', team, true)
    c.restore()
  }
  // Continuous panel on the raised spine protector. The printed digit follows
  // both the body curvature and the pitch of the rider.
  patch('M379 12 Q512 -6 645 12 L662 118 L618 252 L567 312 L457 312 L406 252 L362 118Z', dark, true)
  patch('M397 48 Q512 30 627 48 L633 145 L607 230 L552 263 L472 263 L417 230 L391 145Z', grey, true)
  patch('M417 92 L607 92 L620 154 L591 229 L433 229 L404 154Z', dark)
  patch('M440 239 L584 239 L559 252 L465 252Z', team)
  rect(0, 0, 1024, 20, channel)
  rect(0, 19, 1024, 6, white)
  rect(0, 25, 1024, 5, team)
  for (let i = 0; i < 8; i++) {
    const y = 294 + i * 10
    patch(`M391 ${y} Q512 ${y + 34} 633 ${y} L637 ${y + 5} Q512 ${y + 43} 387 ${y + 5}Z`, armour)
  }
  rect(0, 395, 1024, 26, channel)
  rect(0, 399, 1024, 12, dark)
  rect(0, 398, 1024, 1.5, stitch)
  rect(0, 416, 1024, 1.5, stitch)
  patch('M394 405 L630 405 L592 462 L432 462Z', dark, true)
  for (const x of [0, 1024]) {
    rect(x - 10, 26, 20, 347, channel)
    rect(x - 5, 27, 10, 337, armour)
    for (let y = 34; y < 364; y += 6) rect(x - 5, y, 10, 2, stitch)
    rect(x - 8, 56, 16, 32, white)
  }
  patch('M38 63 L126 77 L141 103 L43 100Z', dark, true)
  patch('M985 63 L898 77 L883 103 L980 100Z', dark, true)
  if (!linear) {
    c.textAlign = 'center'
    c.fillStyle = trim
    c.font = 'italic 1000 31px Arial, sans-serif'
    c.fillText('SIERRA', 512, 82, 148)
    c.font = 'italic 1000 150px "Arial Black", sans-serif'
    c.fillText(number, 508, 214, 181)
    c.font = 'italic 900 29px Arial, sans-serif'
    c.fillText('SR  /  RACING', 512, 441, 144)
    c.font = 'italic 900 21px Arial, sans-serif'
    c.fillText('SIERRA', 88, 95, 78)
    c.fillText(number, 939, 96, 67)
  }
  // Shoulder, glove cuff, thigh slider and high boot.
  for (let i = 0; i < 4; i++) {
    c.save()
    c.translate(i * 256, 570)
    rect(0, 0, 256, 454, grey)
    patch('M30 0 H226 L208 241 L244 385 L220 454 H36 L12 385 L48 241Z', dark, true)
    if (i === 0) {
      patch('M0 0 H256 V204 L193 275 L54 310 L0 218Z', team, true)
      patch('M48 46 Q130 9 207 52 L190 166 Q137 215 65 169Z', dark, true)
      patch('M66 64 Q127 32 190 68 L176 151 Q133 181 80 155Z', armour, true)
      patch('M83 80 Q133 52 170 78 L164 115 Q133 100 93 124Z', grey, true)
      patch('M88 143 L169 121 L157 140 L101 154Z', team)
      patch('M6 221 L250 168 L226 209 L24 259Z', white)
      patch('M7 258 L247 208 L207 229 L39 266Z', dark)
      patch('M76 339 L180 312 L193 454 L66 454Z', armour, true)
      patch('M88 345 L164 333 L186 425 L102 442 L72 393Z', dark, true)
      for (let y = 351; y < 398; y += 13) rect(102, y, 55, 5, armour)
    } else if (i === 1) {
      patch('M60 0 H195 L169 163 L86 169Z', armour, true)
      patch('M42 140 L222 70 L197 275 L58 302Z', team, true)
      rect(0, 259, 256, 22, white)
      rect(0, 295, 256, 57, dark)
      rect(0, 308, 256, 8, team)
      patch('M38 372 Q128 310 222 372 V424 H38Z', armour, true)
    } else if (i === 2) {
      patch('M36 18 L163 90 L207 156 L154 331 L125 276 L126 159 L62 102Z', team, true)
      patch('M52 84 L129 128 L118 206 L96 148Z', white)
      patch('M43 122 L89 164 L110 276 L56 218Z', armour, true)
      patch('M81 364 L155 291 L214 332 L209 454 L59 454Z', team, true)
      patch('M100 372 L163 320 L197 339 L191 450 L86 450Z', armour, true)
    } else {
      rect(0, 109, 256, 25, white)
      rect(0, 134, 256, 9, team)
      patch('M50 156 L196 167 L226 356 L129 414 L53 350Z', armour, true)
      patch('M54 154 L118 172 L96 304 L64 253Z', team)
      rect(0, 413, 256, 14, channel)
    }
    c.restore()
  }
  const rng = seeded(378)
  // Compression creases gather at the waist and the insides of bent
  // elbows and knees. Pair a dark trough with a raised, glossier lip.
  for (const [x, y, w, h] of [
    [155, 351, 234, 96],
    [610, 347, 269, 111],
    [11, 760, 220, 85],
    [264, 624, 199, 68],
    [537, 873, 195, 105],
    [770, 787, 238, 94],
  ]) {
    for (let j = 0; j < 13; j++) {
      const a = x + rng() * w * 0.56,
        b = y + rng() * h
      const span = (0.18 + rng() * 0.27) * w,
        slope = (rng() - 0.5) * 0.58
      c.save()
      c.translate(a, b)
      c.rotate(slope)
      c.scale(span, 3 + rng() * 6)
      const edge = c.createLinearGradient(0, -1, 0, 1)
      edge.addColorStop(0, '#00000000')
      edge.addColorStop(0.38, linear ? '#267600ca' : '#05070b75')
      edge.addColorStop(0.65, linear ? '#b07a00b0' : '#b4af9d24')
      edge.addColorStop(1, '#00000000')
      c.beginPath()
      c.ellipse(0.5, 0, 0.5, 1, 0, 0, Math.PI * 2)
      c.fillStyle = edge
      c.fill()
      c.restore()
    }
  }
  const data = c.getImageData(0, 0, 1024, 1024)
  for (let i = 0; i < 1024 * 1024; i++) {
    const x = i % 1024,
      y = i >> 10,
      j = i * 4
    const hole = (x + ((y >> 2) & 1) * 2) % 5 === 0 && y % 4 === 0
    const grain = rng() - 0.5
    const a = data.data
    if (linear) {
      a[j] += grain * 38 - (hole ? 34 : 0)
      a[j + 1] += grain * 20
    } else {
      const value = 1 + grain * 0.29 - (hole ? 0.31 : 0)
      for (let k = 0; k < 3; k++) a[j + k] = a[j + k] * value
    }
  }
  c.putImageData(data, 0, 0)
}

export function leathers(color, number) {
  if (!surface) {
    surface = paint(1024, 1024, (c) => pattern(c, null, null, true))
    surface.colorSpace = T.NoColorSpace
  }
  const map = paint(1024, 1024, (c) => pattern(c, color, number, false))
  return new T.MeshStandardMaterial({
    map,
    vertexColors: true,
    metalness: 0,
    roughness: 1,
    roughnessMap: surface,
    bumpMap: surface,
    bumpScale: 0.0038,
  })
}
