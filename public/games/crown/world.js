import * as T from '/three.module.min.js'

// Only the self-contained, single-skin, indexed triangle GLBs from web_cast.py.
// External URLs, materials with arbitrary extensions and scene scripts are not loaded.
async function readActor(url) {
  const res = await fetch(url)
  if (!res.ok) throw Error('角色或场景未入库')
  const buffer = await res.arrayBuffer(),
    head = new DataView(buffer)
  const size = head.getUint32(12, true)
  const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, size)))
  const start = 28 + size
  function array(idx) {
    const a = doc.accessors[idx],
      v = doc.bufferViews[a.bufferView]
    const items = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[a.type]
    const Type = { 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[a.componentType]
    if (v.byteStride && v.byteStride !== items * Type.BYTES_PER_ELEMENT)
      throw Error('需要紧凑的角色数据')
    return new Type(buffer, start + (v.byteOffset || 0) + (a.byteOffset || 0), a.count * items)
  }
  const textures = await Promise.all(
    doc.images.map(async (image) => {
      const v = doc.bufferViews[image.bufferView]
      const bitmap = await createImageBitmap(
        new Blob([new Uint8Array(buffer, start + v.byteOffset, v.byteLength)], { type: image.mimeType }),
      )
      const tex = new T.Texture(bitmap)
      tex.wrapS = tex.wrapT = T.RepeatWrapping
      tex.anisotropy = 4
      tex.flipY = false
      tex.needsUpdate = true
      return tex
    }),
  )
  const parts = doc.meshes[0].primitives.map((p) => {
    const g = new T.BufferGeometry()
    for (const [k, id] of Object.entries(p.attributes)) {
      const name = {
        POSITION: 'position',
        NORMAL: 'normal',
        TEXCOORD_0: 'uv',
        JOINTS_0: 'skinIndex',
        WEIGHTS_0: 'skinWeight',
      }[k]
      if (name)
        g.setAttribute(
          name,
          new T.BufferAttribute(array(id), name === 'uv' ? 2 : name.startsWith('skin') ? 4 : 3),
        )
    }
    g.setIndex(new T.BufferAttribute(array(p.indices), 1))
    const info = doc.materials[p.material]
    const m = info.pbrMetallicRoughness
    const tex = textures[m.baseColorTexture?.index]
    if (tex) tex.colorSpace = T.SRGBColorSpace
    const normal = textures[info.normalTexture?.index]
    const packed = textures[m.metallicRoughnessTexture?.index]
    const dx = doc.images[doc.textures[info.normalTexture?.index]?.source]?.name?.includes('_nor_dx_')
    return [
      g,
      new T.MeshStandardMaterial({
        name: info.name || '',
        map: tex || null,
        normalMap: normal || null,
        normalScale: new T.Vector2(0.84, dx ? -0.84 : 0.84),
        roughnessMap: packed || null,
        metalnessMap: packed || null,
        color: new T.Color().fromArray(m.baseColorFactor || [1, 1, 1]),
        emissive: new T.Color().fromArray(info.emissiveFactor || [0, 0, 0]),
        emissiveIntensity: 2.4,
        roughness: Math.max(0.22, Math.min(0.82, m.roughnessFactor ?? 0.68)),
        metalness: Math.min(0.88, (m.metallicFactor ?? (packed ? 1 : 0.16)) * 0.86),

        side: T.DoubleSide,
      }),
    ]
  })
  const clips = {}
  for (const anim of doc.animations || []) {
    const tracks = anim.channels.map((ch) => {
      const sample = anim.samplers[ch.sampler],
        p = ch.target.path
      const times = array(sample.input),
        values = array(sample.output)
      const rot = p === 'rotation'
      return {
        i: ch.target.node,
        key: rot ? 'quaternion' : p === 'translation' ? 'position' : 'scale',
        length: times.at(-1),
        sample: rot
          ? new T.QuaternionLinearInterpolant(times, values, 4)
          : new T.LinearInterpolant(times, values, 3),
      }
    })
    clips[anim.name] = { tracks, length: Math.max(...tracks.map((k) => k.length)) }
  }
  return () => {
    const root = new T.Group()
    const nodes = doc.nodes.map((n) => {
      const node = new T.Bone()
      if (n.rotation) node.quaternion.fromArray(n.rotation)
      if (n.translation) node.position.fromArray(n.translation)
      if (n.scale) node.scale.fromArray(n.scale)
      return node
    })
    doc.nodes.forEach((n, i) => n.children?.forEach((k) => nodes[i].add(nodes[k])))
    for (const i of doc.scenes[0].nodes) root.add(nodes[i])
    let skeleton
    if (doc.skins?.length) {
      const skin = doc.skins[0],
        inv = array(skin.inverseBindMatrices)
      skeleton = new T.Skeleton(
        skin.joints.map((j) => nodes[j]),
        skin.joints.map((j, i) => new T.Matrix4().fromArray(inv, i * 16)),
      )
    }
    for (const [geo, mat] of parts) {
      const m = mat.clone()
      const obj = skeleton ? new T.SkinnedMesh(geo, m) : new T.Mesh(geo, m)
      obj.castShadow = true
      obj.receiveShadow = true
      if (skeleton) {
        obj.bind(skeleton, new T.Matrix4())
        obj.frustumCulled = false
      }
      root.add(obj)
    }
    return {
      root,
      fires: doc.asset.extras?.fires,
      moves: doc.asset.extras?.moves,
      strikes: doc.asset.extras?.strikes,
      pose(key, t) {
        const clip = clips[key]
        if (!clip) return
        for (const track of clip.tracks)
          nodes[track.i][track.key].fromArray(
            track.sample.evaluate(key === 'Performance' ? Math.min(t, clip.length) : t % clip.length),
          )
      },
    }
  }
}

