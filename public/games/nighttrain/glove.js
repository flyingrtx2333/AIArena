import * as T from '/three.module.min.js'

const tau = Math.PI * 2
const point = (x,y,z) => new T.Vector3(x,y,z)
const curve = points => new T.CatmullRomCurve3(points.map(p => point(...p)))
const bump = x => Math.exp(-x*x)
const points = [-.56,-.08,.40]

// The five keys share topology. Only the weights change while the hand is moving.
// Centre lines run from the metacarpals to the fingertips in the pistol's millimetres.
const digits = [
  {
    radius: 20,
    rest: [[337,-33,-74],[303,-25,-73],[263,-19,-65],[226,-13,-45],[200,-10,-7],[182,-9,36],[165,-9,78]],
    relaxed: [[337,-33,-74],[302,-25,-74],[259,-18,-72],[219,-7,-78],[182,-2,-68],[152,-5,-45],[136,-12,-10]],
    reaching: [[337,-33,-74],[302,-27,-74],[258,-24,-71],[211,-30,-68],[170,-43,-65],[142,-55,-59],[134,-67,-43]],
    held: [[337,-33,-74],[302,-29,-74],[254,-31,-64],[207,-44,-54],[166,-57,-41],[152,-66,-18],[150,-68,14]],
    pull: [[337,-33,-74],[302,-29,-74],[257,-34,-64],[212,-49,-54],[176,-62,-41],[160,-67,-16],[161,-68,19]],
  },
  {
    radius: 19.7,
    rest: [[341,-67,-75],[306,-64,-72],[265,-60,-66],[222,-59,-49],[190,-59,-15],[169,-60,27],[152,-59,65]],
    relaxed: [[341,-67,-75],[306,-66,-75],[263,-65,-73],[225,-64,-65],[193,-65,-43],[169,-67,-17],[159,-67,11]],
    reaching: [[341,-67,-75],[306,-65,-75],[267,-65,-70],[238,-74,-78],[243,-78,-62],[257,-82,-31],[256,-84,2]],
    held: [[341,-67,-75],[308,-67,-69],[269,-69,-54],[260,-74,-22],[260,-74,16],[279,-75,49],[318,-73,60]],
  },
  {
    radius: 20,
    rest: [[357,-104,-76],[318,-104,-74],[278,-105,-66],[240,-106,-49],[209,-106,-17],[190,-107,19],[173,-108,52]],
    relaxed: [[357,-104,-76],[317,-107,-75],[276,-111,-73],[243,-114,-63],[211,-119,-38],[189,-122,-8],[183,-120,23]],
    reaching: [[357,-104,-76],[318,-106,-75],[280,-108,-69],[247,-112,-46],[229,-117,-13],[231,-119,24],[248,-118,52]],
    held: [[357,-104,-76],[328,-104,-66],[297,-105,-49],[292,-105,-16],[294,-104,22],[315,-103,47],[354,-102,62]],
  },
  {
    radius: 17,
    rest: [[379,-137,-72],[342,-142,-73],[307,-146,-64],[279,-149,-44],[256,-151,-14],[242,-152,16],[232,-152,43]],
    relaxed: [[379,-137,-72],[341,-143,-73],[308,-148,-70],[280,-154,-59],[259,-158,-36],[242,-160,-9],[232,-159,19]],
    reaching: [[379,-137,-72],[341,-142,-70],[306,-145,-60],[279,-147,-40],[272,-148,-11],[277,-148,19],[296,-147,44]],
    held: [[379,-137,-72],[350,-141,-65],[325,-144,-45],[310,-144,-17],[313,-144,13],[327,-143,40],[357,-140,57]],
  },
  {
    radius: 23,
    rest: [[458,-65,-26],[427,-26,-8],[412,5,12],[393,27,42],[364,48,59],[332,61,74],[299,69,88]],
    relaxed: [[458,-65,-26],[430,-26,-8],[412,11,11],[387,36,38],[350,54,53],[314,61,64],[272,66,72]],
    reaching: [[458,-65,-26],[428,-26,-8],[408,1,22],[383,27,50],[345,41,65],[299,44,67],[261,44,69]],
    held: [[458,-65,-26],[428,-28,-8],[403,-10,26],[372,8,50],[332,7,62],[290,1,63],[251,-5,58]],
  },
]

