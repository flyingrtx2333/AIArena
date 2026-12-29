import * as T from '/three.module.min.js'
import { avatars, orchards } from './avatars.js'
import { relief, palette } from './tiles.js'
import { wildlife } from './wildlife.js'
import { B, R, H, CHUNK, SEA, clamp, foliage } from './world.js'
import { coastline, meshChunk, greenery } from './mesh.js'
import * as shaders from './light.js'
const V = (x, y, z) => new T.Vector3(x, y, z)
const uniform = (value) => ({ value })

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
  const frame = new T.WebGLRenderTarget(1, 1, { samples: 4 })
  const bloom = new T.WebGLRenderTarget(1, 1, {
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
  })
  const pixel = uniform(new T.Vector2())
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
  return (scene, view, enabled) => {
    if (!enabled) {
      frame.setSize(1, 1)
      bloom.setSize(1, 1)
      renderer.render(scene, view)
      return
    }
    const { width, height } = renderer.domElement
    frame.setSize(width, height)
    bloom.setSize(Math.max(1, width >> 2), Math.max(1, height >> 2))
    pixel.value.set(1 / width, 1 / height)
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
    ping = target(),
    pong = target()
  const origin = V()
  u.volumeMin = uniform(origin)
  u.irradiance = uniform(injection.texture)
  const shared = {
    volumeMin: u.volumeMin,
    sun: u.sun,
    shadow: u.shadow,
    depths: u.depths,
    day: u.day,
    evening: u.evening,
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
  function upload(world, p) {
    origin.set(
      Math.round(p.x / 8) * 8 - width / 2,
      clamp(Math.round(p.y / 6) * 6 - height / 2, 0, H - height),
      Math.round(p.z / 8) * 8 - width / 2,
    )
    for (let k = 0; k < width; k++)
      for (let i = 0; i < width; i++) {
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
  return (world, p, dirty, steps) => {
    if (
      dirty ||
      Math.abs(p.x - origin.x - width / 2) > 7 ||
      Math.abs(p.z - origin.z - width / 2) > 7 ||
      Math.abs(clamp(p.y, height / 2, H - height / 2) - origin.y - height / 2) > 5
    )
      upload(world, p)
    quad.material = seed
    renderer.setRenderTarget(injection)
    renderer.render(quad, camera)
    quad.material = spread
    let last = injection
    for (let i = 0; i < steps; i++) {
      shared.previous.value = last.texture
      last = i % 2 ? pong : ping
      renderer.setRenderTarget(last)
      renderer.render(quad, camera)
    }
    u.irradiance.value = last.texture
    renderer.setRenderTarget(null)
  }
}

export function createScene(canvas, world, tiles) {
  const renderer = new T.WebGLRenderer({
    canvas,
    // MSAA is resolved once in the offscreen scene, never twice on the canvas.
    antialias: false,
    alpha: false,
    powerPreference: 'high-performance',
  })
  const scene = new T.Scene(),
    land = new T.Scene()
  const garden = new T.Scene(),
    residents = new T.Scene()
  scene.add(land, garden, residents)
  const camera = new T.PerspectiveCamera(66, 1, 0.055, 260),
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
  const u = {
    atlas: uniform(texture),
    normals: uniform(normals),
    peopleDepth: uniform(figuresMap.depthTexture),
    peopleShadow: uniform(new T.Matrix4()),
    hasPlayers: uniform(false),
    detail: uniform(true),
    shadowStep: uniform(1 / 1536),
    time: uniform(0),
    zenith: uniform(V()),
    horizon: uniform(V()),
    feet: uniform([V(), V(), V()]),
    sun: uniform(V(-0.46, 0.32, -0.86).normalize()),
    day: uniform(1),
    evening: uniform(0),
    glow: uniform(Array.from({ length: 8 }, () => V(0, -90, 0))),
    shadow: uniform(new T.Matrix4()),
    depths: uniform(depth.depthTexture),
    reflection: uniform(reflected.texture),
    fogEnd: uniform(118),
    grassRange: uniform(31),
    crownFade: uniform(43),
    viewer: uniform(camera.position),
    mirror: uniform(false),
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
  sea.material.forceSinglePass = true
  sea.position.y = SEA - 0.23
  scene.add(sky, sea)
  const fog = new T.Fog(0xd8f2ff, 112, 225)
  scene.fog = fog
  const terrain = shader('land', { side: T.DoubleSide }),
    grass = shader('grass', { side: T.DoubleSide }),
    chunks = new Map()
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
  const particles = debris(scene)
  const animateWildlife = wildlife(scene, world)
  const lastShadow = V(-500, 0, 0)
  const labelPos = V(),
    lastSun = V()
  const reflectedAt = V()
  let quality = 'auto',
    scale = 1,
    reflectedTime = -1,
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
  function resize() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    const max = quality === 'fast' ? 0.8 : quality === 'fine' ? 2 : 1.4
    const cap = quality === 'fine' ? 4200000 : 3100000
    renderer.setPixelRatio(Math.min(devicePixelRatio, max, Math.sqrt(cap / (w * h))) * scale)
    renderer.setSize(w, h, false)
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
      lastSun.distanceToSquared(u.sun.value) > 0.0001
    ) {
      lamps.sort((a, b) => a.distanceToSquared(camera.position) - b.distanceToSquared(camera.position))
      u.glow.value.forEach((v, i) => (lamps[i] ? v.copy(lamps[i]) : v.set(0, -90, 0)))
      lastShadow.copy(camera.position)
      lastSun.copy(u.sun.value)
      shadowCam.position.copy(lastShadow).addScaledVector(lastSun, 85)
      shadowCam.lookAt(lastShadow)
      shadowCam.updateMatrixWorld()
      u.shadow.value.multiplyMatrices(shadowCam.projectionMatrix, shadowCam.matrixWorldInverse)
      land.overrideMaterial = shadowMaterial
      renderer.setRenderTarget(depth)
      renderer.render(land, shadowCam)
      renderer.setRenderTarget(null)
      land.overrideMaterial = null
      bounce(world, camera.position, changed, quality === 'fast' ? 2 : 6)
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
    }
  }
  const night = V(0.027, 0.051, 0.147),
    blue = V(0.11, 0.365, 0.66),
    orange = V(1, 0.625, 0.37),
    dusk = V(0.234, 0.207, 0.38)
  const haze = V(0.783, 0.89, 0.979),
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
    const offset = canvas.clientWidth * (player.frameShift || 0)
    if (offset > 0.05) {
      const { clientWidth: w, clientHeight: h } = canvas
      if (
        !camera.view?.enabled ||
        camera.view.fullWidth !== w ||
        camera.view.fullHeight !== h ||
        Math.abs(camera.view.offsetX + offset) > 0.05
      ) {
        camera.setViewOffset(w, h, -offset, 0, w, h)
        reflectedTime = -1
      }
    } else if (camera.view?.enabled) camera.clearViewOffset()
    camera.updateMatrixWorld()
    const phase = ((hour - 6) * Math.PI) / 12
    const sunHeight = Math.sin(phase)
    const day = clamp(0.68 + sunHeight * 2.37, 0, 1)
    const evening = clamp(1 - Math.abs(sunHeight - 0.055) * 1.91, 0, 1)
    const wet = world.wet(p.x, p.y, p.z)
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
    u.sun.value
      .set(
        -0.33 * Math.cos(phase) - 0.236,
        Math.max(0.092, Math.abs(sunHeight) * (0.69 + 0.43 * day)),
        -0.98 + 0.71 * sunHeight,
      )
      .normalize()
    if (wet) {
      u.horizon.value.set(0.035, 0.44, 0.54).multiplyScalar(0.4 + 0.6 * day)
      u.zenith.value.copy(u.horizon.value)
    }
    const h = u.horizon.value
    fog.color.setRGB(h.x, h.y, h.z, T.SRGBColorSpace)
    sunlight.position.copy(u.sun.value)
    sunlight.color.setRGB(1, 0.84 - 0.27 * evening, 0.67 - 0.36 * evening)
    fill.intensity = 0.64 + day * 1.35
    sunlight.intensity = 0.45 + day * 1.8
    for (const key of world.dirty) build(...key.split(',').map(Number))
    world.dirty.clear()
    const range = quality === 'fast' ? 24 : quality === 'fine' ? 40 : 35
    const crownRange = quality === 'fast' ? 37 : quality === 'fine' ? 78 : 54
    u.grassRange.value = range - 11
    u.crownFade.value = crownRange - 11
    for (const chunk of chunks.values()) {
      const center = chunk.mesh.geometry.boundingSphere.center
      const dist = (center.x - p.x) ** 2 + (center.z - p.z) ** 2
      const geometry = chunk.mesh.geometry
      geometry.setDrawRange(0, dist > crownRange * crownRange ? geometry.userData.core : Infinity)
      chunk.mesh.visible = dist < (u.fogEnd.value + 13) ** 2
      // A wider eviction radius keeps movement near a chunk boundary cheap.
      if (dist > (range + 12) ** 2) dropPlants(chunk)
      if (chunk.plants) chunk.plants.visible = dist < range * range
      if (chunk.plants || !chunk.cells.length || dist >= range * range) continue
      chunk.plants = new T.Group()
      for (const geometry of greenery(chunk.cells, world.seed)) chunk.plants.add(new T.Mesh(geometry, grass))
      garden.add(chunk.plants)
    }
    updateTerrain()
    animatePlayers(players, time, dt)
    updateFruit(world.life)
    u.hasPlayers.value = players.length > 0
    // A shadow sampler still needs a complete texture in solo mode.
    u.peopleDepth.value = players.length ? figuresMap.depthTexture : depth.depthTexture
    if (players.length) {
      // The walking area is centred at (0,20,16). Only the two instanced
      // meshes need another depth pass when a player moves.
      figuresCam.position.set(0, 20, 16).addScaledVector(u.sun.value, 40)
      figuresCam.lookAt(0, 20, 16)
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
    for (let i = 0; i < 3; i++) {
      const actor = players[i]
      const feet = u.feet.value[i]
      if (!actor) {
        feet.set(0, -100, 0)
        continue
      }
      feet.set(actor.x, actor.y, actor.z)
      const label = labels[i]
      labelPos.copy(feet)
      labelPos.y += 2.06
      labelPos.project(camera)
      label.hidden =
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
    u.reflectOn.value = !wet && quality !== 'fast'
    // Waves animate in the water shader even when the view is stationary.
    const moved =
      reflectedAt.distanceToSquared(p) > 0.025 ||
      Math.abs(mirror.rotation.y - player.yaw) > 0.004 ||
      Math.abs(mirror.rotation.x + player.pitch) > 0.004
    if (u.reflectOn.value && (quality === 'fine' || time - reflectedTime > (moved ? 1 / 30 : 0.25))) {
      reflectedAt.copy(p)
      reflectedTime = time
      mirror.copy(camera)
      mirror.position.y = 2 * sea.position.y - p.y
      mirror.rotation.x = -player.pitch
      sea.visible = garden.visible = false
      u.mirror.value = true
      renderer.setRenderTarget(reflected)
      renderer.render(scene, mirror)
      renderer.setRenderTarget(null)
      u.mirror.value = false
      sea.visible = garden.visible = true
    }
    if (hit) {
      selection.visible = true
      selection.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5)
    }
    compose(scene, camera, quality !== 'fast' && scale > 0.74)
  }
  return {
    load,
    draw,
    reset(next) {
      for (const key of world.dirty) next.dirty.add(key)
      world = next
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
      u.fogEnd.value = mode === 'fast' ? 84 : 124
      resize()
    },
    adapt(ms) {
      if (quality !== 'auto') return
      const next = clamp(scale + (ms > 19.2 ? -0.1 : ms < 17 ? 0.04 : 0), 0.66, 1)
      if (scale !== next) {
        scale = next
        resize()
      }
    },
  }
}
