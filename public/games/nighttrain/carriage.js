import * as T from '/three.module.min.js'
import { fadeMap, surfaceMaps, winterWindow } from './nightWood.js'

const { PI, sin, cos, exp } = Math
const TAU = PI * 2
const V = (x,y,z) => new T.Vector3(x,y,z)
const brass = 0xd59547, gilt = 0xffcb78, oxide = 0x72391b, walnut = 0x633524

// Generate in local coordinates, then batch the static fittings by finish.
function workshop(scene) {
  const { wood, velvet, mica } = surfaceMaps()
  const materials = {
    metal: new T.MeshStandardMaterial({ metalness: .83, roughness: .245 }),
    timber: new T.MeshStandardMaterial({
      map: wood, bumpMap: wood, bumpScale: .0031, metalness: .12, roughness: .285,
    }),
    fabric: new T.MeshPhysicalMaterial({
      map: velvet, bumpMap: velvet, bumpScale: .00065, roughness: .94,
      sheen: .42, sheenRoughness: .76, sheenColor: 0xb53749, side: T.DoubleSide,
    }),
    amber: new T.MeshBasicMaterial({ map: mica, side: T.DoubleSide }),
  }
  const batches = new Map()
  function local(x0=0,y0=0,z0=0,yaw=0) {
    function add(finish, tint, g) {
      if (!batches.has(finish)) batches.set(finish, {position:[],normal:[],uv:[],color:[],index:[]})
      const b = batches.get(finish)
      const base = b.position.length/3
      const {position, normal, uv, color} = g.attributes
      const rgb = new T.Color(tint)
      g.rotateY(yaw).translate(x0,y0,z0)
      for (let i=0; i<position.count; i++) {
        b.position.push(position.getX(i),position.getY(i),position.getZ(i))
        b.normal.push(normal.getX(i),normal.getY(i),normal.getZ(i))
        b.uv.push(uv.getX(i),uv.getY(i))
        if (color) b.color.push(rgb.r*color.getX(i),rgb.g*color.getY(i),rgb.b*color.getZ(i))
        else b.color.push(rgb.r,rgb.g,rgb.b)
      }
      for (let i=0; i<(g.index?.count ?? position.count); i++) b.index.push(base+(g.index ? g.index.getX(i) : i))
      g.dispose()
    }
    function box(finish,tint,x,y,z,w,h,d) {
      const g = new T.BoxGeometry(w,h,d).translate(x,y,z)
      const {position:p,uv} = g.attributes
      for (let i=0; i<p.count; i++) {
        const across = p.getX(i) + p.getZ(i)
        if (w>h) uv.setXY(i,across,p.getY(i)*2)
        else uv.setXY(i,p.getY(i)*.67,across)
      }
      add(finish,tint,g)
    }
    function rod(tint,a,b,r,n=7) {
      const start = V(...a), end = V(...b), dir = end.clone().sub(start)
      const mid = start.lerp(end,.5)
      const g = new T.CylinderGeometry(r,r,dir.length()+r*.5,n,1,true)
      g.applyQuaternion(new T.Quaternion().setFromUnitVectors(V(0,1,0),dir.normalize()))
      add('metal',tint,g.translate(mid.x,mid.y,mid.z))
    }
    function pipe(tint,points,r,n=6,closed=false) {
      const curve = new T.CatmullRomCurve3(points.map(p=>V(...p)),closed)
      add('metal',tint,new T.TubeGeometry(curve,Math.max(9,points.length*3),r,n,closed))
    }
    function turned(tint, profile, finish='metal', segments=40, x=0, z=0) {
      const g = new T.LatheGeometry(profile.map(p=>new T.Vector2(...p)),segments)
      add(finish,tint,g.translate(x,0,z))
    }
    // A regular grid, with per-vertex occlusion in the upholstered seams.
    function panel(finish, tint, nx,ny,point) {
      const g = new T.PlaneGeometry(1,1,nx,ny)
      const {position,uv} = g.attributes
      const color = new T.BufferAttribute(new Float32Array(position.count*3),3)
      for (let i=0;i<position.count;i++) {
        const [x,y,z,shade=1,s=x,t=y] = point(uv.getX(i),uv.getY(i))
        position.setXYZ(i,x,y,z)
        uv.setXY(i,s,t)
        if (typeof shade==='number') color.setXYZ(i,shade,shade,shade)
        else color.setXYZ(i,...shade)
      }
      g.setAttribute('color',color)
      g.computeVertexNormals()
      add(finish,tint,g)
    }
    return {add,box,rod,pipe,turned,panel}
  }
  function finish() {
    for (const [name,b] of batches) {
      const g = new T.BufferGeometry()
      for (const key of ['position','uv','normal','color']) {
        g.setAttribute(key,new T.Float32BufferAttribute(b[key],key==='uv'?2:3))
      }
      g.setIndex(b.index)
      const material = materials[name]
      material.vertexColors = true
      const mesh = new T.Mesh(g,material)
      mesh.name = 'Carriage / ' + name
      mesh.receiveShadow = name!=='amber'
      scene.add(mesh)
    }
    batches.clear()
  }
  return {local,finish}
}

