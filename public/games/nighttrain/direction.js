import * as T from '/three.module.min.js'
import { createArm } from './arms.js'
import { createConductor } from './conductor.js'

const { lerp, smoothstep } = T.MathUtils
const { sin, cos, PI, exp } = Math
const v = (x,y,z) => new T.Vector3(x,y,z)
const rotation = (x,y,z) => new T.Quaternion().setFromEuler(new T.Euler(x,y,z,'YXZ'))
const pulse = (t,a,b,c,d) => smoothstep(t,a,b) * (1-smoothstep(t,c,d))
const up = v(0,1,0)
const gunDown = [v(.018,.053,.077), v(-.018,.053,-.077)]
const gripYaw = [-.21, PI-.21]
const gripRoll = 1.56
const idle = [v(.753,.105,.628),v(-.576,.105,-.615)]
const idleAngle = [rotation(1.32,-.932,.08),rotation(1.32,2.24,.08)]
const spare = v(-.524,.105,-.68)
const spareAngle = rotation(1.32,2.59,.08)
export const FIRE = .535
export const SHOT_MS = 2380

function sights(wrist, target, cant) {
  const back = wrist.clone().sub(target).normalize()
  const right = v().crossVectors(back,up).normalize()
  const vertical = v().crossVectors(right,back)
  const basis = new T.Matrix4().makeBasis(back,vertical,right)
  return new T.Quaternion().setFromRotationMatrix(basis).multiply(rotation(cant,0,0))
}

// The weapon and the hand share a wrist pivot between pickup and release.
// The only spin on the felt starts after the fingers have let go.
export function handleGun(gun, grip, event, t, holder) {
  const actor = event?.round ? event.actor : holder
  const position = gunDown[actor].clone()
  const angle = rotation(gripRoll,gripYaw[actor],0)
  gun.userData.hammer.rotation.z = 0
  if (!event?.round) {
    gun.position.copy(position)
    gun.quaternion.copy(angle)
    return null
  }
  const rival = actor === 1
  const target = event.target === 1
  const pull = pulse(t,.475,FIRE,.593,.693)
  const recoil = smoothstep(t,FIRE,FIRE+.012)*exp(-29*Math.max(0,t-FIRE-.012)) * (event.round === 'live' ? 1 : .065)
  const raise = pulse(t,.232,.439,.617,.785)
  const take = pulse(t,.006,.148,.819,.981)
  const close = pulse(t,.115,.208,.787,.847)
  const cock = pulse(t,.273,.385,FIRE-.016,FIRE)
  gun.userData.hammer.rotation.z = -.49*cock
  position.y += .071*pulse(t,.137,.218,.778,.84)
  const wrist = grip.clone().applyQuaternion(angle).add(position)
  const hold = rival
    ? (target ? v(-.962,.753,-.105) : v(-.217,.739,-.232))
    : (target ? v(.338,.541,.533) : v(.654,.477,.425))
  const destination = target ? v(-.016,.824,-.89) : v(.014,1.024,1.92)
  const aim = sights(hold,destination, rival ? -.14 : .12)
  aim.multiply(rotation(0,0,-recoil*.127))
  hold.addScaledVector(v().subVectors(hold,destination).normalize(),.079*recoil)
  hold.y += .037*recoil
  wrist.lerp(hold,raise)
  wrist.y += .144*sin(raise*PI)
  angle.slerp(aim,raise)
  position.copy(wrist).sub(grip.clone().applyQuaternion(angle))
  gun.quaternion.copy(angle)
  gun.position.copy(position)
  if (actor !== holder && t > .853) {
    const slide = smoothstep(t,.853,1)
    gun.quaternion.copy(rotation(gripRoll,lerp(gripYaw[actor],gripYaw[holder],slide),0))
    gun.position.lerp(gunDown[holder],slide)
  }
  const hand = idle[actor].clone().lerp(wrist,take)
  hand.y += sin(PI*take)*.163 + .041*take*(1-close)
  return {
    hand, rotation:idleAngle[actor].clone().slerp(angle,take),
    curl:.20*take+.80*close, trigger:pull, raise, take,
  }
}

