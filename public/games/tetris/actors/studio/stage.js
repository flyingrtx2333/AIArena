import * as T from '../../../../three.module.min.js'
import { joint, ink, clamp } from './mesh.js'
import { design } from './designs.js'
import { arm } from './arms.js'
import { face } from './face.js'
import { hair } from './hair.js'
import { costume } from './wardrobe.js'
import { createMotion } from '../dynamics.js'
import { perform } from '../performance.js'
import cast from '../cast.json' with { type: 'json' }

const turn = new T.Matrix4()
// The legacy actor frame uses downward Y. Change basis once before composing
// the relative head pose. Do not accumulate rotations between replay samples.
function orient(target, m) {
  turn.set(m[0], -m[3], m[6], 0, -m[1], m[4], -m[7], 0, m[2], -m[5], m[8], 0, 0, 0, 0, 1)
  target.setFromRotationMatrix(turn)
}

export function puppet(name) {
  const d = design(name),
    mat = ink()
  const root = new T.Group()
  const chest = joint(root, 'spine', 0, -3.48, 0)
  const body = joint(chest, 'body', 0, 3.48, 0)
  const neck = joint(body, 'neck', 0, -0.56, 0)
  const head = joint(neck, 'head', 0, 0.56, 0)
  const paint = face(head, d, mat)
  const locks = hair(head, d, mat)
  costume(body, d, mat)
  const hands = [arm(body, -1, d, mat), arm(body, 1, d, mat)]
  const index = cast.findIndex((x) => x.key === name)
  let last, motion, previousTurn
  const signs = ['wave', 'wave']
  const facing = new T.Quaternion(),
    counter = new T.Quaternion(),
    inverse = new T.Matrix4()

  function update(actor, now, slot) {
    const { current: cue, view = {} } = actor
    const time = now / 1000
    const dt = (now - last) / 1000
    const reset = !motion || dt <= 0 || dt > 0.24 || cue.turn < previousTurn || cue.turn > previousTurn + 1
    if (reset) motion = createMotion(name)
    motion.advance(reset ? 0 : dt)
    previousTurn = cue.turn
    last = now
    const p = perform(cue, now, actor.attention, index, slot, cast[index]?.energy || 1, motion)
    if (view.face) Object.assign(p, view.face)
    paint(p)
    root.rotation.y = view.yaw ?? (actor.side ? -0.28 : 0.28)
    chest.position.y = -3.48 + (360 - p.waist[1]) * 0.0065
    orient(chest.quaternion, p.chest)
    orient(facing, p.skull)
    neck.quaternion.copy(chest.quaternion).invert().multiply(facing)
    neck.rotateY((view.look || 0) + 0.078 * p.eye[1])
    locks.rotation.z = clamp((p.locks[2] + p.locks[3]) * 0.0012, -0.057, 0.057)
    locks.rotation.x = clamp(p.swing[0] * 0.22, -0.048, 0.048)
    counter.copy(neck.quaternion).invert()
    locks.children[0].material.uniforms.counter.value.setFromMatrix4(inverse.makeRotationFromQuaternion(counter))
    const delay = cue.effect === 'hit' ? cue.impact : 0
    const age = cue.start == null ? Infinity : ((now - cue.start) * 0.001 - delay) * cue.rate
    const saluting = cue.greeting?.strength
    const reacting = age >= 0 && age < 0.74
    const gesture = saluting
      ? 'wave'
      : cue.outcome === 'win'
        ? 'v'
        : reacting && cue.effect === 'attack'
          ? 'point'
          : reacting && ['clear', 'block', 'hit'].includes(cue.effect)
            ? 'fist'
            : 'idle'
    const sign = view.hand ?? gesture
    for (let i = 0; i < 2; i++) {
      const active = sign !== 'idle' && (sign === 'fist' || view.both || i === Number(actor.side === 1))
      const strength = view.amount ?? (saluting || 1)
      const amount = motion.follow('arm' + i, active ? strength : 0, 0.107)
      if (active || amount < 0.02) signs[i] = sign
      hands[i](time, p.shoulders[i] * 0.0055, amount, signs[i])
    }
  }
  return {
    name,
    root,
    update,
    dispose() {
      root.traverse((o) => {
        if (!o.isMesh) return
        o.geometry.dispose()
        if (o.material !== mat) {
          o.material.uniforms.paint.value?.dispose()
          o.material.dispose()
        }
      })
      mat.dispose()
    },
  }
}