function roundPath(w,h,r) {
  const a = w/2, b = h/2, s = new T.Shape()
  s.moveTo(-a+r,-b)
  s.lineTo(a-r,-b)
  s.absarc(a-r,-b+r,r,-PI/2,0)
  s.lineTo(a,b-r)
  s.absarc(a-r,b-r,r,0,PI/2)
  s.lineTo(-a+r,b)
  s.absarc(-a+r,b-r,r,PI/2,PI)
  s.lineTo(-a,-b+r)
  s.absarc(-a+r,-b+r,r,PI,PI*1.5)
  s.closePath()
  return s
}

function slab(w,h,r,depth,bevel) {
  return new T.ExtrudeGeometry(roundPath(w-bevel*2,h-bevel*2,r-bevel),{
    depth: depth-2*bevel, curveSegments: 8, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3,
  }).translate(0,0,bevel-depth)
}

function desk({local}) {
  const {add,pipe} = local()
  function top(finish,tint,w,d,r,thickness,bevel,y,z) {
    const g = slab(w,d,r,thickness,bevel).rotateX(-PI/2).translate(0,y,z)
    const {position:p,uv} = g.attributes
    for (let i=0;i<p.count;i++) uv.setXY(i,p.getX(i)*.75,p.getZ(i)*1.42)
    add(finish,tint,g)
  }
  top('timber',0x62331f,2.58,1.71,.116,.133,.017,0,.065)
  top('metal',oxide,2.59,1.72,.117,.036,.009,-.048,.065)
  top('fabric',0x610c21,1.42,.93,.044,.009,.0036,.005,.035)

  function welt(tint,w,d,r,y,z,radius) {
    const path = roundPath(w,d,r).getPoints(7).slice(0,-1)
    pipe(tint,path.map(p=>[p.x,y,p.y+z]),radius,6,true)
  }
  welt(brass,2.525,1.655,.09,.0001,.065,.004)
  welt(oxide,2.49,1.62,.08,.0001,.065,.002)
  welt(brass,2.586,1.716,.116,-.051,.065,.0035)
  welt(oxide,1.407,.918,.039,.0048,.035,.0028)
  welt(gilt,1.387,.897,.031,.0051,.035,.0017)
  welt(brass,1.373,.883,.027,.0051,.035,.0007)

  for (const sx of [-1,1]) for (const sz of [-1,1]) {
    const motif = (p,r=.00135) => pipe(gilt,p.map(([x,z])=>[sx*(.682-x),.0056,.035+sz*(.437-z)]),r,5)
    for (let i=0;i<5;i++) {
      const a = PI*(.084+i*.083), l = i===2 ? .089 : .055
      const point = (u,v) => [.018+u*cos(a)-v*sin(a),.018+u*sin(a)+v*cos(a)]
      motif([[.018,.018],point(l*.68,.007),point(l,0),point(l*.68,-.007),[.018,.018]])
    }
    const scroll = [[.017,.018],[.085,.015],[.095,.03],[.08,.035],[.078,.025],[.104,.022],[.135,0]]
    motif(scroll,.0011)
    motif(scroll.map(([x,z])=>[z,x]),.0011)
  }
}

