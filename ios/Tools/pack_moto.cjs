// Offline conversion only. The app reads indexed meshes, PBR maps and joint transforms.
// Run from the repo root with node ios/Tools/pack_moto.cjs [maps|ignition].
const { chromium } = require('playwright')
const fs = require('node:fs')
const path = require('node:path')
const { deflateRawSync } = require('node:zlib')
const root = path.resolve(__dirname, '../../public')
const out = path.resolve(__dirname, '../Arena/Resources')
const section = process.argv[2]
if (section && !['maps', 'ignition'].includes(section)) throw Error('Rebuild geometry and atlases together')
const internals = { 'daylight.js': 'backdrop, stages', 'pavement.js': 'pavement' }

async function exportScene(section) {
  const T = await import('/three.module.min.js')
  const { motorcycle, paints } = await import('/games/moto/bike.js')
  const { raceLife } = await import('/games/moto/story.js')
  const { buildRoad } = await import('/games/moto/road.js')
  const { traffic } = await import('/games/moto/traffic.js')
  const { backdrop, stages } = await import('/games/moto/daylight.js')
  const { pavement } = await import('/games/moto/pavement.js')
  const worlds = ['coast', 'city', 'forest', 'pass', 'snow', 'dunes']
  const vec = (...a) => new T.Vector3(...a)
  const straight = (s, x = 0, y = 0) => ({ pos: vec(x, y, -s), slope: 0, yaw: 0, turn: 0 })
  const emitted = new Set()
  const encode = (a) => {
    const bytes = new Uint8Array(a.buffer)
    let str = ''
    for (let i = 0; i < bytes.length; i += 32768) str += String.fromCharCode(...bytes.subarray(i, i + 32768))
    return btoa(str)
  }
  function texture(name, image, opaque = false) {
    if (emitted.has(name)) return
    emitted.add(name)
    let c = image
    if (opaque) {
      c = document.createElement('canvas')
      c.width = image.width
      c.height = image.height
      const ctx = c.getContext('2d')
      ctx.drawImage(image, 0, 0)
      const pixels = ctx.getImageData(0, 0, c.width, c.height)
      for (let j = 3; j < pixels.data.length; j += 4) pixels.data[j] = 255
      ctx.putImageData(pixels, 0, 0)
    }
    return writeImage(name, c.toDataURL('image/webp', 0.94).split(',')[1])
  }

  // Use exactly the same sky shader and worn 14 x 52 m asphalt shader as the mobile site.
  if (!section || section === 'maps') {
    const renderer = new T.WebGLRenderer({ preserveDrawingBuffer: true })
    const read = async (id) => {
      const tex = await new T.TextureLoader().loadAsync('/games/moto/' + id + '.webp')
      tex.colorSpace = T.SRGBColorSpace
      tex.wrapS = tex.wrapT = T.RepeatWrapping
      return tex
    }
    const [sky, ridge, asphalt, arm] = await Promise.all(
      ['sierra', 'ridge', 'asphalt', 'asphalt_04_arm'].map(read),
    )
    arm.colorSpace = T.NoColorSpace
    async function bake(name, w, h, uniforms, fragmentShader) {
      const scene = new T.Scene()
      const mat = new T.ShaderMaterial({
        uniforms,
        fragmentShader,
        vertexShader: 'varying vec2 st; void main(){st=uv; gl_Position=vec4(position.xy,0.,1.);}',
      })
      scene.add(new T.Mesh(new T.PlaneGeometry(2, 2), mat))
      renderer.setSize(w, h)
      renderer.render(scene, new T.OrthographicCamera(-1, 1, 1, -1, 0, 1))
      await texture(name, renderer.domElement)
      mat.dispose()
    }
    for (const [i, world] of worlds.entries()) {
      const mountains = ['forest', 'pass', 'snow'].includes(world)
      const [dir, col, , , , fog, tint] = stages[i]
      const { material } = backdrop(mountains ? ridge : sky, vec(...dir).normalize())
      const u = material.uniforms
      u.warmth.value.set(col).multiplyScalar(['pass', 'city'].includes(world) ? 0.001 : 1)
      u.horizonTint.value.set(fog).multiplyScalar(0.7)
      u.tint.value.set(tint)
      u.mountains.value = Number(mountains)
      u.overcast.value = world === 'pass' ? 0.87 : world === 'snow' ? 0.36 : 0
      u.city.value = world === 'city'
      const source = material.fragmentShader.replace('varying vec3 ray;', 'varying vec2 st;').replace(
        'vec3 dir=normalize(ray);',
        `
          float az=(.5-st.x)*6.2831853, el=(st.y-.5)*3.14159265;
          vec3 dir=vec3(sin(az)*cos(el),sin(el),-cos(az)*cos(el));`,
      )
      await bake('sky-' + world, 2048, 1024, u, source)
    }
    for (const type of ['dry', 'wet', 'snow']) {
      const mat = pavement(
        387,
        asphalt,
        new T.Texture(),
        arm,
        {},
        vec(type === 'wet' ? 0.79 : 0, type === 'snow' ? 1 : 0, 0),
      )
      const shader = {
        uniforms: { map: { value: asphalt } },
        fragmentShader: `
        uniform sampler2D map; varying vec2 st;
        void main(){
          vec2 vMapUv=st, vNormalMapUv=st*vec2(3.5,13.);
          vec4 diffuseColor=vec4(1.);
          #include <map_fragment>
          gl_FragColor=diffuseColor;
          #include <colorspace_fragment>
        }`,
      }
      mat.onBeforeCompile(shader)
      await bake('road-' + type, 1024, 2048, shader.uniforms, shader.fragmentShader)
    }
    renderer.dispose()
  }

  const atlas = new Map()
  const images = new Map()
  const tile = (id) => {
    const t = new T.Texture()
    t.name = id
    return t
  }
  function materialMap(m) {
    if (m.map?.name) return m.map.name
    const image = m.map?.image
    if (!image?.toDataURL) return ''
    if (!atlas.has(image)) {
      const bytes = image.toDataURL('image/webp', 0.94).split(',')[1]
      if (!images.has(bytes)) images.set(bytes, 'art-' + images.size)
      atlas.set(image, images.get(bytes))
    }
    return atlas.get(image)
  }

  // One buffer per material and moving part, in metres. Keep indexed vertices
  // across surfaces and bake instance colour into linear RGB.
  const batches = new Map()
  function mesh(object, matrix, part, map, tint, options = {}) {
    const g = object.geometry,
      m = object.material,
      a = g.attributes
    if (!a.position || !a.position.count) return
    if (!a.normal) g.computeVertexNormals()
    const spec = {
      part,
      map,
      rough: m.roughness ?? 0.8,
      metal: m.metalness ?? 0,
      coat: m.clearcoat ?? 0,
      glow: m.emissive?.getHex() || 0,
      unlit: !!m.isMeshBasicMaterial,
      cutout: !!m.alphaTest,
      ...options,
    }
    const key = JSON.stringify(spec)
    if (!batches.has(key)) batches.set(key, { spec, vertices: [], indices: [] })
    const { vertices, indices } = batches.get(key)
    const offset = vertices.length / 11
    const normal = new T.Matrix3().getNormalMatrix(matrix)
    const p = vec(),
      n = vec(),
      color = new T.Color()
    for (let i = 0; i < a.position.count; i++) {
      p.fromBufferAttribute(a.position, i).applyMatrix4(matrix)
      n.fromBufferAttribute(a.normal, i).applyNormalMatrix(normal)
      color.copy(tint)
      if (m.vertexColors && a.color) {
        if (m.name === 'racing-suit') color.multiplyScalar(a.color.getX(i))
        else color.multiply(new T.Color().fromBufferAttribute(a.color, i))
      }
      const u = (a.uv?.getX(i) || 0) * (m.map?.repeat.x || 1)
      const v = (a.uv?.getY(i) || 0) * (m.map?.repeat.y || 1)
      // Chassis finish maps are one texel high. Use the free vertical coordinate
      // for the web model's local lens height so the LED strips follow the shell.
      const height = map === 'finish' ? a.machining.getY(i) : 1 - v
      vertices.push(p.x, p.y, p.z, n.x, n.y, n.z, u, height, color.r, color.g, color.b)
    }
    const count = g.index?.count ?? a.position.count
    for (let i = 0; i < count; i++) indices.push(offset + (g.index?.getX(i) ?? i))
  }
  const usedMaps = new Set()
  async function flush(name, poses = {}) {
    const data = []
    for (const { spec, vertices, indices } of batches.values()) {
      if (!vertices.every(Number.isFinite) || indices.length % 3)
        throw Error('Invalid mesh ' + name + ' ' + spec.part)
      usedMaps.add(spec.map)
      data.push({
        ...spec,
        vertices: encode(new Float32Array(vertices)),
        indices: encode(new Uint32Array(indices)),
      })
    }
    await writePack(name, data, poses)
    batches.clear()
  }
  function eachMesh(root, visit) {
    root.updateMatrixWorld(true)
    root.traverseVisible((o) => {
      if (!o.isMesh || !o.material.color || !o.geometry.attributes.position) return
      for (let i = 0; i < (o.isInstancedMesh ? o.count : 1); i++) {
        const mat = o.matrixWorld.clone(),
          tint = o.material.color.clone()
        if (o.isInstancedMesh) {
          const local = new T.Matrix4()
          o.getMatrixAt(i, local)
          mat.multiply(local)
          if (o.instanceColor) {
            const c = new T.Color()
            o.getColorAt(i, c)
            tint.multiply(c)
          }
        }
        visit(o, mat, tint, i)
      }
    })
  }
  if (!section) {
    const frame = {
      course: { world: 'coast', sun: 2, length: 680 },
      dt: 0.2,
      samples: [[[0, 0, 32, 100, 65, 0, 0]]],
      seats: ['A'],
      scores: [[{ seat: 'A', time: null }]],
    }
    const sample = [0, 0, 32, 100, 65, 0, 0]
    sample.vx = sample.ax = 0
    const life = raceLife(frame, []).pose(0, 0, sample)
    const poses = {}
    for (const i of paints.keys()) {
      const bike = motorcycle(new T.Scene(), i, i, new T.Texture())
      const [lean, pilot] = bike.root.children
      bike.setLogo(null)
      const pose = (bank = 0, boost = 0, guard = 0, side = 0) => {
        sample.ax = -9.81 * Math.tan(bank)
        const strike = side
          ? {
              side,
              move: 'kick',
              reach: 1,
              lunge: 0,
              y: 0.84,
              z: 0.16,
              drive: 1,
              thrust: 1,
              chamber: 0,
              twist: 0,
              counter: 0,
            }
          : null
        bike.pose(
          sample,
          straight(0),
          0,
          -bank,
          {
            life,
            boost,
            guard,
            strike,
            accel: boost,
            spill: 0,
            roll: 0,
            yaw: 0,
            jolt: 0,
            pitch: 0,
            shock: 0,
          },
          straight,
          [],
          0,
        )
        bike.root.updateMatrixWorld(true)
      }
      pose()
      const head = pilot.children[0].children[1]
      await texture('suit-' + i, pilot.children[0].children[0].material.map.image, true)
      await texture('helmet-' + i, head.children[0].material.map.image, true)
      await texture('plate-' + i, lean.children[8].material.map.image)
      if (i) continue
      await texture('tyre', lean.children[9].children[0].material.map.image)
      await texture('halo', bike.root.children[2].material.map.image)
      const finish = lean.children[0].material
      await writeFinish(
        [...finish.map.image.data],
        [...finish.roughnessMap.image.data],
        [...finish.emissiveMap.image.data],
        paints,
      )
      const parts = [...pilot.children.filter((o) => o.isMesh || o === pilot.children[0]), head]
      for (const [key, args] of Object.entries({
        ride: [],
        left: [0.78],
        right: [-0.78],
        tuck: [0, 1],
        guard: [0, 0, 1],
        kickL: [0, 0, 0, -1],
        kickR: [0, 0, 0, 1],
      })) {
        pose(...args)
        const inv = pilot.matrixWorld.clone().invert()
        poses[key] = parts.map((o) => {
          const pos = vec(),
            q = new T.Quaternion(),
            s = vec()
          inv.clone().multiply(o.matrixWorld).decompose(pos, q, s)
          return [...pos.toArray(), ...q.toArray(), ...s.toArray()]
        })
      }
      pose()
      eachMesh(pilot, (o, mat, tint) => {
        let joint = o
        while (!parts.includes(joint)) joint = joint.parent
        const name = o.material.name
        const map = name === 'racing-suit' ? 'suit' : name === 'helmet-lacquer' ? 'helmet' : ''
        if (name === 'helmet-shield') tint.set('#233748')
        mesh(
          o,
          joint.matrixWorld.clone().invert().multiply(mat),
          'joint' + parts.indexOf(joint),
          map,
          tint,
          name === 'racing-suit' ? { rough: 0.59 } : {},
        )
      })
      const wheels = lean.children.filter(
        (o) => o.geometry?.attributes.machining && o.children.some((c) => c.isMesh && c.material.map),
      )
      if (wheels.length !== 2 || parts.length !== 16) throw Error('Bike rig changed')
      eachMesh(lean, (o, mat, tint) => {
        const w = wheels.find((v) => v === o || v === o.parent)
        const part = w ? (w === wheels[0] ? 'rear' : 'front') : 'body'
        const map = o.material === finish ? 'finish' : w ? 'tyre' : 'plate'
        mesh(o, (w || lean).matrixWorld.clone().invert().multiply(mat), part, map, tint)
      })
    }
    await flush('racer', poses)
    for (const [id, vehicle, cargo] of [
      ['car0'],
      ['car1'],
      ['car2'],
      ['truck', 'truck'],
      ['bus', 'bus'],
      ['tanker', 'tanker'],
      ['fruit', 'truck', 'fruit'],
      ['coil', 'truck', 'coil'],
      ['drum', 'truck', 'drum'],
    ]) {
      const scene = new T.Scene()
      const car = { s: 0, x: 0, v: -20, model: Number(id[3]) || 0, paint: 0, vehicle, cargo }
      traffic(scene, { prepare() {} }, null)([car], 100, straight, 0, [0, 3], 0, vec(0, 3, 8), [[]])
      const root = scene.children[0]
      root.rotation.set(0, 0, 0)
      eachMesh(root, (o, mat, tint) => {
        if (o.material.transparent && o.material.map) return
        const shell = !vehicle && o.material.isMeshPhysicalMaterial && !o.material.transparent
        if (shell) tint.set(0xffffff)
        mesh(o, mat, shell ? 'paint' : 'trim', materialMap(o.material), tint)
      })
      await flush(id)
    }
  }
  // Bend the trackside meshes around the real centreline on the device. A 576 m
  // strip is split into visibility sectors. The actual finish gate is separate.
  if (!section)
    for (const world of worlds) {
      if (world === 'pass') continue // same treeline, separate atmosphere and wet road
      const art = {
        arm: tile('arm'),
        district: tile('district'),
        treeline: tile('treeline'),
        village: tile('village'),
        ridge: tile('ridge'),
        soil: tile('forest'),
        canopy: tile('canopy'),
        soilNormal: tile('soilNormal'),
      }
      const group = buildRoad(
        new T.Scene(),
        { world, length: 710, bends: [], sun: 2, phase: 0, kind: 0, traffic: [], rails: [] },
        straight,
        tile('baja'),
        tile('asphalt'),
        tile('asphalt-normal'),
        [tile('cliff'), tile('cliff-normal'), tile('sand')],
        art,
        {},
      )
      const finish = []
      const hw = group.userData.hardware
      eachMesh(group, (o, mat, tint, i) => {
        if (o === group.userData.asphalt) return
        const m = o.material,
          g = o.geometry
        const s = -mat.elements[14],
          x = Math.abs(mat.elements[12])
        const n = g.attributes.position.count
        // Export the actual gantry truss, decals, signals and flags once.
        if (
          world === 'coast' &&
          ((Math.abs(s - 710) < 2 && (o === hw.supports || m.map?.image?.width > 400)) || o === hw.flags)
        ) {
          mat.elements[14] += 710
          finish.push([o, mat, 'gate', materialMap(m), tint])
          return
        }
        if (o === hw.supports || o === hw.flags || o === hw.beams) return
        if (o.isInstancedMesh && (s < 0 || s >= 576)) return
        if (
          o.isInstancedMesh &&
          ((n > 1000 && x > 33) ||
            (n > 300 && i % 3 !== 0 && o.count > 10) ||
            (n > 50 && o.count > 300 && i % 4))
        )
          return
        const map = materialMap(m)
        if (world === 'snow' && map === 'forest' && !o.isInstancedMesh) tint.set(0xe6efff)
        const glow =
          world === 'city' && map && !m.alphaTest && map !== 'sand' ? 0x9c999b : m.emissive?.getHex() || 0
        const options = { rough: m.metalness > 0.2 ? 0.42 : 0.86, metal: m.metalness > 0.2 ? 0.4 : 0, glow }
        mesh(
          o,
          mat,
          'verge',
          world === 'snow' && map === 'forest' && !o.isInstancedMesh ? '' : map,
          tint,
          options,
        )
      })
      const all = [...batches.values()]
      batches.clear()
      for (const { spec, vertices, indices } of all) {
        const sectors = new Map()
        for (let j = 0; j < indices.length; j += 3) {
          const center =
            -(
              vertices[11 * indices[j] + 2] +
              vertices[11 * indices[j + 1] + 2] +
              vertices[11 * indices[j + 2] + 2]
            ) / 3
          if (center < 0 || center >= 576) continue
          const part = String(Math.floor(center / 96))
          if (!sectors.has(part)) {
            const row = { spec: { ...spec, part }, vertices: [], indices: [], seen: new Map() }
            sectors.set(part, row)
            batches.set(batches.size, row)
          }
          const row = sectors.get(part)
          for (let k = j; k < j + 3; k++) {
            const index = indices[k]
            if (!row.seen.has(index)) {
              row.seen.set(index, row.vertices.length / 11)
              for (let l = 0; l < 11; l++) row.vertices.push(vertices[index * 11 + l])
            }
            row.indices.push(row.seen.get(index))
          }
        }
      }
      await flush(world)
      if (finish.length) {
        for (const args of finish) mesh(...args)
        await flush('finish')
      }
    }
  for (const [bytes, name] of images) if (usedMaps.has(name)) await writeImage(name, bytes)
}

