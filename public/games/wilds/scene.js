import { islandEffects } from './squall.js'
import * as T from '/three.module.min.js'
import { avatars, orchards } from './avatars.js'
import { relief, palette } from './tiles.js'
import { wildlife } from './wildlife.js'
import { B, R, H, CHUNK, SEA, clamp, foliage, hash, skyLight } from './world.js'
import { coastline, meshChunk, greenery, highlands } from './mesh.js'
import * as shaders from './light.js'
const V = (x, y, z) => new T.Vector3(x, y, z)
const uniform = (value) => ({ value })

// Tileable noise at three scales. Sky, terrain, mountain mist and water
// sample the same small texture, including when the camera is reflected.
function weatherTexture() {
  const size = 256
  const data = new Uint8Array(size * size * 4)
  // A seamless distance field in the spare alpha channel. Two drifting
  // samples form the intersecting caustic lines, with no extra render pass.
  function caustic(x, y) {
    let nearest = 4,
      second = 4
    for (let j = Math.floor(y) - 1; j <= Math.floor(y) + 1; j++) {
      for (let i = Math.floor(x) - 1; i <= Math.floor(x) + 1; i++) {
        const dx = i + 0.14 + 0.72 * hash(i & 15, j & 15, 107) - x
        const dy = j + 0.14 + 0.72 * hash(i & 15, j & 15, 92) - y
        const d = dx * dx + dy * dy
        if (d < nearest) {
          second = nearest
          nearest = d
        } else if (d < second) second = d
      }
    }
    return Math.max(0, 1 - 4 * (Math.sqrt(second) - Math.sqrt(nearest))) ** 2
  }
  function octave(x, y, span) {
    const i = Math.floor(x / span),
      j = Math.floor(y / span),
      mask = size / span - 1
    const u = x / span - i,
      v = y / span - j
    const s = u * u * (3 - 2 * u),
      t = v * v * (3 - 2 * v)
    return (
      (1 - t) * ((1 - s) * hash(i, j, span) + s * hash((i + 1) & mask, j, span)) +
      t * ((1 - s) * hash(i, (j + 1) & mask, span) + s * hash((i + 1) & mask, (j + 1) & mask, span))
    )
  }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const k = 4 * (y * size + x)
      const fine = 0.54 * octave(x, y, 4) + 0.32 * octave(x, y, 2) + 0.14 * octave(x, y, 1)
      const medium = 0.51 * octave(x, y, 16) + 0.32 * octave(x, y, 8) + 0.17 * fine
      data[k] = 255 * (octave(x, y, 32) * 0.49 + medium * 0.51)
      data[k + 1] = 255 * medium
      data[k + 2] = 255 * fine
      data[k + 3] = 255 * caustic(x / 16 + 0.85 * medium, y / 16 + 0.9 * octave(x + 5, y + 9, 8))
    }
  const tex = new T.DataTexture(data, size, size)
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.magFilter = T.LinearFilter
  tex.generateMipmaps = true
  tex.needsUpdate = true
  return tex
}

function debris(scene) {
  const dust = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshLambertMaterial(), 60)
  const items = [],
    obj = new T.Object3D()
  dust.frustumCulled = false
  dust.count = 0
  scene.add(dust)
  return {
    burst(x, y, z, paint) {
      for (let i = 0; i < 10; i++)
        items.push({
          x: x + Math.random(),
          y: y + 0.5,
          z: z + Math.random(),
          dx: Math.random() * 3 - 1.5,
          dy: Math.random() * 4,
          dz: Math.random() * 3 - 1.5,
          age: 0,
          paint,
        })
      if (items.length > 60) items.splice(0, items.length - 60)
    },
    tick(dt) {
      dust.count = 0
      for (let i = items.length - 1; i >= 0; i--) {
        const p = items[i]
        if ((p.age += dt) > 0.48) {
          items.splice(i, 1)
          continue
        }
        obj.rotation.set(p.age * 8, i, p.age * 4)
        obj.position.set((p.x += dt * p.dx), (p.y += dt * (p.dy -= dt * 12)), (p.z += dt * p.dz))
        obj.scale.setScalar(0.13 * (1 - p.age / 0.48))
        obj.updateMatrix()
        dust.setMatrixAt(dust.count, obj.matrix)
        dust.setColorAt(dust.count++, p.paint)
      }
      if (dust.count) dust.instanceMatrix.needsUpdate = dust.instanceColor.needsUpdate = true
    },
  }
}

