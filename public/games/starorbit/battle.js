import { combatSound } from './audio.js'
import * as T from '../../three.module.min.js'
import { warship, shipyard } from './shipyard.js'

const V = (...p) => new T.Vector3(...p)
const $ = (id) => document.getElementById(id)
const clamp = T.MathUtils.clamp
const glow = { transparent: true, blending: T.AdditiveBlending, depthWrite: false }
const stepTime = 0.24
const coast = 1.35
const capacity = (a) => (a.id && a.hp ? 6 + a.stats[1] * 3 : a.hp || 1)

// Archives predating spatial combat only recorded aggregate losses. Illustrate
// their routes and counts without inventing ship IDs, damage or weapon telemetry.
function formation(data, x, battle, units) {
  const tracks = [],
    steps = 48
  const groups =
    battle?.forces ||
    Object.fromEntries(
      Object.keys(data.identities)
        .map((c) => [c, units.filter((f) => f.of === c).length])
        .filter(([, n]) => n),
    )
  const moves = data.visible.filter((e) => e.kind === 'move' && e.at === x.id)
  for (const [side, [of, count]] of Object.entries(groups).entries()) {
    const own = units.filter((f) => f.of === of)
    const arrivals = moves.filter((e) => e.c === of).flatMap((e) => Array(e.num).fill(e.src))
    for (let i = 0; i < count; i++) {
      const src = arrivals[i]
      const p = data.state.stars[src]?.p
      const angle = p
        ? Math.atan2(p[2] - x.p[2], p[0] - x.p[0])
        : (side * 2 * Math.PI) / Object.keys(groups).length + 0.32
      const path = []
      for (let t = 0; t <= steps; t++) {
        const u = t / steps
        if (!battle && src == null) {
          // Stagger the patrol in orbit, leaving a full hull between neighbours.
          // Combat tracks and recorded arrivals keep their original paths.
          const row = Math.floor(i / 5)
          const r = 8.6 + row * 3.2
          const phase = angle + u * .72 + ((i % 5) - 2) * .44 + (row % 2) * .22
          path.push([r * Math.cos(phase), 2.65 + .48 * row, r * Math.sin(phase)])
          continue
        }
        const a = angle + u * (i % 2 ? -0.88 : 1.27) + ((i % 7) - 3) * 0.145
        const r =
          (src != null || battle ? 20 - 14 * Math.sin(u * 1.9) : 10 - 1.9 * u) + Math.floor(i / 7) * 1.8
        path.push([Math.cos(a) * r, 2 + (i % 3) * 0.65, Math.sin(a) * r])
      }
      const death =
        i < (battle?.lost[of] || 0) ? 24 + Math.floor((21 * (i + 1)) / battle.lost[of]) : undefined
      tracks.push({
        id: tracks.length + 1,
        vessel: battle ? null : own[i]?.id,
        ship: battle ? null : own[i]?.name,
        of,
        stats: own[i]?.stats || own[0]?.stats || [3, 3, 2, 1, 1],
        path,
        death,
        src,
      })
    }
  }
  return { tracks, steps, shots: [] }
}

function trail(stage, color) {
  const geometry = new T.BufferGeometry()
  const count = 20
  const xyz = new T.BufferAttribute(new Float32Array(count * 3), 3)
  const colors = new T.BufferAttribute(new Float32Array(count * 3), 3)
  for (let i = 0; i < count; i++) {
    new T.Color(color).multiplyScalar((1 - i / count) ** 2).toArray(colors.array, i * 3)
  }
  geometry.setAttribute('position', xyz)
  geometry.setAttribute('color', colors)
  const line = new T.Line(geometry, new T.LineBasicMaterial({ ...glow, vertexColors: true }))
  line.frustumCulled = false
  stage.add(line)
  return (sample, tick, opacity) => {
    line.visible = opacity > 0 && tick > 0
    if (!line.visible) return
    line.material.opacity = opacity
    for (let i = 0; i < count; i++) sample(Math.max(0, tick - i * 0.38)).toArray(xyz.array, i * 3)
    xyz.needsUpdate = true
  }
}