function lamp({local}, glow) {
  const {turned,rod,pipe,panel} = local(.986,0,-.57)
  turned(oxide,[[0,0],[.145,0],[.148,.007],[.144,.04],[.141,.046],[.126,.047],[.121,.06],
    [.08,.071],[.065,.087],[.056,.111],[.056,.131],[.047,.133],[.047,.356],[.062,.36],
    [.063,.374],[.054,.38],[.042,.389],[.038,.407],[.045,.418],[.011,.423],[.011,.74],[0,.74]])
  turned(brass,[[.14,.032],[.147,.036],[.147,.043],[.144,.046],[.12,.048],[.119,.055],
    [.124,.056],[.124,.061],[.113,.066],[.088,.068],[.074,.076],[.066,.085],[.058,.104],[.058,.117]])
  turned(gilt,[[.046,.347],[.054,.351],[.06,.356],[.066,.362],[.066,.37],[.063,.375],
    [.057,.377],[.052,.384],[.031,.39],[.028,.403],[.042,.417],[.042,.425]])
  for (const [r,y] of [[.146,.005],[.125,.059],[.063,.111],[.062,.122],[.053,.142],[.054,.34],[.066,.367],[.044,.395]]) {
    turned(gilt,[[r-.007,y-.004],[r,y-.003],[r+.001,y],[r,y+.003],[r-.007,y+.004]])
  }
  for (let i=0;i<20;i++) {
    const x=.047*sin(TAU*i/20), z=.047*cos(TAU*i/20)
    rod(i%2?brass:gilt,[x,.13,z],[x,.348,z],.0033)
  }
  for (const s of [-1,1]) {
    pipe(brass,[[s*.055,.3,0],[s*.081,.325,0],[s*.083,.419,0],[s*.063,.424,0],[s*.071,.405,0]],.0043)
  }
  // Segmented, backlit mica, with the leading sitting proud of the dome.
  const count = 12
  function shade(a,v,offset=0) {
    const r = .075 + .18*cos(v*PI*.5) + .003*cos(a*count)*(1-v) + offset
    return [r*sin(a),.431 + .27*v - .008*(1+cos(a*count))*(1-v),r*cos(a)]
  }
  panel('amber',0xffffff,96,24,(u,v) => {
    const a = u*TAU, d = 1-v
    const hot = (.79*d + 1.75*exp(-((v-.269)**2)*25)) * (.79-.19*cos(a*count))
    return [...shade(a,v),[1.16 + hot*2.91,.224 + hot*.66,.019 + hot*.096],u*3,v]
  })
  for (let i=0;i<count;i++) {
    const a=TAU*i/count
    const along = (f,n=8) => Array.from({length:n+1},(_,j)=>f(j/n))
    pipe(oxide,along(v=>shade(a,v,.002)),.0037)
    pipe(gilt,along(v=>shade(a,v,.005)),.0014)
    if (i%2) for (const s of [-1,1]) {
      pipe(oxide,along(v=>shade(a+s*.15,v,.002)),.0029)
      for (const base of [.03,.105]) {
        pipe(oxide,along(t=>shade(a+s*.15*t,base+.19*t**.66,.002),4),.0024)
      }
    } else {
      pipe(oxide,along(t=>shade(a+.372*(2*t-1),.31,.002)),.003)
    }
  }
  for (const v of [0,.025,.98]) {
    pipe(brass,Array.from({length:96},(_,i)=>shade(TAU*i/96,v,.001)),.0038,6,true)
  }
  turned(oxide,[[.092,.694],[.092,.702],[.083,.706],[.071,.71],[.059,.722],[.03,.731],[.026,.748],[0,.756]])
  turned(gilt,[[.088,.698],[.095,.701],[.094,.704],[.081,.707],[.055,.713],[.049,.722],
    [.034,.73],[.034,.738],[.018,.741],[.018,.751],[.026,.756],[.026,.761],[.017,.767],[.01,.785],[0,.789]])
  glow(.986,.552,-.54,1.29,1.03,.326)
}

