import * as T from '/three.module.min.js'

export const MUZZLE_X = -.55

const tau = Math.PI * 2
const V = (x,y,z=0) => new T.Vector3(x,y,z)
const steel = 0x48536b, blue = 0x2b344b, gold = 0xffcd77, bronze = 0xb96f2d
const ebony = 0x180d14, enamel = 0x761a20, ivory = 0xffe8c5

// Bake fine striations into mipmapped textures: the grain follows the metal
// through a roll of the wrist and filters out on the far side of the table.
const surfaces = new Map()
function surface(handle) {
  if (surfaces.has(handle)) return surfaces.get(handle)
  const n = 256, albedo = new Uint8ClampedArray(n*n*4), relief = new Uint8ClampedArray(n*n*4)
  let seed = 9497
  const noise = () => ((seed = (1664525*seed+1013904223)>>>0)/4294967296)-.5
  const {sin,cos,pow} = Math
  for (let y=0;y<n;y++) {
    const stripe = noise(), phase = noise()*tau, v = y*tau/n
    for (let x=0;x<n;x++) {
      const i = (y*n+x)*4, u = x*tau/n
      const speck = noise()
      if (handle) {
        const flow = v+.29*sin(2*u+sin(v))+.09*sin(6*u+3*v)
        const veins = pow(.5+.5*cos(18*flow+1.6*sin(4*flow)),9)
        const tooth = cos(44*flow+sin(7*u))*cos(23*u-41*v)
        const stain = .26+.12*sin(4*flow)+.42*veins+.09*tooth+.08*speck
        albedo.set([255-17*stain,255-54*stain,255-88*stain,255],i)
        relief.set([125+29*veins+14*tooth+18*speck,183+54*stain+19*speck,0,255],i)
      } else {
        const brush = stripe*(.68+.32*cos(3*u+phase))+.19*speck
        const scuff = pow(.5+.5*sin(9*u+75*v+sin(2*v)),30)*pow(.5+.5*cos(3*u-4*v),5)
        const polish = cos(2*u+sin(4*v))*sin(6*v+sin(3*u))
        const tone = 219+40*brush+14*polish+38*scuff
        albedo.set([tone,tone,tone,255],i)
        relief.set([128+77*brush-64*scuff,195+63*brush-26*polish+58*scuff,0,255],i)
      }
    }
  }
  function texture(data) {
    const map = new T.DataTexture(new Uint8Array(data.buffer),n,n)
    map.wrapS = map.wrapT = T.RepeatWrapping
    map.generateMipmaps = true
    map.minFilter = T.LinearMipmapLinearFilter
    map.magFilter = T.LinearFilter
    map.anisotropy = 4
    map.needsUpdate = true
    return map
  }
  // Three samples bump from R and roughness from G.
  const map = texture(albedo), bumpMap = texture(relief)
  const maps = {map,bumpMap,roughnessMap:bumpMap}
  surfaces.set(handle,maps)
  return maps
}

// Batch the relief, inlays and plates by finish, including their individual patinas.
function finish(parent, material, handle=false) {
  const position = [], normal = [], color = [], uv = [], index = []
  function add(g, tint, variation) {
    const a = g.attributes, base = position.length / 3
    const c = new T.Color(tint)
    for (let i = 0; i < a.position.count; i++) {
      const x = a.position.getX(i), y = a.position.getY(i), z = a.position.getZ(i)
      const nx = a.normal.getX(i), ny = a.normal.getY(i), nz = a.normal.getZ(i)
      const v = variation ? variation(x,y,z,i) : 1
      position.push(x * .001, y * .001, z * .001)
      normal.push(nx,ny,nz)
      if (handle) uv.push((x-.48*y-.12*z)/284,(.56*x+y+.55*z)/126)
      else uv.push((x-.07*z)/184,(y+.44*z)/86)
      // Worn bluing exposes a thin silver edge on bevels and the muzzle lip.
      const wear = (tint===steel || tint===blue) ?
        .13*(Math.abs(nx)+Math.abs(ny)+Math.abs(nz)-1)+.105*Math.max(0,-nx) : 0
      color.push((c.r+wear)*v,(c.g+wear)*v,(c.b+wear)*v)
    }
    for (let i = 0; i < (g.index?.count ?? a.position.count); i++) index.push(base + (g.index ? g.index.getX(i) : i))
    g.dispose()
  }
  add.build = () => {
    const g = new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(position,3))
    g.setAttribute('normal',new T.Float32BufferAttribute(normal,3))
    g.setAttribute('color',new T.Float32BufferAttribute(color,3))
    g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
    g.setIndex(index)
    const mesh = new T.Mesh(g,material)
    mesh.castShadow = mesh.receiveShadow = true
    parent.add(mesh)
  }
  return add
}

