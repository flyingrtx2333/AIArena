import * as T from '/three.module.min.js'

const { sin,cos,abs,PI,exp,pow,sqrt }=Math
const { lerp,smoothstep }=T.MathUtils
const v=(x,y,z)=>new T.Vector3(x,y,z)
const sample=(n,f)=>Array.from({length:n+1},(_,i)=>f(i/n))

// Fired porcelain crazes below a smooth coat. Bake the hairlines once so a
// distant face resolves to ivory instead of sparkling as the train sways.
function underglaze() {
  const n=512, cells=15, stride=cells+4
  const pixels=new Uint8Array(n*n*4)
  let seed=7103
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)
  const sites=Float32Array.from({length:stride*stride*2},()=>.07+.86*random())
  for (let y=0;y<n;y++) for (let x=0;x<n;x++) {
    const u=x*cells/n, w=y*cells/n
    const a=u+.097*sin(3*w+u)+.024*cos(12*w-7*u)
    const b=w+.113*cos(2*u-w)+.02*sin(11*u+8*w)
    const ix=Math.floor(a), iy=Math.floor(b)
    let first=9, second=9
    for (let j=iy-1;j<=iy+1;j++) for (let i=ix-1;i<=ix+1;i++) {
      const k=((j+2)*stride+i+2)*2
      const dx=i+sites[k]-a, dy=j+sites[k+1]-b
      const d=dx*dx+dy*dy
      if (d<first) { second=first; first=d }
      else if (d<second) second=d
    }
    const line=1-smoothstep(sqrt(second)-sqrt(first),.005,.065)
    const stain=line*(.6+.26*sin(u+2*w)+.14*cos(5*u-3*w))
    const tone=249+3*cos(2*a+b)*sin(3*b-a)+3*(random()-.5)
    const p=(y*n+x)*4
    pixels[p]=tone-49*stain
    pixels[p+1]=tone-74*stain
    pixels[p+2]=tone-89*stain
    pixels[p+3]=255
  }
  const map=new T.DataTexture(pixels,n,n)
  map.generateMipmaps=true
  map.minFilter=T.LinearMipmapLinearFilter
  map.magFilter=T.LinearFilter
  map.needsUpdate=true
  return map
}