function corridor({local},glow) {
  for (const z of [-1.055,.023,1.101,2.179]) {
    const {box,rod,pipe} = local(2.252,0,z,-PI/2)
    box('timber',0x201116,0,.884,.012,1.01,1.298,.03)
    box('timber',0x533025,0,.876,.028,.742,.982,.03)
    for (const side of [-1,1]) {
      box('timber',0x492322,side*.495,.67,.043,.074,2.56,.062)
      const line = (x,y,u,v,r=.004,tint=brass) => rod(tint,[side*x,y,.056],[side*u,v,.056],r)
      line(.426,.281,.426,1.469,.011,oxide)
      line(.43,.279,0,.279,.011,oxide)
      line(.43,1.467,0,1.467,.011,oxide)
      line(.389,.322,.389,1.445)
      line(.39,.322,0,.322)
      line(.39,1.445,0,1.445)
      line(.389,1.282,.245,1.445)
      line(.389,.485,.245,.322)
      line(.493,.22,.493,1.58,.0055)
      for (const w of [.22,.24]) {
        line(0,.45, w,.87)
        line(w,.87, 0,1.29)
      }
      for (let i=0;i<3;i++) {
        const y=.9-i*.043, x=side*(.063+.043*i)
        pipe(oxide,[[0,.673,.06],[x*.43,y-.012,.06],[x,y,.06],[x*.5,.94,.06],[0,1.042,.06]],.004)
      }
    }
  }
  for (const z of [-.516,1.64]) {
    const {turned,rod} = local(2.136,1.086,z)
    turned(brass,[[0,-.155],[.04,-.118],[.065,-.107],[.065,-.098],[0,-.096]])
    turned(new T.Color(3.4,1.13,.3),[[.053,-.106],[.061,.108]],'amber',8)
    turned(oxide,[[.072,.107],[.072,.126],[.034,.134],[.018,.14],[0,.168]])
    for (let i=0;i<8;i++) {
      const a=i*TAU/8
      rod(brass,[.054*sin(a),-.106,.054*cos(a)],[.062*sin(a),.112,.062*cos(a)],.0034)
    }
    glow(2.085,1.086,z,.62,.84,.23)
  }
}

function shell({local},glow) {
  function panelling(w,x,z,yaw) {
    const {box,rod} = local(x,0,z,yaw)
    box('timber',0x47231c,0,.6,-.06,w,3,.12)
    for (const y of [.19,1.59,1.79]) {
      box('timber',walnut,0,y,.013,w,.095,.046)
      box('timber',0x371610,0,y+.018,.036,w,.025,.025)
      for (const dy of [-.034,.003,.039]) rod(brass,[-w/2,y+dy,.042],[w/2,y+dy,.042],.0053)
    }
  }
  panelling(3.11,.78,-1.68,0)
  panelling(5.6,2.26,.96,-PI/2)
  panelling(4.4,-1.895,1.58,PI/2)
  panelling(4.4,0,3.57,PI)
  corridor({local},glow)
  const {box,rod,pipe} = local(0,0,-1.68)
  box('timber',0x361918,0,1.995,2.6,4.7,.18,5.6)
  box('fabric',0x15080e,0,-.73,2.6,4.7,.15,5.6)
  function stile(x) {
    box('timber',0x34100a,x,.61,.019,.091,2.69,.069)
    box('timber',0x613323,x,.61,.055,.061,2.69,.032)
    for (const s of [-1,1]) {
      rod(oxide,[x+s*.039,-.65,.058],[x+s*.039,1.88,.058],.009)
      rod(gilt,[x+s*.027,-.65,.073],[x+s*.027,1.88,.073],.004)
    }
  }
  for (const x of [-.638,-.523,.443,.524,1.43,1.509,2.122]) stile(x)
  for (const [x,w] of [[-.04,.821],[.975,.76],[1.814,.476]]) {
    box('timber',walnut,x,.883,.002,w,1.22,.017)
    for (const s of [-1,1]) {
      const edge=x+s*w*.5
      rod(oxide,[edge,.27,.016],[edge,1.5,.016],.014)
      rod(brass,[edge-s*.019,.29,.019],[edge-s*.019,1.48,.019],.004)
      for (const y of [.29,1.48]) rod(brass,[edge-s*.021,y,.019],[x,y,.019],.004)
    }
  }
  // Graduated Art Deco fan, built from inlaid brass rods and scalloped returns.
  for (const sign of [-1,1]) {
    const p = (x,y)=>[.975+sign*x,.835+y,.032]
    const inlay = (a,b,r=.006) => rod(brass,p(...a),p(...b),r)
    inlay([0,0],[0,.584])
    inlay([0,.58],[.073,.557])
    inlay([.073,.56],[.023,0])
    for (let i=0;i<3;i++) {
      const outer = .125+i*.029, inner=.067+i*.037, upper=.529-i*.064, lower=.306-i*.088
      inlay([inner,upper],[outer,upper],.005)
      inlay([outer,upper],[outer,lower],.005)
      pipe(brass,[p(outer,lower),p(outer*.67,lower-.03),p(.053,.043)],.005)
    }
    inlay([.125,.529],[.037,0],.0055)
    inlay([0,.025],[.074,.025])
    inlay([0,.004],[.074,.004])
  }
  const light=local(1.813,.953,-1.545)
  light.turned(oxide,[[0,-.24],[.043,-.18],[.049,-.148],[.095,-.127],[.096,-.114],[0,-.114]])
  light.turned(new T.Color(3.9,1.23,.28),[[.073,-.114],[.088,.126]],'amber',8)
  light.turned(brass,[[.1,.126],[.1,.142],[.061,.161],[.027,.176],[.011,.21],[0,.21]])
  for(let i=0;i<8;i++) {
    const a=i*TAU/8
    light.rod(brass,[.074*sin(a),-.123,.074*cos(a)],[.091*sin(a),.131,.091*cos(a)],.0045)
  }
  glow(1.753,.955,-1.332,.81,.94,.31)
}

