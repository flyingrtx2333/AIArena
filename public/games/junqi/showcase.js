import * as THREE from '../../three.module.min.js'
import { clamp, dot, ease, line, path, tau } from '../../hub-draw.js'

// Miniature four-arm railway. Coordinates are local to the southern army.
const half = 11.35,
  arm = 4.12,
  rail = 3.16,
  frontRow = 4.55,
  gap = frontRow - rail
const armies = [
  { light: '#619fff', base: '#2464df', dark: '#12328b', rank: '司令', pole: -2 },
  { light: '#ff765d', base: '#db383e', dark: '#902532', rank: '军长', pole: -1 },
  { light: '#4cebc2', base: '#059d86', dark: '#005757', rank: '师长', pole: 0 },
  { light: '#c08aff', base: '#9045e5', dark: '#4e258f', rank: '旅长', pole: 1 },
]
const turn = ([x, z], side) =>
  [
    [x, z],
    [-z, x],
    [-x, -z],
    [z, -x],
  ][side]
const corner = [
  [-arm, half - 0.48],
  [-arm + 0.48, half],
  [arm - 0.48, half],
  [arm, half - 0.48],
  [arm, arm + 0.62],
  [arm + 0.62, arm],
]
const outline = armies.flatMap((_, i) => corner.map((p) => turn(p, (4 - i) % 4)))
const square = (file, row) => [(file * rail) / 2, frontRow + 1.19 * row]

function bitmap(w, h, paint) {
  const image = document.createElement('canvas')
  image.width = w
  image.height = h
  paint(image.getContext('2d'))
  return image
}

function star(c, x, y, r) {
  path(
    c,
    Array.from({ length: 10 }, (_, i) => {
      const a = (i * tau) / 10,
        length = i % 2 ? r * 0.45 : r
      return [x + length * Math.sin(a), y - length * Math.cos(a)]
    }),
  )
  c.closePath()
}