// Both passes run after the reflected scene. Only highlights get mipmaps.
function optics(renderer, u) {
  const frame = new T.WebGLRenderTarget(1, 1, { samples: 4, resolveDepthBuffer: false })
  const bloom = new T.WebGLRenderTarget(1, 1, {
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
  })
  const pixel = uniform(new T.Vector2())
  const shafts = new T.WebGLRenderTarget(1, 1, { depthBuffer: false })
  u.pixelSize = pixel
  u.shafts = uniform(shafts.texture)
  u.shaftsOn = uniform(false)
  const screenToWorld = uniform(new T.Matrix4())
  const shaftLight = V(),
    shaftOrigin = V(),
    shaftRotation = new T.Quaternion(),
    shaftProjection = new T.Matrix4()
  let shaftsValid = false
  const integral = new T.ShaderMaterial({
    vertexShader: shaders.shaftsVertex,
    fragmentShader: shaders.shaftsFragment,
    uniforms: { viewer: u.viewer, shadow: u.shadow, depths: u.depths, sun: u.sun, screenToWorld },
    depthTest: false,
    depthWrite: false,
  })
  const source = uniform(frame.texture)
  const material = (fragmentShader, uniforms) =>
    new T.ShaderMaterial({
      vertexShader: shaders.screenVertex,
      fragmentShader,
      uniforms,
      depthWrite: false,
      depthTest: false,
    })
  const highlights = material(shaders.highlightsFragment, { source, pixel })
  const finish = material(shaders.finishFragment, {
    source,
    bloom: uniform(bloom.texture),
    day: u.day,
    evening: u.evening,
  })
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2), highlights)
  const camera = new T.Camera()
  quad.frustumCulled = false
  return (scene, view, quality, shadowChanged) => {
    const fine = quality === 'fine'
    u.inlineGrade.value = !fine
    u.shaftsOn.value = quality !== 'fast' && !u.underwater.value && u.day.value > 0.025
    if (u.shaftsOn.value) {
      // Corner rays bound the whole viewing frustum, even for an off-axis
      // follow camera. No ray can scatter forward if all face away.
      const m = view.projectionMatrix.elements
      const light = shaftLight.copy(u.sun.value).transformDirection(view.matrixWorldInverse)
      const facing =
        (Math.abs(light.x) + m[8] * light.x) / m[0] +
        (Math.abs(light.y) + m[9] * light.y) / m[5] -
        light.z
      u.shaftsOn.value = facing > 0.025
    }
    if (!u.shaftsOn.value || shadowChanged) shaftsValid = false
    const { width, height } = renderer.domElement
    pixel.value.set(1 / width, 1 / height)
    // This integral only depends on rays and the cached terrain depth.
    // Leaf/actor motion and water are composited independently each frame.
    const sw = Math.ceil(width / 4),
      sh = Math.ceil(height / 4)
    const viewChanged =
      !shaftsValid ||
      shafts.width !== sw ||
      shafts.height !== sh ||
      // Ignore the subpixel tail of the spectator camera's easing. Compare
      // against the last rendered pose so slow pans still accumulate.
      shaftOrigin.distanceToSquared(view.position) > 0.000001 ||
      Math.abs(shaftRotation.dot(view.quaternion)) < 1 - 2e-8 ||
      !shaftProjection.equals(view.projectionMatrix)
    if (u.shaftsOn.value && viewChanged) {
      shaftOrigin.copy(view.position)
      shaftRotation.copy(view.quaternion)
      shaftProjection.copy(view.projectionMatrix)
      shaftsValid = true
      screenToWorld.value.copy(view.matrixWorld).setPosition(0, 0, 0).multiply(view.projectionMatrixInverse)
      shafts.setSize(sw, sh)
      quad.material = integral
      renderer.setRenderTarget(shafts)
      renderer.render(quad, camera)
    }
    if (!fine) {
      frame.setSize(1, 1)
      bloom.setSize(1, 1)
      renderer.setRenderTarget(null)
      renderer.render(scene, view)
      return
    }
    frame.setSize(width, height)
    bloom.setSize(Math.max(1, width >> 2), Math.max(1, height >> 2))
    renderer.setRenderTarget(frame)
    renderer.render(scene, view)
    renderer.setRenderTarget(bloom)
    quad.material = highlights
    renderer.render(quad, camera)
    renderer.setRenderTarget(null)
    quad.material = finish
    renderer.render(quad, camera)
  }
}

