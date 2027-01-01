import * as T from '/three.module.min.js'

// The campus cast is fitted to the clothes and resting posture of each Mint
// model. Index order is shared by both levels of detail and the skin weights.
const parents = [-1, 0, 1, 0, 3, 4, 1, 6, 0, 8, 9, 1, 11]
const forward = new T.Vector3()
const tau = Math.PI * 2
const phones = matchMedia('(pointer: coarse)').matches
const directory = '/games/windbell/'
async function readAsset(file) {
  const response = await fetch(directory + file + '.json')
  if (!response.ok) throw new Error(file + ' ' + response.status)
  return response.json()
}
async function texture(encoded, color = false) {
  const image = new Image()
  image.src = 'data:image/webp;base64,' + encoded
  await image.decode()
  const tex = new T.Texture(image)
  tex.flipY = false
  if (color) tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 4
  tex.needsUpdate = true
  return tex
}
export async function loadStudents(people) {
  try {
    const cast = await readAsset('student-cast')
    const entries = await Promise.all(
      people.map(async ({ name }) => {
        const entry = cast[name]
        if (!entry) return [name, null]
        try {
          entry.map = await texture(entry.color, true)
          return [name, entry]
        } catch {
          return [name, null]
        }
      })
    )
    return new Map(entries)
  } catch {
    // The original residents stay playable when the cast manifest is unavailable.
    return new Map()
  }
}

function fabric(map, normalMap = null, roughnessMap = null) {
  const material = new T.MeshStandardMaterial({
    map,
    normalMap,
    roughnessMap,
    normalScale: new T.Vector2(0.73, 0.73),
    roughness: roughnessMap ? 0.92 : 0.79,
    envMapIntensity: 1.06,
  })
  // Preserve the folds of dark clothes after the campus contrast pass.
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <map_fragment>',
        `
      #include <map_fragment>
      vec3 albedo=diffuseColor.rgb;
      float luminance=dot(albedo,vec3(.2126,.7152,.0722));
      float dark=1.-smoothstep(.016,.28,luminance);
      diffuseColor.rgb+=dark*(.48*albedo+.008);
    `
      )
      .replace(
        '#include <opaque_fragment>',
        `
      float rim=pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),3.);
      vec3 ambient=diffuseColor.rgb*.104;
      vec3 sheen=vec3(.038,.043,.058)*dark*(.16+.84*rim);
      outgoingLight+=ambient+sheen;
      #include <opaque_fragment>
    `
      )
  }
  return material
}
async function detailed(id, geometry) {
  const data = await readAsset('student-' + id)
  const [map, normal, rough] = await Promise.all([
    texture(data.color, true),
    texture(data.normalMap),
    texture(data.roughness),
  ])
  return { geo: geometry(data), material: fabric(map, normal, rough) }
}

