import * as T from '../../three.module.min.js'
import { random, clamp } from './cosmos.js'
import { colors, sites } from './inhabitants.js'
import { weather } from './climate.js'
import { fruitPoint, ripe } from './hands.js'
import { cameraFor, retina } from './eyes.js'

const pi = Math.PI,
  tau = pi * 2
function resident(scene, i) {
  const rig = new T.Group(),
    body = new T.Group()
  rig.add(body)
  scene.add(rig)
  const skin = [0xc9815b, 0xebba89][i],
    hair = [0x38211e, 0x261d1c][i]
  const cloth = colors[i]
  const ball = new T.SphereGeometry(1, 12, 9),
    tube = new T.CylinderGeometry(0.83, 1, 1, 10)
  function part(parent, shape, c, x, y, z, w, h, d) {
    const m = new T.Mesh(shape, new T.MeshStandardMaterial({ color: c, roughness: 0.96 }))
    m.scale.set(w, h, d)
    m.position.set(x, y, z)
    m.castShadow = true
    m.receiveShadow = true
    parent.add(m)
    return m
  }
  const limbs = []
  for (const side of [-1, 1]) {
    const leg = new T.Group(),
      arm = new T.Group()
    body.add(leg, arm)
    leg.position.set(side * 0.116, 0.79, 0)
    arm.position.set(side * 0.244, 1.28, 0)
    part(leg, tube, 0x3b3945, 0, -0.31, 0, 0.105, 0.65, 0.098)
    part(leg, ball, 0x493128, 0, -0.68, 0.05, 0.105, 0.102, 0.168)
    const upper = part(arm, tube, cloth, 0, 0, 0, 0.087, 1, 0.09)
    const lower = part(arm, tube, skin, 0, 0, 0, 0.062, 1, 0.067)
    const palm = part(arm, ball, skin, 0, 0, 0, 0.066, 0.066, 0.053)
    const fingers = []
    for (let j = 0; j < 4; j++)
      fingers.push(part(arm, ball, skin, (j - 1.5) * 0.028, 0, 0, 0.015, 0.047, 0.017))
    const thumb = part(arm, ball, skin, 0, 0, 0, 0.024, 0.04, 0.028)
    limbs.push({ side, arm, leg, upper, lower, palm, fingers, thumb })
  }
  part(body, ball, cloth, 0, 1.24, 0, 0.26, 0.17, 0.171)
  part(body, tube, cloth, 0, 1.05, 0, 0.246, 0.49, 0.166)
  part(body, tube, 0x75523b, 0, 0.91, 0, 0.249, 0.074, 0.169)
  part(body, tube, skin, 0, 1.4, 0, 0.083, 0.2, 0.087)
  const head = new T.Group()
  body.add(head)
  head.position.y = 1.61
  part(head, ball, skin, 0, 0, 0, 0.197, 0.236, 0.19)
  part(head, ball, hair, 0, 0.072, -0.039, 0.216, 0.217, 0.22)
  if (i % 2) part(head, ball, hair, 0, 0.242, -0.12, 0.138, 0.145, 0.145)
  for (const s of [-1, 1]) {
    part(head, ball, 0x221a21, s * 0.076, -0.013, 0.178, 0.017, 0.02, 0.013)
    part(head, ball, skin, s * 0.189, -0.019, 0.005, 0.034, 0.046, 0.035)
  }
  part(head, ball, skin, 0, -0.055, 0.19, 0.026, 0.026, 0.024)
  part(head, tube, cloth, 0, 0.131, -0.026, 0.22, 0.053, 0.218)
  const shadow = new T.Mesh(
    new T.CircleGeometry(0.47, 28),
    new T.MeshBasicMaterial({ color: 0x1d2518, transparent: true, opacity: 0.21, depthWrite: false }),
  )
  shadow.position.y = 0.038
  shadow.rotation.x = -pi / 2
  rig.add(shadow)
  const up = new T.Vector3(0, 1, 0),
    zero = new T.Vector3()
  function segment(mesh, a, b) {
    mesh.position.lerpVectors(a, b, 0.5)
    mesh.scale.y = Math.max(0.001, a.distanceTo(b))
    mesh.quaternion.setFromUnitVectors(up, b.clone().sub(a).normalize())
  }
  return {
    rig,
    head,
    animate(a, land) {
      rig.position.set(a.x, land.height(a.x, a.z), a.z)
      rig.rotation.y = a.angle
      const stride = a.walking ? Math.sin(a.step * 4.8) : 0
      body.position.y = -0.73 * a.bend
      head.rotation.x = (a.pitch * pi) / 180
      for (const { side, arm, leg, upper, lower, palm, fingers, thumb } of limbs) {
        leg.rotation.x = -1.46 * a.bend + side * 0.61 * stride * (1 - a.bend)
        const [r, f, h, g] = a[side > 0 ? 'left' : 'right'].pose
        const wrist = new T.Vector3(-r - arm.position.x, h - arm.position.y - body.position.y, f)
        const axis = wrist.clone().normalize()
        const normal = new T.Vector3(side * 0.45, -0.9, -0.65)
        normal.addScaledVector(axis, -normal.dot(axis)).normalize()
        const elbow = wrist
          .clone()
          .multiplyScalar(0.5)
          .addScaledVector(normal, Math.sqrt(Math.max(0, 0.365 ** 2 - wrist.lengthSq() / 4)))
        segment(upper, zero, elbow)
        segment(lower, elbow, wrist)
        palm.position.copy(wrist)
        thumb.position.copy(wrist).add(new T.Vector3(-side * 0.064, -0.017, 0.028))
        fingers.forEach((finger, j) => {
          finger.position.copy(wrist).add(new T.Vector3((j - 1.5) * 0.029, -0.081 + 0.062 * g, 0.047 * g))
          finger.rotation.x = -2.1 * g
        })
      }
    },
  }
}