// Side panels tighten over knuckles and bunch up between the joints. The
// rounded-rectangle section flattens on the gripping side of each finger.
function digitShape(index,key) {
  const digit = digits[index], thumb = index === 4
  const line = curve(digit[key] || digit.held)
  const up = point(0,1,0)
  return (t,a) => {
    const p = line.getPoint(t), tangent = line.getTangent(t)
    const back = tangent.clone().cross(up).normalize()
    const side = back.clone().cross(tangent)
    const s = Math.sin(a), c = Math.cos(a)
    const crease = .012*Math.sin(3*a + index) + .007*Math.cos(a*5)
    const joint = t + crease
    const tip = Math.max(0, (t-.88)/.12)
    let r = digit.radius * Math.sqrt(Math.max(.00001,1-tip*tip))
    r *= 1.08 - .20*t + .085*bump((t-.47)*10) + .05*bump((t-.76)*14)
    if (thumb) r *= 1 + .67*bump(t*3)
    else r *= 1 + .16*bump((t-.11)*6)
    const wrinkles = Math.sin(196*joint) * (.055*bump((t-.48)*16) + .037*bump((t-.76)*22))
    r *= 1 + wrinkles + .010*Math.sin(71*t + a*3)
    const welt = bump((Math.abs(c)-.28)*11)
    p.addScaledVector(side, s * r * (1 + .13*c*c + .034*welt))
    p.addScaledVector(back, c * r * (.96 + .18*s*s + .06*c))
    return p
  }
}

// The heel curves behind the grip. Three raised points run down the back of the glove.
function palm(t,a) {
  const c = Math.cos(a), s = Math.sin(a)
  const line = T.MathUtils.smoothstep(t,0,.58)
  const edge = Math.max(0,(t-.63)/.37)
  const taper = Math.sqrt(Math.max(.0001,1-edge*edge))
  const cuff = .055*bump((t-.10)*35) - .035*bump((t-.128)*58)
  const fold = t + .06*Math.sin(2*a + 4*t) + .012*Math.sin(7*a + t*5)
  const folds = .052*bump((t-.19)*11)*Math.cos(111*fold) + .010*bump((t-.65)*4)*Math.cos(66*fold)
  const knuckle = Math.cos((s+.03)*14-.75)
  const ridges = points.reduce((v,h) => v + bump((s-h*(.3+t))*23),0)
  const relief = (knuckle*2.3*bump((t-.79)*11) + 2.6*ridges*bump((t-.54)*4))*Math.max(0,c)
  const x = 514 - t*215 - s*(28 + s*c*c*9)*t*taper + 3*edge + 4*edge*knuckle
  const y = -100 + 24*line + s * (68 + 14*line + 6*bump((t-.42)*5))*(1+.25*c*c + cuff + folds*.55)*taper
  const z = -46 - 30*line - c*(48 - 20*line + 4*bump((t-.34)*5))*(1+.23*s*s+cuff+folds)*taper - relief
  return point(x,y,z)
}

function grain() {
  const n = 128, pixels = new Uint8Array(n*n*4)
  let seed = 97
  for (let i = 0; i < pixels.length; i+=4) {
    seed = (Math.imul(seed,1664525) + 1013904223) >>> 0
    pixels[i] = seed >>> 24
    pixels[i+1] = 163 + (seed >>> 25)*.68
    pixels[i+2] = pixels[i+3] = 255
  }
  const map = new T.DataTexture(pixels,n,n)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipMapLinearFilter
  map.generateMipmaps = map.needsUpdate = true
  return map
}