function banquette({local}) {
  const {add,panel,pipe,box} = local(.178,0,-1.43)
  add('timber',walnut,slab(1.78,1.34,.115,.132,.021).translate(0,.141,-.018))
  box('fabric',0x39091a,0,.103,-.02,1.736,1.277,.059)
  for (let i=0; i<12; i++) {
    panel('fabric',0x691125,16,13,(u,v)=>{
      const x = (i+u-6)*.144
      const y = -.505 + v * (1.281 - .045 * (Math.abs(x)/.87)**22)
      const curve = Math.max(0,sin(PI*u))**.38 * (1-(1-v)**22 - v**22)
      const z = .007 + .055*curve + .011*(1-v)
      return [x,y,z,.17 + .83*curve,x*1.5,y]
    })
  }
  const edge = roundPath(1.74,1.302,.099).getPoints(9).slice(0,-1)
  pipe(brass,edge.map(p=>[p.x,p.y+.138,.002]),.0068,8,true)
}

const frame = {x:-1.25,z:-1.18,yaw:.75}
function curtains({local}) {
  const {x,z,yaw}=frame
  const {box,rod,pipe,panel,turned}=local(x,0,z,yaw)
  for (const y of [-.256,2.094]) box('timber',walnut,0,y,-.04,1.936,1.105,.08)
  box('timber',0x35160d,-.902,.633,.052,.127,2.58,.157)
  for (const x of [-.941,-.857]) rod(oxide,[x,-.657,.136],[x,1.911,.136],.012)
  for (const s of [-1,1]) {
    box('timber',walnut,s*.785,.89,-.05,.353,1.4,.104)
    for (const dx of [.621,.68]) {
      box('timber',0x361819,s*dx,.92,.023,.038,1.39,.048)
      rod(brass,[s*dx,.22,.049],[s*dx,1.62,.049],.005)
    }
    const center=s<0?-.652:.652
    const width=s<0?.3:.201
    function fold(u,v) {
      const y = -.326+v*2.2
      const pinch = exp(-(((y-.804)/.37)**2))
      const a = TAU * (u*4.5 + .19*sin(y*3.14)*cos(u*PI))
      const x = center + (u-.54)*width*(1-.47*pinch) + s*.043*pinch
      const z = .111 + (.028-.012*pinch)*(sin(a)+.39*sin(a*2)) + .022*sin(u*PI)
      const occ = .67 + .31*sin(a)
      return [x,y,z,occ,u*.65,y*.79]
    }
    panel('fabric',0x841126,79,35,fold)
    const line = (u) => Array.from({length:31},(_,i)=>fold(u,i/30).slice(0,3))
    for (const u of [.014,.046]) pipe(brass,line(s<0?1-u:u),.0027)
    if (s>0) continue
    const tieX = center+s*.043, reach = .36*width
    for (let k=0;k<3;k++) {
      const track = Array.from({length:40},(_,i)=>{
        const a=i/40*TAU, twist=a*19+TAU*k/3
        return [tieX+reach*sin(a),.798+s*.03*sin(a)+.008*sin(twist),.127+.055*cos(a)+.007*cos(twist)]
      })
      pipe(k===0?gilt:brass,track,.007,6,true)
    }
    const knot = tieX - s*reach*.82
    pipe(brass,[[knot,.78,.159],[knot-s*.022,.714,.204],[knot-s*.027,.698,.195]],.006)
    const tx=knot-s*.027
    turned(brass,[[0,.624],[.022,.628],[.025,.637],[.018,.654],[.01,.66],[.019,.673],
      [.02,.683],[.014,.698],[.007,.702],[0,.704]],'metal',20,tx,.195)
    for (let j=0;j<22;j++) {
      const a=TAU*j/22
      rod(j%3?brass:gilt,[tx+.014*sin(a),.634,.195+.014*cos(a)],
        [tx+.035*sin(a),.506+.009*sin(a*5),.195+.035*cos(a)],.0038,5)
    }
  }
  for (const y of [.244,.293,1.55,1.622]) {
    box('timber',walnut,0,y,.015,1.922,.042,.066)
    for (const dy of [-.016,.012]) rod(brass,[-.962,y+dy,.049],[.962,y+dy,.049],.0045)
  }
  for(const y of [1.346,1.372]) {
    box('timber',0x351b15,0,y,.014,1.275,.032,.036)
    rod(brass,[-.642,y,.031],[.642,y,.031],.0038)
  }
  for(const x of [-.387,.043,.397]) {
    box('timber',walnut,x,1.47,.008,.027,.168,.031)
    rod(oxide,[x,1.36,.026],[x,1.56,.026],.004)
  }
}