async function main() {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
  try {
    const page = await browser.newPage()
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url())
      if (url.pathname === '/') return route.fulfill({ body: '<html></html>', contentType: 'text/html' })
      const file = path.resolve(root, url.pathname.slice(1))
      if (!file.startsWith(root + '/')) return route.abort()
      const expose = internals[path.basename(file)]
      if (expose)
        return route.fulfill({
          contentType: 'text/javascript',
          body: fs.readFileSync(file, 'utf8') + '\nexport { ' + expose + ' }',
        })
      return route.fulfill({ path: file })
    })
    page.on('console', (m) => {
      if (m.type() === 'error') console.error(m.text())
    })
    const save = (id, bytes) => fs.writeFileSync(path.join(out, 'moto-' + id), bytes)
    await page.exposeFunction('writeImage', (id, b64) => save(id + '.webp', Buffer.from(b64, 'base64')))
    await page.exposeFunction('writeFinish', (colors, surface, lights, paints) =>
      save('finishes.json', JSON.stringify({ colors, surface, lights, paints }) + '\n'),
    )
    await page.exposeFunction('writePack', (id, rows, poses) => {
      const data = []
      const meshes = rows.map(({ vertices, indices, ...rest }) => {
        const v = Buffer.from(vertices, 'base64'),
          i = Buffer.from(indices, 'base64')
        data.push(v, i)
        return { ...rest, count: v.length / 44, indices: i.length / 4 }
      })
      const header = Buffer.from(JSON.stringify({ meshes, poses }))
      const size = Buffer.alloc(4)
      size.writeUInt32LE(header.length)
      const pack = deflateRawSync(Buffer.concat([size, header, ...data]), { level: 9 })
      console.log(
        id,
        meshes.length,
        meshes.reduce((n, m) => n + m.count, 0),
        pack.length,
      )
      save(id + '.bin', pack)
    })
    await page.goto('http://localhost/')
    if (section !== 'ignition') await page.evaluate(exportScene, section)
    if (!section)
      for (const id of ['treeline', 'canopy', 'village', 'district', 'baja'])
        save(id + '.webp', fs.readFileSync(path.join(root, 'games/moto', id + '.webp')))
    if (!section || section === 'ignition') {
      // Rasterize the two stationary SVG layers. SwiftUI owns the live needle and LEDs.
      const read = (file) => fs.readFileSync(path.join(root, 'games/moto', file), 'utf8')
      const html = read('index.html').split('<div id="recording"')[0].split('<div id="loading">')[1]
      await page.setViewportSize({ width: 1440, height: 800 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.setContent(`<style>${read('moto.css')}${read('ignition.css')}
        *{box-sizing:border-box}body{margin:0;--mono:monospace}
        .tach,#loading-label{display:none}</style><div id="loading">${html}`)
      save('pass.jpg', await page.screenshot({ type: 'jpeg', quality: 94 }))
      await page.addStyleTag({
        content: `
        body,#loading{background:none}#loading::after,.pass,.needle,.shift-lights{display:none}
        #loading .tach{display:block;width:740px;box-shadow:none}
        .tach .check-lights{opacity:1}`,
      })
      save('dial.png', await page.locator('.tach').screenshot({ omitBackground: true }))
    }
  } finally {
    await browser.close()
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
