import * as T from '/three.module.min.js'
import {Parts} from './art-parts.js'
export {environment} from './art-port.js'

const steel = 0x324557, edge = 0x70869a, cream = 0xfff7da, yellow = 0xffbb17
const half = Math.PI / 2, sides = [-1, 1]

function crate(p, w, h, d) {
  const rim = Math.min(w, h, d) * 0.095
  const woods = [0xd58238, 0xc6752f, 0xe09449, 0xd58a3c, 0xc6722f, 0xd5863c]
  p.box(0x8c4722, 0, h / 2, 0, w * 0.92, h * 0.96, d * 0.92)
  for (let i = 0; i < 6; i++) {
    const a = (i - 2.5) / 6
    p.box(woods[i], a * w * 0.9, h / 2, 0, w * 0.145, h * 0.972, d * 0.94)
    p.box(woods[5 - i], 0, h / 2, a * d * 0.9, w * 0.94, h * 0.95, d * 0.145)
  }
  for (const s of sides) {
    const y = h / 2 + s * (h - rim) / 2
    p.box(0xf2ac5e, 0, y, 0, w * 0.988, rim, d * 0.986)
    if (s > 0) {
      for (let i = -2; i <= 2; i++) p.box(0x9b5122, 0, h, i * d * 0.15, w * 0.78, 0.003, 0.017)
    }
    for (const t of sides) {
      const x = s * (w - rim) / 2, z = t * (d - rim) / 2
      p.box(0xffbd70, x, h / 2, z, rim * 0.96, h * 0.97, rim)
      for (const end of sides) {
        const y = h / 2 + end * (h / 2 - rim * 0.69)
        p.box(steel, x, y, z, rim * 1.18, rim * 1.39, rim * 1.18)
        p.box(edge, x, y + rim * 0.55, z, rim * 1.21, rim * 0.25, rim * 1.21)
        p.box(cream, x, y, z + t * rim * 0.6, rim * 0.2, rim * 0.2, 0.02)
      }
    }
    p.box(0xfab860, 0, h / 2, s * d * 0.482, Math.hypot(w, h) * 0.8, rim, d * 0.026, s * Math.atan2(h, w))
    p.box(0xfab860, s * w * 0.482, h / 2, 0, Math.hypot(d, h) * 0.8, rim, w * 0.026, s * Math.atan2(h, d), 0, half)
    for (const k of [-0.05, 0.05]) {
      const z = (s * 0.195 + k) * d
      p.box(0x86542b, s * w * 0.473, 0.648 * h, z, 0.014, 0.137 * h, 0.05 * d)
      for (const arm of sides) p.box(0x86542b, s * w * 0.474, 0.706 * h, z + arm * 0.02 * d, 0.017, 0.078 * d, 0.046, 0, -arm * 0.74)
    }
    p.box(steel, s * w * 0.31, h * 0.5, 0, rim * 0.48, h * 1.006, d * 0.999)
    p.box(0x9cb1bc, s * w * 0.31, h * 0.84, d * 0.5, rim * 0.74, rim * 0.5, 0.02)
  }
  p.box(cream, -0.13 * w, h * 0.71, d * 0.476, w * 0.2, h * 0.14, 0.02)
  for (let i = 0; i < 5; i++) p.box(steel, w * (-0.2 + i * 0.035), h * 0.71, d * 0.483, w * 0.018, h * (i % 2 ? 0.073 : 0.1), 0.02)
}

