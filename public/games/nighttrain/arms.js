import * as T from '/three.module.min.js'
import { velvetMaterial } from './conductor.js'
import { createGlove } from './glove.js'

const v = (x,y,z) => new T.Vector3(x,y,z)
const { sin, cos, PI, exp, sqrt } = Math
const up = v(0,1,0)
const material = (color, roughness, metalness = 0) =>
  new T.MeshStandardMaterial({color, roughness, metalness})

// The white shirt reaches inside the glove. Both follow the forearm, not the barrel.
function tailoring(parent) {
  const cuff = new T.Group()
  parent.add(cuff)
  const porcelain = material(0xe7d3b9, .77)
  const gold = material(0xd69845, .25, .82)
  const dark = material(0x1d1013, .4)
  const add = (geo, mat, x, y, z) => {
    const part = new T.Mesh(geo, mat)
    part.position.set(x,y,z)
    part.castShadow = part.receiveShadow = true
    cuff.add(part)
    return part
  }
  add(new T.CylinderGeometry(.074,.061,.088,26),dark,0,.007,0)
  add(new T.CylinderGeometry(.091,.082,.073,34),porcelain,0,.058,0)
  add(new T.CylinderGeometry(.083,.081,.005,34),gold,0,.025,0)
  const braid = new T.TorusGeometry(.111,.0036,6,32).rotateX(PI/2)
  for (const y of [.093,.106]) add(braid,gold,0,y,0)
  const pin = new T.SphereGeometry(.016,16,10).scale(1,1,.42)
  add(pin,gold,0,.054,.087)
  add(new T.SphereGeometry(.009,12,8).scale(1,1,.55),material(0x640923,.24,.53),0,.054,.093)
  return cuff
}

// Cross sections along the arm. The seam stays on the outside of the elbow as it bends.
function jacket(parent, cloth) {
  const geometry = new T.BufferGeometry()
  const profile = [
    // fractional distance relative to elbow, radius, compression of fabric
    [-.205,.012,0],[-.18,.074,0],[-.146,.110,0],[-.09,.135,.001],
    [0,.149,.002],[.06,.153,.002],[.11,.152,.003],[.18,.149,.003],
    [.25,.143,.003],[.29,.141,.006],[.33,.136,.005],[.37,.143,.007],
    [.44,.136,.005],[.54,.134,.005],[.62,.132,.006],[.67,.138,.008],
    [.7,.127,.01],[.735,.135,.009],[.78,.132,.011],[.82,.124,.013],
    [.86,.127,.012],[.90,.133,.011],[.96,.128,.009],[1,.13,.008],
    [1.06,.135,.012],[1.13,.13,.01],[1.19,.137,.008],[1.24,.128,.01],
    [1.29,.132,.005],[1.36,.126,.006],[1.46,.12,.006],[1.57,.116,.005],
    [1.66,.111,.004],[1.72,.111,.003],[1.8,.11,.002],[1.9,.11,.001],
    [1.99,.11,0],[2,.106,0],[2,.056,0]
  ]
  const n = 28, count = profile.length * (n+1)
  const xyz = new T.BufferAttribute(new Float32Array(count*3),3).setUsage(T.DynamicDrawUsage)
  const uv = [], ids = [], base = []
  for (let j=0; j<profile.length; j++) {
    const [u, radius, pleat] = profile[j]
    for (let i=0; i<=n; i++) {
      const a = 2*PI*i/n
      const fold = sin(22*u+3*cos(a-.7)) * cos(3*a+6*u) + .55*sin(5*a-7*u)
      const r = radius + pleat*fold + .002*cos(7*a+3*u) - .0025*(i===0 || i===n)
      base.push([r*cos(a), r*sin(a), fold * pleat*.5])
      uv.push(i/n, u*.7)
      const k = j*(n+1)+i
      if (j && i) ids.push(k-n-2,k-n-1,k,k-n-2,k,k-1)
    }
  }
  geometry.setAttribute('position',xyz)
  geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  geometry.setIndex(ids)
  const mesh = new T.Mesh(geometry,cloth)
  mesh.castShadow = mesh.receiveShadow = true
  mesh.frustumCulled = false
  parent.add(mesh)
  const center=v(), tangent=v(), upper=v(), lower=v(), axis=v(), across=v(), end=v()
  return function fit(shoulder, elbow, wrist) {
    upper.subVectors(elbow,shoulder)
    lower.subVectors(wrist,elbow)
    end.copy(wrist).addScaledVector(lower,-.086/lower.length())
    lower.subVectors(end,elbow)
    axis.crossVectors(upper,lower).normalize()
    // Rounded transition removes the sharp internal corner at the elbow.
    let k = 0
    for (const [s] of profile) {
      const h = s-1, d = sqrt(h*h+.017)
      const p = .5*(h-d), q = .5*(h+d)
      center.copy(elbow).addScaledVector(upper,p).addScaledVector(lower,q)
      tangent.copy(upper).lerp(lower,.5+.5*h/d).normalize()
      across.crossVectors(tangent,axis)
      for (let i=0; i<=n; i++,k++) {
        const [x,y,z] = base[k]
        xyz.setXYZ(k,
          center.x+axis.x*x+across.x*y+tangent.x*z,
          center.y+axis.y*x+across.y*y+tangent.y*z,
          center.z+axis.z*x+across.z*y+tangent.z*z)
      }
    }
    xyz.needsUpdate = true
    geometry.computeVertexNormals()
  }
}

// Two bone IK. The wrist target is computed in the weapon frame and is never
// pushed away from the grip to satisfy the elbow constraint.
export function createArm(scene, player, left = false) {
  const glove = createGlove()
  const hand = new T.Group()
  hand.add(glove.root)
  glove.root.position.copy(glove.wrist).negate()
  const mount = new T.Group()
  mount.add(hand)
  if (left) mount.scale.x = -1
  scene.add(mount)
  const cuff = tailoring(scene)
  const cloth = velvetMaterial()
  if (player) {
    cloth.color.setHex(0x161e2a)
    cloth.sheenColor.setHex(0x485065)
  }
  const fit = jacket(scene,cloth)
  const wrist = v(), elbow = v(), line = v(), pole = v(), forearm = v()
  const side = player || left ? 1 : -1
  function place(shoulder, point, rotation, curl, trigger = 0) {
    hand.position.copy(point)
    hand.quaternion.copy(rotation)
    glove.pose(curl, trigger)
    wrist.copy(point)
    if (left) wrist.x *= -1
    line.subVectors(wrist,shoulder)
    const distance = line.length()
    line.normalize()
    const a = .59, b = .535
    const center = Math.min(distance*.62,(distance*distance+a*a-b*b)/(2*distance))
    const offset = sqrt(Math.max(.012,a*a-center*center))
    pole.set(side*(player ? .87 : left ? .48 : .607),-1,player ? -.05 : .02)
    pole.addScaledVector(line,-pole.dot(line)).normalize()
    elbow.copy(shoulder).addScaledVector(line,center).addScaledVector(pole,offset)
    elbow.y = Math.max(.141, elbow.y)
    forearm.subVectors(elbow,wrist).normalize()
    cuff.position.copy(wrist)
    cuff.quaternion.setFromUnitVectors(up,forearm)
    fit(shoulder,elbow,wrist)
  }
  return {place, grip:glove.wrist, hand}
}