const shapes = Array.from({ length: 9 }, (_, i) => (i === 6 ? 'grab3d-arctic-wolf' : 'Seat' + i))
const sizes = [0.965, 1.02, 1.03, 0.99, 0.96, 1.095, 1.28, 1.1, 1.82]
const wolf = {
  ready: 'idle',
  stride: 'walk',
  sprint: 'run',
  chop: 'run',
  slash: 'run',
  fall: 'death',
  dead: 'death',
}
const V = T.Vector3,
  rad = Math.PI / 180

// Sample effects by replay time. Seeking backwards recreates the same flight and spray.
function effects(scene) {
  const max = 256
  const sparks = new T.InstancedMesh(
    new T.SphereGeometry(0.5, 6, 4),
    new T.MeshBasicMaterial({ depthWrite: false, blending: T.AdditiveBlending, toneMapped: false }),
    max,
  )
  sparks.frustumCulled = false
  scene.add(sparks)
  const chip = new T.Object3D()
  const axis = new V(0, 1, 0),
    v = new V(),
    tint = new T.Color()
  function add(x, y, z, dx, dy, dz, len, diam, color) {
    if (sparks.count >= max || y < 0.01) return
    chip.position.set(x, y, z)
    chip.quaternion.setFromUnitVectors(axis, v.set(dx, dy, dz).normalize())
    chip.scale.set(diam, len, diam)
    chip.updateMatrix()
    sparks.setMatrixAt(sparks.count, chip.matrix)
    sparks.setColorAt(sparks.count++, tint.setHex(color))
  }
  // A multi-target royal strike drives a single broken wave across the paving.
  function sweep(x, z, yaw, tick, k) {
    const step = Math.PI / 24
    for (let i = 0; i < 48; i++) {
      const a = yaw * rad + i * step
      const dx = Math.cos(a), dz = Math.sin(a)
      const h = 0.5 + 0.5 * Math.sin(i * 13.3 + tick)
      if (k < 7) {
        const u = (k + 5) / 12
        const r = 0.32 + 3.28 * (1 - (1 - u) ** 1.6) - 0.13 * h
        const fade = Math.sin(Math.PI * u)
        add(
          x + dx * r, 0.085 + 0.13 * h * fade, z + dz * r,
          -dz, 0.12 * Math.cos(i * 4.1), dx,
          step * r * (0.68 + h * 0.63), (0.023 + 0.051 * h) * fade,
          i % 5 ? 0xff4417 : 0xffac44,
        )
      }
      if (i % 2 || k < -1) continue
      const u = (k + 1) / 48, r = 1.93 + 2.15 * u
      const vz = 1.35 + h * 2.2, fade = 1 - (k + 1) / 15
      add(
        x + dx * r, 0.078 + u * (vz - 4.905 * u), z + dz * r,
        dx * 2.15, vz - 9.81 * u, dz * 2.15,
        0.22 * fade, 0.015 * fade, 0xffbf5d,
      )
    }
  }
  // Ribbons follow the wrist sampled in the skeletal clip, even after a backwards seek.
  // The simulation clock and the free camera can move independently.
  const ribbons = Array.from({ length: 5 }, () => {
    const geometry = new T.BufferGeometry()
    const pos = new T.BufferAttribute(new Float32Array(18 * 3), 3)
    const rgb = new T.BufferAttribute(new Float32Array(18 * 3), 3)
    const indices = []
    for (let j = 0; j < 16; j += 2) indices.push(j, j + 1, j + 2, j + 2, j + 1, j + 3)
    geometry.setAttribute('position', pos)
    geometry.setAttribute('color', rgb)
    geometry.setIndex(indices)
    const mesh = new T.Mesh(
      geometry,
      new T.MeshBasicMaterial({
        depthWrite: false,
        transparent: true,
        blending: T.AdditiveBlending,
        side: T.DoubleSide,
        vertexColors: true,
        toneMapped: false,
      }),
    )
    mesh.frustumCulled = false
    scene.add(mesh)
    return { mesh, pos, rgb }
  })
  return (match, t, edges, impactLight) => {
    sparks.count = 0
    for (const { mesh } of ribbons) mesh.visible = false
    let active = 0
    for (const { a, first, edge } of edges) {
      const k = t * 48 - first
      if (k < 0 || k >= edge.length - 1 || active >= ribbons.length) continue
      const { mesh, pos, rgb } = ribbons[active++]
      mesh.visible = true
      tint.setHex(a === 8 ? 0xff4417 : a === 4 ? 0xc7eaff : 0xffbf5d)
      for (let j = 0; j <= 8; j++) {
        const at = Math.max(0, k - j * 0.63)
        const n = Math.floor(at),
          f = at - n
        const here = edge[n],
          next = edge[n + 1]
        const fade = (1 - j / 8) ** 1.4
        const energy =
          fade * Math.min(1, Math.hypot(next[3] - here[3], next[4] - here[4], next[5] - here[5]) * 2.5)
        const value = (axis, blend) => {
          const h = here[axis] + (next[axis] - here[axis]) * f
          const p = here[axis + 3] + (next[axis + 3] - here[axis + 3]) * f
          return h + (p - h) * blend
        }
        for (let side = 0; side < 2; side++) {
          const index = j * 2 + side
          const fraction = 0.981 - side * 0.245 * fade
          pos.setXYZ(index, value(0, fraction), value(2, fraction), value(1, fraction))
          const luminance = side ? 0 : energy * 1.25
          rgb.setXYZ(index, tint.r * luminance, tint.g * luminance, tint.b * luminance)
        }
      }
      pos.needsUpdate = rgb.needsUpdate = true
    }
    let firstHit = -1
    let primary = -1
    let swept = -1
    for (const { a, b, t: tick, kind } of match.events) {
      const sec = t - tick * match.step
      if (sec < -0.21 || sec > 0.49 || b < 0 || a < 0 || !['hit', 'heal'].includes(kind)) continue
      const f = match.frames[tick]
      if (!f) continue
      if (a === 8 && kind === 'hit' && swept !== tick && sec * 48 > -5 && sec * 48 < 14) {
        if (firstHit === tick && primary !== b) {
          const [x, z, yaw] = (f.blocking || f.units)[a]
          sweep(x, z, yaw, tick, sec * 48)
          impactLight.position.set(x, 0.74, z)
          impactLight.intensity = 25 * Math.max(0, 1 - Math.abs(sec) * 7) ** 2
          swept = tick
        }
        firstHit = tick
        primary = b
      }
      const from = match.frames[Math.max(0, tick - 1)]
      const [cx, cz] = (from.blocking || from.units)[a]
      const [tx, tz] = (f.blocking || f.units)[b]
      const distance = Math.max(0.1, Math.hypot(cx - tx, cz - tz))
      const nx = (cx - tx) / distance,
        nz = (cz - tz) / distance
      const x = tx + nx * (b === 8 ? 0.42 : 0.25),
        z = tz + nz * (b === 8 ? 0.42 : 0.25),
        y = b === 8 ? 1.55 : b === 6 ? 0.77 : 1.22
      const heal = kind === 'heal'
      const color = heal ? 0x7bffb0 : a === 1 ? 0x7cc7ff : 0xffac44
      if (sec < 0) {
        if (a < 1 || a > 3 || distance < 1.4) continue
        const u = 1 + sec * (distance > 5 ? 4.8 : 6)
        if (u < 0) continue
        const h = a === 3 ? 1.41 : 1.88
        add(
          cx + (x - cx) * u,
          h + (y - h) * u + 0.46 * u * (1 - u),
          cz + (z - cz) * u,
          x - cx,
          y - h,
          z - cz,
          a === 3 ? 0.74 : 0.33,
          a === 3 ? 0.018 : 0.06,
          color,
        )
        continue
      }
      for (let k = 0; k < 17; k++) {
        const phi = k * 2.4 + a + b * 0.7
        const fade = 1 - sec / (0.19 + 0.13 * (1 + Math.cos(k + tick)))
        if (fade <= 0) continue
        const speed = (heal ? 0.41 : 1.9) * (1 + 0.55 * Math.sin(k * 21.8 + b))
        const dx = speed * Math.cos(phi),
          dz = speed * Math.sin(phi)
        const dy = heal ? 1.66 : 1.3 + 2.1 * Math.cos(1.21 * k)
        const gravity = heal ? 1.1 : 9.81
        add(
          x + dx * sec,
          y + (dy - 0.5 * gravity * sec) * sec,
          z + dz * sec,
          dx,
          dy - gravity * sec,
          dz,
          0.16 * fade,
          0.019 * fade,
          color,
        )
      }
    }
    sparks.instanceMatrix.needsUpdate = true
    if (sparks.instanceColor) sparks.instanceColor.needsUpdate = true
  }
}