function slope(p, w, h, d) {
  const shape = new T.Shape()
  shape.moveTo(-w / 2, 0)
  shape.lineTo(w / 2, 0)
  shape.lineTo(w / 2, h)
  shape.closePath()
  p.add(new T.ExtrudeGeometry(shape, {depth: d * 0.96, bevelEnabled: false}), steel, 0, 0, -d * 0.48)
  const a = Math.atan2(h, w), length = Math.hypot(w, h)
  p.box(yellow, 0, h / 2, 0, length, 0.068, d, a)
  for (let i = 1; i < 15; i++) {
    const f = i / 15
    p.box(0xca7907, w * (f - 0.5), f * h + 0.044, 0, 0.048, 0.022, d * 0.74, a)
  }
  for (const s of sides) {
    p.box(0x202d3a, 0, h / 2 + 0.042, s * d * 0.435, length, 0.055, d * 0.13, a)
    p.box(yellow, 0, 0.055, s * d * 0.465, w, 0.11, d * 0.064)
    p.box(yellow, w * 0.478, h / 2, s * d * 0.47, w * 0.044, h, d * 0.06)
    for (let i = 0; i < 8; i++) {
      const f = (i + 0.5) / 8
      p.box(cream, w * (f - 0.5), f * h + 0.08, s * d * 0.435, length * 0.061, 0.022, d * 0.118, a)
    }
    for (let i = 1; i <= 4; i++) p.box(edge, i * w * 0.095, 0.23 * h, s * d * 0.485, 0.076, 0.25 * h, 0.02, -0.31)
    for (const f of [0.39, 0.57]) {
      const chevron = new T.BoxGeometry(d * 0.37, 0.022, d * 0.095).rotateY(s * 0.96)
      p.add(chevron, 0xfff9ce, w * (f - 0.5), h * f + 0.076, s * d * 0.139, a)
    }
  }
}

function wall(p, w, h, d, id) {
  const horizontal = w >= d, l = Math.max(w, d), depth = Math.min(w, d)
  const number = Number(String(id).replace(/\D/g, '')) % 10
  // Group each corrugated quay partition as a single moving-camera occluder.
  const panels = Math.max(1, Math.round(l / 2.7))
  p.box(0x45677d, 0, h / 2, 0, l * 0.99, h * 0.94, depth * 0.93)
  for (const side of sides) {
    p.box(steel, 0, h / 2 + side * (h / 2 - 0.075), 0, l, 0.15, depth)
    p.box(edge, side * (l / 2 - 0.085), h / 2, 0, 0.177, h - 0.15, depth * 1.016)
    for (let i = 0; i < panels; i++) {
      const len = l / panels, x = len * (i + 0.5) - l / 2
      for (let j = -2; j <= 2; j++) {
        p.box(0x668ba2, x + j * len * 0.17, h / 2, side * depth * 0.463, len * 0.1, h * 0.83, depth * 0.068)
      }
      if (side === 1) p.box(0x9eb6c2, x, h - 0.009, 0, len * 0.982, 0.021, depth * 0.8)
      p.box(0xe38c36, x, h * 0.79, side * depth * 0.493, len, 0.112, depth * 0.015)
    }
    for (const t of sides) {
      p.box(yellow, side * (l / 2 - 0.086), h * 0.74, t * depth * 0.482, 0.183, 0.4, depth * 0.05)
      p.box(0xffdc76, side * (l / 2 - 0.12), h + 0.005, t * depth * 0.32, 0.16, 0.015, depth * 0.29)
    }
    const x = -side * (l / 2 - 0.56)
    p.box(steel, x, h / 2, side * depth * 0.51, 0.69, 0.83, 0.036)
    const on = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg'][number]
    for (const [key, dx, dy] of [['a',0,2],['b',1,1],['c',1,-1],['d',0,-2],['e',-1,-1],['f',-1,1],['g',0,0]]) {
      if (on.includes(key)) p.box(cream, x + side * dx * 0.135, h / 2 + dy * 0.135, side * (depth * 0.51 + 0.024), dx ? 0.052 : 0.27, dx ? 0.27 : 0.052, 0.02)
    }
  }
  return horizontal
}

export function prop({kind, id, w, d, h}) {
  const group = new T.Group(), pieces = new Parts()
  let rotate = false
  if (kind === 'box') crate(pieces, w, h, d)
  else if (kind === 'ramp') slope(pieces, w, h, d)
  else rotate = !wall(pieces, w, h, d, id)
  const mesh = pieces.mesh()
  if (rotate) mesh.rotation.y = half
  group.add(mesh)
  return group
}

