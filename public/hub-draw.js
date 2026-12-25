export const tau = Math.PI * 2
export const clamp = (n) => Math.max(0, Math.min(1, n))
export const ease = (n) => clamp(n) ** 2 * (3 - 2 * clamp(n))

export function random(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0
    return (seed >>> 0) / 4294967296
  }
}

export function path(c, points) {
  c.beginPath()
  for (const [x, y] of points) c.lineTo(x, y)
}

export function line(c, points, color, width = 1) {
  path(c, points)
  c.lineWidth = width
  c.strokeStyle = color
  c.stroke()
}

export function dot(c, x, y, r, color) {
  c.beginPath()
  c.arc(x, y, r, 0, tau)
  c.fillStyle = color
  c.fill()
}

export function glow(c, x, y, r, color, alpha = 1) {
  const gradient = c.createRadialGradient(x, y, 0, x, y, r)
  gradient.addColorStop(0, color)
  gradient.addColorStop(0.19, color + '69')
  gradient.addColorStop(0.5, color + '1f')
  gradient.addColorStop(1, color + '00')
  const old = c.globalAlpha
  c.globalAlpha *= alpha
  c.fillStyle = gradient
  c.fillRect(x - r, y - r, 2 * r, 2 * r)
  c.globalAlpha = old
}

export function starfield(c, w, h) {
  const rng = random(43)
  const stars = Array.from({ length: 275 }, () => [rng() * w, rng() * h, rng(), rng() * tau])
  return (time, x, y) => {
    const size = Math.max(1, Math.min(w / 920, h / 300))
    c.fillStyle = '#e4edff'
    for (const [u, v, a, b] of stars) {
      c.globalAlpha = (0.25 + 0.17 * Math.sin(b + time * 0.8)) * a
      c.fillRect(u + x * size * a * 8, v + y * size * a * 8, size * a, size * a)
    }
    c.globalAlpha = 1
  }
}