// Sky and distance fog share a horizon so the cliff silhouette fades into the
// same haze. The dome follows the camera and never contributes to shadow maps.
function atmosphere(scene) {
  const sky = new T.Mesh(
    new T.SphereGeometry(92, 48, 24),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms: { time: { value: 0 }, haze: { value: scene.fog.color } },
      vertexShader: `
        varying vec3 dir;
        void main() {
          dir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
        }
      `,
      fragmentShader: `
        uniform float time;
        uniform vec3 haze;
        varying vec3 dir;
        float hash(vec2 p) {
          vec3 t=fract(p.xyx*vec3(.103,.136,.159));
          t+=dot(t,t.yzx+33.33);
          return fract((t.x+t.y)*t.z);
        }
        float noise(vec2 p) {
          vec2 c=floor(p), x=fract(p);
          x=x*x*(3.-2.*x);
          return mix(mix(hash(c),hash(c+vec2(1.,0.)),x.x),
                     mix(hash(c+vec2(0.,1.)),hash(c+vec2(1.)),x.x),x.y);
        }
        void main(){
          vec3 d=normalize(dir);
          vec2 uv=d.xz/max(.11,d.y+.16)*2.+vec2(.009*time,0.);
          float clouds=0.;
          float amp=.55;
          for(int j=0;j<5;j++){
            clouds+=amp*noise(uv);
            amp*=.5;
            uv=mat2(1.7,1.2,-1.2,1.7)*uv;
          }
          float scatter=max(0.,dot(d,normalize(vec3(-.49,.57,-.84))));
          vec3 shade=mix(vec3(.155,.238,.30),vec3(.030,.063,.115),smoothstep(.01,.9,d.y));
          vec3 sun=vec3(.97,.73,.50)*(pow(scatter,8.)*.45+pow(scatter,85.)*2.);
          vec3 light=mix(shade+sun,vec3(.05,.079,.11)+.16*sun,smoothstep(.22,.77,clouds));
          gl_FragColor=vec4(light,1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor.rgb=mix(linearToOutputTexel(vec4(haze,1.)).rgb,gl_FragColor.rgb,smoothstep(.0,.56,d.y));
        }
      `,
    }),
  )
  sky.renderOrder = -10
  scene.add(sky)
  sky.name = 'Clouds'
  const wind = new T.InstancedMesh(
    new T.OctahedronGeometry(1),
    new T.MeshStandardMaterial({ color: 0xbb2d10, roughness: 0.74, emissive: 0x210500 }),
    128,
  )
  wind.frustumCulled = false
  const leaf = new T.Object3D()
  scene.add(wind)
  return (camera, time) => {
    sky.position.copy(camera.position)
    sky.material.uniforms.time.value = time
    for (let i = 0; i < 128; i++) {
      const u = (time * 0.246 + 0.618034 * i) % 1
      const angle = i * 5.3 + u * 10
      leaf.position.set(
        (i < 55 ? 19 : 22 + ((i * 8.833) % 49)) + u * 8 + Math.cos(angle) * 0.7,
        6.1 * (1 - u) + 0.21 * Math.sin(angle) ** 2,
        (i < 55 ? -8.9 + ((i * 7.12) % 16.8) : 8.1 + ((i * 3.31) % 20)) + Math.sin(angle) * 0.87,
      )
      const s = (0.027 + ((i * 0.238) % 0.042)) * Math.min(1, Math.sin(u * Math.PI) * 5)
      leaf.rotation.set(angle, angle * 1.12, i + u * 17)
      leaf.scale.set(s, s * 0.084, s * 0.62)
      leaf.updateMatrix()
      wind.setMatrixAt(i, leaf.matrix)
    }
    wind.instanceMatrix.needsUpdate = true
  }
}