// A slice atlas keeps all light propagation on the GPU. One texel per world
// cell, XZ in a 64x64 square and successive Y levels laid out horizontally.
// Only the material / vertical sky mask is uploaded when the volume moves or
// the world changes. Changes to the sun reuse that mask and the shadow map.
function lightVolume(renderer, u) {
  const width = 64,
    height = 32
  const pixels = new Uint8Array(width * width * height * 4)
  const blocks = new T.DataTexture(pixels, width * height, width)
  const colour = palette.map((hex) => parseInt(hex, 16))
  const target = () => new T.WebGLRenderTarget(width * height, width, { depthBuffer: false })
  const injection = target(),
    ping = target()
  let pong = target(),
    complete = target(),
    last = injection,
    remaining = 0
  const origin = V()
  u.volumeMin = uniform(V())
  u.irradiance = uniform(injection.texture)
  const shared = {
    volumeMin: uniform(origin),
    sun: u.sun,
    shadow: u.shadow,
    depths: u.depths,
    day: u.day,
    evening: u.evening,
    overcast: u.overcast,
    blocks: uniform(blocks),
    source: uniform(injection.texture),
    previous: uniform(null),
  }
  const pass = (fragmentShader) =>
    new T.ShaderMaterial({
      vertexShader: shaders.screenVertex,
      fragmentShader,
      uniforms: shared,
      depthWrite: false,
      depthTest: false,
    })
  const seed = pass(shaders.injectLight),
    spread = pass(shaders.spreadLight)
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2), seed)
  quad.frustumCulled = false
  const camera = new T.Camera()
  function upload(world, p, dirty) {
    const ox = origin.x,
      oy = origin.y,
      oz = origin.z
    origin.set(
      Math.round(p.x / 8) * 8 - width / 2,
      clamp(Math.round(p.y / 6) * 6 - height / 2, 0, H - height),
      Math.round(p.z / 8) * 8 - width / 2,
    )
    // A horizontal move translates the entire atlas by a constant byte
    // offset. Overwrite the wrapped edges with newly exposed columns.
    const dx = origin.x - ox,
      dz = origin.z - oz
    const reuse = !dirty && origin.y === oy && Math.abs(dx) < width && Math.abs(dz) < width
    if (reuse) {
      const shift = 4 * (dz * width * height + dx)
      pixels.copyWithin(Math.max(0, -shift), Math.max(0, shift))
    }
    for (let k = 0; k < width; k++)
      for (let i = 0; i < width; i++) {
        if (reuse && i + dx >= 0 && i + dx < width && k + dz >= 0 && k + dz < width) continue
        const x = origin.x + i,
          z = origin.z + k
        let sky = 253
        for (let y = world.top(x, z) - 1; y >= origin.y + height && sky; y--) {
          sky = foliage(world.get(x, y, z)) ? sky * 0.56 : 0
        }
        let j = 4 * ((k * height + height - 1) * width + i)
        for (let h = height - 1; h >= 0; h--, j -= 4 * width) {
          const id = world.get(x, origin.y + h, z),
            rgb = colour[id]
          // 0 is opaque, 255 is emissive. Air and translucent cells reserve
          // 1..254 for the amount of sky visible through the column above.
          if (id) sky = foliage(id) ? sky * 0.56 : 0
          pixels[j] = rgb >> 16
          pixels[j + 1] = rgb >> 8
          pixels[j + 2] = rgb
          pixels[j + 3] = id === B.lamp ? 255 : id && !foliage(id) ? 0 : 1 + sky
        }
      }
    blocks.needsUpdate = true
  }
  function begin(world, p, dirty, quality) {
    const horizontal = Math.max(
      Math.abs(p.x - origin.x - width / 2),
      Math.abs(p.z - origin.z - width / 2),
    )
    const vertical = Math.abs(clamp(p.y, height / 2, H - height / 2) - origin.y - height / 2)
    const defer = quality === 'auto' && !dirty && !remaining && horizontal < 14 && vertical < 12
    if (dirty || horizontal > 7 || vertical > 5) upload(world, p, dirty)
    quad.material = seed
    renderer.setRenderTarget(injection)
    renderer.render(quad, camera)
    last = injection
    remaining = quality === 'fast' ? 2 : 6
    propagate(defer ? 2 : remaining)
  }
  // Keep the published texture paired with its own world origin. During
  // motion, finish the six passes on the next frame after shadow rendering.
  function propagate(budget = remaining) {
    if (!remaining) return
    quad.material = spread
    for (let i = 0; i < budget; i++) {
      shared.previous.value = last.texture
      last = last === ping ? pong : ping
      renderer.setRenderTarget(last)
      renderer.render(quad, camera)
    }
    renderer.setRenderTarget(null)
    remaining -= budget
    if (!remaining) {
      u.volumeMin.value.copy(origin)
      u.irradiance.value = last.texture
      pong = complete
      complete = last
    }
  }
  return { begin, propagate }
}

// Measure the actual water draw against opaque depth, without another pass
// or a synchronous readback. A hidden result is useful only near its pose.
function waterVisibility(renderer, sea, camera) {
  const gl = renderer.getContext()
  const position = V(),
    rotation = new T.Quaternion()
  let query,
    pending = false,
    sampling = false,
    hidden = false,
    next = 0
  sea.onBeforeRender = () => {
    if (sampling) gl.beginQuery(gl.ANY_SAMPLES_PASSED, query)
  }
  sea.onAfterRender = () => {
    if (!sampling) return
    gl.endQuery(gl.ANY_SAMPLES_PASSED)
    pending = true
    sampling = false
  }
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    query = null
    pending = sampling = hidden = false
    next = 0
  })
  return (enabled, invalidate, time) => {
    sampling = false
    if (!enabled || invalidate) {
      if (pending) {
        gl.deleteQuery(query)
        query = null
      }
      pending = hidden = false
      next = 0
    }
    if (!enabled) return false
    if (pending && gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
      hidden = !gl.getQueryParameter(query, gl.QUERY_RESULT)
      pending = false
    }
    const moved =
      position.distanceToSquared(camera.position) > 0.16 || Math.abs(rotation.dot(camera.quaternion)) < 0.9998
    if (moved) hidden = false
    if (!pending && (moved || time >= next)) {
      query ??= gl.createQuery()
      if (!query) return true
      sampling = true
      next = time + (hidden ? 0.05 : 0.15)
      position.copy(camera.position)
      rotation.copy(camera.quaternion)
    }
    return !hidden
  }
}

