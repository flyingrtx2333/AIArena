import { forest } from './flora.js'
import * as T from '/three.module.min.js'
import { walls, lights, buildings, harbor } from './world.js'

const smooth = (a, b, x) => T.MathUtils.smoothstep(x, a, b)
const fract = (v) => v - Math.floor(v)
const hash = (x, z) => fract(Math.sin(x * 129.31 + z * 43.32) * 4335.22)
function noise(x, z) {
  const i = Math.floor(x),
    j = Math.floor(z),
    u = smooth(0, 1, x - i),
    v = smooth(0, 1, z - j)
  return (
    (1 - u) * ((1 - v) * hash(i, j) + v * hash(i, j + 1)) +
    u * ((1 - v) * hash(i + 1, j) + v * hash(i + 1, j + 1))
  )
}
// The surrounding land rises into a broken headland. A coastline function leaves the bay open to sea.
function coast(x) {
  return 34 + smooth(61, 180, Math.abs(x)) * (30 + 69 * noise(x * 0.025, 0.51) + 14 * noise(x * 0.083, 1.2))
}
function height(x, z) {
  const r = Math.max(Math.abs(x) - 60, -z - 57)
  const sea = coast(x)
  const d = sea - z
  if (d < 0 || r < 0) return -2.4
  const ridge =
    noise(x * 0.012, z * 0.011) * 0.71 +
    noise(x * 0.035, z * 0.034) * 0.26 +
    noise(x * 0.084, z * 0.084) * 0.12 +
    noise(x * 0.182, z * 0.182) * 0.04
  return Math.min(r * 0.37, d * 0.47, 56) * (0.13 + ridge * 0.97) - 1.02
}
export function terrain(scene, m, night) {
  const g = new T.PlaneGeometry(610, 530, 304, 264)
  g.rotateX(-Math.PI / 2)
  g.translate(0, 0, -70)
  const pos = g.attributes.position,
    uv = g.attributes.uv,
    col = new Float32Array(pos.count * 3)
  const rock = new T.Color(0xbba688),
    grass = new T.Color(0x516036),
    brush = new T.Color(0x273e2a),
    tint = new T.Color()
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      z = pos.getZ(i),
      y = height(x, z)
    const slope = Math.abs(height(x + 1, z) - y) + Math.abs(height(x, z + 1) - y)
    pos.setY(i, y)
    uv.setXY(i, (x + 0.54 * y) / 9, (z + y * 0.61) / 9)
    tint
      .copy(grass)
      .lerp(brush, noise(x * 0.07, z * 0.07))
      .lerp(rock, Math.max(1 - smooth(1, 5, y), smooth(0.53, 1.65, slope)))
    tint.multiplyScalar(0.97 + 1.7 * noise(x * 0.33, z * 0.33)).toArray(col, i * 3)
  }
  g.computeVertexNormals()
  g.setAttribute('color', new T.BufferAttribute(col, 3))
  const mountain = m.rock.clone()
  mountain.color.setScalar(2.1)
  mountain.vertexColors = true
  const ridge = new T.Mesh(g, mountain)
  ridge.receiveShadow = true
  scene.add(ridge)
  // Distant cypresses break up the otherwise smooth skyline.
  const far = forest(11000)
  const dummy = new T.Object3D()
  const olive = new T.Color(0x868d48)
  let planted = 0
  for (let i = 1; i < 24000 && planted < far.instanceMatrix.count; i++) {
    const x = 435 * hash(i, 8) - 217.5,
      z = 273 * hash(i, 2) - 170,
      y = height(x, z)
    if (y < 0.1 || Math.abs(height(x, z + 1) - y) > 1.12 || noise(x * 0.071, z * 0.07) < 0.25) continue
    const h = 2.6 + hash(i, 3) * 4.6,
      w = 1.65 + hash(i, 7) * 2
    dummy.position.set(x, y + h * 0.5 - 0.39, z)
    dummy.scale.set(w, h * 0.58, w)
    dummy.rotation.y = hash(i, 6) * Math.PI
    dummy.rotation.z = (hash(i, 1) - 0.5) * 0.14
    dummy.updateMatrix()
    far.setMatrixAt(planted, dummy.matrix)
    far.setColorAt(planted, tint.set(0x395941).lerp(olive, hash(i, 9)))
    planted++
  }
  far.count = planted
  scene.add(far)
  // Rounded breakwater stones at the waterline and a low reef on each side.
  const blocks = new T.InstancedMesh(new T.DodecahedronGeometry(1, 1), m.rock, 780)
  for (let i = 0; i < blocks.count; i++) {
    const x = (63 + hash(i, 2) * 119) * (i % 2 ? 1 : -1)
    const z = coast(x) + hash(i, 3) * 10 - 6
    const r = 1 + hash(i, 22) * 2.5
    dummy.position.set(x, Math.max(-1.48, height(x, z) - 0.18), z)
    dummy.scale.set(r, 0.53 * r, r * 0.8)
    dummy.rotation.set(hash(i, 9) * 0.8, hash(i, 4) * Math.PI, hash(i, 25) * 0.47)
    dummy.updateMatrix()
    blocks.setMatrixAt(i, dummy.matrix)
    blocks.setColorAt(i, tint.set(0x746d62).lerp(rock, hash(i, 17)))
  }
  blocks.receiveShadow = true
  scene.add(blocks)

  // Bake a shared ground-space occlusion and light cookie atlas once per town.
  const size = 1024
  const pixels = new Uint8Array(size * size * 2)
  for (let i = 0; i < pixels.length; i += 2) pixels[i] = 255
  function stamp(x, z, w, d, spread, strength, emission = false) {
    const r = Math.ceil(8 * (w + spread)),
      s = Math.ceil(8 * (d + spread)),
      cx = Math.floor((x + 64) * 8),
      cz = Math.floor((z + 64) * 8)
    for (let j = Math.max(0, cz - s); j <= Math.min(size - 1, cz + s); j++)
      for (let i = Math.max(0, cx - r); i <= Math.min(size - 1, cx + r); i++) {
        const dx = Math.max(0, Math.abs((i + 0.5) / 8 - 64 - x) - w),
          dz = Math.max(0, Math.abs((j + 0.5) / 8 - 64 - z) - d)
        const amount = (1 - smooth(0, spread, Math.sqrt(dx * dx + dz * dz))) ** 2 * strength
        const k = (j * size + i) * 2
        if (emission) pixels[k + 1] = Math.min(255, pixels[k + 1] + 255 * amount)
        else pixels[k] *= 1 - amount
      }
  }
  for (const [i, [x, z, w, d]] of walls.entries()) {
    const big = i < buildings.length
    stamp(x, z, big ? w - 0.3 : w, big ? d - 0.3 : d, big ? 3.6 : 1.2, big ? 0.52 : 0.43)
    if (big) {
      stamp(x, z, w - 0.26, d - 0.26, 0.78, 0.69)
      stamp(x, z, w, d, 3.8, 0.45, true)
    }
  }
  for (const [x, z] of lights) stamp(x, z, 0, 0, 6.6, 1, true)
  stamp(0, -4, 1.7, 1.7, 5, 0.86, true)
  const map = new T.DataTexture(pixels, size, size, T.RGFormat)
  map.minFilter = map.magFilter = T.LinearFilter
  map.needsUpdate = true
  function surface(material, x, z, w, d, scale, y = 0, brightness = 1) {
    const geo = new T.PlaneGeometry(w, d)
    geo.rotateX(-Math.PI / 2)
    geo.translate(x, y, z)
    for (let i = 0; i < 4; i++) {
      const p = geo.attributes.position
      geo.attributes.uv.setXY(i, p.getX(i) / scale, -p.getZ(i) / scale)
    }
    const mat = material.clone()
    mat.color.multiplyScalar(brightness)
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.atlas = { value: map }
      shader.uniforms.night = night
      shader.vertexShader =
        'varying vec2 loc;\n' +
        shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nloc=position.xz;')
      shader.fragmentShader =
        'varying vec2 loc;uniform sampler2D atlas;uniform float night;\n' +
        shader.fragmentShader
          .replace(
            '#include <map_fragment>',
            `
        #include <map_fragment>
        vec2 shade=texture2D(atlas,loc/128.+.5).rg;
        float mottling=texture2D(map,loc*.036).g;
        diffuseColor.rgb*=shade.x*(.73+clamp(mottling,0.,.55)*1.65);
        totalEmissiveRadiance+=night*vec3(2.35,1.03,.25)*diffuseColor.rgb*shade.y;
      `
          )
          .replace(
            '#include <roughnessmap_fragment>',
            `
        #include <roughnessmap_fragment>
        roughnessFactor*=mix(.3,1.,smoothstep(.065,.16,mottling));
      `
          )
    }
    const mesh = new T.Mesh(geo, mat)
    mesh.receiveShadow = true
    scene.add(mesh)
  }
  surface(m.paving, 0, -12.5, 122, 93, 3.55, -0.016)
  surface(m.quay, 0, 27.6, 122, 12.8, 3.1, -0.006)
  surface(m.quay, 0, 5.3, 13.5, 31.8, 2.58, -0.005)
  surface(m.grass, -39.8, -1, 15, 24, 4, -0.003, 1.28)
  surface(m.grass, 36.6, -17, 14, 12, 4, -0.003, 1.34)
  const quay = new T.BoxGeometry(122, 3, 93)
  const coords = quay.attributes.position
  for (let i = 0; i < coords.count; i++) {
    const axis = Math.abs(quay.attributes.normal.getX(i)) > 0.5
    quay.attributes.uv.setXY(i, (axis ? coords.getZ(i) : coords.getX(i)) / 3.2, coords.getY(i) / 3.2)
  }
  const wall = new T.Mesh(quay, m.stone)
  wall.position.set(0, -1.52, harbor.shore - 46.5)
  wall.receiveShadow = true
  scene.add(wall)
}