function buildGlove() {
  const color = [], uv = [], tri = []
  const keys = ['rest','relaxed','reaching','held','pull']
  const positions = keys.map(()=>[])
  const leather = new T.Color(0x251e1b)
  function loft(forms,rows,cols,hand,welt=false) {
    const start = color.length/3
    for (let i=0; i<=rows; i++) {
      const t = i/rows
      for (let j=0; j<cols; j++) {
        const a = tau*j/cols
        for (let k=0; k<keys.length; k++) {
          const v = forms[k](t,a)
          positions[k].push(v.x*.001,v.y*.001,v.z*.001)
        }
        const s = Math.sin(a), c = Math.cos(a)
        const seam = hand ? Math.abs(c)-.15 : Math.abs(c)-.28
        const edge = hand ? bump((t-.095)*75) : 0
        const thread = (Math.cos(t*185)>0 ? 2.1 : -.5)*bump(seam*18)
        const shade = welt ? 1.5 + .9*Math.cos(95*t) : 1 + thread + edge + .05*Math.sin(t*85+s*12)
        color.push(leather.r*shade,leather.g*shade,leather.b*shade)
        uv.push(j/cols*(hand ? 3 : 1),t*1.6)
        if (i===0) continue
        const p = start + (i-1)*cols+j, q = start + (i-1)*cols+(j+1)%cols
        tri.push(p,p+cols,q+cols,p,q+cols,q)
      }
    }
  }
  loft(keys.map(()=>palm),66,72,true)
  for (let i=2; i<72; i++) tri.push(0,i-1,i)
  digits.forEach((_,i) => loft(keys.map(k=>digitShape(i,k)),66,24,false))
  // Piped seams are part of the same surface batch, including in the shadow pass.
  for (const position of points) {
    const seam = (u,a) => {
      const t = .26 + .49*u
      const p = palm(t,Math.asin(position*(.3+t)))
      const r = 1.6 * Math.min(1,16*u,16*(1-u))
      p.y += r*Math.sin(a)
      p.z -= r*Math.cos(a) - .4
      return p
    }
    loft(keys.map(()=>seam),48,8,false,true)
  }
  const geo = new T.BufferGeometry()
  geo.setIndex(tri)
  geo.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  geo.setAttribute('color',new T.Float32BufferAttribute(color,3))
  const normals = []
  const frames = positions.map(p=>new T.Float32BufferAttribute(p,3))
  for (const frame of frames) {
    geo.setAttribute('position',frame)
    geo.deleteAttribute('normal')
    geo.computeVertexNormals()
    normals.push(geo.attributes.normal)
  }
  geo.setAttribute('position',frames.shift())
  geo.setAttribute('normal',normals.shift())
  geo.morphAttributes.position = frames
  geo.morphAttributes.normal = normals
  const map = grain()
  const material = new T.MeshStandardMaterial({
    vertexColors:true, roughness:.56, roughnessMap:map, bumpMap:map, bumpScale:.00018,
  })
  const glove = new T.Mesh(geo,material)
  glove.castShadow = glove.receiveShadow = true
  return glove
}

// All hands share a single set of surfaces. Each clone has independent pose weights.
let template
export function createGlove() {
  const root = new T.Group(), wrist = point(.49,-.1,-.046)
  template ??= buildGlove()
  const glove = template.clone()
  root.add(glove)
  function pose(curl,trigger=0) {
    const take = T.MathUtils.clamp(5*curl,0,1)
    const bend = T.MathUtils.clamp((curl-.2)/.8,0,1)
    const close = Math.max(0,bend*2-1)
    const pull = close * T.MathUtils.clamp(trigger,0,1)
    const weights = glove.morphTargetInfluences
    weights[0] = take - 2*bend + close
    weights[1] = 2*(bend - close)
    weights[2] = close - pull
    weights[3] = pull
  }
  return { root,wrist,pose }
}