export function robot(color, index) {
  const root = new T.Group(), body = new T.Group()
  root.add(body)
  const dark = 0x182a3e, suit = 0xf8faff
  const torso = new Parts(), face = new Parts(), leds = new Parts()
  torso.rounded(dark, 0, 0.57, 0, 0.51, 0.28, 0.35, 0.1)
  torso.rounded(color, 0, 0.78, 0, 0.59, 0.5, 0.42, 0.14)
  torso.rounded(suit, 0, 0.81, 0.145, 0.42, 0.32, 0.175, 0.08)
  torso.tube(color, 0, 0.81, 0.242, 0.096, 0.096, 0.035, 0, half)
  torso.rounded(dark, 0, 0.77, -0.243, 0.39, 0.4, 0.18, 0.06)
  torso.box(0x8cf9ff, 0, 0.86, -0.338, 0.26, 0.038, 0.015)
  torso.tube(steel, 0, 1.045, 0, 0.17, 0.18, 0.13)
  body.add(torso.mesh())
  face.rounded(color, 0, 0, 0, 0.83, 0.595, 0.68, 0.205)
  face.rounded(suit, 0, -0.019, 0.138, 0.782, 0.502, 0.485, 0.178)
  face.rounded(0x101e31, 0, -0.02, 0.21, 0.727, 0.415, 0.41, 0.15)
  for (let i = 0; i <= index; i++) {
    face.box(cream, (i - index * 0.5) * 0.128, 0.296, -0.028, 0.075, 0.009, 0.238)
  }
  const legs = [], arms = []
  for (const sign of sides) {
    face.tube(steel, sign * 0.405, -0.017, 0.014, 0.158, 0.158, 0.087, half)
    face.tube(color, sign * 0.449, -0.017, 0.014, 0.114, 0.114, 0.024, half)
    leds.rounded(0x85fdff, sign * 0.14, 0, 0.416, 0.081, 0.155, 0.025, 0.04)
    const leg = new Parts()
    leg.tube(steel, 0, -0.18, 0, 0.086, 0.083, 0.25)
    leg.rounded(suit, 0, -0.27, 0, 0.181, 0.197, 0.193, 0.046)
    leg.rounded(color, 0, -0.405, 0.046, 0.219, 0.188, 0.344, 0.067)
    leg.rounded(dark, 0, -0.485, 0.046, 0.221, 0.067, 0.342, 0.023)
    const foot = leg.mesh()
    foot.position.set(sign * 0.152, 0.52, 0)
    legs.push(foot)
    body.add(foot)
    const arm = new Parts()
    arm.tube(steel, 0, -0.2, 0, 0.089, 0.089, 0.355)
    arm.sphere(color, 0, -0.053, 0, 0.125, 0.145, 0.144)
    arm.tube(suit, 0, -0.26, 0, 0.102, 0.117, 0.153)
    arm.rounded(dark, 0, -0.396, 0.016, 0.2, 0.193, 0.228, 0.081)
    arm.rounded(steel, -sign * 0.085, -0.394, 0.107, 0.074, 0.116, 0.105, 0.036)
    const hand = arm.mesh()
    hand.position.set(sign * 0.353, 0.9, 0)
    arms.push(hand)
    body.add(hand)
  }
  const head = face.mesh(), eyes = leds.mesh({glow: true, cast: false, receive: false})
  eyes.position.y = -0.014
  head.add(eyes)
  body.add(head)
  function pose(phase, speed, grip, air, caught) {
    const gait = Math.sin(phase) * speed, bob = Math.abs(gait)
    body.position.y = caught ? -0.1 : 0.045 * bob
    body.rotation.x = caught ? 0.39 : speed * 0.085
    head.position.set(0, 1.332 + 0.015 * Math.sin(phase * 2), 0)
    head.rotation.y = -gait * 0.105
    head.rotation.x = caught ? 0.57 : 0.023 * Math.cos(phase)
    eyes.scale.y = caught ? 0.14 : 1
    sides.forEach((sign, i) => {
      legs[i].rotation.x = caught ? -1.05 : air ? sign * 0.63 + 0.13 : -sign * gait * 0.72
      arms[i].rotation.x = caught ? -0.41 : grip ? -1.59 : air ? -1.18 : sign * gait * 0.87 - 0.2
      arms[i].rotation.z = sign * (air && !grip ? 0.97 : grip ? -0.1 : 0.17)
    })
  }
  pose(0, 0, false, false, false)
  return {root, pose}
}