function metalwork(parent) {
  const base = finish(parent,new T.MeshPhysicalMaterial({
    ...surface(false), vertexColors:true, metalness:.87, roughness:.34,
    anisotropy:.42, bumpScale:.00027,
  }))
  const gilt = finish(parent,new T.MeshStandardMaterial({
    ...surface(false), vertexColors:true, metalness:.91, roughness:.255, bumpScale:.00011,
  }))
  const add = (g,tint,variation) => (tint===gold || tint===bronze ? gilt : base)(g,tint,variation)
  add.build = () => { base.build(); gilt.build() }
  return add
}

function outline(commands) {
  const shape = new T.Shape()
  shape.moveTo(...commands[0])
  for (const row of commands.slice(1)) {
    if (row.length === 2) shape.lineTo(...row)
    else shape.bezierCurveTo(...row)
  }
  return shape
}
function plate(add,tint,shape,half,bevel=1.5) {
  const g = new T.ExtrudeGeometry(shape,{
    depth:2*(half-bevel),curveSegments:14,bevelThickness:bevel,bevelSize:bevel,bevelSegments:3
  })
  add(g.translate(0,0,bevel-half),tint,(_x,_y,z)=>.65+.35*Math.abs(z)/half)
}
function line(add,tint,points,r=1,steps=14) {
  const path = new T.CatmullRomCurve3(points)
  add(new T.TubeGeometry(path,steps,r,6,false),tint)
}
function dome(add,tint,x,y,z,w,h=w,d=w) {
  add(new T.SphereGeometry(1,16,10).scale(w,h,d).translate(x,y,z),tint)
}
function ring(add,tint,x,y,z,r,t) {
  add(new T.TorusGeometry(r,t,6,36).translate(x,y,z),tint)
}