// The water sits a few millimetres below the highest slabs. Render the court
// once from below the film, then let the actual paving occlude the low spots.
function pools(gl, scene, paving) {
  const film = paving.children.find((mesh) => mesh.material?.name === 'Film')
  if (!film) return () => {}
  film.castShadow = false
  const mirror = new T.PerspectiveCamera()
  const buffer = new T.WebGLRenderTarget(512, 288, {
    type: gl.extensions.has('EXT_color_buffer_float') ? T.HalfFloatType : T.UnsignedByteType,
  })
  const uniforms = {
    water: { value: buffer.texture },
    clock: { value: 0 },
    viewport: { value: new T.Vector2() },
  }
  film.material.dispose()
  film.material = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: `
      varying vec3 world;
      void main() {
        vec4 p=modelMatrix*vec4(position,1.);
        world=p.xyz;
        gl_Position=projectionMatrix*viewMatrix*p;
      }
    `,
    fragmentShader: `
      varying vec3 world;
      uniform sampler2D water;
      uniform float clock;
      uniform vec2 viewport;
      void main() {
        vec3 view=normalize(cameraPosition-world);
        vec2 uv=gl_FragCoord.xy/viewport;
        vec2 p=world.xz;
        vec2 wave=sin(p*17.+p.yx*9.+clock*1.7)+.45*sin(p.yx*41.+p*18.-clock*2.4);
        vec2 dir=vec2(uv.x,1.-uv.y)+vec2(.0016,.0032)*wave;
        vec3 pool=texture2D(water,dir).rgb;
        float grazing=pow(1.-clamp(view.y,0.,1.),3.);
        vec3 colour=mix(vec3(.012,.020,.021),pool,.41+.54*grazing);
        gl_FragColor=vec4(colour,.62+.31*grazing);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
  const sky = scene.getObjectByName('Clouds')
  const up = new V(0, 1, 0)
  const ray = new V()
  film.geometry.computeBoundingBox()
  const level = film.geometry.boundingBox.max.y
  return (camera, t) => {
    gl.getDrawingBufferSize(uniforms.viewport.value)
    uniforms.clock.value = t
    mirror.projectionMatrix.copy(camera.projectionMatrix)
    mirror.projectionMatrixInverse.copy(camera.projectionMatrixInverse)
    mirror.position.copy(camera.position)
    mirror.position.y = 2 * level - camera.position.y
    camera.getWorldDirection(ray)
    ray.reflect(up)
    mirror.up.copy(camera.up).reflect(up).negate()
    mirror.lookAt(ray.add(mirror.position))
    const auto = gl.shadowMap.autoUpdate
    const previous = gl.getRenderTarget()
    try {
      paving.visible = false
      sky.position.copy(mirror.position)
      gl.shadowMap.autoUpdate = false
      gl.setRenderTarget(buffer)
      gl.render(scene, mirror)
    } finally {
      gl.setRenderTarget(previous)
      gl.shadowMap.autoUpdate = auto
      sky.position.copy(camera.position)
      paving.visible = true
    }
  }
}

export async function createWorld(canvas, base, colors) {
  const gl = new T.WebGLRenderer({ canvas, antialias: true, alpha: false })
  gl.setPixelRatio(Math.min(devicePixelRatio, 1.6))
  gl.toneMapping = T.ACESFilmicToneMapping
  gl.toneMappingExposure = 1.26
  gl.shadowMap.enabled = true
  gl.shadowMap.type = T.PCFSoftShadowMap
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(49, 16 / 9, 0.09, 112)
  scene.fog = new T.FogExp2(0x748b9a, 0.061)
  const weather = atmosphere(scene)
  const sky = new T.HemisphereLight(0xd5e6ff, 0x927158, 1.66)
  const sun = new T.DirectionalLight(0xafd3ff, 3.6)
  sun.castShadow = true
  sun.shadow.mapSize.set(1536, 1536)
  Object.assign(sun.shadow.camera, { near: 0.5, far: 91, left: -16, right: 16, bottom: -16, top: 16 })
  sun.shadow.normalBias = 0.028
  // A cool grazing light separates dark capes from the nave.
  const rim = new T.DirectionalLight(0xb5dfff, 2.15)
  rim.position.set(1.6, 0.65, -0.85)
  const halo = new T.PointLight(0xffba75, 186, 16)
  halo.position.set(27.1, 6.28, -9.5)
  scene.add(sun, sun.target, sky, rim, halo)
  const assets = {}
  const path = (name) => base + 'asset?name=' + name
  const props = ['Paving', 'Sanctum', 'Offering', 'Vigil']
  await Promise.all(
    [...new Set([...shapes, ...props])].map(async (name) => {
      assets[name] = await readActor(path(name))
    }),
  )
  const actors = shapes.map((name, i) => {
    const actor = assets[name]()
    const light = new T.PointLight(i === 8 ? 0xff4626 : colors[i], 0, 5)
    scene.add(actor.root, light)
    return { ...actor, light }
  })
  const walls = assets.Sanctum().root
  const offering = assets.Offering()
  const paving = assets.Paving().root
  scene.add(paving, walls, offering.root)
  const reflect = pools(gl, scene, paving)
  const glints = effects(scene)
  const buildings = [walls]
  offering.root.traverse((part) => {
    if (
      part.isMesh &&
      ['Heartwood', 'rock_face_01', 'Lichen', 'root_cluster_01'].includes(part.material.name)
    )
      buildings.push(part)
  })
  for (const [x, z, yaw, scale] of [
    [21.4, -8.47, -29, 3.55],
    [33.6, -8.47, 29, 3.55],
    [20.3, 6, -89, 3.48],
    [36, 29.5, -167, 3.1],
    [45, 29.5, 162, 3.3],
    [65, 10.7, 15, 4],
    [73, 25, 115, 3.94],
  ]) {
    const guardian = assets.Vigil().root
    guardian.scale.setScalar(scale)
    guardian.position.set(x, 1.82, z)
    guardian.rotation.y = -yaw * rad
    scene.add(guardian)
    buildings.push(guardian)
  }
  // One reflection probe for the sky, the arch silhouettes and the two fires.
  // A separate probe scene excludes animated objects and normal-map shading.
  scene.updateMatrixWorld(true)
  if (gl.extensions.has('EXT_color_buffer_float') || gl.extensions.has('EXT_color_buffer_half_float')) {
    const probePosition = new V(27.5, 2.4, -1.68)
    const reflections = new T.Scene()
    const dusk = scene.getObjectByName('Clouds').clone()
    dusk.position.copy(probePosition)
    reflections.add(dusk)
    const unlit = new T.MeshBasicMaterial({ color: 0x182028, side: T.DoubleSide })
    for (const part of walls.children) {
      if (part.isMesh) reflections.add(new T.Mesh(part.geometry, unlit))
    }
    const flame = new T.MeshBasicMaterial({ color: new T.Color(22, 6.3, 0.95) })
    const globe = new T.SphereGeometry(0.59, 10, 6)
    for (const [x, z] of offering.fires || []) {
      const fire = new T.Mesh(globe, flame)
      fire.position.set(x, 1.72, z)
      reflections.add(fire)
    }
    const generator = new T.PMREMGenerator(gl)
    scene.environment = generator.fromScene(reflections, 0, 0.15, 110, {
      size: 128,
      position: probePosition,
    }).texture
    scene.environmentIntensity = 0.79
    generator.dispose()
    globe.dispose()
    unlit.dispose()
    flame.dispose()
  }
  const fires = Array.from({ length: 4 }, () => {
    const fire = new T.PointLight(0xff9b46, 0, 8)
    scene.add(fire)
    return fire
  })
  const metal = new T.MeshStandardMaterial({
    color: 0xffc35e,
    emissive: 0xef8c16,
    emissiveIntensity: 0.7,
  })
  const crown = new T.Group(),
    band = new T.Mesh(new T.CylinderGeometry(0.23, 0.2, 0.085, 16, 1, true), metal)
  crown.add(band)
  scene.add(crown)
  for (let i = 0; i < 8; i++) {
    const theta = (i * Math.PI) / 4,
      t = new T.Mesh(new T.ConeGeometry(0.083, 0.16, 4), metal)
    t.position.set(0.21 * Math.sin(theta), 0.11, 0.21 * Math.cos(theta))
    crown.add(t)
  }
  let angle = 0,
    height = 0.47,
    radius = 5.9,
    start
  const update = () => canvas.dispatchEvent(new Event('adjust'))
  canvas.onpointerdown = (e) => {
    start = [e.clientX, e.clientY, angle, height]
    canvas.setPointerCapture(e.pointerId)
  }
  canvas.onpointermove = (e) => {
    if (!start) return
    angle = start[2] - (e.clientX - start[0]) * 0.009
    height = Math.max(0.07, Math.min(1.48, start[3] + (e.clientY - start[1]) * 0.008))
    update()
  }
  canvas.onlostpointercapture = () => {
    start = null
  }
  canvas.onwheel = (e) => {
    e.preventDefault()
    radius = Math.max(2.25, Math.min(17, radius + e.deltaY * 0.009))
    update()
  }
  const focus = (i) => {
    angle = i % 2 ? 1.06 : 1.84
    height = 0.49
    radius = 6
  }
  // New games have their own timings and targets. Bake each winding arc
  // once per snapshot, including yaw wrap, then look it up by contact tick.
  let prepared, paths
  function cuts(match) {
    if (match.edges) return match.edges
    if (prepared === match) return paths
    prepared = match
    paths = []
    const counter = Array(actors.length).fill(0)
    const seen = new Set()
    for (const { a, t, kind } of match.events) {
      const bank = actors[a]
      if (kind !== 'hit' || !bank?.moves || !match.frames[t]) continue
      const id = a + '-' + t
      if (seen.has(id)) continue
      seen.add(id)
      const take = bank.moves[counter[a]++ % bank.moves.length]
      const first = Math.round(t * match.step * 48) - 11
      const edge = bank.strikes[take].map((p, k) => {
        const sample = Math.max(0, (first + k) / (48 * match.step))
        const j = Math.min(match.frames.length - 1, Math.floor(sample)),
          f = sample - j
        const from = match.frames[j],
          to = match.frames[j + 1] || from
        const [x, y, angle] = (from.blocking || from.units)[a]
        const [tx, ty, end] = (to.blocking || to.units)[a]
        const yaw = (angle + (((((end - angle) % 360) + 540) % 360) - 180) * f) * rad
        const size = sizes[a] * (from.units[a][6] ? 1.18 : 1)
        const co = Math.cos(yaw) * size,
          si = Math.sin(yaw) * size
        const world = (at) => [
          x + (tx - x) * f + p[at + 2] * co + p[at] * si,
          y + (ty - y) * f + p[at + 2] * si - p[at] * co,
          0.02 + p[at + 1] * size,
        ]
        return [...world(0), ...world(3)]
      })
      paths.push({ a, t, first, edge, clip: 'strike_' + take })
    }
    return paths
  }
  const ray = new T.Raycaster()
  return {
    focus,
    cuts,
    project(i, h) {
      const p = actors[i].root.position.clone()
      p.y += h
      const depth = camera.position.distanceTo(p)
      p.project(camera)
      if (p.z < 0 || p.z > 1 || depth > 19) return
      return [((1 + p.x) * canvas.clientWidth) / 2, ((1 - p.y) * canvas.clientHeight) / 2, depth]
    },
    draw(match, frame, t, index) {
      const w = canvas.clientWidth,
        h = canvas.clientHeight
      if (!w || !h) return
      if (camera.aspect !== w / h || canvas.width !== Math.floor(w * gl.getPixelRatio())) {
        camera.aspect = w / h
        camera.updateProjectionMatrix()
        gl.setSize(w, h, false)
      }
      const edges = cuts(match)
      for (const [i, a] of actors.entries()) {
        const [x, z, yaw, hp, action, , exposed] = frame.units[i]
        a.root.position.set(x, 0.02, z)
        a.root.rotation.y = Math.PI / 2 - yaw * rad
        a.root.scale.setScalar(sizes[i] * (exposed ? 1.18 : 1))
        let begin = frame.t
        while (begin && match.frames[begin - 1].units[i][4] === action) begin--
        let elapsed = Math.max(0, t - begin * match.step)
        if (action === 'stride' || action === 'sprint') elapsed += i * 0.11
        if (i === 6) a.pose(wolf[action], action === 'dead' ? 0.7 : elapsed)
        else if (['sanctuary-1', 'sanctuary-2'].includes(match.performance)) a.pose('Performance', t)
        else {
          // Match the wind-up of each action to the recorded impact when seeking or catching up.
          const e =
            hp &&
            match.events.find(
              (e) =>
                Math.abs(e.t * match.step - t) < 0.74 &&
                (e.kind === 'heal' || e.kind === 'hit') &&
                e.a === i &&
                match.frames[e.t],
            )
          const hit =
            hp &&
            match.events.find(
              (e) =>
                e.kind === 'hit' && e.b === i && t >= e.t * match.step && t < e.t * match.step + 0.48,
            )
          if (e) {
            const clip = edges.find((c) => c.a === i && c.t === e.t)?.clip
            a.pose(clip || match.frames[e.t].units[i][4], t - e.t * match.step + 0.75)
          } else if (hit) a.pose('hit', t - hit.t * match.step + 0.75)
          else if (['chop', 'slash', 'cast'].includes(action) && elapsed > 0.74) a.pose('ready', elapsed)
          else a.pose(action, elapsed)
        }
        a.light.position.set(x, 1.7, z + 0.58)
        a.light.intensity = !hp ? 0 : frame.holder === i ? 4 : action === 'cast' ? 6 : 0
      }
      const id = frame.holder ?? 8
      const dest = frame.relic || frame.drop || frame.units[id]
      crown.visible = Boolean(frame.drop) || id !== 8
      crown.position.set(
        dest[0],
        (frame.drop?.length ? 0.55 : id === 8 ? 3.28 : 2.08) + 0.04 * Math.sin(t * 4),
        dest[1],
      )
      if (frame.socket) {
        const pos =
          frame.socket[
            Math.min(
              frame.socket.length - 1,
              Math.max(0, Math.floor((t / match.step - frame.t) * frame.socket.length)),
            )
          ]
        crown.position
          .fromArray(pos)
          .applyQuaternion(actors[id].root.quaternion)
          .add(actors[id].root.position)
        crown.rotation.y = actors[id].root.rotation.y
        crown.scale.setScalar(0.8)
      } else {
        crown.rotation.y = t
        crown.scale.setScalar(1)
      }
      const focusPos = actors[index].root.position.clone()
      focusPos.y = frame.units[index][3] ? 1.12 : 0.48
      const dark = frame.dark && Math.hypot(frame.dark[0] - focusPos.x, frame.dark[1] - focusPos.z) < 9
      const sources = (match.fires || offering.fires || []).map(([x, z]) => [
        x,
        z,
        Math.hypot(x - focusPos.x, z - focusPos.z),
      ])
      sources.sort((a, b) => a[2] - b[2])
      fires.forEach((lamp, i) => {
        const [x, z, d] = sources[i] || [0, 0, 100]
        lamp.position.set(x, 1.91, z)
        lamp.intensity = (36 + Math.sin(t * 7 + x) * 1.2) * Math.min(1, Math.max(0, (15 - d) / 5))
      })
      sky.intensity = dark ? 0.74 : 2.18
      sun.intensity = dark ? 0.29 : 3.6
      sun.target.position.copy(focusPos)
      sun.position.copy(focusPos).add(new V(-18, 23, -19))
      camera.position
        .copy(focusPos)
        .add(
          new V(
            Math.sin(angle) * Math.cos(height),
            Math.sin(height),
            Math.cos(angle) * Math.cos(height),
          ).multiplyScalar(radius),
        )
      camera.lookAt(focusPos)
      ray.set(focusPos, camera.position.clone().sub(focusPos).normalize())
      ray.far = radius
      const hit = ray.intersectObjects(buildings, true)[0]
      if (hit)
        camera.position
          .copy(focusPos)
          .addScaledVector(ray.ray.direction, Math.max(0.48, hit.distance - 0.29))
      weather(camera, t)
      glints(match, t, edges, actors[8].light)
      reflect(camera, t)
      gl.render(scene, camera)
    },
  }
}