// Separate upper and lower surfaces end at the sweeping cut edges of each eye.
// q runs from the centreline to the temple. Relief and gold seams are laid out
// in the same coordinates so that they follow the changing porcelain contour.
export function porcelainMask({ grid,oval,piping },{ black,standard,profile }) {
  const glaze=new T.MeshPhysicalMaterial({
    color:0xf8ecdc, map:underglaze(), roughness:.31, clearcoat:.48,
    clearcoatRoughness:.155, side:T.DoubleSide,
  })
  const gold=standard(0xffbf57,.27,.76)
  const relief=standard(0xead4ae,.29)
  const inlay=standard(0x151315,.62)
  const dark=new T.MeshBasicMaterial({color:0x070404,side:T.DoubleSide})
  oval(black,v(0,1.095,-.01),.19,.241,.186,32,24)
  const sections=[
    // height, half width, nose, temple, depth of central ridge
    [.805,.004,.342,.334,.002],[.818,.029,.357,.298,.019],
    [.858,.064,.354,.207,.054],[.928,.108,.33,.09,.081],
    [1.014,.169,.302,.034,.078],[1.082,.197,.276,.009,.051],
    [1.13,.206,.258,.002,.021],[1.206,.199,.225,-.005,.009],
    [1.281,.167,.172,-.007,.003],[1.327,.103,.105,-.005,.001],
    [1.349,.008,.018,.003,0]
  ]
  const eye = (q,lip=0)=>{
    const t=T.MathUtils.clamp((abs(q)-.202)/.643,0,1)
    const center=1.071+.109*t+.011*sin(2*PI*t-.83)*sin(PI*t)
    return center+.024*lip*pow(Math.max(0,sin(PI*t)),.85)
  }
  function mask(q,y,bump=0) {
    const [width,z,temple,ridge]=profile(sections,y)
    const x=width*q, r=abs(q)
    const muzzle=ridge*(1-exp(-r*4))
    const brow=.019*exp(-(((y-eye(q,1)-.021)/.022)**2))
    const inset=.036*exp(-(((y-eye(q))/.027)**2))
    const cheek=.014*exp(-(((y-1.029-.11*(r-.6))/.028)**2))
    const sculpt=(brow-inset+cheek)*smoothstep(r,.06,.38)*(1-smoothstep(r,.76,.99))
    const surface=temple+(z-temple-muzzle)*sqrt(Math.max(0,1-q*q))
    return v(x,y,surface+sculpt+bump)
  }
  for (const lip of [1,-1]) {
    const face=grid(glaze,96,34,(u,w)=>{
      const q=sin((u-.5)*PI)
      return mask(q,lip<0?lerp(.805,eye(q,lip),w):lerp(eye(q,lip),1.349,w))
    })
    // Use the same vertical ceramic coordinates above and below the eye cuts.
    const {uv,position}=face.attributes
    for (let i=0;i<uv.count;i++) uv.setY(i,(position.getY(i)-.805)/.544)
  }
  for (const s of [-1,1]) {
    // Return the eye edges inwards to make a visible recess at oblique angles.
    const at = (t,w)=>mask(s*(.202+.643*t),eye(.202+.643*t,w))
    for (const lip of [1,-1]) {
      grid(relief,36,3,(t,w)=>at(t,lip).add(v(0,.004*w*lip,-w*.019)))
      piping(gold,.0015,sample(32,t=>at(t,lip)),36)
    }
    grid(dark,40,8,(u,w)=>at(u,2*w-1).add(v(0,0,-.004)))
    const edge=(q,y)=>mask(s*q,y)
    grid(black,44,4,(u,w)=>{
      const p=edge(1,lerp(.805,1.349,u))
      return p.lerp(v(0,1.079,-.085),w)
    })
    piping(gold,.002,sample(38,t=>edge(.999,lerp(.814,1.34,t))),48)

    // Moulded tendrils at brow, cheek and snout.
    function leaf(coords,r=.002) {
      const path=new T.CatmullRomCurve3(coords.map(([q,h])=>v(q,h,0)))
      const points=sample(22,t=>{
        const p=path.getPoint(t)
        return mask(s*p.x,p.y,r*.12)
      })
      piping(relief,r,points,28)
    }
    leaf([[.12,1.18],[.28,1.236],[.42,1.248],[.53,1.225],[.45,1.211],[.37,1.223],[.44,1.23]],.003)
    leaf([[.22,1.219],[.15,1.265],[.26,1.289],[.37,1.272],[.29,1.262]])
    leaf([[.28,1.233],[.34,1.206],[.49,1.198],[.56,1.213]],.0026)
    leaf([[.3,1.272],[.44,1.27],[.56,1.238],[.61,1.226],[.59,1.253],[.48,1.268],[.3,1.272]])
    leaf([[.51,1.205],[.39,1.195],[.28,1.211],[.17,1.201],[.26,1.19],[.41,1.195]],.0018)
    leaf([[.21,.906],[.27,1.01],[.46,1.041],[.64,1.028],[.53,1.011],[.43,1.018],[.49,1.026]],.003)
    leaf([[.39,1.036],[.7,1.058],[.81,1.084],[.71,1.079]],.0025)
    leaf([[.22,.96],[.35,.983],[.53,.992],[.4,.999],[.27,.984]])
    leaf([[.33,1.031],[.51,1.055],[.73,1.062],[.57,1.046],[.42,1.046]],.0018)
    leaf([[.225,.914],[.215,.954],[.419,.968],[.298,.948],[.225,.914]],.0017)
    ear(s)
  }
  // Branching, deliberately asymmetric repairs across the fired shell.
  function repair(coords,r) {
    const line=[]
    for (let i=1;i<coords.length;i++) {
      const [q,y]=coords[i-1],[a,b]=coords[i]
      const span=Math.ceil(60*abs(a-q)+190*abs(b-y))
      for (let j=0;j<span;j++) {
        const t=j/span
        line.push(mask(lerp(q,a,t)+.0026*sin(j*4+i*5),lerp(y,b,t),.00095))
      }
    }
    line.push(mask(...coords.at(-1),.00095))
    piping(gold,1.1*r,line,line.length,7)
  }
  repair([[-.22,1.341],[-.09,1.308],[-.126,1.276],[-.048,1.245],[-.061,1.226],
    [.043,1.174],[.023,1.135],[.045,1.104],[.008,1.054],[0,.826]],.0033)
  repair([[-.07,1.239],[-.33,1.249],[-.48,1.263],[-.53,1.259],[-.71,1.28],[-.892,1.32]],.0023)
  repair([[.009,1.054],[.129,1.1],[.126,1.136],[.386,1.176],[.58,1.181],[.68,1.227],[.91,1.242],[.92,1.272],[.987,1.303]],.0026)
  repair([[.031,1.157],[-.24,1.176],[-.35,1.166],[-.68,1.198],[-.78,1.19],[-.999,1.215]],.0025)
  repair([[-.24,1.176],[-.316,1.142],[-.37,1.134],[-.389,1.129]],.0014)
  repair([[-.46,1.1],[-.52,1.068],[-.78,1.051],[-.82,1.027],[-.987,1.01]],.002)
  repair([[.839,1.175],[.9,1.098],[.879,1.083],[.95,1.038],[.988,1.026]],.0023)
  repair([[.9,1.098],[.749,1.063],[.72,1.044],[.46,.965],[.421,.94]],.0013)

  function ear(s) {
    function shell(t,q,back=0) {
      const width=.081*pow(Math.max(.0001,sin(PI*(.026+.974*t))),.72)*(1.14-.42*t)
      const x=.133+.092*t-.016*sin(2*PI*t)+width*q
      const y=1.163+.467*t
      const z=.084-.151*t+.04*sin(PI*t)-.034*q*sin(PI*t)
      const bend=.042*q*q-.019+back*-.051*(1-q*q)
      return v(s*x,y,z+bend*sin(PI*t))
    }
    for (const side of [0,1]) grid(glaze,20,28,(u,w)=>shell(w,2*u-1,side),.3,.82)
    function lining(t,q) {
      const u=.104+.889*t
      const p=shell(u,q*.91*pow(Math.max(0,sin(PI*t)),.39))
      p.z+=.006+(.0008*sin(102*t+q*q*13)+.003*sin(39*t+abs(q)*4))*(1-q*q)
      return p
    }
    grid(inlay,28,54,(u,w)=>lining(w,u*2-1))
    for (const side of [-1,1]) {
      piping(gold,.0028,sample(35,t=>lining(t,side)),45)
      piping(gold,.0017,sample(31,t=>shell(.18+.82*t,side)),36)
    }
  }
}