// Render every active seat into a shared depth buffer with disjoint viewports.
// The compositing pass inks silhouettes and depth breaks, including fingers
// in front of clothing. Interior facial features stay in the painted layer.
export function createStage(canvas) {
  const renderer = new T.WebGLRenderer({ canvas, alpha: true, preserveDrawingBuffer: true })
  renderer.setClearColor(0, 0)
  const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-2.4, 2.4, 2, -4.5, 0.1, 20)
  camera.position.z = 10
  const target = new T.WebGLRenderTarget(1, 1, { depthTexture: new T.DepthTexture(1, 1) })
  const pass = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      uniforms: {
        image: { value: target.texture },
        depth: { value: target.depthTexture },
        pixel: { value: new T.Vector2() },
      },
      vertexShader: `varying vec2 tc;void main(){tc=uv;gl_Position=vec4(position.xy,0.,1.);}`,
      fragmentShader: `
      varying vec2 tc;
      uniform vec2 pixel;
      uniform sampler2D image,depth;
      vec4 sampleColor(vec2 uv){
        vec4 c=texture2D(image,uv);
        float z=texture2D(depth,uv).r;
        vec2 dx=vec2(pixel.x,0.),dy=vec2(0.,pixel.y);
        float farZ=max(max(texture2D(depth,uv+dx).r,texture2D(depth,uv-dx).r),
                       max(texture2D(depth,uv+dy).r,texture2D(depth,uv-dy).r));
        float edge=smoothstep(.004,.011,farZ-z);
        c.rgb=mix(c.rgb,c.rgb*vec3(.46,.4,.53)+vec3(.04,.024,.061),edge);
        return c;
      }
      void main(){
        vec2 d=pixel*.5;
        gl_FragColor=.25*(sampleColor(tc-d)+sampleColor(tc+d)+sampleColor(tc+vec2(d.x,-d.y))+sampleColor(tc+vec2(-d.x,d.y)));
      }`,
    }),
  )
  pass.frustumCulled = false
  const seats = []
  function clearSeat(i) {
    const old = seats[i]
    if (!old) return
    scene.remove(old.root)
    old.dispose()
    seats[i] = null
  }
  function render(actors, now, w, h) {
    const cols = Math.max(1, Math.ceil(Math.sqrt(actors.length)))
    const rows = Math.ceil(actors.length / cols)
    for (let i = 0; i < seats.length; i++) {
      const a = actors[i],
        old = seats[i]
      if (old && (!a || old.name !== a.name || old.id !== a.id)) clearSeat(i)
    }
    seats.length = actors.length
    if (!actors.length) {
      target.setSize(1, 1)
      return
    }
    if (canvas.width !== cols * w || canvas.height !== rows * h) renderer.setSize(cols * w, rows * h, false)
    const k = cols * w * rows * h <= 1450000 ? 2 : 1
    target.setSize(cols * w * k, rows * h * k)
    pass.material.uniforms.pixel.value.set(1 / target.width, 1 / target.height)
    renderer.setRenderTarget(target)
    renderer.setClearColor(0, 0)
    renderer.autoClear = false
    renderer.clear()
    actors.forEach((a, i) => {
      if (!a) return
      if (!seats[i]) {
        const rig = puppet(a.name)
        rig.id = a.id
        seats[i] = rig
        scene.add(rig.root)
      }
      const rig = seats[i]
      rig.update(a, now, i)
      rig.root.visible = true
      const x = (i % cols) * w,
        y = Math.floor(i / cols) * h
      a.studioRect = [x, y, w, h]
      const height = 6.53 / (a.view?.zoom || 1),
        width = (w / h) * height
      camera.top = a.view?.top ?? 1.945
      camera.bottom = camera.top - height
      camera.left = -width / 2
      camera.right = width / 2
      camera.updateProjectionMatrix()
      renderer.setViewport(x * k, (canvas.height - y - h) * k, w * k, h * k)
      renderer.render(scene, camera)
      rig.root.visible = false
    })
    renderer.setRenderTarget(null)
    renderer.setViewport(0, 0, canvas.width, canvas.height)
    renderer.clear()
    renderer.render(pass, camera)
  }
  return {
    render,
    dispose() {
      seats.forEach((_, i) => clearSeat(i))
      pass.geometry.dispose()
      pass.material.dispose()
      target.dispose()
      renderer.dispose()
    },
  }
}
