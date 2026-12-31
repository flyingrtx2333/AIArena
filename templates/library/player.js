'use strict'
const $ = (s) => document.querySelector(s),
  pane = $('main'),
  statusBox = $('#status'),
  clip = $('#clip'),
  seek = $('#seek')
const params = new URLSearchParams(location.search)
let record
if (self !== top) $('header').hidden = true
let boot
async function register(key, base64) {
  if (key !== record.id) return
  try {
    const data = await new Response(
      new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))])
        .stream()
        .pipeThrough(new DecompressionStream('gzip')),
    ).arrayBuffer()
    await boot(data)
  } catch (e) {
    console.error(e)
    statusBox.textContent = '载入失败，请使用支持 WebGL 2 的浏览器，并保留完整素材目录。'
  }
}
boot = async (data) => {
  const [T, { GLTFLoader }, { OrbitControls }, { RoomEnvironment }] = await lib
  const obj = record.skeleton
    ? skeletonScene(T, JSON.parse(new TextDecoder().decode(data)))
    : await new GLTFLoader().parseAsync(data, '')
  record.static = !obj.animations.some((a) => a.duration > 0)
  if (record.static) $('section').style.display = 'none'
  const gl = new T.WebGLRenderer({ antialias: true, alpha: true })
  pane.prepend(gl.domElement)
  gl.setPixelRatio(Math.min(1.7, devicePixelRatio))
  gl.toneMapping = T.ACESFilmicToneMapping
  gl.toneMappingExposure = 1.07
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(30, 1, 0.01, 200)
  const room = new RoomEnvironment(),
    pm = new T.PMREMGenerator(gl)
  scene.environment = pm.fromScene(room, 0.025).texture
  scene.environmentIntensity = 0.72
  room.dispose()
  pm.dispose()
  const controls = new OrbitControls(camera, gl.domElement)
  controls.enableDamping = true
  controls.dampingFactor = 0.12
  function sun(x, y, z, c, i) {
    const l = new T.DirectionalLight(c, i)
    l.position.set(x, y, z)
    scene.add(l)
  }
  sun(-3, 5, 3, 0xffe3bf, 2.65)
  sun(3, 2, -2, 0xc8dcff, 2.6)
  sun(1, 0.3, 3, 0xdfeaff, 0.66)
  const pivot = new T.Group()
  scene.add(pivot)
  pivot.add(obj.scene)
  const actions = obj.animations.filter((a) => a.duration > 0)
  const mixer = new T.AnimationMixer(obj.scene)
  const tick = (t) => {
    mixer.update(t)
    if (obj.update) obj.update()
  }
  let action = null,
    running = true,
    cur = 0,
    scale = 1,
    zoom = 1,
    center = new T.Vector3()
  const setPlaying = (v) => {
    $('#play').textContent = v ? '暂停' : '播放'
    running = v
  }
  actions.forEach((a, i) => clip.add(new Option(a.name, i)))
  let bones = 0,
    tri = 0
  obj.scene.traverse((o) => {
    if (o.isBone) bones++
    if (o.isMesh) {
      o.frustumCulled = false
      tri += (o.geometry.index || o.geometry.attributes.position).count / 3
    }
  })
  $('#facts').textContent = record.static
    ? '静态网格　·　' + Math.floor(tri).toLocaleString() + ' 三角面'
    : record.skeleton
      ? actions.length + ' 个动作　·　' + obj.count + ' 根源骨骼　·　30 fps'
      : actions.length +
        ' 个动作　·　' +
        bones +
        ' 根骨骼　·　' +
        Math.floor(tri).toLocaleString() +
        ' 三角面'
  const fit = () => {
    const flying = !record.static && /dragon|wyvern/.test(record.id)
    const humanoid = /^grab3d-(?!arabian-horse|arctic-wolf)|UAL/.test(record.id)
    const back = new T.Vector3(
      ...(record.section === '城堡与地牢'
        ? [0.73, 0.58, 1]
        : record.static
          ? [0.32, 0.14, 1]
          : flying
            ? [1.2, 0.25, 0.65]
            : humanoid
              ? [0.33, 0.12, 1]
              : [0.76, 0.25, 1]),
    ).normalize()
    const right = new T.Vector3().crossVectors(camera.up, back).normalize(),
      up = new T.Vector3().crossVectors(back, right)
    const v = new T.Vector3(),
      wp = new T.Vector3(),
      local = new T.Vector3(),
      bb = new T.Box3()
    const samples = action ? (record.skeleton ? 16 : 7) : 1,
      old = action?.time || 0,
      points = []
    for (let sample = 0; sample < samples; sample++) {
      if (action) {
        action.time = (sample / samples) * action.getClip().duration
        tick(0)
      }
      pivot.updateMatrixWorld(true)
      pivot.traverse((o) => {
        if (!o.isMesh) return
        const count = o.geometry.attributes.position.count,
          stride = Math.max(1, Math.floor(count / 3800))
        for (let j = 0; j < count; j += stride) {
          o.getVertexPosition(j, wp).applyMatrix4(o.matrixWorld)
          local.set(wp.dot(right), wp.dot(up), wp.dot(back))
          bb.expandByPoint(local)
          points.push(local.x, local.y, local.z)
        }
      })
    }
    if (action) {
      action.time = old
      tick(0)
    }
    bb.getCenter(v)
    scale = bb.getSize(wp).length() || 1
    center.copy(right).multiplyScalar(v.x).addScaledVector(up, v.y).addScaledVector(back, v.z)
    let dist = 0
    const tan = Math.tan(T.MathUtils.degToRad(camera.fov / 2)),
      top = camera.aspect < 1 ? 1.55 : 1.22
    for (let k = 0; k < points.length; k += 3) {
      const width = (Math.abs(points[k] - v.x) / camera.aspect) * 1.16
      const ht = Math.abs(points[k + 1] - v.y) * top
      dist = Math.max(dist, points[k + 2] - v.z + Math.max(width, ht) / tan)
    }
    controls.minDistance = 0.1 * scale
    controls.maxDistance = Math.max(dist * 3, 15 * scale)
    camera.near = scale * 0.005
    camera.far = scale * 200
    camera.updateProjectionMatrix()
    if (flying && camera.aspect > 1.3) {
      center.addScaledVector(right, -0.1 * scale)
      dist *= 1.08
    }
    controls.target.copy(center)
    camera.position.copy(center).addScaledVector(back, dist)
    controls.update()
  }
  const resize = () => {
    const w = pane.clientWidth,
      h = pane.clientHeight
    gl.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
  }
  const activate = () => {
    mixer.stopAllAction()
    cur = 0
    action = mixer.clipAction(actions[Number(clip.value)])
    action.reset().play()
    tick(0)
    fit()
    setPlaying(true)
  }
  resize()
  new ResizeObserver(() => {
    resize()
    fit()
  }).observe(pane)
  const first = record.skeleton
    ? actions.findIndex((a) => /Male2_G1_|1H_Melee_Attack_Stab/.test(a.name))
    : actions.findIndex((a) => /^(Idle|Idle_Loop|Survey|Sword_Idle_Loop|Melee_1H_Idle)$/i.test(a.name))
  if (!actions.length) {
    clip.add(new Option('静态姿态', '0'))
    clip.disabled = seek.disabled = $('#play').disabled = true
    setPlaying(false)
    fit()
  } else {
    clip.value = String(Math.max(0, first))
    activate()
  }
  clip.onchange = activate
  $('#reset').onclick = fit
  $('#play').onclick = () => setPlaying(!running)
  seek.oninput = () => {
    setPlaying(false)
    action.time = ((action.getClip().duration - 0.00001) * Number(seek.value)) / 1000
    tick(0)
  }
  addEventListener('keydown', (e) => {
    if (action && e.code === 'Space' && e.target === document.body) {
      e.preventDefault()
      setPlaying(!running)
    }
  })
  if (record.static) {
    let dirty = true
    const draw = () => {
      if (dirty) {
        dirty = false
        controls.update()
        gl.render(scene, camera)
      }
    }
    const mark = () => {
      dirty = true
      requestAnimationFrame(draw)
    }
    controls.addEventListener('change', mark)
    new ResizeObserver(mark).observe(pane)
    $('#reset').onclick = () => {
      fit()
      mark()
    }
    draw()
    statusBox.textContent = ''
    document.body.dataset.ready = 'ok'
    return
  }
  let last = performance.now()
  function update(t) {
    let dt = Math.min(0.07, (t - last) * 0.001)
    last = t
    if (action) {
      if (running) tick(dt * Number($('#speed').value))
      let dur = action.getClip().duration
      cur = action.time
      seek.value = Math.round((cur / dur) * 1000)
      $('#clock').textContent = cur.toFixed(2) + ' / ' + dur.toFixed(2) + ' s'
    }
    controls.update()
    gl.render(scene, camera)
    requestAnimationFrame(update)
  }
  update(last)
  statusBox.textContent = ''
  document.body.dataset.ready = 'ok'
}
async function openModel() {
  const response = await fetch('detail?' + params)
  if (!response.ok) throw Error('读取素材失败')
  const item = await response.json()
  const id = item.viewer || item.id
  record = {
    id,
    section: item.kind === '场景' ? '城堡与地牢' : item.kind,
    skeleton: ['accad_male2_fighting', 'kaykit_weapons'].includes(id),
    static: item.collection === '中世纪' && !item.clips?.length,
  }
  $('h1').textContent = item.name
  $('#source').textContent = item.author || item.filename
  if (item.source) $('#source').href = item.source
  $('#license').textContent = item.license
  if (item.license_url) $('#license').href = item.license_url
  if (record.skeleton) {
    const loader = document.createElement('script')
    loader.src = id + '.js'
    loader.onerror = () => (statusBox.textContent = '动作文件读取失败')
    document.body.append(loader)
  } else {
    if (item.ext !== 'glb') throw Error('不支持此格式')
    const res = await fetch('file?' + new URLSearchParams({ id: item.id, version: item.version }))
    if (!res.ok) throw Error('读取失败')
    await boot(await res.arrayBuffer())
  }
}
openModel().catch(() => (statusBox.textContent = '无法预览，请检查模型文件或 WebGL 2 支持。'))