// The directional shadow only follows the actors. Keep the much smaller
// static contact shadows on the desktop itself for close-up camera angles.
function contact() {
  const canvas=document.createElement('canvas')
  canvas.width=645
  canvas.height=428
  const ctx=canvas.getContext('2d')
  ctx.setTransform(250,0,0,250,322.5,197.5)
  ctx.fillStyle='#000'
  ctx.shadowColor='#000'
  ctx.shadowBlur=7.5
  ctx.beginPath()
  if (ctx.roundRect) ctx.roundRect(-.71,-.43,1.42,.93,.044)
  else ctx.rect(-.70,-.42,1.4,.91)
  ctx.fill()
  ctx.shadowBlur=11.5
  ctx.beginPath()
  ctx.arc(.986,-.57,.15,0,TAU)
  ctx.fill()
  const shade = new T.Mesh(new T.PlaneGeometry(2.58,1.71),
    new T.MeshBasicMaterial({map:new T.CanvasTexture(canvas),transparent:true,depthWrite:false,opacity:.93}))
  shade.position.set(0,.0007,.065)
  shade.rotation.x=-PI/2
  return shade
}

export function createCarriage(scene) {
  const workshopTools = workshop(scene)
  const soft = fadeMap()
  function glow(x,y,z,w,h,opacity) {
    const glow = new T.Sprite(new T.SpriteMaterial({
      color:0xffa64d, map:soft, transparent:true, depthWrite:false, opacity, blending:T.AdditiveBlending,
    }))
    glow.position.set(x,y,z)
    glow.scale.set(w,h,1)
    scene.add(glow)
  }

  shell(workshopTools,glow)
  curtains(workshopTools)
  banquette(workshopTools)
  desk(workshopTools)
  lamp(workshopTools,glow)
  workshopTools.finish()

  scene.add(contact())

  const windowPane = winterWindow(1.23,1.275)
  windowPane.name = 'Winter express / inspection glass'
  windowPane.position.set(frame.x,.93,frame.z)
  windowPane.rotation.y = frame.yaw
  windowPane.translateZ(.003)
  scene.add(windowPane)
  return {
    windowPane,
    update(seconds) {
      windowPane.material.uniforms.seconds.value = seconds
    },
  }
}