// The second mask is on the far side of the glass. Its gaze lags the conductor
// until the passenger looks into the window, when it turns towards the camera.
function apparition(scene, head, pane) {
  pane.material.depthWrite = false
  pane.renderOrder = -1
  const ghost = head.clone()
  ghost.position.copy(pane.localToWorld(v(.054,-.098,-.862)))
  ghost.scale.set(-.94,.94,.94)
  const glass = []
  ghost.traverse(part => {
    if (!part.isMesh) return
    const color = part.material.color.clone().lerp(new T.Color(0xa3bad7),.16)
    part.castShadow = part.receiveShadow = false
    part.material = new T.MeshLambertMaterial({
      color, transparent:true, side:T.DoubleSide, depthWrite:true, opacity:.16
    })
    glass.push(part.material)
    part.renderOrder = -1
  })
  scene.add(ghost)
  return (camera,peek,clock) => {
    ghost.lookAt(camera.position)
    ghost.rotateY(.47*(1-peek))
    ghost.rotateZ(-.205+.06*sin(clock*.71))
    for (const material of glass) material.opacity = .108 + .238*peek
  }
}

export function company(scene, gun, pane) {
  const {root,head} = createConductor()
  scene.add(root)
  const reflect = apparition(scene,head,pane)
  const player = createArm(scene,true)
  const rival = createArm(scene,false)
  const left = createArm(scene,false,true)
  const playerShoulder = v(.718,.376,2.185)
  function pose(seconds, event, t, holder, bell, ring, look, camera) {
    const shot = handleGun(gun,player.grip,event,t,holder)
    const byRival = event?.actor === 1
    const moving = shot?.raise || 0
    const reaching = byRival ? (shot?.take || ring) : 0
    const hit = event?.target === 1 && event.round === 'live' ? pulse(t,FIRE,FIRE+.043,.61,.876) : 0
    const listen = event?.action === 'peek' ? pulse(t,0,.38,.61,.99) : 0
    const breath = sin(seconds*1.72)
    reflect(camera,byRival ? 0 : listen,seconds)
    root.position.y = .005*breath
    root.rotation.set(.105+.083*reaching-.09*hit+.006*breath, -.063*reaching,.021+.009*sin(seconds*1.2))
    head.rotation.set(
      .043 + .013*breath + .147*reaching - .17*moving - .16*hit - .076*listen,
      -.06 - .37*listen - .14*reaching + .25*ring + .052*look + .041*sin(.86*seconds),
      .204 + .055*cos(seconds*.61) - .15*moving + .086*hit)
    root.updateMatrixWorld(true)
    const shoulders = [-.425,.425].map(x=>v(x,.655,0).applyMatrix4(root.matrixWorld))
    const tap = (arm, shoulder, seat) => {
      // The index finger of a relaxed glove is measured relative to the wrist.
      const q = rotation(.85,seat ? 1.62 : -1.59,.38)
      const tip = v(-.354,.088,.036).applyQuaternion(q)
      const destination = bell.clone().sub(tip)
      if (seat) destination.x = -bell.x-tip.x
      const point = (seat ? spare : idle[0]).clone().lerp(destination,ring)
      point.y += .124*sin(PI*ring)
      arm.place(shoulder,point,(seat ? spareAngle : idleAngle[0]).clone().slerp(q,ring),.2*ring)
    }
    const grip = (arm,shoulder) => arm.place(shoulder,shot.hand,shot.rotation,shot.curl,shot.trigger)
    if (shot && !byRival) grip(player,playerShoulder)
    else if (ring && !byRival) tap(player,playerShoulder,0)
    else player.place(playerShoulder,idle[0],idleAngle[0],0)
    if (shot && byRival) grip(rival,shoulders[0])
    else rival.place(shoulders[0],idle[1],idleAngle[1],0)
    if (ring && byRival) tap(left,shoulders[1],1)
    else left.place(shoulders[1],spare,spareAngle,0)
  }
  return {pose, hands:[player.hand,rival.hand,left.hand]}
}