export function ground(camp, land) {
  const scene = new T.Scene(),
    r = random(camp.seed + 173 * camp.zone)
  const sensor = retina()
  const daylight = new T.Color(0xb7dce2),
    night = new T.Color(0x182943)
  scene.background = new T.Color()
  scene.fog = new T.FogExp2(0xb6dbd4, 0.018)
  const light = new T.DirectionalLight(0xffedc4, 2.18)
  light.castShadow = true
  light.shadow.mapSize.set(1536, 1536)
  Object.assign(light.shadow.camera, { left: -31, right: 31, top: 31, bottom: -31, near: 0.5, far: 145 })
  light.shadow.normalBias = 0.025
  light.shadow.bias = -0.00022
  const ambient = new T.HemisphereLight(0xe6f5ff, 0x827649, 1.68)
  scene.add(light, ambient)
  const base = new T.Color(sites[camp.zone].tint)
  const geometry = new T.PlaneGeometry(144, 144, 248, 248)
  geometry.rotateX(-pi / 2)
  const pos = geometry.attributes.position,
    paint = []
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      z = pos.getZ(i),
      d = z - land.shore(x)
    const y = land.height(x, z)
    pos.setY(i, y)
    const patch = 0.5 + 0.31 * Math.sin(0.72 * x + 0.23 * z) + 0.19 * Math.cos(0.98 * z - 0.37 * x)
    const c = base.clone().lerp(new T.Color(0x498446), clamp(patch * 0.75))
    c.lerp(new T.Color(0xe6cc94), 1 - clamp((d - 0.7 + r() * 0.45) / 2.1)).multiplyScalar(0.78 + r() * 0.23)
    paint.push(c.r, c.g, c.b)
  }
  geometry.setAttribute('color', new T.Float32BufferAttribute(paint, 3))
  geometry.computeVertexNormals()
  const earth = new T.Mesh(geometry, new T.MeshStandardMaterial({ vertexColors: true, flatShading: true }))
  earth.receiveShadow = true
  scene.add(earth)
  const water = new T.Mesh(
    new T.PlaneGeometry(146, 146),
    new T.ShaderMaterial({
      uniforms: { t: { value: 0 }, light: { value: 1 } },
      vertexShader: `varying vec3 at;
    void main(){at=(modelMatrix*vec4(position,1.)).xyz;
    gl_Position=projectionMatrix*viewMatrix*vec4(at,1.);}`,
      fragmentShader: `uniform float t,light;
    varying vec3 at;
    void main(){
      vec2 p=at.xz;
      float chop=sin(1.7*p.x+p.y*.9+t)+.5*sin(p.x*5.5+p.y*4.1-t);
      float v=sin(p.x*2.+p.y*11.+chop*1.6+t)+sin(19.*p.y+t*2.1+sin(p.x*4.));
      v+=.15*sin(41.*p.y+chop*4.);
      float spec=pow(max(v*.47,0.),11.);
      vec3 col=mix(vec3(.07,.34,.51),vec3(.15,.69,.69),smoothstep(-28.,-8.,p.y));
      col+=v*.017+vec3(.56,.65,.58)*spec;
      col=mix(col,vec3(.64,.81,.86),smoothstep(22.,90.,distance(at,cameraPosition)));
      gl_FragColor=vec4(col*light,1.);
    }`,
    }),
  )
  water.rotation.x = -pi / 2
  scene.add(water)
  const targets = [earth, water]
  const batches = new Map(),
    crowns = []
  function add(kind, c, x, y, z, w, h, d, sway = 0) {
    if (!batches.has(kind)) batches.set(kind, [])
    const m = new T.Object3D()
    m.position.set(x, y, z)
    m.scale.set(w, h, d)
    m.rotation.set(0, r() * tau, sway)
    m.updateMatrix()
    batches.get(kind).push([m.matrix, new T.Color(c).multiplyScalar(0.75 + r() * 0.37)])
  }
  const pick = (arr) => arr[Math.floor(r() * arr.length)]
  function tree(x, z, size) {
    const y = land.height(x, z),
      h = size * 2.65
    add('trunk', 0x765138, x, y + h * 0.48, z, size * 0.17, h, size * 0.17, 0.1)
    const c = pick([0x427a44, 0x638e41, 0x2b754e, 0x467f38, 0x8d9e46])
    const begin = batches.get('leaf')?.length || 0
    for (let j = 0; j < 15; j++) {
      const a = tau * r(),
        s = size * (0.4 + 0.55 * r()),
        off = 1.28 * size * r()
      add(
        'leaf',
        c,
        x + off * Math.cos(a),
        y + h + (size - off) * 0.96,
        z + off * Math.sin(a),
        s,
        s * (camp.zone === 0 ? 0.66 : 1.04),
        s,
        0.21 * r(),
      )
    }
    if (Math.abs(x) < 29 && Math.abs(z) < 25)
      crowns.push({ at: new T.Vector3(x, y + h + 0.38 * size, z), radius: size * 1.8, begin, hidden: false })
  }
  for (const { x, z, size } of land.trees) tree(x, z, size)
  for (let j = 0; j < 180; j++) {
    const x = r() * 112 - 56,
      z = r() * 65 - 8
    if (Math.abs(x) > 25 || z > 20) tree(x, z, 1 + r() * 1.6)
  }
  for (let j = 0; j < 95; j++) {
    const a = r() * tau,
      d = 50 + r() * 36,
      x = Math.sin(a) * d,
      z = Math.cos(a) * d
    add('hill', pick([0x587f75, 0x628073, 0x7a9382]), x, -5, z, 9 + r() * 14, 9 + r() * 18, 10 + r() * 16)
  }
  for (const { x, z, size: s } of land.rocks)
    add('rock', 0x988b76, x, land.height(x, z), z, s, s * 0.78, s * 1.1)
  for (let j = 0; j < 550; j++) {
    const x = r() * 84 - 42,
      z = land.shore(x) + (j < 320 ? (r() - 0.56) * 3 : r() * 35)
    const s = 0.04 + Math.pow(r(), 3) * 0.1
    const shade = pick([0x988b76, 0x798078, 0xb99f7a])
    // Inside the accessible area only draw stones from collision geometry.
    if (Math.abs(x) > 24 || z > 20 || z < land.shore(x) - 1)
      add('rock', shade, x, land.height(x, z), z, s, s * 0.77, s * 1.15)
  }
  // Register each rooted flower at its rendered position. The seed and slot survive reloads.
  land.flowers = []
  for (let j = 0; j < 17500; j++) {
    const x = r() * 61 - 30.5,
      z = land.shore(x) + 1.7 + r() * 32,
      y = land.height(x, z)
    const s = 0.05 + r() * 0.29
    add(
      'blade',
      pick([0x7caa47, 0xa8bd4d, 0x988e36, 0x538438]),
      x,
      y + s * 0.33,
      z,
      0.037,
      s,
      0.042,
      r() * 0.8 - 0.4,
    )
    if (j % 22 === 0) {
      const shade = pick([0xffc349, 0xfff7c1, 0xe6dae8])
      const flower = { x, y: y + s * 0.75, z, shade, key: 'flower' + j }
      land.flowers.push(flower)
      add('flower', shade, x, flower.y, z, 0.063, 0.055, 0.063)
    }
  }
  for (const bush of land.bushes) {
    const { x, z } = bush,
      y = land.height(x, z)
    add('leaf', 0x63883c, x, y + 0.35, z, 0.55, 0.49, 0.54)
    for (let k = 0; k < 6; k++) {
      const point = fruitPoint(land, bush, k)
      add('fruit', 0xff5635, point.x, point.y, point.z, 0.088, 0.092, 0.088)
    }
  }
  let fruits, leaves, flowers
  for (const [kind, items] of batches) {
    const shape =
      kind === 'blade'
        ? new T.ConeGeometry(1, 1, 3)
        : kind === 'trunk'
          ? new T.CylinderGeometry(0.57, 1, 1, 7)
          : new T.IcosahedronGeometry(1, kind === 'leaf' || kind === 'hill' ? 1 : 0)
    const mesh = new T.InstancedMesh(
      shape,
      new T.MeshStandardMaterial({ flatShading: true, roughness: 1 }),
      items.length,
    )
    mesh.castShadow = ['leaf', 'rock', 'trunk'].includes(kind)
    mesh.receiveShadow = true
    items.forEach(([m, c], i) => {
      mesh.setMatrixAt(i, m)
      mesh.setColorAt(i, c)
    })
    scene.add(mesh)
    if (['rock', 'fruit', 'trunk', 'leaf', 'flower'].includes(kind)) targets.push(mesh)
    if (kind === 'flower') flowers = mesh
    if (kind === 'fruit') fruits = mesh
    if (kind === 'leaf') leaves = mesh
  }
  const loose = new T.InstancedMesh(
    new T.IcosahedronGeometry(1, 1),
    new T.MeshStandardMaterial({ roughness: 0.88, flatShading: true }),
    camp.things.length + land.flowers.length + 156,
  )
  loose.castShadow = true
  loose.receiveShadow = true
  loose.frustumCulled = false
  scene.add(loose)
  targets.push(loose)
  const fibres = camp.links.filter(([i, j]) => i === j + 1)
  const sticks = new T.InstancedMesh(
    new T.CylinderGeometry(0.85, 1, 1, 8),
    new T.MeshStandardMaterial({ flatShading: true, roughness: 0.98, color: 0x875333 }),
    fibres.length,
  )
  sticks.frustumCulled = false
  sticks.receiveShadow = true
  sticks.castShadow = true
  scene.add(sticks)
  targets.push(sticks)
  const line = new T.Object3D(),
    axis = new T.Vector3(0, 1, 0),
    vector = new T.Vector3()

  const matrix = new T.Matrix4(),
    tint = new T.Color()
  const material = { rock: 0x80756b, wood: 0x8a552a, fruit: 0xff5635 }
  function showObjects() {
    loose.count = camp.things.length
    camp.things.forEach((b, i) => {
      const r = b.material === 'wood' ? b.radius * 0.73 : b.radius
      matrix.makeScale(r, r, r).setPosition(b.x, b.y, b.z)
      loose.setMatrixAt(i, matrix)
      loose.setColorAt(i, tint.set(b.shade ?? material[b.material]))
    })
    const nodes = new Map(camp.things.map((b) => [b.id, b]))
    fibres.forEach(([i, j], k) => {
      const a = nodes.get(i),
        b = nodes.get(j)
      vector.set(b.x - a.x, b.y - a.y, b.z - a.z)
      line.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2)
      line.scale.set(0.036, vector.length() + 0.015, 0.036)
      line.quaternion.setFromUnitVectors(axis, vector.normalize())
      line.updateMatrix()
      sticks.setMatrixAt(k, line.matrix)
    })
    sticks.instanceMatrix.needsUpdate = true
    sticks.boundingSphere = null
    loose.instanceMatrix.needsUpdate = true
    if (loose.instanceColor) loose.instanceColor.needsUpdate = true
    loose.boundingSphere = null
  }
  const drops = new T.BufferGeometry()
  const spray = []
  for (let n = 0; n < 4800; n++) {
    const x = r() * 58 - 29,
      z = r() * 48 - 22,
      y = r() * 13
    spray.push(x, y, z, x, y + 20, z)
  }
  drops.setAttribute('position', new T.Float32BufferAttribute(spray, 3))
  const rain = new T.LineSegments(
    drops,
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { t: { value: 0 }, drift: { value: new T.Vector2() } },
      vertexShader: `uniform float t;uniform vec2 drift;
      void main(){
        float y=mod(mod(position.y,20.)-t,13.)+.28*step(20.,position.y);
        vec2 point=position.xz+drift*y;
        gl_Position=projectionMatrix*viewMatrix*vec4(point.x,y,point.y,1.);
      }`,
      fragmentShader: `void main(){gl_FragColor=vec4(.79,.89,1.,.33);}`,
    }),
  )
  scene.add(rain)
  const people = camp.people.map((_, i) => resident(scene, i))
  const ray = new T.Ray(),
    end = new T.Vector3(),
    hiddenMatrix = new T.Matrix4().makeScale(0, 0, 0)
  let prior = '',
    lastDetached = -1
  const previous = camp.people.map((a) => ({ ...a }))
  return {
    scene,
    angle: 0.71,
    distance: 26,
    fit: 0.86,
    people,
    dispose: sensor.dispose,
    capture(renderer, i) {
      this.draw(1, camp.tick)
      this.clearSight(null, -1)
      const shot = sensor.capture(renderer, scene, people[i], cameraFor(camp.people[i], land), targets)
      return {
        frame: shot.frame,
        project: (u, v) => {
          this.clearSight(null, -1)
          return shot.project(u, v)
        },
      }
    },
    firstPerson(renderer, i, aspect) {
      const eye = cameraFor(camp.people[i], land)
      eye.aspect = aspect
      eye.updateProjectionMatrix()
      this.clearSight(null, -1)
      people[i].head.visible = false
      try {
        renderer.render(scene, eye)
      } finally {
        people[i].head.visible = true
      }
    },
    // Cut away only the treetops between the camera and a resident.
    clearSight(camera, selected) {
      if (camera) ray.origin.copy(camera.position)
      const visible = selected < 0 ? people : [people[selected]]
      for (const crown of crowns) {
        const hidden =
          !!camera &&
          visible.some(({ rig }) => {
            end.copy(rig.position)
            end.y += 1.22
            ray.lookAt(end)
            return (
              ray.distanceToPoint(crown.at) < crown.radius &&
              ray.origin.distanceTo(crown.at) < ray.origin.distanceTo(end) + 0.5
            )
          })
        if (hidden === crown.hidden) continue
        for (let k = crown.begin; k < crown.begin + 15; k++)
          leaves.setMatrixAt(k, hidden ? hiddenMatrix : batches.get('leaf')[k][0])
        leaves.instanceMatrix.needsUpdate = true
        crown.hidden = hidden
      }
    },
    snapshot() {
      camp.people.forEach((a, i) => {
        for (const k of ['x', 'z', 'angle', 'step']) previous[i][k] = a[k]
      })
    },
    draw(fraction, seconds = performance.now() * 0.001) {
      const w = weather(land, camp.tick)
      const daylightLevel = Math.sqrt(w.light)
      scene.background.copy(night).lerp(daylight, daylightLevel)
      scene.fog.color.copy(scene.background)
      scene.fog.density = 0.018 + 0.033 * w.rain
      ambient.intensity = 0.52 + 1.63 * daylightLevel
      ambient.color.set(0x7493dc).lerp(new T.Color(0xe6f5ff), daylightLevel)
      light.intensity = 0.21 + 2.95 * Math.sqrt(w.beam)
      light.position.set(56 * w.sun.x, 56 * Math.max(0.14, w.sun.y), 56 * w.sun.z)
      rain.visible = w.rain > 0.03
      drops.setDrawRange(0, 2 * Math.round(4800 * w.rain))
      rain.material.uniforms.t.value = seconds * 7
      rain.material.uniforms.drift.value
        .set(Math.sin(w.bearing), Math.cos(w.bearing))
        .multiplyScalar(w.wind * 0.09)
      water.material.uniforms.t.value = seconds * (0.65 + w.wind * 0.22)
      water.material.uniforms.light.value = 0.32 + 0.68 * daylightLevel
      people.forEach((person, i) => {
        const old = previous[i],
          a = camp.people[i]
        const interpolate = (k) => old[k] + (a[k] - old[k]) * fraction
        const delta = a.angle - old.angle
        person.animate(
          {
            x: interpolate('x'),
            z: interpolate('z'),
            angle: old.angle + Math.atan2(Math.sin(delta), Math.cos(delta)) * fraction,
            step: interpolate('step'),
            left: a.left,
            right: a.right,
            bend: a.bend,
            pitch: a.pitch,
            action: a.action,
            walking: a.walking,
          },
          land,
        )
      })
      showObjects()
      if (lastDetached !== camp.nextId) {
        lastDetached = camp.nextId
        land.flowers.forEach((p, i) =>
          flowers.setMatrixAt(i, camp.plucked[p.key] ? hiddenMatrix : batches.get('flower')[i][0]),
        )
        flowers.instanceMatrix.needsUpdate = true
        flowers.boundingSphere = null
      }
      const visible = land.bushes
        .map((p) => {
          const slots = ripe(camp, p)
          return [0, 1, 2, 3, 4, 5].map((k) => (slots.includes(k) ? '1' : '0')).join('')
        })
        .join('')
      if (visible !== prior) {
        prior = visible
        const hide = new T.Matrix4().makeScale(0, 0, 0)
        batches.get('fruit').forEach(([m], i) => fruits.setMatrixAt(i, visible[i] === '1' ? m : hide))
        fruits.instanceMatrix.needsUpdate = true
        fruits.boundingSphere = null
      }
    },
  }
}