export function student(scene, asset, height, name, geometry, marker, contact) {
  const root = new T.Group(),
    body = new T.Group()
  root.name = name
  scene.add(root)
  root.add(body, marker)
  const joints = asset.rest.map(() => new T.Bone())
  const rest = asset.rest.map((v) => new T.Vector3(...v))
  for (const [i, j] of joints.entries()) {
    const parent = parents[i]
    j.position.copy(rest[i])
    if (parent >= 0) j.position.sub(rest[parent])
    ;(joints[parent] || body).add(j)
  }
  body.updateMatrixWorld(true)
  const skeleton = new T.Skeleton(joints)
  const mesh = new T.SkinnedMesh(geometry(asset), fabric(asset.map))
  mesh.bind(skeleton, new T.Matrix4())
  mesh.boundingSphere = new T.Sphere(new T.Vector3(0, 0.5, 0), 0.75)
  mesh.castShadow = mesh.receiveShadow = true
  mesh.name = name
  body.add(mesh)
  body.scale.setScalar(height)
  const [hips, spine, head] = joints
  const shoes = [5, 10].map((index) => {
    const foot = new T.Object3D()
    foot.position.set(0, -rest[index].y, 0)
    joints[index].add(foot)
    return foot
  })
  contact(root, shoes)
  const coarse = { geo: mesh.geometry, material: mesh.material }
  let fine,
    loading = false,
    retry = 0,
    seen = 0
  function quality(camera) {
    const distance = camera.position.distanceTo(root.position)
    if (distance < (phones ? 13 : 20)) {
      forward.set(root.position.x, height * 0.56, root.position.z).project(camera)
      if (forward.z < 1 && forward.z > -1 && Math.abs(forward.x) < 1.45 && Math.abs(forward.y) < 1.55) {
        seen = performance.now()
        if (!fine && !loading && seen > retry) {
          loading = true
          detailed(asset.id, geometry)
            .then((result) => {
              fine = result
            })
            .catch(() => {
              retry = performance.now() + 30000
            })
            .finally(() => {
              loading = false
            })
        }
      }
    }
    if (fine && performance.now() - seen > 20000) {
      fine.geo.dispose()
      for (const m of [fine.material.map, fine.material.normalMap, fine.material.roughnessMap, fine.material])
        m.dispose()
      fine = null
    }
    const use = fine && distance < (phones ? 16 : 24) ? fine : coarse
    mesh.geometry = use.geo
    mesh.material = use.material
  }
  const seed = name.charCodeAt(0) % 31
  let phase = seed / 31,
    amount = 0,
    run = 0,
    prevX,
    prevZ
  // Coordinates are fractions of body height. The stance foot travels backwards
  // with respect to the hips, then clears the ground for the returning half step.
  function leg(i, side, cycle, stride, drop, sitting) {
    const thigh = joints[i],
      shin = joints[i + 1],
      ankle = joints[i + 2]
    if (sitting) {
      thigh.rotation.x = -1.49
      shin.rotation.x = 1.51
      ankle.rotation.x = -0.02
      return
    }
    const swing = cycle > 0.5
    const s = (cycle * 2) % 1
    const reach = (swing ? -Math.cos(Math.PI * s) : 1 - 2 * s) * stride * 0.25 * amount
    const lift = swing ? Math.sin(s * Math.PI) ** 2 * (0.045 + 0.078 * run) * amount : 0
    const a = rest[i].y - rest[i + 1].y,
      b = rest[i + 1].y - rest[i + 2].y
    const down = a + b - drop - lift
    const knee = Math.acos(
      T.MathUtils.clamp((down * down + reach * reach - a * a - b * b) / (2 * a * b), -1, 1)
    )
    const pitch = -Math.atan2(reach, down) - Math.atan2(b * Math.sin(knee), a + b * Math.cos(knee))
    thigh.rotation.set(pitch, 0, side * 0.005 * amount)
    shin.rotation.x = knee
    ankle.rotation.x = -pitch - knee + (swing ? 0.32 * Math.sin(s * tau) * amount : 0)
  }
  return {
    root,
    height,
    update(a, dt, t, selected, camera) {
      const [x, z] = a.pos
      const travel = prevX === undefined ? 0 : Math.hypot(x - prevX, z - prevZ)
      prevX = x
      prevZ = z
      const moving = !!(a.route.length || a.walking)
      const active = !moving && a.acting > 0
      const seated = active && a.status === '坐长椅休息'
      root.position.set(x, 0, z + (seated ? 0.39 : 0))
      const delta = a.yaw - root.rotation.y
      root.rotation.y +=
        Math.atan2(Math.sin(delta), Math.cos(delta)) * (seated || !dt ? 1 : Math.min(1, dt * 14))
      marker.visible = selected
      quality(camera)
      const blend = 1 - Math.exp(-dt * 17)
      amount += ((moving ? 1 : 0) - amount) * blend
      run += ((moving && travel > dt * 3.1 ? 1 : 0) - run) * blend
      const stride = (asset.skirt ? 0.56 : 0.78) + 0.24 * run
      if (dt && moving) phase = (phase + Math.min(0.155, travel / (stride * height))) % 1
      const sway = Math.sin(phase * tau) * amount,
        drive = Math.cos(phase * tau) * amount
      const breath = Math.sin(2.12 * t + seed)
      const span = rest[3].y - rest[5].y
      const spread = 0.25 * stride * (1 - 2 * ((phase * 2) % 1)) * amount
      const drop = span - Math.sqrt(span * span - spread * spread) + 0.005 * amount
      hips.position.y = seated ? 0.59 / height : rest[0].y - drop
      hips.position.x = rest[0].x + 0.013 * sway + 0.002 * Math.sin(t * 1.26 + seed) * (1 - amount)
      hips.rotation.set(0, -0.064 * drive, -0.019 * sway)
      spine.rotation.set(0.012 * breath + 0.11 * run + (active ? 0.04 : 0), 0.16 * drive, 0.016 * sway)
      head.rotation.set(
        0.032 * Math.sin(1.18 * t + seed) + (a.bubble > 0 ? 0.046 * Math.cos(6 * t) : 0) - 0.085 * run,
        0.13 * Math.sin(t * 0.74 + seed) * (1 - amount) - 0.079 * drive,
        0.018 * breath
      )
      for (const [side, i] of [
        [1, 3],
        [-1, 8],
      ]) {
        leg(i, side, (phase + (side < 0 ? 0.5 : 0)) % 1, stride, drop, seated)
        if (asset.hands === 'carry' || (asset.hands === 'pocket' && side > 0)) continue
        const gesture = side < 0 && a.bubble > 0 ? 0.16 + 0.065 * Math.sin(t * 6) : 0
        joints[i + 3].rotation.set(
          side * drive * (0.25 + 0.096 * run) - gesture,
          0,
          side * (0.008 + 0.025 * amount + 0.005 * breath)
        )
        joints[i + 4].rotation.x = -0.074 * amount - 0.15 * run - gesture
      }
    },
  }
}