// Dolly, focus point, vertical field of view. All views use the same world camera.
const shots = {
  seat:    [[-.031,.945,1.991], [0,.505,-.36], 51],
  reach:   [[-.286,1.006,1.48], [.136,.133,.025], 34],
  take:    [[-.46,.92,1.25], [-.231,.238,-.196], 37],
  duel:    [[-.061,1.028,1.439], [.036,.814,-.817], 41],
  rival:   [[.115,1.01,1.296], [-.056,.838,-.906], 42],
  reverse: [[-.331,.999,1.81], [.33,.751,.677], 48],
  turn:    [[-.685,1.008,1.16], [-.346,.924,-.84], 42],
  bell:    [[.166,.736,1.04], [.795,.115,.024], 32],
  peek:    [[.063,1.001,.84], [-1.175,.932,-1.107], 34],
  glance:  [[-.46,1.202,1.054], [-.16,1.001,-1.03], 37],
  reload:  [[-.052,1.197,1.014], [-.428,.079,0], 38]
}
export function direct(camera, seconds, event, t, pointer, compact) {
  const [origin, target, fov] = shots.seat
  const eye = v(...origin), at = v(...target)
  let lens = fov, roll = 0
  function push(name, amount) {
    const [pos,target,zoom] = shots[name]
    eye.lerp(v(...pos),amount)
    at.lerp(v(...target),amount)
    lens = lerp(lens,zoom,amount)
  }
  const portrait = T.MathUtils.clamp((1.26-camera.aspect)/.67,0,1)
  if (event?.round) {
    const rival = event.actor === 1
    const take = pulse(t,0,.163,.44,.58)
    const aimed = pulse(t,.231,.433,.655,.915)
    push(rival ? 'take' : 'reach',take*(1-.23*portrait))
    const name = rival ? (event.target ? 'turn' : 'rival') : (event.target ? 'duel' : 'reverse')
    push(name,aimed)
    // Reframe across the short edge so the muzzle stays in the shot on a phone.
    const narrow = aimed*portrait
    if (name === 'rival') {
      eye.x -= .075*narrow
      at.x -= .09*narrow
    } else if (name === 'reverse') {
      at.x += .41*narrow
      at.y += .025*narrow
    } else if (name === 'turn') {
      eye.z += .62*narrow
      at.x -= .16*narrow
      lens += 5*narrow
    } else {
      at.x += .1*narrow
    }
    const dt = t-FIRE
    if (dt >= 0 && event.round === 'live') {
      const hit = smoothstep(dt,0,.015)*exp(-24*Math.max(0,dt-.015))
      eye.y += .047*hit
      eye.z += .096*hit
      at.x += .043*sin(94*dt)*hit
      roll = .025*hit
    }
  } else if (event) {
    const name = event.action === 'peek' ? (event.actor ? 'glance' : 'peek') : event.action === 'ring' ? 'bell' : 'reload'
    push(name,pulse(t,0,.39,.625,1))
  }
  eye.x += pointer.x*.27 + .006*sin(2.23*seconds)
  eye.y += pointer.y*.109 + .0035*sin(4.48*seconds)
  at.x += pointer.x*.049
  at.y += pointer.y*.068
  lens += portrait*6.4
  if (compact) lens += 2.5
  camera.position.copy(eye)
  camera.lookAt(at)
  camera.rotateZ(roll + .0018*sin(2.1*seconds))
  camera.fov = lens
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  const close = event ? pulse(t,.01,.21,.72,.97) : 0
  // Briefly pick up the front sight as the conductor raises the pistol.
  // The lens settles back on the mask as the shot resolves.
  const rack = event?.round && event.actor === 1 && event.target === 0
    ? pulse(t,.315,.445,.493,.62) : 0
  const focus = lerp(camera.position.distanceTo(at),.97,rack)
  // The glass has no depth write so that the apparition can be seen through it.
  // Stop down for the frost at the edge of the inspection frame.
  const glass = event?.action === 'peek' && !event.actor
  const aperture = glass ? .0008 : event?.round ? .0033 : .00625
  return {focus, aperture:lerp(.00165,aperture,close)-.0011*rack}
}