function boardArt(size = 2048) {
  return bitmap(size, size, (c) => {
    const scale = (size / 2 - 1) / half
    c.translate(size / 2, size / 2)
    c.scale(scale, scale)
    path(c, outline)
    c.closePath()
    c.fillStyle = '#202c3b'
    c.fill()
    c.clip()
    c.strokeStyle = '#c19f64'
    c.lineWidth = 0.16
    c.stroke()
    const ring = (x, z, r, color, weight) => {
      c.beginPath()
      c.arc(x, z, r, 0, tau)
      c.strokeStyle = color
      c.lineWidth = weight
      c.stroke()
    }
    const track = (points) => {
      line(c, points, '#0a111d', 0.27)
      line(c, points, '#b7b6a1', 0.205)
      line(c, points, '#202936', 0.115)
      c.setLineDash([0.044, 0.18])
      line(c, points, '#e6d3a6', 0.16)
      c.setLineDash([])
    }
    c.lineJoin = 'round'
    for (let i = 0; i < 4; i++) {
      const army = armies[i]
      c.save()
      c.rotate((i * Math.PI) / 2)
      const tint = c.createLinearGradient(0, 3, 0, 11)
      tint.addColorStop(0, army.base + '00')
      tint.addColorStop(1, army.base + '57')
      c.fillStyle = tint
      c.fillRect(-arm, 3, arm * 2, 9)
      // Polished metal rim and recessed signal strips.
      for (const sign of [-1, 1]) {
        line(
          c,
          [
            [sign * 3.89, 4.57],
            [sign * 3.89, 10.73],
            [sign * 3.47, 11.13],
            [0, 11.13],
          ],
          '#0e1622',
          0.09,
        )
        for (let k = 0; k < 3; k++) {
          const x = sign * (1.65 + k * 0.42)
          line(
            c,
            [
              [x, 10.92],
              [x + sign * 0.18, 10.72],
            ],
            army.light,
            0.1,
          )
        }
        for (const z of [4.7, 7.55, 10.55]) dot(c, sign * 3.89, z, 0.085, '#edd09a')
        line(
          c,
          [
            [sign * 3.87, 5.34],
            [sign * 3.87, 6.85],
          ],
          army.light,
          0.082,
        )
      }
      for (let j = -2; j <= 2; j++) line(c, [square(j, 0), square(j, 5)], '#798695', 0.05)
      for (let j = 1; j <= 5; j++) line(c, [square(-2, j), square(2, j)], '#798695', 0.05)
      const camps = [
        [-1, 1],
        [1, 1],
        [0, 2],
        [-1, 3],
        [1, 3],
      ]
      for (const [file, row] of camps)
        for (const d of [-1, 1]) {
          line(c, [square(file - 1, row - d), square(file + 1, row + d)], '#798695', 0.05)
        }
      track([square(-2, 4), square(-2, 0), square(2, 0), square(2, 4), square(-2, 4)])
      track([
        [rail, frontRow],
        ...Array.from({ length: 11 }, (_, j) => {
          const a = ((j + 1) * Math.PI) / 24
          return [frontRow - gap * Math.cos(a), frontRow - gap * Math.sin(a)]
        }),
        [frontRow, rail],
      ])
      for (let j = -2; j <= 2; j++)
        for (let row = 0; row < 6; row++) {
          const [x, z] = square(j, row)
          const camp = camps.some(([a, b]) => j === a && row === b)
          dot(c, x, z, camp ? 0.405 : 0.128, '#121b28')
          ring(x, z, camp ? 0.384 : 0.106, camp ? '#d7c28e' : '#bdc4cb', camp ? 0.067 : 0.042)
          if (camp) ring(x, z, 0.255, '#a3967a', 0.03)
          if (row === 5 && Math.abs(j) === 1) {
            c.strokeStyle = army.light
            c.lineWidth = 0.063
            c.strokeRect(x - 0.53, z - 0.33, 1.06, 0.66)
          }
        }
      c.restore()
    }
    for (const x of [-rail, 0, rail]) {
      track([
        [x, -frontRow],
        [x, frontRow],
      ])
      track([
        [-frontRow, x],
        [frontRow, x],
      ])
    }
    for (const x of [-rail, 0, rail])
      for (const z of [-rail, 0, rail]) {
        dot(c, x, z, 0.41, '#101b2b')
        ring(x, z, 0.36, '#f0d39a', 0.075)
        star(c, x, z, 0.24)
        c.fillStyle = '#d5c295'
        c.fill()
      }
    dot(c, 0, 0, 1.46, '#121b2b')
    ring(0, 0, 1.42, '#d9b075', 0.074)
    ring(0, 0, 1.22, '#8d774d', 0.033)
    star(c, 0, 0, 1.07)
    c.fillStyle = '#edc479'
    c.fill()
    for (let i = 0; i < 40; i++) {
      c.rotate(tau / 40)
      line(
        c,
        [
          [0, 1.35],
          [0, i % 5 ? 1.24 : 1.09],
        ],
        '#edc479',
        0.042,
      )
    }
  })
}

function enamel(army, rank) {
  return bitmap(320, 192, (c) => {
    const grad = c.createLinearGradient(0, 0, 0, 192)
    grad.addColorStop(0, army.light)
    grad.addColorStop(0.52, army.base)
    grad.addColorStop(1, army.dark)
    c.fillStyle = grad
    c.beginPath()
    c.roundRect(0, 0, 320, 192, 21)
    c.fill()
    c.strokeStyle = '#ffffffb0'
    c.lineWidth = 5
    c.beginPath()
    c.roundRect(7, 7, 306, 178, 17)
    c.stroke()
    c.fillStyle = '#fff6df'
    c.shadowColor = army.dark
    c.shadowBlur = 3
    c.shadowOffsetY = 5
    if (rank) {
      c.font = '900 125px "PingFang SC","Microsoft YaHei",sans-serif'
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      c.lineWidth = 4
      c.strokeText(rank, 160, 101)
      c.fillText(rank, 160, 101)
    } else {
      for (const sign of [-1, 1])
        for (let i = 0; i < 3; i++) {
          const x = 160 + sign * (74 - i * 3),
            y = 78 + 21 * i
          line(
            c,
            [
              [x, y],
              [160 + sign * (130 - i * 9), y - 13],
            ],
            '#fff6df9c',
            10,
          )
        }
      star(c, 160, 96, 69)
      c.fill()
    }
  })
}

