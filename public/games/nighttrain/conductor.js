import * as T from '/three.module.min.js'
import { porcelainMask } from './mask.js'

const { lerp, smoothstep } = T.MathUtils
const v = (x,y,z) => new T.Vector3(x,y,z)
const { sin, cos, PI, abs, sqrt, exp } = Math
const tau = 2*PI

// Twill and damask are generated in loom space so sleeves and lapels can share
// the same pile. No network textures or camera-facing elements.
const fabrics = new Map()
function cloth(pattern) {
  if (fabrics.has(pattern)) return fabrics.get(pattern)
  const n=256, data = new Uint8Array(n*n*4)
  let seed=31415
  for (let y=0;y<n;y++) for (let x=0;x<n;x++) {
    const i=(y*n+x)*4, u=(x/n)*tau, w=(y/n)*tau
    seed=(1664525*seed+1013904223)>>>0
    let shade=.86+.18*(seed/4294967296-.5)+.055*cos((x+y)*PI*.5)*cos((x-y)*PI)
    data[i+3]=255
    if (pattern==='velvet') {
      // Brushed areas reflect a narrower band of light across the pile.
      // Store the sheen roughness in alpha alongside the diffused cloth color.
      const nap=sin(3*u+2*sin(2*w))*cos(3*w+.6*cos(u))
      shade += .094*nap+.135*sin(14*u+5*sin(9*w))*cos(24*w)
      data[i+3]=218-33*nap
    } else {
      const a = u+.54*sin(2*w), b = w+.28*sin(2*u)
      const petal = sin(a+b)*cos(a-b)+.4*cos(3*w)*cos(3*u)
      shade += .09*cos(11*petal)+.05*sin(27*petal)
    }
    data[i]=data[i+1]=data[i+2]=Math.min(255,Math.round(255*shade))
  }
  const tex = new T.DataTexture(data,n,n)
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  tex.magFilter=T.LinearFilter
  tex.minFilter=T.LinearMipMapLinearFilter
  tex.generateMipmaps=true
  tex.needsUpdate=true
  tex.repeat.set(4,4)
  fabrics.set(pattern,tex)
  return tex
}

export function velvetMaterial() {
  const pile=cloth('velvet')
  return new T.MeshPhysicalMaterial({
    color:0x56091a, map:pile, roughness:.79, sheen:.78, sheenColor:0xac4052,
    sheenRoughness:.61, sheenRoughnessMap:pile, bumpMap:pile, bumpScale:.0021, side:T.DoubleSide,
  })
}

// Merge by finish on each articulated part, keeping independent UVs and normals.
function sculpt(parent) {
  const parts=new Map()
  function add(mat,g) {
    if (!parts.has(mat)) parts.set(mat,[])
    parts.get(mat).push(g)
  }
  function build() {
    for (const [material,sections] of parts) {
      let count=0
      for (const section of sections) count+=section.attributes.position.count
      const g=new T.BufferGeometry(), indices=[]
      for (const [key,size] of [['position',3],['normal',3],['uv',2]]) {
        const attribute=new Float32Array(size*count)
        let offset=0
        for (const section of sections) {
          attribute.set(section.attributes[key].array,offset)
          offset+=section.attributes.position.count*size
        }
        g.setAttribute(key,new T.BufferAttribute(attribute,size))
      }
      let base=0
      for (const section of sections) {
        if (section.index) for (const i of section.index.array) indices.push(base+i)
        else for (let i=0;i<section.attributes.position.count;i++) indices.push(base+i)
        base+=section.attributes.position.count
        section.dispose()
      }
      g.setIndex(indices)
      const mesh=new T.Mesh(g,material)
      mesh.castShadow=mesh.receiveShadow=true
      parent.add(mesh)
    }
  }
  function grid(mat,n,m,at,sx=1,sy=1) {
    const points=[],indices=[],uv=[]
    for (let j=0;j<=m;j++) for (let i=0;i<=n;i++) {
      const u=i/n,w=j/m
      points.push(at(u,w))
      uv.push(u*sx,w*sy)
      if (i && j) {
        const k=j*(n+1)+i
        indices.push(k-n-2,k-n-1,k,k-n-2,k,k-1)
      }
    }
    const g = new T.BufferGeometry().setFromPoints(points)
    g.setIndex(indices)
    g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
    g.computeVertexNormals()
    add(mat,g)
    return g
  }
  function piping(mat,r,points,n=points.length*2,edges=5) {
    const path = new T.CatmullRomCurve3(points)
    add(mat,new T.TubeGeometry(path,n,r,edges,false))
  }
  function oval(mat,p,x,y,z,n=18,m=12) {
    add(mat,new T.SphereGeometry(1,n,m).scale(x,y,z).translate(...p.toArray()))
  }
  return {build,add,grid,piping,oval}
}

