// Keep the canvas portrait and its HTML caption on the same centerline.
function portraitBox(cx, space, height, compact) {
  const inline = compact || height < 520
  const caption = compact ? 44 : inline ? 72 : 148
  const speech = compact ? (height - caption >= 145 ? 54 : 38) : 102
  const width = Math.min(space - 6, ((height - speech - caption) * 540) / 732, height * 0.52, 350)
  const h = (width * 732) / 540
  const top = compact ? height - caption - h : Math.max(speech, Math.min((height - h) / 2 - 20, height - caption - h))
  return { cx, space, width, top, h, compact, inline }
}

// The HTML nameplates and the canvas use the same ten-by-twenty playing area.
export function layoutBoards(w, h, count, portraits) {
  const rows = count > 2 && h > w * 0.94 ? 2 : 1
  const cols = Math.ceil(count / rows)
  const slotH = h / rows
  const tight = slotH < 365 || w / cols < 180
  const sides = portraits && count === 2 && w >= 650 && h >= 360
  const stacked = portraits && count === 2 && !sides && slotH >= 395
  let header = slotH < 240 ? 29 : tight ? 36 : 48
  let footer = slotH < 240 ? 22 : tight ? 30 : 44
  // Multiplayer captions can wrap to three lines at phone widths.
  if (count > 2) header = portraits ? Math.max(52, Math.min(88, Math.floor(slotH * .13))) : 52
  if (stacked) {
    header = slotH < 550 ? 32 : 36
    footer = slotH < 550 ? 30 : 36
  } else if (count === 2 && !sides) {
    header = slotH < 240 ? 46 : 60
  }
  const gap = Math.min(w * 0.04, Math.max(16, w * 0.029))
  const wing = sides ? Math.min(w * 0.21, 380) : gap
  const slotW = (w - 2 * wing + gap) / cols
  // Leave a compact portrait row on short phones, without changing multiplayer layouts.
  const reserve = stacked ? Math.min(152, Math.floor(slotH * 0.26)) + 52 : tight ? 6 : 18
  const bw = Math.max(10, Math.floor(Math.min(slotW - gap, (slotH - header - footer - reserve) / 2, 400)))
  const bh = bw * 2
  const stride = Math.min(slotW, bw + Math.max(gap * 1.6, 88))
  const labelWidth = Math.min(stride - 16, Math.max(bw, tight ? 154 : 174))
  const spare = slotH - header - footer - bh
  const castHeight = stacked ? Math.min(256, spare - 8) : 0
  const y = Math.floor((slotH - bh + header - footer + castHeight) / 2)
  return Array.from({ length: count }, (_, i) => {
    const row = Math.floor(i / cols)
    const rowSize = Math.min(cols, count - row * cols)
    const bx = Math.round((w - bw) / 2 + ((i % cols) - (rowSize - 1) / 2) * stride)
    const by = Math.round(y + row * slotH)
    const sideWidth = i ? w - bx - bw : bx
    let portrait = null
    if (sides) portrait = portraitBox(i ? w - sideWidth / 2 : sideWidth / 2, sideWidth - 8, h, false)
    if (stacked) {
      portrait = portraitBox(bx + bw / 2, stride - 6, castHeight, true)
      portrait.top += by - header - castHeight
    }
    return { bx, by, bw, bh, cell: bw / 10, labelWidth, header, footer, portrait }
  })
}

// Snap the tile edges to device pixels to keep the gutters sharp at fractional sizes.
const tiles = new Map()
export function tile(ctx, x, y, size, color) {
  const dpr = ctx.getTransform().a
  const px = Math.round(size * dpr)
  let tile = tiles.get(color)
  if (!tile || tile.width !== px) {
    tile = document.createElement('canvas')
    tile.width = tile.height = px
    const c = tile.getContext('2d')
    c.scale(px, px)
    const face = c.createLinearGradient(0, 0, 0.22, 1)
    face.addColorStop(0, color)
    face.addColorStop(1, color + '8c')
    c.beginPath()
    c.roundRect(0.04, 0.04, 0.92, 0.92, 0.085)
    c.fillStyle = '#090d19'
    c.fill()
    c.fillStyle = face
    c.fill()
    c.strokeStyle = color
    c.lineWidth = 0.034
    c.stroke()
    c.beginPath()
    c.moveTo(0.09, 0.8)
    c.lineTo(0.09, 0.095)
    c.lineTo(0.89, 0.095)
    c.lineWidth = 0.05
    c.strokeStyle = '#ffffff85'
    c.stroke()
    c.beginPath()
    c.moveTo(0.17, 0.81)
    c.lineTo(0.81, 0.81)
    c.lineTo(0.81, 0.18)
    c.strokeStyle = '#ffffff2a'
    c.lineWidth = 0.07
    c.stroke()
    tiles.set(color, tile)
  }
  const left = Math.round(x * dpr)
  const top = Math.round(y * dpr)
  const w = Math.round((x + size) * dpr) - left
  const h = Math.round((y + size) * dpr) - top
  ctx.drawImage(tile, left / dpr, top / dpr, w / dpr, h / dpr)
}

export function drawWell(ctx, x, y, w, h, tint) {
  ctx.save()
  ctx.translate(x, y)
  const light = ctx.createLinearGradient(0, 0, 0, h)
  light.addColorStop(0, tint + '18')
  light.addColorStop(0.45, tint + '06')
  light.addColorStop(1, tint + '1a')
  ctx.fillStyle = '#07080b'
  ctx.shadowColor = tint + '24'
  ctx.shadowBlur = 32
  ctx.fillRect(0, 0, w, h)
  ctx.shadowBlur = 0
  ctx.fillStyle = light
  ctx.fillRect(0, 0, w, h)

  const cell = w / 10
  ctx.beginPath()
  for (let i = 1; i < 20; i++) {
    ctx.moveTo(0, i * cell)
    ctx.lineTo(w, i * cell)
    if (i < 10) {
      ctx.moveTo(i * cell, 0)
      ctx.lineTo(i * cell, h)
    }
  }
  ctx.strokeStyle = tint + '20'
  ctx.lineWidth = 0.7
  ctx.stroke()

  ctx.strokeStyle = tint + '85'
  ctx.lineWidth = 1
  ctx.strokeRect(-0.5, -0.5, w + 1, h + 1)
  ctx.shadowColor = tint
  ctx.shadowBlur = 7
  ctx.lineWidth = 1.5
  ctx.strokeStyle = tint
  const edge = Math.min(10, w / 20)
  for (const a of [-1, 1]) {
    for (const b of [-1, 1]) {
      const sx = a === -1 ? w + 0.5 : -0.5
      const sy = b === -1 ? h + 0.5 : -0.5
      ctx.beginPath()
      ctx.moveTo(sx + a * edge, sy)
      ctx.lineTo(sx, sy)
      ctx.lineTo(sx, sy + b * edge)
      ctx.stroke()
    }
  }
  ctx.restore()
}