function explosion(stage, halo, camera, position, id) {
  const flare = halo(stage, 0xff9427, 7.8, 1)
  const fire = halo(stage, 0xfff1b0, 3.5, 1)
  const shock = new T.Mesh(
    new T.RingGeometry(.67, 1, 80),
    new T.ShaderMaterial({
      ...glow,
      uniforms: { energy: { value: 0 } },
      vertexShader: `varying vec2 wave;
        void main(){
          wave=position.xy;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
      fragmentShader: `varying vec2 wave; uniform float energy;
        void main(){
          float r=length(wave);
          float halo=exp(-abs(r-.952)/(.015+fwidth(r)));
          float tail=smoothstep(.67,.96,r)*(1.-smoothstep(.94,1.,r));
          gl_FragColor=vec4(mix(vec3(1.,.31,.06),vec3(1.,.91,.69),halo),energy*(.29*tail+halo));
        }`,
    }),
  )
  const debris = new T.BufferGeometry()
  const xyz = new Float32Array(60 * 3)
  for (let i = 0; i < 60; i++) {
    const theta = i * 2.399 + id,
      y = (i + 0.5) / 30 - 1,
      r = Math.sqrt(1 - y * y)
    V(r * Math.cos(theta), y, r * Math.sin(theta))
      .multiplyScalar(0.5 + ((i * 7) % 11) * 0.13)
      .toArray(xyz, i * 3)
  }
  debris.setAttribute('position', new T.BufferAttribute(xyz, 3))
  const dust = new T.Points(debris, new T.ShaderMaterial({
    ...glow,
    uniforms: { age: { value: 0 }, height: { value: 0 } },
    vertexShader: `uniform float age,height; varying float heat;
      void main(){
        vec4 p=modelViewMatrix*vec4(position,1.);
        heat=exp(-age*(1.4+length(position)));
        gl_Position=projectionMatrix*p;
        gl_PointSize=clamp(height*(.038+.082*heat)/max(.1,-p.z),1.5,22.);
      }`,
    fragmentShader: `varying float heat;
      void main(){
        float d=length(gl_PointCoord-.5);
        float spark=exp(-d*d*55.);
        vec3 tint=mix(vec3(1.,.24,.038),vec3(1.,.96,.74),heat*spark);
        gl_FragColor=vec4(tint,heat*(spark+.42*(1.-smoothstep(.0,.5,d))));
      }`,
  }))
  stage.add(shock, dust)
  for (const o of [flare, fire, shock, dust]) o.position.copy(position)
  return (p) => {
    shock.visible = flare.visible = dust.visible = fire.visible = p >= 0 && p < 1.3
    if (!flare.visible) return
    shock.quaternion.copy(camera.quaternion)
    shock.scale.setScalar(0.35 + 3.7 * p)
    shock.material.uniforms.energy.value = 1.3 * Math.exp(-4.2 * p)
    dust.scale.setScalar(0.1 + 3.2 * p)
    dust.material.uniforms.age.value = p
    dust.material.uniforms.height.value = camera.view.fullHeight * Math.min(2, devicePixelRatio)
    flare.material.opacity = 2.7 * Math.exp(-4 * p)
    fire.material.opacity = 3 * Math.exp(-7 * p)
  }
}

// A shot is [launch tick, impact tick, firing unit, target unit, applied HP loss].
// Endpoints are fixed in space, so a missile can land after the shooter dies.
const ordnance = {
  天启脉冲炮: [0xb099ff, 2.5],
  裂界重炮: [0xffbd7c, 2],
  蜂群机翼: [0x5affe4, 1.25],
  焚天光矛: [0xff9235, 4],
}

function weapons(stage, halo, ships, shots, colors, camera) {
  const up = V(0, 1, 0)
  const bolts = []
  // One light follows the strongest impact. Keep the number of lights stable
  // so scrubbing through a volley doesn't recompile the hull material.
  const spill = shots.length ? new T.PointLight(0xff9850, 0, 6) : null
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  if (spill) stage.add(spill)
  const paths = shots.map(([start, end, from, to, damage]) => {
    const a = ships.get(from),
      b = ships.get(to)
    const src = a.sample(start).clone(),
      dst = b.sample(end).clone()
    const delta = dst.clone().sub(src)
    const length = delta.length()
    const rotation = new T.Quaternion().setFromUnitVectors(up, delta.normalize())
    const incoming = delta.negate()
    b.hits.push({ end, damage, incoming })
    a.fire.push(start)
    const [color, width] = ordnance[a.weapon] || [colors[a.of], 1]
    return { start, end, src, dst, rotation, length, color, width, damage, incoming, fatal: end === b.death }
  })
  function bolt() {
    // A camera-facing ribbon with a hot core and a feathered wake. Project
    // its width in view space to keep a close shot from blanketing the ship.
    const line = new T.Mesh(new T.PlaneGeometry(1, 1), new T.ShaderMaterial({
      ...glow,
      side: T.DoubleSide,
      forceSinglePass: true,
      uniforms: { tint: { value: new T.Color() }, spread: { value: 1 } },
      vertexShader: `
        uniform float spread;
        varying vec2 trace;
        void main(){
          trace=uv;
          vec4 view=modelViewMatrix*vec4(0.,position.y,0.,1.);
          vec2 axis=modelViewMatrix[1].xy;
          vec2 lateral=vec2(-axis.y,axis.x)/max(.0001,length(axis));
          float width=clamp(-view.z*.022,.082,.36);
          view.xy+=lateral*position.x*width*spread;
          gl_Position=projectionMatrix*view;
        }`,
      fragmentShader: `
        uniform vec3 tint;
        varying vec2 trace;
        void main(){
          float u=trace.y;
          float x=(trace.x-.5)*2.;
          float profile=exp(-x*x*5.);
          float core=exp(-x*x*95.);
          float fade=smoothstep(.0,.56,u)*(1.-smoothstep(.94,1.,u));
          gl_FragColor=vec4(mix(tint,vec3(1.),core),fade*(.76*core+.54*profile));
        }`,
    }))
    stage.add(line)
    return { line, impact: halo(stage, 0xffb86c, 2.72, 1), pulse: halo(stage, 0xeeeeff, 1.85, 1) }
  }
  return (tick) => {
    let used = 0
    if (spill) spill.intensity = 0
    for (const shot of paths) {
      const { start, end, src, dst, color, length, rotation, damage } = shot
      if (tick < start || tick > end + 1.65) continue
      const { line, impact, pulse } = (bolts[used] ||= bolt())
      used++
      const t = clamp((tick - start) / (end - start), 0, 1)
      const tail = clamp(t - (shot.width > 2 ? 1 : .36), 0, 1)
      pulse.visible = line.visible = t < 1
      if (line.visible) {
        line.material.uniforms.tint.value.set(color)
        line.material.uniforms.spread.value = shot.width
        line.position.lerpVectors(src, dst, (t + tail) / 2)
        line.quaternion.copy(rotation)
        line.scale.y = length * (t - tail)
        pulse.position.lerpVectors(src, dst, t)
        pulse.material.color.set(color)
        pulse.scale.setScalar(clamp(camera.position.distanceTo(pulse.position) * .105, .48, 1.85))
      }
      impact.visible = !!damage && tick >= end
      impact.position.copy(dst)
      if (impact.visible) {
        impact.material.color.set(shot.width > 1 ? color : 0xffb86c)
        const energy = Math.exp(-2 * (tick - end))
        impact.material.opacity = 2.1 * energy
        const power = (shot.fatal ? 13 : 4) * energy
        if (!reduced.matches && power > spill.intensity) {
          spill.position.copy(dst).addScaledVector(shot.incoming, 1.15)
          spill.intensity = power
        }
      }
    }
    for (let i = used; i < bolts.length; i++) {
      const b = bolts[i]
      b.line.visible = b.pulse.visible = b.impact.visible = false
    }
  }
}

// Rebuild the local effect from its recorded impact time so seeking works in both directions.
function fieldVisual(stage, ships, field, hit, camera, halo) {
  const {src, dst, tick} = hit
  const point = ships.get(dst).sample(tick).clone()
  const toward = ships.get(src).sample(tick - 1).clone().sub(point).normalize()
  const root = new T.Group()
  stage.add(root)
  if (field.key === 'cover') {
    const shards = new T.InstancedMesh(new T.IcosahedronGeometry(1, 0),
      new T.MeshStandardMaterial({color: 0x99856f, roughness: .9, flatShading: true}), 25)
    const piece = new T.Object3D()
    root.add(shards)
    root.position.copy(point).addScaledVector(toward, 1.1)
    const spark = halo(root, '#ffcc7a', 2.5, 1)
    return t => {
      const dt = (t - tick) * stepTime
      root.visible = dt > -1.4 && dt < 1.3
      if (!root.visible) return
      const spread = Math.max(0, dt) * 2.4
      const size = Math.max(0, Math.min(1, (dt + 1.4) * 2, (1.3 - dt) * 2))
      spark.material.opacity = dt < 0 ? 0 : 2.3 * Math.exp(-6 * dt)
      for (let i = 0; i < shards.count; i++) {
        const a = i * 2.4 + dst
        const r = (.16 + i * .038) * (1 + spread)
        piece.position.set(r * Math.cos(a), r * Math.sin(a), r * Math.sin(i * 13)).addScaledVector(toward, -spread * .5)
        piece.rotation.set(a, a + dt * 3, dt * 2)
        piece.scale.set(.86, .64, 1.37).multiplyScalar((.036 + (i % 6) * .018) * size)
        piece.updateMatrix()
        shards.setMatrixAt(i, piece.matrix)
      }
      shards.instanceMatrix.needsUpdate = true
    }
  }
  const rescue = field.key === 'rescue'
  const tint = rescue ? 0x62ffb3 : field.key === 'echo' ? 0x55dfff : 0xffaf59
  const arc = new T.Mesh(new T.RingGeometry(.95, 1, 64), new T.MeshBasicMaterial({...glow, color: tint}))
  root.add(arc)
  return t => {
    const dt = (t - tick) * stepTime
    root.visible = dt >= 0 && dt < .95
    if (!root.visible) return
    root.position.copy(rescue ? ships.get(dst).sample(t) : point)
    arc.quaternion.copy(camera.quaternion)
    arc.scale.setScalar(rescue ? 1.8 - dt : .55 + dt * 2)
    arc.material.opacity = .95 - dt
  }
}

function milestones(firstShot, cues, losses, run, effects) {
  const marks = $('salvo-marks')
  marks.replaceChildren()
  const ticks = new Map()
  if (Number.isFinite(firstShot)) ticks.set(firstShot, 'launch')
  for (const a of losses) ticks.set(a.death || a.exit, 'loss')
  for (const [tick] of cues) ticks.set(tick, 'order')
  for (const {tick} of effects) ticks.set(tick, 'terrain')
  const times = [...ticks.keys()]
    .sort((a, b) => a - b)
    .map((tick) => {
      // Freeze just after the event so the shot or the explosion is already visible.
      const at = tick * stepTime + 0.1
      const dot = document.createElement('i')
      dot.className = ticks.get(tick)
      dot.style.left = (100 * at) / run + '%'
      marks.append(dot)
      return at
    })
  const prev = $('salvo-prev'),
    next = $('salvo-next')
  prev.hidden = next.hidden = !times.length
  return (age) => {
    const before = times.findLast((t) => t < age - 0.03)
    const after = times.find((t) => t > age + 0.03)
    if (prev.disabled !== (before == null)) prev.disabled = before == null
    if (next.disabled !== (after == null)) next.disabled = after == null
    return { before, after }
  }
}

function liveReport(ships, shots, teams, identities, colors, steps, cues, effects) {
  const history = []
  for (const id of teams) {
    const group = [...ships.values()].filter((a) => a.of === id && a.id)
    if (group.length)
      history.push({ time: 0, of: id, text: identities[id].nick + ' · ' + group.length + ' 艘就位' })
  }
  const name = (id) => (id ? '舰 ' + String(id).padStart(2, '0') : '星防')
  for (const {tick, id, cue} of effects) {
    const of = ships.get(id).of
    history.push({ time: tick, of, terrain: true, text: identities[of].nick + ' ' + name(id) + ' · ' + cue })
  }
  for (const [time, src, verb, dst] of cues) {
    const of = ships.get(src).of
    history.push({
      time,
      of,
      order: true,
      text: identities[of].nick + ' ' + name(src) + (verb === '转火' ? ' 转火 ' : ' 后撤 · 依托') + name(dst),
    })
  }
  for (const [, end, src, dst, damage] of shots) {
    if (!damage) continue
    const actor = ships.get(src)
    history.push({
      time: end,
      of: actor.of,
      text: identities[actor.of].nick + ' ' + name(src) + (ordnance[actor.weapon] ? ' ' + actor.weapon : '') + ' → ' + name(dst) + '  −' + damage,
    })
  }
  for (const a of ships.values()) {
    const who = identities[a.of].nick + (a.id ? ' · ' + a.ship + ' ' + String(a.id).padStart(2, '0') : '')
    if (a.death || a.exit)
      history.push({
        time: a.death || a.exit,
        of: a.of,
        critical: true,
        text: who + (a.exit ? ' 撤出' : a.id ? ' 被击毁' : ' 星防瓦解'),
      })
  }
  const rank = (r) => (r.terrain ? 3 : r.order ? 2 : r.critical ? 1 : 0)
  history.sort((a, b) => b.time - a.time || rank(b) - rank(a))
  let previous, lastStep
  return (tick) => {
    const box = $('fire-control')
    if (!box || (previous === box && lastStep === Math.floor(tick))) return
    lastStep = Math.floor(tick)
    previous = box
    box.hidden = tick >= steps + 3
    $('after-action').hidden = !box.hidden
    if (box.hidden) return
    const log = box.querySelector('.hit-feed')
    log.replaceChildren()
    for (const row of history.filter((r) => r.time <= tick).slice(0, 4)) {
      const line = document.createElement('div')
      line.style.setProperty('--c', colors[row.of])
      if (row.critical) line.className = 'critical'
      if (row.order) line.className = 'order'
      if (row.terrain) line.className = 'terrain'
      const time = document.createElement('small')
      time.textContent = '+' + (row.time * stepTime).toFixed(1) + 's'
      line.append(time, document.createTextNode(row.text))
      log.append(line)
    }
    for (const row of box.querySelectorAll('[data-track]')) {
      const a = ships.get(Number(row.dataset.track))
      row.disabled = !a.obj.visible
      row.querySelector('b').textContent = a.obj.visible
        ? a.left + ' / ' + capacity(a)
        : a.exit
          ? '已撤离'
          : '损毁'
      row.style.setProperty('--hp', a.obj.visible ? (100 * a.left) / capacity(a) + '%' : '0%')
    }
  }
}

export function theatre({ stage, halo, camera, data, x, battle, units, colors, fog }) {
  const { tracks, shots, steps } = battle?.action || formation(data, x, battle, units)
  const authentic = !!battle?.action
  const models = new Map(),
    ships = new Map()
  const docked = new Map()
  const panel = $('combat-hud')
  const first = tracks.find((a) => a.src != null) || tracks[0]
  const entry = first.path[0]
  const yaw = Math.atan2(entry[2], -entry[0])
  const run = steps * stepTime + coast
  const readouts = []
  const killFeed = tracks
    .filter((a) => a.death || a.exit)
    .sort((a, b) => (a.death || a.exit) - (b.death || b.exit))
  for (const a of tracks) {
    const points = a.path.map((p) => V(...p))
    const temp = V()
    function sample(t) {
      const i = clamp(Math.floor(t), 0, points.length - 1)
      return temp.lerpVectors(points[i], points[Math.min(i + 1, points.length - 1)], clamp(t - i, 0, 1))
    }
    const tint = colors[a.of]
    const key = [a.of, a.ship, ...a.stats].join('/')
    const compact = a.id && tracks.length > 16
    if (!models.has(key)) models.set(key, a.id ? warship(tint, a.stats, !compact, a.ship) : shipyard(tint))
    const obj = models.get(key).clone()
    obj.scale.multiplyScalar(!a.id ? 0.38 : (tracks.length > 28 ? 0.176 : 0.233) + 0.011 * a.stats[1])
    if (compact) {
      // A large battle uses light meshes except for the ship the spectator pins.
      const parts = obj.children.slice()
      obj.userData.inspect = () => {
        const full = warship(tint, a.stats, true, a.ship)
        const scale = obj.scale.clone()
        full.scale.setScalar(1)
        obj.scale.set(scale.x / 1.03, scale.y / .8, scale.z / .76)
        parts.forEach(mesh => mesh.visible = false)
        obj.add(full)
        return () => {
          obj.scale.copy(scale)
          parts.forEach(mesh => mesh.visible = true)
          obj.remove(full)
          for (const mesh of full.children) {
            mesh.geometry.dispose()
            mesh.material.dispose()
          }
        }
      }
    }
    if (a.vessel != null) docked.set(a.vessel, obj)
    obj.rotation.order = 'YXZ'
    stage.add(obj)
    const jet = halo(obj, tint, 3.9, 0.93)
    jet.position.set(-4.15, 0, 0)
    jet.visible = !!a.id
    const end = a.death || a.exit || Infinity
    const flash = a.death ? explosion(stage, halo, camera, sample(end).clone(), a.id) : null
    const line = a.id ? trail(stage, tint) : null
    const shield = new T.Mesh(
      new T.SphereGeometry(a.id ? 1.39 : 2, 28, 16),
      new T.ShaderMaterial({
        ...glow,
        uniforms: { tint: { value: new T.Color(tint) }, age: { value: 0 }, incoming: { value: V() } },
        vertexShader: `varying float edge;
          varying vec3 shell;
          void main(){
            shell=normal;
            vec4 v=modelViewMatrix*vec4(position,1.);
            edge=1.-max(0.,dot(normalize(normalMatrix*normal),normalize(-v.xyz)));
            gl_Position=projectionMatrix*v;
          }`,
        fragmentShader: `
          uniform vec3 tint,incoming;
          uniform float age;
          varying vec3 shell;
          varying float edge;
          void main(){
            float radius=length(normalize(shell)-incoming);
            float wave=radius-1.17*age;
            float rim=exp(-abs(wave)/(.027+fwidth(radius)));
            float shock=exp(-abs(wave)*6.)*(.6+.4*cos(wave*41.));
            float glow=exp(-age*1.34)*(.045+2.4*edge*edge+shock*.49+rim);
            gl_FragColor=vec4(mix(tint*1.64,vec3(.77,.91,1.),rim),glow);
          }`,
      }),
    )
    stage.add(shield)
    ships.set(a.id, { ...a, obj, sample, end, line, flash, shield, jet, hits: [], fire: [] })
  }
  const shoot = weapons(stage, halo, ships, shots, colors, camera)
  const firstShot = shots.reduce((v, s) => Math.min(v, s[0]), Infinity)
  const teams = Array.from(new Set(tracks.map((t) => t.of)))
  panel.replaceChildren()
  for (const ofc of teams) {
    const group = [...ships.values()].filter((a) => a.of === ofc)
    const who = data.identities[ofc]
    const el = document.createElement('div')
    el.style.setProperty('--c', colors[ofc])
    el.innerHTML = who.crest + '<div><strong></strong><small></small></div><b></b><i></i>'
    el.querySelector('strong').textContent = who.nick
    const tactics = [...new Set(group.filter((a) => a.id).map((a) => a.tactic))].filter(Boolean)
    const mode = (!fog || ofc === fog) && tactics.length ? ' · ' + tactics.join('/') : ''
    el.querySelector('small').textContent = who.prefix + mode
    panel.append(el)
    const size = group.filter((a) => a.id).length
    const max = group.reduce((v, a) => v + capacity(a), 0)
    readouts.push(() => {
      const count = group.filter((a) => a.id && a.obj.visible).length
      const hp = group.reduce((v, a) => v + (a.obj.visible ? a.left : 0), 0)
      const text = size ? count + ' / ' + size : '星防 ' + hp
      if (el.querySelector('b').textContent !== text) el.querySelector('b').textContent = text
      el.style.setProperty('--health', (100 * hp) / max + '%')
    })
  }
  const cues = (battle?.action?.cues || []).filter(([, id]) => !fog || ships.get(id).of === fog)
  const field = battle?.action?.field
  const effects = (field?.hits || []).map(hit => ({
    tick: hit.tick, id: hit.delta > 0 ? hit.src : hit.dst,
    cue: field.key === 'rescue' ? '抢救 · 余 1' : (hit.delta > 0 ? '增伤 +' : '抵消 ') + Math.abs(hit.delta),
    draw: fieldVisual(stage, ships, field, hit, camera, halo),
  }))
  const jump = milestones(firstShot, cues, killFeed, run, effects)
  const report = authentic ? liveReport(ships, shots, teams, data.identities, colors, steps, cues, effects) : null
  const canvas = $('hull-bars'),
    ctx = canvas.getContext('2d')
  let ratio = 0
  function drawBars(W, H, selected) {
    if (!ratio || canvas.width !== Math.round(W * ratio) || canvas.height !== Math.round(H * ratio)) {
      ratio = Math.min(2, devicePixelRatio)
      canvas.width = Math.round(W * ratio)
      canvas.height = Math.round(H * ratio)
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    }
    ctx.clearRect(0, 0, W, H)
    for (const a of ships.values()) {
      if (!a.obj.visible) continue
      if (selected && (!authentic || selected === a.obj)) continue
      const p = a.obj.position.clone().project(camera)
      if (Math.abs(p.z) >= 1) continue
      const x = Math.round(((p.x + 1) * W) / 2),
        y = Math.round(((1 - p.y) * H) / 2)
      const size = clamp((H * 1.3) / camera.position.distanceTo(a.obj.position), 10, 72)
      const w = Math.round(size * 0.84 + 6)
      const h = y + Math.round(size * (a.id ? 0.84 : 1.45))
      if (authentic && a.id && (a.cue || (W > 800 && ships.size <= 18))) {
        const label = (ordnance[a.weapon] ? a.ship + ' ' : '') + String(a.id).padStart(2, '0') + (a.cue ? ' · ' + a.cue : '')
        ctx.font = '600 11px system-ui'
        ctx.textAlign = 'center'
        const width = Math.ceil(ctx.measureText(label).width) + 8
        ctx.fillStyle = a.cue ? '#98f5df' : '#03121acc'
        ctx.fillRect(x - width / 2, h + 4, width, 15)
        ctx.fillStyle = a.cue ? '#081b2b' : colors[a.of]
        ctx.fillText(label, x, h + 15)
      }
      if (selected === a.obj || a.targeted) {
        ctx.strokeStyle = a.targeted ? '#ffc987' : colors[a.of]
        ctx.lineWidth = 1.5
        for (let i = 0; i < 4; i++) {
          ctx.beginPath()
          ctx.arc(x, y, size * 1.65, (i * Math.PI) / 2 - 0.24, (i * Math.PI) / 2 + 0.24)
          ctx.stroke()
        }
      }
      ctx.fillStyle = '#010813d9'
      ctx.fillRect(x - w / 2 - 1, h - 1, w + 2, 5)
      ctx.fillStyle = colors[a.of]
      ctx.fillRect(x - w / 2, h, Math.ceil((w * a.left) / capacity(a)), 3)
      if (a.hit && authentic) {
        ctx.font = 'bold 13px system-ui'
        ctx.textAlign = 'center'
        ctx.fillStyle = '#ffdaa1'
        ctx.fillText('−' + a.hit.damage, x, y - size * 0.75 - 5)
      }
    }
  }
  const sound = authentic && combatSound(battle.action, (id, tick) =>
    ships.get(id)?.sample(tick).clone().project(camera).x)
  function show(age, moving = false) {
    const t = age / stepTime
    if (sound) sound(t, moving)
    const bounds = new T.Box3()
    for (const a of ships.values()) {
      const { obj, sample, end, shield } = a
      a.cue = ''
      a.targeted = false
      obj.visible = t < end
      a.flash?.((t - end) * stepTime)
      a.line?.(sample, Math.min(t, end), clamp(1 - (t - end) * 0.45, 0, 1))
      if (!obj.visible) {
        shield.visible = false
        continue
      }
      const q = sample(t + 1.65)
        .clone()
        .sub(sample(t - 1.65))
      obj.position.copy(sample(t))
      if (a.id) {
        if (q.length() > 0.001) {
          obj.rotation.y = Math.atan2(-q.z, q.x)
          obj.rotation.z = Math.atan2(q.y, Math.hypot(q.x, q.z))
        }
        const next = sample(t + 3)
          .clone()
          .sub(obj.position)
        obj.rotation.x =
          next.length() > 0.01
            ? clamp(Math.sin(obj.rotation.y - Math.atan2(-next.z, next.x)) * 1.5, -0.57, 0.57)
            : 0
        a.jet.material.opacity = 0.79 + 0.2 * Math.cos(t * 3 + a.id)
      } else obj.rotation.y = t * 0.023
      a.left = a.hp || 1
      a.hit = null
      for (const hit of a.hits) {
        if (hit.end > t) break
        a.left -= hit.damage
        if (t - hit.end < 2.2 && hit.damage) a.hit = hit
      }
      shield.visible = !!a.hit
      if (a.hit) {
        shield.position.copy(obj.position)
        shield.material.uniforms.age.value = t - a.hit.end
        shield.material.uniforms.incoming.value.copy(a.hit.incoming)
      }
      if (a.id || a.fire.some((i) => Math.abs(i - t) < 8) || a.hit) bounds.expandByPoint(obj.position)
    }
    report?.(t)
    shoot(t)
    for (const update of readouts) update()
    const event = killFeed.filter((a) => t >= (a.death || a.exit)).at(-1)
    let message = t >= steps ? '本日结束' : t < firstShot ? (authentic ? '舰队接近' : '编队机动') : '交火中'
    if (event && t - (event.death || event.exit) < 5) {
      message =
        data.identities[event.of].nick +
        ' · ' +
        (event.exit ? '撤出战场' : !event.id ? '星防瓦解' : '损失一舰')
    }
    for (const [tick, id, verb, dst] of cues) {
      if (tick > t || t - tick >= 4) continue
      const a = ships.get(id)
      a.cue = verb
      if (verb === '转火') ships.get(dst).targeted = true
      const target = dst ? '舰 ' + String(dst).padStart(2, '0') : '星防'
      message = data.identities[a.of].nick + (verb === '转火' ? ' 转火 ' + target : ' · 伤舰后撤')
    }
    for (const {tick, id, cue, draw} of effects) {
      draw(t)
      if (tick > t || t - tick >= 5) continue
      const a = ships.get(id)
      a.cue = cue
      a.targeted = true
      message = field.title + ' · ' + cue
    }
    if (t >= steps + 3) {
      const claim = data.visible.find((e) => e.kind === 'claim' && e.at === x.id)
      if (battle?.lane) {
        const surviving = tracks.filter(a => !a.death)
        const passed = surviving.filter(a => !a.returned).length
        message = surviving.length ? passed + ' 艘突破 · ' + (surviving.length - passed) + ' 艘返航' : '双方全灭'
      } else if (claim) message = data.identities[claim.c].nick + '占领' + x.name
      else if (
        authentic &&
        teams.filter((c) => [...ships.values()].some((a) => a.of === c && a.obj.visible)).length > 1
      )
        message = '交战持续至次日'
      else message = '交战结束'
    }
    if ($('salvo-phase').textContent !== message) $('salvo-phase').textContent = message
    jump(age)
    $('salvo-time').value = Math.min(1000, Math.round((age / run) * 1000))
    return bounds
  }
  return {
    show,
    jump,
    drawBars,
    yaw,
    run,
    authentic,
    ship: (id) => ships.get(id)?.obj,
    vessel: (id) => docked.get(id),
    objects: [...ships.values()].map((a) => a.obj),
  }
}