export function createScene(canvas, world, tiles) {
  const renderer = new T.WebGLRenderer({
    canvas,
    // Native coverage for the direct path. Only fine mode uses an offscreen colour target.
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  })
  const nativeAA = renderer.getContext().getContextAttributes()?.antialias
  const scene = new T.Scene(),
    land = new T.Scene()
  const garden = new T.Scene(),
    residents = new T.Scene()
  scene.add(land, garden, residents)
  const camera = new T.PerspectiveCamera(66, 1, 0.055, 590),
    mirror = new T.PerspectiveCamera()
  camera.rotation.order = 'YXZ'
  const sunlight = new T.DirectionalLight(0xffecd2, 2.1),
    fill = new T.HemisphereLight(0xfffaff, 0x8788a0, 1.8)
  sunlight.position.set(-35, 65, 30)
  scene.add(sunlight, fill)
  const shadowCam = new T.OrthographicCamera(-37, 37, 37, -37, 1, 170)
  const depth = new T.WebGLRenderTarget(1536, 1536, { depthTexture: new T.DepthTexture(1536, 1536) })
  depth.depthTexture.compareFunction = T.LessEqualCompare
  depth.depthTexture.magFilter = depth.depthTexture.minFilter = T.LinearFilter
  const panoramaCam = new T.OrthographicCamera(-162, 162, 162, -162, 1, 367)
  const distantDepth = new T.WebGLRenderTarget(1536, 1536, { depthTexture: new T.DepthTexture(1536, 1536) })
  distantDepth.depthTexture.compareFunction = T.LessEqualCompare
  distantDepth.depthTexture.magFilter = distantDepth.depthTexture.minFilter = T.LinearFilter
  const figuresCam = new T.OrthographicCamera(-15, 15, 15, -15, 1, 80)
  const figuresMap = new T.WebGLRenderTarget(1024, 1024, { depthTexture: new T.DepthTexture(1024, 1024) })
  figuresMap.depthTexture.compareFunction = T.LessEqualCompare
  figuresMap.depthTexture.magFilter = figuresMap.depthTexture.minFilter = T.LinearFilter
  const solid = new T.MeshBasicMaterial({
    colorWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: 1.5,
    polygonOffsetUnits: 2,
  })
  const reflected = new T.WebGLRenderTarget(512, 288)
  const texture = new T.CanvasTexture(tiles)
  texture.flipY = false
  texture.premultiplyAlpha = true
  const normals = new T.CanvasTexture(relief(tiles))
  normals.flipY = false
  texture.anisotropy = normals.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy())
  // The water follows the original basin, just like coastline(world).
  const soundings = new T.DataTexture(world.ground, 2 * R, 2 * R, T.RedFormat)
  soundings.magFilter = soundings.minFilter = T.LinearFilter
  soundings.needsUpdate = true
  const u = {
    soundings: uniform(soundings),
    islandWidth: uniform(2 * R),
    atlas: uniform(texture),
    weather: uniform(weatherTexture()),
    breeze: uniform(1),
    overcast: uniform(0),
    drizzle: uniform(0),
    seaMist: uniform(0),
    normals: uniform(normals),
    peopleDepth: uniform(figuresMap.depthTexture),
    peopleShadow: uniform(new T.Matrix4()),
    hasPlayers: uniform(false),
    detail: uniform(true),
    shadowStep: uniform(1 / 1536),
    time: uniform(0),
    zenith: uniform(V()),
    horizon: uniform(V()),
    footRange: uniform(new T.Vector2()),
    feet: uniform(Array.from({ length: 6 }, () => V())),
    waterline: uniform(SEA - 0.23),
    snowpack: uniform(0),
    sun: uniform(V(-0.46, 0.32, -0.86).normalize()),
    day: uniform(1),
    evening: uniform(0),
    lampCenter: uniform(V()),
    lampExtent: uniform(V()),
    glow: uniform(Array.from({ length: 8 }, () => V(0, -90, 0))),
    shadow: uniform(new T.Matrix4()),
    depths: uniform(depth.depthTexture),
    distantDepth: uniform(distantDepth.depthTexture),
    distantShadow: uniform(new T.Matrix4()),
    reflection: uniform(reflected.texture),
    reflectedView: uniform(new T.Matrix4()),
    fogEnd: uniform(149),
    grassRange: uniform(31),
    bladeRange: uniform(11),
    crownFade: uniform(43),
    viewer: uniform(camera.position),
    followed: uniform(V(0, -100, 0)),
    mirror: uniform(false),
    inlineGrade: uniform(true),
    coverage: uniform(false),
    reflectOn: uniform(true),
    underwater: uniform(false),
  }
  const compose = optics(renderer, u)
  const bounce = lightVolume(renderer, u)
  const shader = (name, opts = {}) =>
    new T.ShaderMaterial({
      uniforms: u,
      vertexShader: shaders[name + 'Vertex'],
      fragmentShader: shaders[name + 'Fragment'],
      ...opts,
    })
  const sky = new T.Mesh(new T.BoxGeometry(2, 2, 2), shader('sky', { side: T.BackSide, depthWrite: false }))
  sky.frustumCulled = false
  sky.renderOrder = 2
  const sea = new T.Mesh(
    coastline(world),
    shader('sea', { transparent: true, side: T.DoubleSide, depthWrite: false }),
  )
  const waterVisible = waterVisibility(renderer, sea, camera)
  sea.material.forceSinglePass = true
  sea.position.y = SEA - 0.23
  const ridge = shader('mountain')
  for (const section of highlands(world.seed)) {
    const mountain = new T.Mesh(section, ridge)
    mountain.renderOrder = 1
    scene.add(mountain)
  }
  scene.add(sky, sea)
  const fog = new T.Fog(0xd8f2ff, 112, 225)
  scene.fog = fog
  // Opaque materials sort by id. Fill depth before the cutout foliage.
  const terrain = [
    shader('land'),
    shader('land', { defines: { CANOPY: 1 }, side: T.DoubleSide, alphaToCoverage: true }),
  ]
  // With the sprays out of range the remaining canopy is a closed shell.
  // Distant cutouts need only the outward faces in the colour pass.
  const distantTerrain = [terrain[0], shader('land', { defines: { CANOPY: 1 }, alphaToCoverage: true })]
  const grass = shader('grass', { side: T.DoubleSide }),
    chunks = new Map()
  // The reflected image is sampled through water at low resolution.
  // Keep silhouettes and shadows, omit blades and subpixel branch tips.
  const reflectedLand = shader('land', { fragmentShader: shaders.reflectionFragment })
  const shadowMaterial = new T.ShaderMaterial({
    side: T.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1.48,
    polygonOffsetUnits: 1,
    uniforms: u,
    vertexShader: shaders.landVertex,
    fragmentShader: shaders.shadowFragment,
  })
  // The depth pass follows the grass wind and LOD when the shadow map refreshes.
  const plantDepth = new T.ShaderMaterial({
    uniforms: u,
    vertexShader: shaders.grassVertex,
    defines: { DEPTH_PASS: 1 },
    fragmentShader: 'void main(){gl_FragColor=vec4(1.);}',
    colorWrite: false,
    side: T.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1.3,
    polygonOffsetUnits: 1,
  })
  const selection = new T.LineSegments(
    new T.EdgesGeometry(new T.BoxGeometry(1.006, 1.006, 1.006)),
    new T.LineBasicMaterial({ color: 0xfff7c6, transparent: true, opacity: 0.93 }),
  )
  scene.add(selection)
  const figure = shader('figure')
  const animatePlayers = avatars(residents, figure)
  const updateFruit = orchards(residents, figure)
  const effects = islandEffects(scene)
  const cloudTop = V(.39,.49,.59), cloudBase = V(.72,.78,.83)
  const particles = debris(scene)
  const animateWildlife = wildlife(scene, world)
  const panoramaSun = V()
  const origin = V(0, 30, 0)
  // The distant cascade only draws the solid cores. It is independent of
  // camera position, so flying through the forest never forces a refresh.
  function wideShadow() {
    panoramaSun.copy(u.sun.value)
    panoramaCam.position.copy(origin).addScaledVector(panoramaSun, 182)
    panoramaCam.lookAt(origin)
    panoramaCam.updateMatrixWorld()
    u.distantShadow.value.multiplyMatrices(panoramaCam.projectionMatrix, panoramaCam.matrixWorldInverse)
    for (const { mesh } of chunks.values()) {
      const geo = mesh.geometry
      mesh.userData.restoreCount = geo.drawRange.count
      mesh.userData.restoreVisible = mesh.visible
      mesh.visible = true
      geo.setDrawRange(0, geo.userData.core)
    }
    renderer.setRenderTarget(distantDepth)
    renderer.render(land, panoramaCam)
    for (const { mesh } of chunks.values()) {
      mesh.visible = mesh.userData.restoreVisible
      mesh.geometry.setDrawRange(0, mesh.userData.restoreCount)
    }
  }
  const lampBounds = new T.Box3()
  const lastShadow = V(-500, 0, 0)
  const labelPos = V(),
    lastSun = V()
  const reflectedAt = V()
  let quality = 'auto',
    scale = 1,
    reflectedTime = -1,
    lastFigures = -1,
    lastCover = -1,
    changed = true,
    lamps = []
  function dropPlants(chunk) {
    if (!chunk.plants) return
    garden.remove(chunk.plants)
    for (const mesh of chunk.plants.children) mesh.geometry.dispose()
    chunk.plants = null
  }
  function build(x, z) {
    const key = x + ',' + z,
      old = chunks.get(key)
    const { terrain: geometry, cells } = meshChunk(world, x, z)
    geometry.computeBoundingBox()
    if (old) {
      old.mesh.geometry.dispose()
      old.mesh.geometry = geometry
      old.cells = cells
      dropPlants(old)
    } else {
      const mesh = new T.Mesh(geometry, terrain)
      chunks.set(key, { mesh, cells, plants: null })
      land.add(mesh)
    }
    changed = true
  }
  // Apply the tighter main-camera bounds only after the shadow and
  // reflection passes. Each draw rebuilds range visibility before those
  // passes, so trees behind the viewer still shade and reflect correctly.
  const frustum = new T.Frustum(), clip = new T.Matrix4()
  const bounds = new T.Box3(), margin = V()
  function cullMainView() {
    frustum.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    const wind = u.breeze.value
    const sway = Math.max(0.18, 0.15 * wind)
    for (const { mesh, plants } of chunks.values()) {
      if (mesh.visible) {
        bounds.copy(mesh.geometry.boundingBox).expandByScalar(sway)
        mesh.visible = frustum.intersectsBox(bounds)
      }
      if (!plants?.visible) continue
      for (const plant of plants.children) {
        if (!plant.visible) continue
        const g = plant.geometry
        // Root bounds expanded by the maximum bent blade/fern/reed,
        // including growth factors. Wind bends the tip but not the base.
        const span = g.userData.tipCount ? 0.47 + 0.12 * wind : 1.08 + 0.4 * wind
        margin.set(span, g.userData.tipCount ? 0.83 : 1.5, span)
        bounds.copy(g.boundingBox).expandByVector(margin)
        plant.visible = frustum.intersectsBox(bounds)
      }
    }
  }
  function resizeBuffer() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    const max = quality === 'fast' ? 0.8 : quality === 'fine' ? 2 : 1.4
    const cap = quality === 'fine' ? 4200000 : 3100000
    const ratio = Math.min(devicePixelRatio, max, Math.sqrt(cap / (w * h))) * scale
    renderer.setDrawingBufferSize(w, h, ratio)
  }
  function resize() {
    resizeBuffer()
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    camera.aspect = w / h
    camera.fov = w / h < 0.85 ? 77 : 66
    camera.updateProjectionMatrix()
    const height = quality === 'fine' ? 720 : 448
    reflected.setSize(Math.round(height * clamp(w / h, 0.36, 2.5)), height)
    reflectedTime = -1
    changed = true
  }
  resize()
  window.addEventListener('resize', resize)
  // Build nearby chunks first and yield between batches during loading.
  async function load(progress) {
    const queue = []
    for (let x = -R / CHUNK; x < R / CHUNK; x++)
      for (let z = -R / CHUNK; z < R / CHUNK; z++) queue.push([x, z])
    queue.sort(([x, z], [a, b]) => x * x + z * z - a * a - b * b)
    let start = performance.now()
    for (const [i, [x, z]] of queue.entries()) {
      build(x, z)
      if (performance.now() - start > 34) {
        progress(i / queue.length)
        await new Promise((resolve) => requestAnimationFrame(resolve))
        start = performance.now()
      }
    }
  }
  function updateTerrain() {
    if (changed) {
      lamps = []
      for (const i of world.lamps) {
        lamps.push(
          V(Math.floor(i / H / (R * 2)) - R + 0.5, (i % H) + 0.5, (Math.floor(i / H) % (R * 2)) - R + 0.5),
        )
      }
    }
    if (
      changed ||
      camera.position.distanceToSquared(lastShadow) > 36 ||
      Math.abs(lastCover - u.overcast.value) > 0.04 ||
      lastSun.distanceToSquared(u.sun.value) > 0.0001
    ) {
      lamps.sort((a, b) => a.distanceToSquared(camera.position) - b.distanceToSquared(camera.position))
      lampBounds.makeEmpty()
      u.glow.value.forEach((v, i) => {
        if (lamps[i]) lampBounds.expandByPoint(v.copy(lamps[i]))
        else v.set(0, -90, 0)
      })
      lampBounds.getCenter(u.lampCenter.value)
      lampBounds.getSize(u.lampExtent.value).multiplyScalar(0.5).addScalar(lamps.length ? 6.75 : -1)
      lastShadow.copy(camera.position)
      lastSun.copy(u.sun.value)
      lastCover = u.overcast.value
      shadowCam.position.copy(lastShadow).addScaledVector(lastSun, 85)
      shadowCam.lookAt(lastShadow)
      shadowCam.updateMatrixWorld()
      // At a fixed sun angle, scrolling by whole shadow texels preserves
      // the sampling pattern on stationary leaves, trunks and stone.
      const projection = shadowCam.projectionMatrix
      const view = shadowCam.matrixWorldInverse.elements
      const step = 2 / depth.width
      for (const i of [0, 1]) {
        const offset = view[12 + i] * projection.elements[i * 5]
        projection.elements[12 + i] = Math.round(offset / step) * step - offset
      }
      shadowCam.projectionMatrixInverse.copy(projection).invert()
      u.shadow.value.multiplyMatrices(projection, shadowCam.matrixWorldInverse)
      land.overrideMaterial = shadowMaterial
      if (quality !== 'fast' && (changed || panoramaSun.distanceToSquared(u.sun.value) > 0.0009)) wideShadow()
      u.distantDepth.value = quality === 'fast' ? depth.depthTexture : distantDepth.depthTexture
      renderer.setRenderTarget(depth)
      renderer.render(land, shadowCam)
      renderer.setRenderTarget(null)
      land.overrideMaterial = null
      bounce.begin(world, camera.position, changed, quality)
      if (quality !== 'fast') {
        garden.overrideMaterial = plantDepth
        renderer.autoClear = false
        renderer.setRenderTarget(depth)
        renderer.render(garden, shadowCam)
        renderer.setRenderTarget(null)
        renderer.autoClear = true
        garden.overrideMaterial = null
      }
      changed = false
      return true
    }
    bounce.propagate()
    return false
  }
  const night = V(0.027, 0.051, 0.147),
    blue = V(0.11, 0.365, 0.66),
    orange = V(1, 0.625, 0.37),
    dusk = V(0.234, 0.207, 0.38)
  const haze = V(0.735, 0.854, 0.944),
    dark = V(0.13, 0.207, 0.338)
  const colors = [0x90bc48, 0x988675, 0x8b7062, 0xc28153, 0xb08853, 0xa6a19a, 0xc34934, 0xffc358].map(
    (c) => new T.Color(c),
  )
  canvas.addEventListener('webglcontextrestored', () => {
    changed = true
    reflectedTime = -1
  })
  function draw(player, players, hit, labels, time, hour, dt) {
    if (renderer.getContext().isContextLost()) return
    const p = camera.position
    camera.rotation.set(player.pitch, player.yaw, 0)
    p.set(player.x, player.y + 1.62 + player.bob, player.z)
    if (player.subject) {
      const subject = player.subject
      u.followed.value.set(subject.x, subject.y + 1, subject.z)
    } else u.followed.value.set(0, -100, 0)
    const offset = canvas.clientWidth * (player.frameShift || 0)
    const lift = canvas.clientHeight * (player.frameLift || 0)
    if (offset > 0.05 || lift > 0.05) {
      const { clientWidth: w, clientHeight: h } = canvas
      if (
        !camera.view?.enabled ||
        camera.view.fullWidth !== w ||
        camera.view.fullHeight !== h ||
        Math.abs(camera.view.offsetX + offset) > 0.05 ||
        Math.abs(camera.view.offsetY - lift) > 0.05
      ) {
        camera.setViewOffset(w, h, -offset, lift, w, h)
        reflectedTime = -1
      }
    } else if (camera.view?.enabled) {
      camera.clearViewOffset()
      reflectedTime = -1
    }
    camera.updateMatrixWorld()
    const { sunHeight, day, direction } = skyLight(hour)
    const evening = clamp(1 - Math.abs(sunHeight - 0.055) * 1.91, 0, 1)
    const level = world.eco?.water ?? SEA
    if (sea.position.y !== level - 0.23) reflectedTime = -1
    u.waterline.value = sea.position.y = level - 0.23
    u.snowpack.value = world.eco?.snow ?? 0
    const wet = world.eco
      ? p.y < sea.position.y && world.base(Math.floor(p.x), Math.floor(p.z)) < level
      : world.wet(p.x, p.y, p.z)
    u.time.value = time
    u.day.value = day
    u.evening.value = evening
    u.underwater.value = wet
    u.zenith.value
      .copy(night)
      .lerp(blue, day)
      .lerp(dusk, evening * 0.81)
    u.horizon.value
      .copy(dark)
      .lerp(haze, day)
      .lerp(orange, evening * 0.91)
    u.sun.value.set(...direction).normalize()
    if (wet) {
      u.horizon.value.set(0.035, 0.44, 0.54).multiplyScalar(0.4 + 0.6 * day)
      u.zenith.value.copy(u.horizon.value)
    }
    const front = world.island?.display || world.island?.weather
    const clouds = front ? Math.min(1, front.cloud * .66 + front.rain * .75) : 0
    u.breeze.value = front ? .42 + front.wind * .19 : 1
    u.overcast.value = clouds
    u.drizzle.value = front?.rain || 0
    u.seaMist.value = front?.mist ? 1 : 0
    if (front && !wet) {
      u.zenith.value.lerp(cloudTop, clouds * .86).multiplyScalar(.55 + .45 * day)
      u.horizon.value.lerp(cloudBase, clouds * .86).multiplyScalar(.41 + .59 * day)
    }
    const h = u.horizon.value
    fog.color.setRGB(h.x, h.y, h.z, T.SRGBColorSpace)
    sunlight.position.copy(u.sun.value)
    sunlight.color.setRGB(1, 0.84 - 0.27 * evening, 0.67 - 0.36 * evening)
    fill.intensity = 0.64 + day * 1.35
    sunlight.intensity = (0.45 + day * 1.8) * (1 - clouds * .62)
    for (const key of world.dirty) build(...key.split(',').map(Number))
    world.dirty.clear()
    const range = quality === 'fast' ? 24 : quality === 'fine' ? 40 : 35
    const crownRange = quality === 'fast' ? 37 : quality === 'fine' ? 78 : 54
    u.grassRange.value = range - 11
    u.bladeRange.value = quality === 'fine' ? 16 : quality === 'fast' ? 7 : 11
    u.crownFade.value = crownRange - 11
    for (const chunk of chunks.values()) {
      const center = chunk.mesh.geometry.boundingSphere.center
      const dist = (center.x - p.x) ** 2 + (center.z - p.z) ** 2
      const geometry = chunk.mesh.geometry
      const distant = dist > crownRange * crownRange
      chunk.mesh.material = distant ? distantTerrain : terrain
      geometry.setDrawRange(0, distant ? geometry.userData.core : Infinity)
      chunk.mesh.visible = dist < (u.fogEnd.value + 13) ** 2
      // A wider eviction radius keeps movement near a chunk boundary cheap.
      if (dist > (range + 12) ** 2) dropPlants(chunk)
      if (dist >= range * range || !chunk.cells.length) {
        if (chunk.plants) chunk.plants.visible = false
        continue
      }
      if (!chunk.plants) {
        chunk.plants = new T.Group()
        for (const geometry of greenery(chunk.cells, world.seed))
          chunk.plants.add(new T.Mesh(geometry, grass))
        garden.add(chunk.plants)
      }
      chunk.plants.visible = true
      for (const plant of chunk.plants.children) {
        const g = plant.geometry,
          box = g.boundingBox
        // Use the same 3D distance as the grass shader, including flight.
        const distance = box.distanceToPoint(p)
        plant.visible = distance < u.grassRange.value
        // Trim only once the lower two triangles of every blade in the
        // patch are degenerate. The shadow pass shares the same range.
        if (plant.visible && g.userData.tipCount) {
          const far = distance > u.bladeRange.value + 0.01
          g.setDrawRange(0, far ? g.userData.tipCount : Infinity)
        }
      }
    }
    const terrainChanged = changed
    const shadowChanged = updateTerrain()
    animatePlayers(players, time, dt)
    updateFruit(world.life, world.island, p)
    effects(world, p, time, quality === 'fast')
    u.hasPlayers.value = players.length > 0
    // A shadow sampler still needs a complete texture in solo mode.
    u.peopleDepth.value = players.length ? figuresMap.depthTexture : depth.depthTexture
    // Refresh small idle motions less often, but always follow movement,
    // edits and pose changes at the full frame rate.
    if (!players.length) lastFigures = -1
    else if (
      quality === 'fine' ||
      shadowChanged ||
      lastFigures < 0 ||
      time - lastFigures > 0.075 ||
      players.some(
        (actor, i) =>
          actor.moving ||
          actor.swing ||
          actor.thinking ||
          Math.abs(actor.x - u.feet.value[i].x) + Math.abs(actor.z - u.feet.value[i].z) > 0.01,
      )
    ) {
      lastFigures = time
      // The original village fits a single shadow atlas. Roaming actors can
      // cross the island, so follow the camera subject with that atlas.
      const { x, y, z } = player.subject ?? { x: 0, y: 20, z: 16 }
      figuresCam.position.set(x, y, z).addScaledVector(u.sun.value, 40)
      figuresCam.lookAt(x, y, z)
      figuresCam.updateMatrixWorld()
      u.peopleShadow.value.multiplyMatrices(figuresCam.projectionMatrix, figuresCam.matrixWorldInverse)
      residents.overrideMaterial = solid
      renderer.setRenderTarget(figuresMap)
      renderer.render(residents, figuresCam)
      renderer.setRenderTarget(null)
      residents.overrideMaterial = null
    }
    const positions = [],
      width = canvas.clientWidth,
      height = canvas.clientHeight
    const rangeY = u.footRange.value.set(H, -H)
    for (let i = 0; i < u.feet.value.length; i++) {
      const actor = players[i]
      const feet = u.feet.value[i]
      if (!actor) {
        feet.set(0, -100, 0)
        continue
      }
      feet.set(actor.x, actor.y, actor.z)
      rangeY.x = Math.min(rangeY.x, actor.y - 0.5)
      rangeY.y = Math.max(rangeY.y, actor.y + 0.5)
      const label = labels[i]
      labelPos.copy(feet)
      labelPos.y += 2.06
      labelPos.project(camera)
      label.hidden =
        (world.eco && p.distanceToSquared(feet) > 32 * 32 && player.subject !== actor) ||
        labelPos.z > 1 || labelPos.z < 0 || Math.abs(labelPos.x) > 0.94 || Math.abs(labelPos.y) > 0.82
      if (!label.hidden) {
        const x = Math.round((labelPos.x + 1) * width * 0.5)
        let y = Math.round((1 - labelPos.y) * height * 0.5)
        const small = width < 640
        while (
          positions.some(
            ([a, b]) => Math.abs(a - x) < (small ? 49 : 68) && Math.abs(b - y) < (small ? 21 : 27),
          )
        )
          y -= small ? 22 : 28
        positions.push([x, y])
        label.style.transform = 'translate(-50%,-100%) translate(' + x + 'px,' + y + 'px)'
      }
    }
    particles.tick(dt)
    animateWildlife(time, p, day)
    selection.visible = false
    u.reflectOn.value = !wet && p.y > sea.position.y + 0.001 && quality !== 'fast'
    // The previous reflection is reprojected every frame. High above
    // the water, translation creates less parallax than a change of view.
    const turn = Math.max(
      Math.abs(mirror.rotation.y - player.yaw),
      Math.abs(mirror.rotation.x + player.pitch),
    )
    const travel = reflectedAt.distanceToSquared(p)
    const parallax = travel > 0.025 ? clamp((p.y - sea.position.y) * 0.005, 1 / 30, 1 / 10) : 0.25
    // Reproject slow pans within the overscan margin. Near-shore
    // translation still needs a higher cadence than rotation in place.
    const interval = turn > 0.004 ? Math.min(1 / 15, parallax) : parallax
    if (!u.reflectOn.value) reflectedTime = -1
    const visible = waterVisible(u.reflectOn.value, terrainChanged || reflectedTime < 0, time)
    if (
      visible &&
      // A moving shadow cache alone does not change the reflected
      // geometry. Keep the reflection and GI workloads on different frames.
      (terrainChanged ||
        reflectedTime < 0 ||
        quality === 'fine' ||
        turn > 0.031 ||
        travel > 4 ||
        (!shadowChanged && time - reflectedTime >= interval) ||
        time - reflectedTime >= interval + 1 / 60)
    ) {
      reflectedAt.copy(p)
      reflectedTime = time
      mirror.copy(camera)
      mirror.position.y = 2 * sea.position.y - p.y
      mirror.rotation.x = -player.pitch
      mirror.updateMatrixWorld()
      if (quality === 'auto') {
        const m = mirror.projectionMatrix.elements
        m[0] /= 1.055
        m[5] /= 1.055
        m[8] /= 1.055
        m[9] /= 1.055
      }
      u.reflectedView.value.multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse)
      // Use the water plane as the near clip plane. In camera coordinates
      // row Y of matrixWorld gives world height. Set clip.z + clip.w to
      // height above the sea, leaving X, Y and perspective division intact.
      const view = mirror.matrixWorld.elements
      const projection = mirror.projectionMatrix.elements
      for (let i = 0; i < 16; i += 4) projection[i + 2] = view[i + 1] - projection[i + 3]
      projection[14] -= sea.position.y
      sea.visible = garden.visible = false
      u.mirror.value = true
      if (quality === 'auto') {
        land.overrideMaterial = reflectedLand
        for (const { mesh } of chunks.values()) {
          if (mesh.material === terrain) mesh.geometry.setDrawRange(0, mesh.geometry.userData.core)
        }
      }
      renderer.setRenderTarget(reflected)
      renderer.render(scene, mirror)
      renderer.setRenderTarget(null)
      if (quality === 'auto') {
        land.overrideMaterial = null
        for (const { mesh } of chunks.values()) {
          if (mesh.material === terrain) mesh.geometry.setDrawRange(0, Infinity)
        }
      }
      u.mirror.value = false
      sea.visible = garden.visible = true
    }
    if (hit) {
      selection.visible = true
      selection.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5)
    }
    u.coverage.value = nativeAA || quality === 'fine'
    cullMainView()
    compose(scene, camera, quality, shadowChanged)
  }
  return {
    load,
    draw,
    reset(next) {
      for (const key of world.dirty) next.dirty.add(key)
      world = next
      soundings.image.data = world.ground
      soundings.needsUpdate = true
      changed = true
      reflectedTime = -1
    },
    burst(x, y, z, id) {
      particles.burst(x, y, z, colors[id] || colors[0])
    },
    quality(mode) {
      quality = mode
      scale = 1
      u.detail.value = mode !== 'fast'
      const side = mode === 'fine' ? 2048 : mode === 'fast' ? 1024 : 1536
      depth.setSize(side, side)
      u.shadowStep.value = 1 / side
      u.fogEnd.value = mode === 'fast' ? 99 : 149
      resize()
    },
    adapt(ms) {
      if (quality !== 'auto') return
      const next = clamp(scale + (ms > 19.2 ? -0.1 : ms < 17 ? 0.04 : 0), 0.66, 1)
      if (scale !== next) {
        scale = next
        resizeBuffer()
      }
    },
  }
}