function banner(army) {
  return bitmap(384, 240, (c) => {
    const fabric = c.createLinearGradient(0, 0, 384, 65)
    fabric.addColorStop(0, army.dark)
    fabric.addColorStop(0.23, army.base)
    fabric.addColorStop(0.78, army.base)
    fabric.addColorStop(1, army.light)
    c.fillStyle = fabric
    c.fillRect(0, 0, 384, 240)
    c.strokeStyle = '#ffd896'
    c.lineWidth = 6
    c.strokeRect(9, 9, 366, 222)
    star(c, 178, 120, 87)
    c.fillStyle = '#fff3bc'
    c.fill()
  })
}

function map(image) {
  const texture = new THREE.CanvasTexture(image)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

// A single repeating drill. Engineers turn at the junction, engage a unit on
// the neighbouring railway, then the two pieces reset for the next pass.
const route = [
  [0, frontRow],
  [0, rail],
  [rail, rail],
  [frontRow, rail],
]
const travel = gap + frontRow
function drill(t, side) {
  const phase = (t + 2.2 * side + 1.76) % 8.8
  // Make contact at the edges of the tiles before occupying the captured station.
  const distance =
    (travel - 1.15) * ease(phase / 1.56) + 1.15 * ease((phase - 1.56) / 0.27) - travel * ease((phase - 4.1) / 1.4)
  const hit = clamp((phase - 1.56) / 0.72)
  const run = clamp(distance / travel)
  return {
    distance,
    x: Math.max(0, distance - gap),
    z: Math.max(rail, frontRow - distance),
    lift: Math.sin(run * Math.PI),
    strike: hit,
    hide: ease(hit * 2.5) - ease((phase - 4.8) / 0.8),
  }
}

const ranks = [
  [
    [2, 1],
    [-1, 4],
    [2, 4],
    [1, 5],
  ],
  [
    [-2, 2],
    [1, 2],
    [-2, 4],
    [1, 5],
  ],
  [
    [-2, 5],
    [2, 0],
    [2, 3],
    [1, 4],
  ],
  [
    [-2, 2],
    [0, 3],
    [-2, 5],
    [2, 2],
  ],
]

export function junqi({ room, box, disk, flare, solid }) {
  const { scene, camera } = room(0xffefd5, 0xddeaff, 0xdce6ff)
  const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, -z)))
  function layer(scale, top, depth, bevel, color) {
    const geometry = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelSize: bevel,
      bevelThickness: bevel,
      bevelSegments: 1,
    })
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.46 }))
    mesh.scale.set(scale, scale, 1)
    mesh.rotation.x = -Math.PI / 2
    mesh.position.y = top - depth - bevel
    scene.add(mesh)
  }
  layer(1, -0.28, 0.39, 0.085, 0x1a2534)
  layer(1.003, -0.21, 0.054, 0.022, 0xcb9a4f)
  layer(1, 0, 0.17, 0.045, 0x38485b)
  const surface = new THREE.Mesh(
    new THREE.PlaneGeometry(half * 2, half * 2),
    new THREE.MeshStandardMaterial({ map: map(boardArt()), alphaTest: 0.5, roughness: 0.85, metalness: 0.32 }),
  )
  surface.rotation.x = -Math.PI / 2
  surface.position.y = 0.009
  surface.receiveShadow = true
  scene.add(surface)

  const tile = new THREE.Shape()
  tile.moveTo(-0.72, -0.48)
  tile.lineTo(0.72, -0.48)
  tile.quadraticCurveTo(0.84, -0.48, 0.84, -0.36)
  tile.lineTo(0.84, 0.36)
  tile.quadraticCurveTo(0.84, 0.48, 0.72, 0.48)
  tile.lineTo(-0.72, 0.48)
  tile.quadraticCurveTo(-0.84, 0.48, -0.84, 0.36)
  tile.lineTo(-0.84, -0.36)
  tile.quadraticCurveTo(-0.84, -0.48, -0.72, -0.48)
  const slab = new THREE.ExtrudeGeometry(tile, {
    depth: 0.5,
    curveSegments: 3,
    bevelSize: 0.075,
    bevelThickness: 0.075,
    bevelSegments: 2,
  })
  slab.translate(0, 0, -0.25)
  const face = new THREE.PlaneGeometry(1.68, 0.96)
  const gold = 0xc99a4e
  const flash = new THREE.PointLight(0xffba54, 0, 5)
  scene.add(flash)
  const pieces = armies.map((army, side) => {
    const body = new THREE.MeshStandardMaterial({ color: army.base, roughness: 0.36, metalness: 0.17 })
    const labels = new Map()
    function piece(point, rank) {
      if (!labels.has(rank))
        labels.set(rank, new THREE.MeshBasicMaterial({ map: map(enamel(army, rank)), alphaTest: 0.45 }))
      const [x, z] = turn(point, side)
      const block = new THREE.Mesh(slab, body)
      block.position.set(x, 0.6, z)
      block.rotation.order = 'YXZ'
      block.rotation.y = side % 2 ? Math.PI / 2 : 0
      block.rotation.x = -0.31
      block.castShadow = block.receiveShadow = true
      const front = new THREE.Mesh(face, labels.get(rank))
      front.position.z = 0.327
      block.add(front)
      scene.add(block)
      return block
    }

    ranks[side].forEach(([file, row], i) => piece(square(file, row), i === 1 ? army.rank : ''))
    const engineer = piece(route[0], '工兵')
    const defender = piece(square(-2, 0), '')
    const [x, z] = turn(square(army.pole, 5), side)
    disk(scene, x, 0.12, z, 0.48, 0.22, 0x273549)
    disk(scene, x, 0.26, z, 0.36, 0.09, gold)
    disk(scene, x, 1.88, z, 0.065, 3.25, gold)
    disk(scene, x, 3.48, z, 0.104, 0.18, 0xffcc6e)
    const cloth = new THREE.PlaneGeometry(2.42, 1.48, 22, 6)
    const pattern = map(banner(army))
    const flag = new THREE.Mesh(
      cloth,
      new THREE.MeshStandardMaterial({
        map: pattern,
        emissive: 0xffffff,
        emissiveMap: pattern,
        emissiveIntensity: 0.56,
        side: THREE.DoubleSide,
        roughness: 0.78,
      }),
    )
    flag.rotation.y = 0.65 + (side % 2 ? 0.19 : -0.19)
    flag.position.set(x, 2.6, z)
    flag.castShadow = true
    flag.frustumCulled = false
    scene.add(flag)
    const strips = [-1, 1].map((sign) => {
      const [u, v] = turn([sign * 2, half + 0.09], side)
      return box(scene, u, -0.47, v, side % 2 ? 0.035 : 2.5, 0.08, side % 2 ? 2.5 : 0.035, solid(army.light))
    })
    const trail = route.slice(1).map(() => box(scene, 0, 0.04, 0, 1, 1, 1, solid(army.light)))
    const beam = flare(scene, army.light, 3.65)
    return { engineer, defender, flag, trail, beam, strips }
  })

  const burst = flare(scene, 0xff9928, 5.5)
  const sparks = Array.from({ length: 20 }, (_, i) =>
    box(scene, 0, 0, 0, 0.068, 0.068, 0.36, solid(i % 3 ? 0xffb33a : 0xfff4cc)),
  )
  function animate(t) {
    burst.visible = false
    flash.intensity = 0
    sparks.forEach((p) => (p.visible = false))
    pieces.forEach(({ engineer, flag, trail, beam, strips }, side) => {
      const pos = flag.geometry.attributes.position
      const uv = flag.geometry.attributes.uv
      for (let j = 0; j < pos.count; j++) {
        const u = uv.getX(j),
          v = uv.getY(j)
        const wave = u * 7.4 - t * 3.8 + v * 0.86 + side
        pos.setXYZ(
          j,
          (side < 2 ? -1 : 1) * u * 2.42,
          (v - 0.5) * 1.48 + u * (0.11 * Math.cos(wave) - 0.09),
          u * 0.44 * Math.sin(wave),
        )
      }
      pos.needsUpdate = true
      flag.geometry.computeVertexNormals()
      const { distance, x, z, lift, strike, hide } = drill(t, side)
      const [a, b] = turn([x, z], side)
      engineer.position.set(a, 0.6 + 0.88 * lift, b)
      engineer.rotation.x = -0.31 - 0.23 * lift
      const defender = pieces[(side + 3) % 4].defender
      const [dx, dz] = turn([frontRow + hide * 0.72, rail], side)
      defender.position.set(dx, 0.6 + Math.sin(strike * Math.PI) * 0.86, dz)
      defender.rotation.z = hide * 1.24
      defender.scale.setScalar(1 - hide)
      defender.visible = hide < 0.99
      for (const strip of strips) strip.scale.y = 0.08 + 0.06 * lift
      beam.position.set(a, 0.22, b)
      beam.material.opacity = lift
      let left = distance
      trail.forEach((segment, i) => {
        const [px, pz] = turn(route[i], side),
          [qx, qz] = turn(route[i + 1], side)
        const length = Math.hypot(qx - px, qz - pz)
        const f = clamp(left / length)
        segment.visible = f > 0 && distance < travel
        segment.position.set(px + ((qx - px) * f) / 2, 0.05, pz + ((qz - pz) * f) / 2)
        segment.scale.set(Math.abs(px - qx) * f + 0.14, 0.045, Math.abs(pz - qz) * f + 0.14)
        left -= length
      })
      if (strike <= 0 || strike >= 1) return
      burst.visible = true
      burst.position.set(a, 1.42, b)
      burst.material.opacity = 1 - ease(strike * 1.65)
      flash.position.set(a, 1.65, b)
      flash.intensity = 25 * burst.material.opacity
      sparks.forEach((spark, i) => {
        spark.visible = true
        const angle = 2.4 * i
        const r = strike * (1.35 + (i % 4) * 0.48)
        spark.position.set(
          a + Math.cos(angle) * r,
          1.03 + strike * (4.9 + (i % 5) - 8.6 * strike),
          b + Math.sin(angle) * r,
        )
        spark.scale.z = 0.68 * (1 - strike)
        spark.lookAt(a, 0.72, b)
      })
    })
  }
  return { scene, camera, animate, span: 12.55, size: 25.85, pitch: 0.376, angle: 0.741, center: 0.88 }
}