// A closed cross-section swept along a flowing silhouette. The same parameterization
// places fine inlays directly on the curved surface instead of floating decals.
function skin(add,tint,at,rows,cols,variation) {
  const p = [], indices = []
  for (let i=0; i<=rows; i++) {
    for (let j=0; j<cols; j++) {
      p.push(...at(i/rows,j*tau/cols).toArray())
      if (!i) continue
      const a = (i-1)*cols+j, b = (i-1)*cols+(j+1)%cols
      indices.push(a,a+cols,b+cols,a,b+cols,b)
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(p,3))
  g.setIndex(indices)
  g.computeVertexNormals()
  add(g,tint,variation)
}

function barrel(metal) {
  function lathe(tint,profile,relief=()=>0) {
    skin(metal,tint,(u,a)=>{
      const [x,r] = profile[Math.round(u*(profile.length-1))]
      const radius = r + relief(x,a)
      return V(x,Math.sin(a)*radius,Math.cos(a)*radius)
    },profile.length-1,64)
  }
  lathe(ebony,[[-474,.01],[-474,21],[-549,21]])
  lathe(blue,[[-549,20.8],[-550,22],[-550,27],[-549,28],[-544,28]])
  const at = (x,a) => {
    const t = (x+550)/610
    return 27 + 15*t*t - 2.6*Math.pow(Math.sin(4*a),4)*Math.sin(Math.PI*t)
  }
  lathe(steel,[[-546,0],[-510,0],[-440,0],[-350,0],[-265,0],[-166,0],[-80,0],[20,0],[56,0]],at)
  for (const [x,r,w] of [[-547,28,5],[-540,28,15],[-524,28,4],[-115,36,4],[21,41.3,7]]) {
    lathe(w===15 ? steel : gold,[[x,r-2],[x,r],[x+1,r+1],[x+w-1,r+1],[x+w,r],[x+w,r-2]])
  }
  for (let i=0;i<24;i++) {
    const a = i*tau/24
    const pt=(x,t)=>V(x,29*Math.sin(t),29*Math.cos(t))
    line(metal,gold,[pt(-539,a),pt(-533,a+.13),pt(-526,a),pt(-533,a-.13),pt(-539,a)],.8,8)
  }
  // Slender gilded ribs and a plume of chased metal mirrored across the barrel.
  for (const side of [0,Math.PI]) {
    for (const s of [-1,1]) {
      function filigree(points,r) {
        line(metal,gold,points.map(([x,angle])=>{
          const a = side+s*angle, radius = at(x,a)+.6
          return V(x,Math.sin(a)*radius,Math.cos(a)*radius)
        }),r)
      }
      filigree([[-519,.79],[-320,.79],[-117,.79],[-13,.79],[23,.65]],.8)
      filigree([[-222,0],[-155,.075],[-117,.34],[-87,.46],[-72,.29],[-79,.15],[-86,.24]],1.35)
      filigree([[-194,.02],[-154,.23],[-147,.4],[-172,.31],[-194,.02]],1)
      filigree([[-149,.09],[-126,.11],[-119,.18],[-121,.29],[-149,.09]],1.2)
      filigree([[-110,.04],[-103,.21],[-95,.28],[-101,.11],[-110,.04]],1)
      filigree([[-97,.035],[-56,.11],[-41,.37],[-16,.51],[-4,.34],[-22,.15],[-25,.31]],1.3)
      filigree([[-60,.11],[-45,.04],[-25,.12],[-40,.17],[-60,.11]],1)
      filigree([[-45,.38],[-47,.49],[-63,.57],[-56,.42],[-45,.38]],1.1)
    }
  }
}

function body(metal,wood) {
  const frame = outline([
    [-109,-30],[-102,20],[-65,28,5,36,40,45],[75,60,102,43,130,41],
    [153,40,202,56,235,37],[226,21,217,0,229,-21],
    [182,-42,119,-37,83,-43],[52,-45,29,-57,26,-64],
    [17,-74,-6,-66,-10,-54],[-31,-24,-58,-35,-83,-46],[-98,-52,-108,-43,-109,-30]
  ])
  plate(metal,steel,frame,28,3)
  const lock = outline([
    [18,-62],[31,-37,55,-32,53,2],[51,23,39,33,31,42],
    [90,62,97,35,134,41],[161,35,155,-17,138,-35],
    [91,-37,48,-34,23,-64],[20,-66,17,-65,18,-62]
  ])
  plate(metal,blue,lock,40,2)
  const stock = outline([
    [146,37],[180,37,213,46,237,31],[227,24,214,0,217,-20],
    [191,-31,171,-32,145,-33],[158,-17,163,23,146,37]
  ])
  plate(wood,enamel,stock,36)
  const guard = outline([
    [112,-33],[118,-54,116,-85,138,-94],[162,-107,222,-98,232,-72],
    [239,-58,230,-42,216,-26],[203,-29],[226,-41,236,-55,226,-72],
    [217,-94,164,-100,142,-89],[120,-79,121,-47,142,-34]
  ])
  plate(metal,gold,guard,11,1)
  plate(metal,gold,outline([
    [155,-34],[193,-44,199,-69,181,-82],[179,-80],
    [192,-58,168,-45,148,-38]
  ]),7,1.5)
  for (const side of [1,-1]) {
    const trim = (tint,pts,z,r) => line(metal,tint,pts.map(([x,y])=>V(x,y,z*side)),r,pts.length*3)
    trim(gold,[[23,-59],[55,-20],[57,8],[38,41],[77,46],[132,37],[147,24],[147,-13],[137,-31],[74,-37],[41,-44],[23,-59]],40.2,1.45)
    trim(gold,[[155,33],[202,37],[232,30],[213,-17],[183,-26],[152,-29],[161,5],[155,33]],36,1.65)
    trim(gold,[[158,-19],[182,-22],[193,-12],[187,0],[173,0],[176,-10],[185,-9]],36.5,1.6)
    trim(gold,[[178,0],[192,19],[212,24],[218,18],[213,16],[210,19]],36.5,1.5)
    trim(gold,[[190,16],[177,15],[170,24],[182,24],[190,16]],36.5,1.25)
    trim(gold,[[35,-48],[53,-32],[76,-26],[75,-15],[66,-14],[66,-20],[70,-19]],40,1.25)
    trim(gold,[[48,-38],[52,-24],[62,-16],[59,-28],[48,-38]],40,1.15)
    trim(gold,[[-105,-12],[-97,-40],[-61,-35],[-34,-35],[-14,-44],[3,-61],[21,-61]],28.5,1.35)
    trim(gold,[[-100,-37],[-91,-30],[-76,-27],[-82,-34],[-100,-37]],28.5,1.1)
    trim(gold,[[-12,-32],[4,-36],[10,-48],[6,-54],[0,-48],[4,-44]],28.5,1.2)
    // The sunburst on the side plate is echoed on the grip.
    medallion(metal,side,104,3,40,30)
    for (const [x,y] of [[131,28],[66,35],[35,-49]]) {
      dome(metal,bronze,x,y,40*side,4.4,4.4,2.5)
      trim(ebony,[[x-2,y-1.5],[x+2,y+1.5]],42.2,.7)
    }
  }
}

function medallion(metal,side,x,y,z,r) {
  const p = (a,t,h=1)=>V(x+t*r*Math.cos(a),y+t*r*Math.sin(a),side*(z+h))
  dome(metal,blue,x,y,z*side,r,r,2)
  ring(metal,gold,x,y,z*side,r,1.25)
  ring(metal,bronze,x,y,(z+1)*side,.86*r,.65)
  for (let i=0;i<12;i++) {
    const a = i*tau/12
    line(metal,gold,[p(a,.15,2),p(a-.16,.43,2),p(a,.84,1.45),p(a+.16,.43,2),p(a,.15,2)],r*.041,9)
  }
  dome(metal,gold,x,y,(z+2)*side,r*.19,r*.19,2)
}

function grip(metal,wood) {
  const spine = new T.CubicBezierCurve3(V(220,6),V(326,6),V(371,-89),V(393,-179))
  function at(t,a,pad=0) {
    const center = spine.getPoint(t), d = spine.getTangent(t)
    const width = 34+25*t+4*Math.sin(t*tau)
    const depth = 34+6*t+3*Math.sin(t*Math.PI)
    const h = (width+pad)*Math.sin(a)
    return center.add(V(-d.y*h,d.x*h,(depth+pad)*Math.cos(a)))
  }
  skin(wood,ivory,at,60,56)
  for (const [t,h,tint] of [[0,2,bronze],[.017,2,gold],[.04,1,bronze],[.915,1.7,bronze],[.935,2,gold],[.964,1,ebony],[.977,2,gold]]) {
    skin(metal,tint,(u,a)=>at(t+u*.024,a,h*Math.sin(Math.PI*u)+.15),4,44)
  }
  const end = spine.getPoint(1), down = spine.getTangent(1)
  const cap = (r,a,h=0) => at(1,a).lerp(end,1-r).addScaledVector(down,h+5*(1-r*r))
  skin(metal,bronze,(u,a)=>cap(1-u,a),6,48)
  for (const r of [.87,.29]) {
    const circle = Array.from({length:33},(_,i)=>cap(r,tau*i/32))
    line(metal,gold,circle,1.6,40)
  }
  for (let i=0; i<16; i++) {
    const a = tau*i/16
    line(metal,gold,[cap(.3,a),cap(.62,a-.11),cap(.83,a),cap(.62,a+.11),cap(.3,a)],1.15,9)
  }
  const stud = cap(0,0)
  dome(metal,gold,stud.x,stud.y,stud.z,8,5,8)
  for (const side of [0,Math.PI]) {
    const s = side ? -1 : 1
    const leaf = (pts,r) => line(wood,0xcda474,pts.map(([u,a])=>at(u,side+s*a,.2)),r,18)
    for (const k of [-1,1]) {
      leaf([[.92,.88*k],[.63,.96*k],[.28,1.03*k],[.06,.91*k]],1.15)
      leaf([[.83,.7*k],[.54,.41*k],[.36,.44*k],[.27,.68*k],[.33,.82*k],[.40,.69*k],[.36,.61*k]],1.25)
      leaf([[.49,.45*k],[.33,.14*k],[.16,.26*k],[.12,.5*k],[.18,.62*k],[.2,.43*k]],1.1)
      leaf([[.51,.45*k],[.38,.12*k],[.35,0],[.47,.13*k],[.51,.45*k]],1)
      leaf([[.65,.58*k],[.53,.68*k],[.48,.84*k],[.6,.77*k],[.65,.58*k]],1.25)
    }
    const p = at(.726,side)
    dome(metal,bronze,p.x,p.y,p.z-s*2,22,22,5)
    medallion(metal,s,p.x,p.y,Math.abs(p.z)+2,17)
  }
}

export function createPistol() {
  const pistol = new T.Group()
  const metal = metalwork(pistol)
  const wood = finish(pistol,new T.MeshPhysicalMaterial({
    ...surface(true), vertexColors:true, metalness:.035, roughness:.415,
    clearcoat:.37, clearcoatRoughness:.235, bumpScale:.00016,
  }),true)
  barrel(metal)
  body(metal,wood)
  grip(metal,wood)
  metal.build()
  wood.build()
  const hammer = new T.Group()
  hammer.position.set(.094,.033,0)
  const detail = metalwork(hammer)
  plate(detail,steel,outline([
    [-18,-8],[-23,17,-2,25,19,26],[34,28,41,40,46,51],
    [54,58,62,49,57,41],[53,29,29,17,12,11],[5,5,4,0,2,-8]
  ]),10,2.2)
  for (const s of [-1,1]) {
    line(detail,gold,[V(-16,11,s*10),V(0,20,s*10),V(28,23,s*10),V(51,46,s*10)],1.6)
    dome(detail,gold,51,48,s*10,5,5,2)
  }
  detail.build()
  pistol.add(hammer)
  pistol.userData.hammer = hammer
  return pistol
}