const sample=(n,f)=>Array.from({length:n+1},(_,i)=>f(i/n))
const standard=(color,roughness=.55,metalness=0)=>new T.MeshStandardMaterial({color,roughness,metalness,side:T.DoubleSide})

// Width and thickness are distinct across the ribcage, waist and padded shoulders.
function profile(rows,y) {
  let i=0
  while (i<rows.length-2 && rows[i+1][0]<y) i++
  const a=rows[i],b=rows[i+1],t=(y-a[0])/(b[0]-a[0])
  return a.slice(1).map((x,k)=>{
    const j=k+1,c=rows[Math.max(0,i-1)],d=rows[Math.min(rows.length-1,i+2)]
    const l=(b[0]-a[0])*(b[j]-c[j])/(b[0]-c[0]), r=(b[0]-a[0])*(d[j]-a[j])/(d[0]-a[0])
    return lerp(x,b[j],t*t*(3-2*t))+t*(1-t)*((1-t)*l-t*r)
  })
}

function tailor({grid,oval,piping,add}, palette) {
  const {gold,black,velvet,ruby,damask}=palette
  const satin=velvet.clone()
  satin.color.setHex(0x430919)
  satin.roughness=.52
  satin.sheenRoughness=.48
  satin.bumpScale=.00085
  const cord=standard(0x802433,.65)
  const seam=standard(0x310b17,.8)
  const braid=standard(0xe1a84c,.43,.55)
  const silk=standard(0xebe0cd,.52)
  const shadow=standard(0x180f12,.39)
  const anatomy=[
    [-.326,.377,.246],[-.115,.35,.228],[.07,.355,.22],[.315,.385,.241],
    [.53,.452,.245],[.63,.496,.22],[.688,.496,.188],[.736,.45,.154],
    [.771,.28,.133],[.814,.142,.124],[.827,.092,.092]
  ]
  const fold=(s,w)=>exp(-((s/w)**2))
  function jacket(x,y) {
    const [width,depth]=profile(anatomy,y)
    const q=abs(x)/width
    const base=depth*powCurve(q)
    const rumple=.01*sin(49*y-21*abs(x)+.6)*fold(y-.035,.145)
    const dart=.008*sin(67*abs(x)-6*sin(5*y))*fold(q-.75,.25)
    const gusset=.012*sin(54*y+46*abs(x))*fold(y+.43*abs(x)-.52,.17)*fold(q-.86,.17)
    return base+(rumple+dart+gusset)*smoothstep(q,.34,.6)*(1-smoothstep(q,.8,1))
  }
  function powCurve(q) { return Math.pow(Math.max(0,1-q*q),.408) }
  grid(velvet,96,62,(u,w)=>{
    const y=lerp(-.326,.824,w),a=(u-.5)*tau,[width,depth]=profile(anatomy,y)
    const x=width*sin(a)
    return v(x,y,cos(a)>0?jacket(x,y):depth*cos(a))
  },1.9,1.2)
  // Waistcoat and the broken folds across the stomach.
  function waist(x,y) {
    const [width,depth]=profile(anatomy,y)
    const foldLine=y+.19*abs(x)+.007*cos(27*x-17*y)+.016*cos(10*x+8*y)
    return depth*powCurve(x/width)+.025+.006*sin(89*foldLine)*fold(y-.118,.16)-
      .005*cos(36*x+22*y)*fold(y-.28,.18)+.008*fold(x,.19)
  }
  grid(black,16,8,(u,w)=>{
    const x=(u-.5)*.224,y=-.22+.274*w
    return v(x,y,jacket(x,y)+.012)
  })
  for (const s of [-1,1]) {
    const edge=t=>.098*(1-smoothstep(t,.018,.262))-.0025
    function vest(t,sweep) {
      const y=lerp(-.17,.66,t), x=s*lerp(edge(t),.251-.101*smoothstep(t,.51,.975),sweep)
      return v(x,y,waist(x,y)+.006*(1-sweep)+.002*s)
    }
    grid(damask,18,48,(u,w)=>vest(w,u),.44,1.29)
    piping(silk,.0036,sample(44,t=>vest(t,0)),48)
    piping(shadow,.002,sample(44,t=>vest(t,.015)),48)
  }
  function lapel(s) {
    // Notched lapel, a separate collar above and an ivory turnback underneath.
    const cut=[
      [-.21,.264,.27],[-.04,.217,.315],[.1,.193,.278],[.31,.165,.302],
      [.52,.14,.344],[.622,.125,.388],[.673,.132,.249],[.709,.142,.201]
    ]
    function panel(t,r) {
      const y=lerp(-.209,.708,t)
      const [inner,outer]=profile(cut,y)
      const x=s*lerp(inner,outer,r)
      const notch=.032*fold(y-.622,.046)*r*r
      return v(x,y+notch,jacket(x,y)+.045+.024*sin(PI*r)-.024*r)
    }
    grid(satin,18,58,(u,w)=>panel(w,u),.23,.95)
    for (const r of [0,.98]) {
      const p=sample(63,t=>panel(t,r))
      piping(cord,.0038,p,65)
      const shadowEdge=p.map(q=>q.clone().add(v(.002*s,-.001,-.006)))
      piping(seam,.006,shadowEdge,65)
    }
    function collar(u,w) {
      const x=s*lerp(.132-.025*w,.317-.194*w,u),y=.644+.155*w+.061*(1-u)*(1-w)
      return v(x,y,jacket(x,y)+.064+.018*sin(u*PI)-.042*w)
    }
    grid(satin,14,26,collar,.34,.29)
    piping(cord,.003,sample(22,t=>collar(1,t)))
    piping(cord,.003,sample(20,t=>collar(t,0)))
    function facing(t,r) {
      const x=s*lerp(-.011+.129*t,.152-.022*t,r)
      const y=.352+.296*t+.048*r
      return v(x,y,waist(x,y)+.039+.008*sin(PI*r)-.026*r+.002*s)
    }
    grid(damask,14,20,(u,w)=>facing(w,u),.32,.61)
    piping(silk,.003,sample(20,t=>facing(t,0)))
    piping(silk,.003,sample(15,t=>facing(0,t)))
    // Embroidered acanthus. Sample on the rolled lapel to keep the stems attached.
    const stem=pts=>{
      const path=new T.CatmullRomCurve3(pts.map(([u,w])=>v(u,w,0)))
      piping(braid,.0021,sample(18,t=>{
        const q=path.getPoint(t)
        return panel(q.y,q.x).add(v(0,0,.0018))
      }),22,4)
    }
    stem([[.8,.52],[.71,.575],[.78,.63],[.69,.7],[.815,.748],[.69,.795],[.72,.861]])
    for (let i=0;i<3;i++) {
      const w=.594+.086*i
      stem([[.74,w],[.61,w+.033],[.52,w+.024],[.549,w+.003],[.63,w+.008]])
      stem([[.74,w],[.851,w+.019],[.863,w+.051],[.785,w+.035],[.74,w]])
      oval(braid,panel(w+.019,.589),.004,.004,.004,7,5)
    }
    stem([[.72,.859],[.65,.822],[.483,.839],[.564,.843],[.72,.859],[.79,.847],[.826,.861]])
  }
  for (const s of [-1,1]) lapel(s)

  // Breast welt and a folded silk square.
  function pocket(t,w,handkerchief=false) {
    const x=.323+.081*t, y=.413+.044*t+(handkerchief?.086*sin(PI*t)*w+.021:.044*w)
    return v(x,y,jacket(x,y)+.031+(handkerchief?.009*sin(3*PI*t+2*w):.014))
  }
  grid(silk,20,10,(u,w)=>pocket(u,w,true),.23,.15)
  grid(velvet,14,6,(u,w)=>pocket(u,w),.1,.065)
  piping(cord,.003,sample(15,t=>pocket(t,1)))

  // Stock, standing collar and hand-tied silk cravat.
  grid(black,32,10,(u,w)=>v(.119*sin(u*tau),.684+.329*w,.126*cos(u*tau)))
  grid(silk,44,9,(u,w)=>{
    const a=u*tau
    return v((.146-.015*w)*sin(a),.703+.133*w,(.153+.006*w)*cos(a)+.025)
  })
  for (const s of [-1,1]) {
    grid(silk,12,12,(u,w)=>{
      const x=s*(.016+.112*u+.037*(1-w)),y=.826-.111*w+.02*u*w
      return v(x,y,.205-.096*u*u+.025*w+.014*sin(u*PI))
    })
  }
  grid(black,48,30,(u,w)=>{
    const x=(2*u-1)*(.004+.122*w+.017*sin(PI*w)),y=.389+.313*w
    const z=waist(x,y)+.018+.021*sin(PI*u)+.012*cos(6*PI*u+w)*sin(PI*u)
    return v(x,y,z)
  },.24,.38)
  for (const s of [-1,1]) {
    grid(black,18,20,(u,w)=>{
      const x=s*(.009+u*(.124+.009*sin(w*PI))),y=.63+.114*w+.035*u*(2*w-1)
      return v(x,y,.311-.082*u*u-.016*u+.013*sin(4*PI*w+.9*u))
    })
  }
  grid(black,38,11,(u,w)=>{
    const a=tau*u,r=.059+.011*sin(w*PI)+.005*sin(6*a+w)
    return v(r*sin(a),.641+.121*w,.275+r*cos(a))
  })
  oval(black,v(0,.752,.198),.09,.049,.096,22,16)
  function jewel(x,y,z,r,h,gem=false) {
    oval(shadow,v(x,y,z),r*1.1,h*1.1,r*.55)
    oval(gold,v(x,y,z+.002),r,h,r*.54)
    if (gem) {
      oval(ruby,v(x,y,z+r*.41),r*.66,h*.725,r*.52)
      for (let i=0;i<16;i++) {
        const t=tau*i/16
        oval(gold,v(x+r*.91*cos(t),y+h*.91*sin(t),z+r*.34),r*.109,r*.109,r*.109,6,4)
      }
    } else {
      add(braid,new T.TorusGeometry(r*.69,.0015,5,16).translate(x,y,z+r*.465))
    }
  }
  jewel(0,.69,.34,.032,.042,true)
  for (let i=0;i<5;i++) {
    const y=.325-.068*i
    jewel(.011,y,waist(.011,y)+.011,.015,.015)
  }
  jewel(.146,.276,waist(.146,.276)+.021,.02,.023,true)
  for (const chain of [0,1]) {
    const start=.189+.068*chain
    for (let i=0;i<=28;i++) {
      const t=i/28,a=PI*.5*t
      const x=.014+.132*sin(a), y=lerp(start,.276,t)-(.143-.063*chain)*sin(PI*t)
      const z=lerp(waist(.014,start)+.022,waist(.146,.276)+.03,t)+.04*sin(PI*t)
      const link=new T.TorusGeometry(.0055,.0017,4,9)
      link.scale(.87,1.3,1).rotateY(i%2===0?.23:1.19).rotateZ(-Math.atan2(.21*cos(a),.276-start-(.143-.063*chain)*PI*cos(PI*t)))
      add(gold,link.translate(x,y,z))
    }
  }
}

export function createConductor() {
  const root=new T.Group(), head=new T.Group()
  root.position.z=-1.06
  head.position.y=.846
  root.add(head)
  const face=new T.Group()
  face.position.y=-head.position.y
  head.add(face)
  const palette={
    standard, profile,
    black:standard(0x141116,.42,.09),
    gold:standard(0xf5b858,.235,.84),
    velvet:velvetMaterial(),
    ruby:standard(0x9b071a,.12,.48),
    damask:new T.MeshStandardMaterial({
      color:0xf4dec0, map:cloth('brocade'), roughness:.56, metalness:.09,
      bumpMap:cloth('brocade'), bumpScale:.0011, side:T.DoubleSide
    })
  }
  const suit=sculpt(root), shell=sculpt(face)
  tailor(suit,palette)
  porcelainMask(shell,palette)
  suit.build()
  shell.build()
  return {root,head}
}