// The same board, colours and track animation on devices without WebGL 2.
export function junqiFallback(c, w, h) {
  const base = boardArt(1024)
  const flags = armies.map(banner)
  const tiles = armies.map((a) => [enamel(a, ''), enamel(a, a.rank), enamel(a, '工兵')])
  const k = Math.min(w / 26, h / 15.4)
  return (t) => {
    c.translate(w / 2, h / 2 + k * 0.95)
    c.scale(k, k)
    const angle = 0.65 + Math.sin(t * 0.25) * 0.07
    c.save()
    c.translate(0, 0.36)
    c.scale(1, 0.54)
    c.rotate(angle)
    path(c, outline)
    c.fillStyle = '#2b3a4f'
    c.fill()
    c.restore()
    c.save()
    c.scale(1, 0.54)
    c.rotate(angle)
    c.drawImage(base, -half, -half, half * 2, half * 2)
    c.restore()
    for (let side = 0; side < 4; side++) {
      const project = (point) => {
        const [x, z] = turn(point, side)
        return [x * Math.cos(angle) - z * Math.sin(angle), 0.54 * (x * Math.sin(angle) + z * Math.cos(angle))]
      }
      const draw = (point, kind, up = 0) => {
        const [u, v] = project(point)
        c.drawImage(tiles[side][kind], u - 0.86, v - 0.93 - up, 1.72, 1.04)
      }
      const [x, z] = project(square(armies[side].pole, 5))
      line(
        c,
        [
          [x, z],
          [x, z - 2.75],
        ],
        '#e7bd73',
        0.11,
      )
      dot(c, x, z - 2.75, 0.1, '#ffe2a2')
      c.drawImage(flags[side], x + (side < 2 ? -2 : 0), z - 2.62, 2, 1.24)
      ranks[side].forEach(([x, z], i) => draw(square(x, z), Number(i === 1)))
      const move = drill(t, side)
      draw([move.x, move.z], 2, move.lift * 0.9)
      if (drill(t, (side + 1) % 4).hide < 0.5) draw(square(-2, 0), 0)
    }
  }
}
