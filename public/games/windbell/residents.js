import * as T from '/three.module.min.js'
import { student } from './students.js'
import rigs from './resident-rigs.js'

// CC0 1.0. Grab3D adult base meshes, base colour, skeletons and locomotion clips.
// https://grab3d.com/models/characters/man-base-character/
// https://grab3d.com/models/characters/woman-base-character/
// Converted to metres, reduced with meshoptimizer, then quantized. Keep the smaller
// meshes with the clips so every resident is usable even on a slow connection.
const bytes = (data, Type = Uint8Array) =>
  new Type(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)).buffer)
function geometry(data, boots = false) {
  const geo = new T.BufferGeometry()
  const set = (name, values, size, normalized = false) =>
    geo.setAttribute(name, new T.BufferAttribute(values, size, normalized))
  const points = Float32Array.from(bytes(data.position, Int16Array), (n) => n / 16000)
  // Tuck the bare toes inside the boots, retaining the ankle deformation.
  if (boots)
    for (let i = 0; i < points.length; i += 3) {
      if (points[i + 1] > 0.097) continue
      const y = points[i + 1],
        side = Math.sign(points[i])
      const ankle = side * (points[i + 2] > 0.04 ? 0.176 : 0.15)
      points[i] = T.MathUtils.lerp(ankle, points[i], 0.63)
      points[i + 1] = y * 0.76 + 0.023
      points[i + 2] = points[i + 2] * 0.68
    }
  set('position', points, 3)
  set('normal', bytes(data.normal, Int8Array), 3, true)
  set('uv', bytes(data.uv, Uint16Array), 2, true)
  set('skinIndex', bytes(data.joints), 4)
  // Restore the unit sum lost by quantizing each skin influence separately.
  const weights = bytes(data.weights)
  for (let i = 0; i < weights.length; i += 4) {
    let strongest = i,
      sum = 0
    for (let j = i; j < i + 4; j++) {
      if (weights[j] > weights[strongest]) strongest = j
      sum += weights[j]
    }
    weights[strongest] += 255 - sum
  }
  set('skinWeight', weights, 4, true)
  geo.setIndex(new T.BufferAttribute(bytes(data.triangles, Uint16Array), 1))
  return geo
}
const atlas = new T.TextureLoader()
let fabrics
function campusTextures(rig) {
  function load(key, surface = false) {
    const tex = atlas.load('/games/windbell/' + key + '.webp')
    tex.flipY = false
    tex.anisotropy = 4
    if (!surface) tex.wrapS = tex.wrapT = T.RepeatWrapping
    return tex
  }
  if (!fabrics)
    fabrics = {
      knitNormal: { value: load('knit-n') },
      knitMask: { value: load('knit-arm') },
      jeanNormal: { value: load('denim-n') },
      jeanMap: { value: load('denim') },
    }
  if (!rig.normalMap) {
    rig.normalMap = load('resident-' + rig.name + '-n', true)
    rig.roughnessMap = load('resident-' + rig.name + '-r', true)
  }
  return fabrics
}
function loadOriginals() {
  if (rigs.man.far.isBufferGeometry) return
  for (const [name, rig] of Object.entries(rigs)) {
    rig.name = name
    rig.far = geometry(rig.far)
    for (const clip of Object.values(rig.motion)) {
      const data = bytes(clip.rot, Int16Array)
      clip.frames = clip.lift.map((_, frame) =>
        rig.bones.map((bone, i) =>
          new T.Quaternion().fromArray(data, (frame * rig.bones.length + i) * 4).normalize()
        )
      )
    }
    rig.map = atlas.load('/games/windbell/resident-' + name + '.webp')
    rig.map.colorSpace = T.SRGBColorSpace
    rig.map.flipY = false
    rig.map.anisotropy = 4
  }
  fetch('/games/windbell/residents.json')
    .then((response) => response.json())
    .then((data) => {
      for (const [name, mesh] of Object.entries(data)) rigs[name].fine = geometry(mesh, true)
    })
    .catch(() => {}) // The embedded skinned meshes remain active.
}

// Stable identity across shuffled lineups, duo mode, and replays.
// Height, shirt, trousers, headwear, cut, width, complexion.
const costumes = {
  云姐: [1.66, 0x9d3645, 0x333548, 'straw', 'vest', 1.06, 1],
  阿岚: [1.82, 0x15476b, 0x465357, 'cap', 'sailor', 1.01, 0.84],
  小禾: [1.71, 0x1b6f66, 0x474038, '', 'apron', 1, 0.96],
  春雨: [1.59, 0xf5e8d5, 0x422f32, 'band', 'apron', 1.08, 0.98],
  石青: [1.77, 0x7d867c, 0x493d33, 'cap', 'apron', 1.12, 0.81],
  阿树: [1.84, 0x8a5639, 0x424840, 'straw', 'vest', 1.08, 0.77],
  陆叔: [1.72, 0x466a68, 0x364554, 'knit', 'apron', 1.16, 0.87],
  小满: [1.65, 0xe8d0a6, 0x4d5162, 'band', 'sailor', 0.95, 0.91],
  麦子: [1.68, 0xd9a95b, 0x4e3542, '', 'apron', 1.04, 1],
  白露: [1.73, 0xc66e40, 0x3d526c, 'straw', 'sailor', 0.97, 0.99],
  南星: [1.85, 0xd4cabe, 0x243648, 'knit', 'sailor', 1.04, 0.87],
  知夏: [1.61, 0x4e8a99, 0x263f48, '', 'vest', 0.98, 0.94],
  陈伯: [1.75, 0x1e324a, 0x262d37, 'captain', 'vest', 1.07, 0.94],
  冬青: [1.7, 0x314c62, 0x323538, 'cap', 'apron', 1.04, 0.86],
  许宁: [1.82, 0xe7e9df, 0x405467, '', 'plain', 0.97, 1],
  阿茶: [1.66, 0xd39263, 0x3c4649, 'straw', 'apron', 1.07, 0.88],
  小桥: [1.78, 0xc7a552, 0x313e4b, 'cap', 'vest', 0.95, 0.86],
  秋白: [1.69, 0xd0e4e5, 0x334e7a, 'cap', 'plain', 0.96, 0.94],
  丁一: [1.75, 0x983e34, 0x273f51, '', 'apron', 0.94, 0.88],
  木棉: [1.63, 0xa95569, 0x533937, 'band', 'vest', 1, 1],
  江平: [1.81, 0x315774, 0x554843, 'straw', 'sailor', 1.12, 0.76],
  海棠: [1.68, 0x7d8865, 0x6a4c37, 'straw', 'vest', 0.97, 0.92],
  老陶: [1.78, 0xb79974, 0x573e32, 'straw', 'plain', 1.17, 0.97],
  星野: [1.77, 0x454449, 0x4b564a, 'cap', 'plain', 0.98, 0.82],
  阿音: [1.74, 0xbd4743, 0x47454b, '', 'sailor', 0.95, 0.96],
}
const women = new Set('云姐 小禾 春雨 小满 麦子 白露 知夏 冬青 阿茶 秋白 木棉 海棠 阿音'.split(' '))

// Autumn term. Keep height and body type stable between the two settings.
// Outerwear, trousers, cut, bag colour (zero for no bag), optical frames.
const autumn = {
  云姐: [0x91384b, 0x283849, 'cardigan', 0x93664d, false],
  阿岚: [0x385474, 0x3c4146, 'track', 0x222c38, false],
  小禾: [0xe4ca96, 0x446080, 'hoodie', 0x28404d, true],
  春雨: [0x769491, 0x343a46, 'track', 0, false],
  石青: [0x425d55, 0x223244, 'varsity', 0x4c3e38, false],
  阿树: [0x6088ac, 0x333439, 'hoodie', 0x29374b, true],
  陆叔: [0x4c5d5b, 0x292c2e, 'blazer', 0, false],
  小满: [0xc18c83, 0x294363, 'hoodie', 0x794743, false],
  麦子: [0xd18b42, 0x433530, 'cardigan', 0x405966, true],
  白露: [0x6789a6, 0x464d58, 'varsity', 0x684136, false],
  南星: [0x234a7f, 0x405572, 'varsity', 0x4d585c, true],
  知夏: [0x9aabb9, 0x3c5062, 'cardigan', 0, true],
  陈伯: [0x29343e, 0x373e4c, 'blazer', 0, true],
  冬青: [0x477d65, 0x2d405b, 'varsity', 0x293c34, false],
  许宁: [0x96adc1, 0x303943, 'track', 0, false],
  阿茶: [0x955b52, 0x404864, 'hoodie', 0xbaa178, false],
  小桥: [0xcb8d47, 0x2e3848, 'track', 0x343952, true],
  秋白: [0xe4ded1, 0x57708a, 'hoodie', 0x9c504d, true],
  丁一: [0x863639, 0x334565, 'varsity', 0x364c57, false],
  木棉: [0xdbaeb8, 0x42536c, 'cardigan', 0x574435, false],
  江平: [0x294563, 0x595446, 'hoodie', 0x4d594c, false],
  海棠: [0xb6c2ac, 0x5b6272, 'cardigan', 0x936138, false],
  老陶: [0x706055, 0x39393b, 'blazer', 0, true],
  星野: [0x313c46, 0x4d6484, 'track', 0x58483c, false],
  阿音: [0x953b47, 0x374862, 'varsity', 0x393c52, true],
}

// Shape straight-cut autumn trousers in the rig's bind pose. Each mesh level
// shares a single tailored shell and retains its original skinning weights.
const trousersCache = new WeakMap()
function tailor(source, woman) {
  if (trousersCache.has(source)) return trousersCache.get(source)
  const mesh = source.clone()
  const p = mesh.attributes.position,
    n = mesh.attributes.normal
  const bend = new T.Vector3(),
    normal = new T.Vector3()
  const smooth = T.MathUtils.smoothstep
  const lerp = T.MathUtils.lerp
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      h = p.getY(i) / (woman ? 1.68 : 1.8),
      z = p.getZ(i)
    if (h < 0.05 || h > 0.44) continue
    const amount = smooth(h, 0.05, 0.076) * (1 - smooth(h, 0.36, 0.44))
    const knee = smooth(h, 0.19, 0.34)
    const cx = Math.sign(x) * (woman ? lerp(0.14, 0.104, knee) : lerp(0.158, 0.122, knee))
    const cz = woman ? lerp(-0.042, -0.005, knee) : lerp(-0.068, -0.007, knee)
    bend.set(x - cx, 0, z - cz).normalize()
    const width = (woman ? 0.053 : 0.061) + 0.092 * h + 0.002 * Math.sin(h * 149 + z * 21)
    p.setX(i, lerp(x, cx + bend.x * width, amount))
    p.setZ(i, lerp(z, cz + bend.z * width * 1.1, amount))
    normal
      .fromBufferAttribute(n, i)
      .lerp(bend, 0.93 * amount)
      .normalize()
    n.setXYZ(i, normal.x, normal.y, normal.z)
  }
  trousersCache.set(source, mesh)
  return mesh
}

function campusWear(rig, look, woman, tone, name) {
  const [top, trousers, cut, pack] = look
  const maps = campusTextures(rig)
  const seed = name.charCodeAt(0) * 0.347
  const material = new T.MeshStandardMaterial({
    map: rig.map,
    normalMap: rig.normalMap,
    roughnessMap: rig.roughnessMap,
    roughness: 0.87,
  })
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, maps, {
      jacket: { value: new T.Color(top) },
      denim: { value: new T.Color(trousers) },
      bagTint: { value: new T.Color(pack) },
      complexion: { value: tone },
      individual: { value: new T.Vector3(Math.sin(seed), Math.cos(seed * 1.91), Math.cos(seed * 3.7)) },
      female: { value: woman ? 1 : 0 },
      cut: { value: ['cardigan', 'track', 'hoodie', 'varsity', 'blazer'].indexOf(cut) },
    })
    // Cloth texture coordinates and folds follow the bind pose through the walk cycle.
    const common = `
      varying vec3 rest;
      varying vec3 axis;
      uniform float female,cut;
      uniform vec3 individual,bagTint;
      float band(float x,float c,float w){
        float d=(x-c)/w;
        return exp(-d*d);
      }
      float creases(vec3 p){
        float x=abs(p.x),h=p.y/mix(1.8,1.68,female);
        float w=mix(.538,.554,female);
        float arm=smoothstep(.182,.25,x)*smoothstep(.45,.53,h);
        float rib=h+.021*sin(21.*x+4.*p.z)*sign(p.z)+.007*sin(p.x*8.+individual.x*2.);
        float hip=band(h,w+.058,.058);
        float mid=sin(195.*rib+1.62*sin(59.*rib+14.*x));
        float fold=hip*(.65*mid+.35*sin(349.*rib+57.*p.z));
        fold+=.68*band(h,w+.014,.009)-.64*band(h,w+.025,.005);
        fold+=.48*band(h,.719,.056)*sin(146.*h+33.*x+19.*p.z)*smoothstep(.061,.163,x);
        fold+=.33*sin(77.*p.x+7.*p.y+1.2*sin(36.*p.z))*band(h,.643,.093);
        float elbow=(h-x*.31)+.033*sin(p.z*24.+2.);
        float sleeve=sin(137.*elbow+sin(x*36.))*(.31+band(h,.66,.039))+.37*cos(223.*elbow+41.*x);
        float seam=h+sin(47.*x+5.*p.z)*.011;
        float leg=sin(141.*seam+19.*p.z+sin(73.*h))*(.42*band(h,.276,.052)+.85*band(h,.122,.037)+.34*band(h,.449,.05));
        return mix(mix(leg,fold,smoothstep(w-.006,w+.002,h)),sleeve,arm);
      }
      float webbing(vec3 p){
        float y=p.y/mix(1.8,1.68,female);
        return abs(abs(p.x)-mix(.113,.095,female)-.48*max(.0,.698-y)-.016*max(0.,sin(y*16.))+.007*sin(45.*y));
      }
    `
    shader.vertexShader =
      common +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      rest=position;
      axis=objectNormal;
      float h=position.y/mix(1.80,1.68,female);
      float ax=abs(position.x);
      float wrist=mix(.454,.373,female);
      float mask=(1.-smoothstep(wrist-.018,wrist+.008,ax))*(1.-smoothstep(.782,.822,h))*smoothstep(.054,.09,h);
      float loose=mix(.008,.025,smoothstep(.53,.575,h))+.004*creases(rest);
      loose*=mix(.3,1.,smoothstep(.37,.46,h));
      float strap=0.;
      if(dot(bagTint,vec3(1.))>.0)
        strap=.012*(1.-smoothstep(.017,.029,webbing(rest)))*smoothstep(.58,.636,h);
      transformed+=objectNormal*mask*(loose+strap);
      transformed.z+=.016*smoothstep(.005,.034,rest.z)*(1.-smoothstep(.14,.19,ax))*smoothstep(.548,.64,h)*(1.-smoothstep(.656,.716,h));
      // Subtle variations in cheek width, lower jaw, nose and brow without moving the eyes.
      float front=smoothstep(.018,.087,rest.z);
      transformed.x+=rest.x*(.087*individual.x*band(h,.882,.024)+.055*individual.z*band(h,.907,.021))*front;
      transformed.z+=.0042*individual.y*band(h,.901,.017)*band(ax,0.,.022)*front;
      transformed.y+=.0035*individual.z*band(h,.938,.008)*front;
    `
      )
    shader.fragmentShader =
      common +
      `
      uniform vec3 jacket,denim;
      uniform float complexion;
      uniform sampler2D knitNormal,knitMask,jeanNormal,jeanMap;
    ` +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
      #include <map_fragment>
      float x=abs(rest.x),y=rest.y/mix(1.8,1.68,female);
      vec3 skin=diffuseColor.rgb*complexion;
      float l=dot(skin,vec3(.21,.72,.07));
      if(textureSize(map,0).x<2) skin=vec3(.56,.325,.2);
      float hair=(1.-smoothstep(.015,.067,l))*smoothstep(.9,.939,y);
      float eye=band(y,.921,.0055)*band(x,.032,.014)*smoothstep(.04,.083,rest.z);
      if(y>.84) {
        vec3 locks=cut==4.?vec3(.047+l*2.1):vec3(.009,.006,.005)+skin*.88;
        skin=mix(skin,locks,hair*.76);
        float cheek=band(y,.905,.018)*band(x,.042,.023)*smoothstep(.03,.069,rest.z);
        skin*=1.+cheek*vec3(.058,-.034,-.025);
        float stubble=band(y,.876,.016)*smoothstep(.046,.085,rest.z)*(1.-female);
        skin*=1.-stubble*(.13+.095*individual.x);
        float socket=band(y,.922,.011)*band(x,.033,.021)*smoothstep(.037,.086,rest.z);
        skin*=1.-.19*socket;
        skin+=eye*.026;
        skin*=1.-.21*band(y,.861,.016)*smoothstep(.004,.048,rest.z);
        skin*=1.-.09*band(y,.913,.015)*smoothstep(.048,.075,x);
      }
      float hand=smoothstep(mix(.454,.373,female),mix(.459,.378,female),x);
      float neck=.816-.034*smoothstep(.02,.11,rest.z)+.14*x;
      neck-=.016*band(x,0.,.077)*smoothstep(.03,.09,rest.z);
      skin*=1.-.36*band(y,neck,.014);
      float clothing=(1.-smoothstep(neck-.003,neck,y))*(1.-hand);
      float waist=mix(.538,.554,female);
      float arm=smoothstep(.19,.225,x)*smoothstep(.45,.53,y);
      float jeans=(1.-arm)*(1.-smoothstep(waist-.001,waist,y));
      vec2 texel=vec2(rest.x+rest.z*sign(rest.x)*smoothstep(.28,.83,abs(axis.x)),rest.y+.29*rest.z*axis.y);
      vec2 thread=texel*2.73;
      float close=1.-smoothstep(2.5,11.,length(vViewPosition));
      float fold=creases(rest);
      float shade=1.+.21*fold;
      shade*=1.-.26*band(y,.777,.032)*band(x,0.,.102);
      shade*=1.-.075*band(y,.646,.088)*smoothstep(.12,.16,x);
      vec3 cloth=jacket;
      float height=.0065*fold;
      if(jeans>.5){
        cloth=denim;
        if(y<.084)cloth=vec3(.55);
        else if(y<.097)cloth*=.56;
        if(y>.456&&x>.116&&abs(y-.421-.59*x)<.003)cloth*=.61;
        float fade=.17*band(y,.32,.095)*max(axis.z,0.);
        cloth*=1.+fade;
        float twill=texture2D(jeanMap,thread).g;
        cloth*=mix(1.,clamp(.22+2.3*twill,.52,1.55),close);
      } else {
        float opening=.025+max(0.,y-.642)*(cut==4.?.38:.29);
        if(rest.z>0. && (cut==0.||cut==4.)){
          if(x<opening)cloth=vec3(.83,.79,.71);
          else if(x<opening+.011)cloth*=.61;
          else if(y>.674 && x<opening+.047)cloth*=1.37;
          height+=.003*band(x,opening+.007,.004);
          if(abs(rest.x-.047)<.005&&fract(y*28.)>.84 && y<.696)cloth=vec3(.035,.029,.026);
        }
        if(cut==1.||cut==3.){
          if(cut==3.&&x>.173)cloth=vec3(.73,.699,.62);
          if(cut==1.&&abs(y-.703)<.009)cloth=vec3(.8,.81,.74);
          if(rest.z>0.&&x<.005)cloth=vec3(.05);
          height+=.003*band(x,0.,.004);
          if(rest.z>0.&&length(vec2(rest.x-.086,1.73*(y-.713)))<.021)cloth=vec3(.71,.55,.21);
        }
        if(cut==2.&&rest.z>0.){
          if(y<.641&&y>waist+.018&&x<.145)cloth*=.83;
          // Raglan shoulder seam and a short double row of topstitching.
          float seam=abs(y+.43*x-.847);
          height+=.0037*band(seam,.002,.0021);
          cloth*=1.-.33*band(seam,.004,.001);
          if(seam<.0015 && fract(x*195.)<.61)cloth*=1.32;
          float pocket=abs(y-.7+.76*x);
          if(y>.602&&y<.642&&pocket<.004)cloth*=.52;
          if(y>.602&&y<.642)height+=.003*band(pocket,.007,.003);
        }
        if((arm>.5&&x>mix(.422,.344,female))||(arm<.5&&y<waist+.02)||y>neck-.014)
          cloth*=.71+.075*sin(1100.*(x+rest.z*.33))*close;
        if(cut==0.&&rest.z>0.&&y>.646&&y<.796){
          if(abs(x-.465*(y-.646))<.005)cloth=vec3(.027,.084,.241);
          if(x<.035&&y<.674){
            cloth=y>.668?vec3(.046,.12,.3):vec3(.76,.8,.81);
            if(rest.x<-.008&&y<.665&&y>.651)cloth=vec3(.28,.37,.52);
          }
        }
        vec3 weave=texture2D(knitMask,thread).rgb;
        float yarn=sin(1920.*texel.x+.73*sin(1100.*texel.y));
        float contrast=1.-smoothstep(.00046,.0012,fwidth(texel.x));
        cloth*=mix(1.,clamp(.98+(weave.r-.96)*2.5+.083*yarn*contrast,.52,1.37),close);
        if(dot(bagTint,vec3(1.))>.0 && arm<.5 && y>.593 && x<.2){
          float strap=webbing(rest);
          float sewn=band(strap,.018,.0011);
          height+=.006*(1.-smoothstep(.014,.025,strap))-.0015*sewn;
          cloth*=1.-.49*band(strap,.024,.005);
          if(strap<.022){
            cloth=bagTint*(1.12+sewn*.65+.15*cos(rest.y*911.)*close);
            if(y>.629&&y<.647)cloth=vec3(.028)+.056*band(y,.644,.001);
          }
        }
      }
      diffuseColor.rgb=mix(skin,cloth*shade,clothing);
    `
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `
      #include <roughnessmap_fragment>
      roughnessFactor=mix(clamp(roughnessFactor*.83-.12*eye,.32,.77),mix(.81,.71,jeans),clothing);
    `
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
      #include <normal_fragment_maps>
      vec2 cotton=texture2D(knitNormal,thread).rg*2.-1.;
      vec2 twillN=texture2D(jeanNormal,thread).rg*2.-1.;
      vec2 fabric=mix(cotton,twillN,jeans);
      vec3 dpdx=dFdx(-vViewPosition),dpdy=dFdy(-vViewPosition);
      vec3 rx=cross(dpdy,nonPerturbedNormal),ry=cross(nonPerturbedNormal,dpdx);
      float det=dot(dpdx,rx);
      vec3 slope=sign(det)*(rx*dFdx(height)+ry*dFdy(height))/max(abs(det),.000000001);
      vec3 clothNormal=normalize(nonPerturbedNormal-.65*slope/(1.+length(slope))+.9*close*(tbn*vec3(fabric,0.)));
      normal=normalize(mix(normal,clothNormal,clothing));
    `
        )
        .replace(
          '#include <opaque_fragment>',
          `
      float rim=pow(1.-saturate(dot(normal,normalize(vViewPosition))),3.);
      // Soft wrap at the cheeks, a glossy edge at the hairline and a small corneal highlight.
      vec3 viewDir=normalize(vViewPosition);
      vec3 key=normalize(vec3(-.65,.86,.55));
      float wrap=dot(normal,key);
      float face=(1.-clothing)*smoothstep(.8,.87,y);
      vec3 bounce=diffuseColor.rgb*(.046+rim*.18);
      float gleam=pow(max(0.,dot(normal,normalize(viewDir+key))),62.);
      outgoingLight+=bounce+face*(diffuseColor.rgb*vec3(.27,.199,.151)*wrap
        +vec3(.038,.028,.019)*max(0.,wrap)*rim + gleam*(.018+.39*eye+.035*hair));
      outgoingLight+=hair*vec3(.066,.047,.031)*rim;
      #include <opaque_fragment>
    `
        )
  }
  return material
}

// Rounded horizontal sections for the pack, its zipped pocket and the hood.
// All pieces use one vertex-coloured mesh parented to the upper spine.
function carry(joint, look, woman, name) {
  const [shirt, , cut, bag] = look
  const pos = [],
    colors = [],
    faces = [],
    segments = 18
  function stack(tint, sections, offset = 0) {
    const color = new T.Color(tint)
    sections.forEach(([y, w, d, z, light = 1], k) => {
      const start = pos.length / 3
      for (let j = 0; j < segments; j++) {
        const angle = (j * Math.PI * 2) / segments
        const round = (t) => Math.sign(t) * Math.pow(Math.abs(t), 0.73)
        pos.push(offset + round(Math.sin(angle)) * w, y, z + round(Math.cos(angle)) * d)
        colors.push(color.r * light, color.g * light, color.b * light)
        const a = start + j,
          b = start + ((j + 1) % segments)
        if (k) faces.push(a - segments, b - segments, a, b - segments, b, a)
      }
    })
  }
  // Folded neck ribbing. The front drops onto the chest, the back wraps behind the neck.
  const hood = cut === 'hoodie',
    high = cut === 'track' || cut === 'blazer'
  const collar = new T.Color(cut === 'cardigan' ? 0xf4ede0 : shirt)
  const profile = hood
    ? [
        [0.115, -0.052, 0.24],
        [0.136, -0.021, 0.69],
        [0.142, -0.008, 0.99],
        [0.135, 0.001, 0.47],
        [0.127, 0.008, 0.57],
        [0.139, 0.022, 0.96],
        [0.13, 0.039, 0.85],
        [0.124, 0.046, 0.62],
        [0.112, 0.044, 0.48],
        [0.084, 0.031, 0.32],
        [0.058, -0.025, 0.28],
      ]
    : [
        [0.113, -0.034, 0.4],
        [0.119, -0.014, 0.81],
        [0.106, 0.004, 0.89],
        [0.096, high ? 0.052 : 0.019, 1.0],
        [0.089, high ? 0.055 : 0.02, 1.32],
        [0.075, high ? 0.049 : 0.017, 0.66],
        [0.064, -0.029, 0.45],
      ]
  const rings = 48
  for (const [radius, y, shade] of profile) {
    const start = pos.length / 3
    for (let j = 0; j < rings; j++) {
      const a = (j * Math.PI * 2) / rings,
        c = Math.cos(a),
        s = Math.sin(a)
      const front = Math.max(0, c)
      const fold = hood
        ? 0.007 * Math.sin(4 * a + y * 31) + 0.003 * Math.sin(8 * a + 1)
        : 0.0015 * Math.cos(5 * a + y * 55)
      const drop = front * front * (hood ? 0.052 : high ? 0.041 : 0.048)
      const light = shade * (1 + fold * 20)
      pos.push(
        (radius + fold) * s,
        0.074 + y - drop + fold + 0.019 * (1 - c) * 0.5,
        (radius + fold) * c - 0.016 + front * 0.014
      )
      colors.push(collar.r * light, collar.g * light, collar.b * light)
      const a0 = start + j,
        b = start + ((j + 1) % rings)
      if (start) faces.push(a0 - rings, b - rings, a0, b - rings, b, a0)
    }
  }
  if (bag) {
    stack(bag, [
      [-0.393, 0, 0, -0.19],
      [-0.393, 0.121, 0.045, -0.19, 0.38],
      [-0.376, 0.142, 0.081, -0.19, 0.39],
      [-0.33, 0.158, 0.089, -0.19, 0.41],
      [-0.32, 0.157, 0.091, -0.19, 1],
      [-0.202, 0.15, 0.099, -0.19],
      [-0.11, 0.145, 0.097, -0.19],
      [-0.025, 0.132, 0.085, -0.19],
      [0.026, 0.094, 0.069, -0.177],
      [0.039, 0.046, 0.034, -0.179],
      [0.043, 0, 0, -0.179],
    ])
    stack(
      bag,
      [
        [-0.339, 0, 0, -0.275],
        [-0.326, 0.107, 0.034, -0.27, 0.62],
        [-0.27, 0.12, 0.052, -0.275, 0.82],
        [-0.197, 0.114, 0.052, -0.27],
        [-0.182, 0.117, 0.048, -0.27, 0.25],
        [-0.17, 0.105, 0.046, -0.27, 0.34],
        [-0.146, 0.092, 0.037, -0.261],
        [-0.131, 0.075, 0.029, -0.253],
      ],
      0
    )
    stack(0xe1ceaf, [
      [-0.249, 0.041, 0.007, -0.324],
      [-0.222, 0.041, 0.007, -0.324],
    ])
    stack(
      0xbcbdba,
      [
        [-0.232, 0.005, 0.008, -0.318],
        [-0.179, 0.005, 0.008, -0.318],
      ],
      0.067
    )
  }
  if (cut === 'hoodie') {
    stack(shirt, [
      [-0.085, 0.036, 0.061, -0.11, 0.67],
      [-0.048, 0.104, 0.102, -0.104, 0.92],
      [0.016, 0.141, 0.116, -0.094],
      [0.056, 0.115, 0.116, -0.047],
      [0.077, 0.088, 0.095, -0.019, 0.65],
    ])
  }
  if (name === '阿岚') {
    stack(0x3f454d, [
      [-0.207, 0, 0, 0.165],
      [-0.207, 0.076, 0.041, 0.17, 0.6],
      [-0.122, 0.076, 0.046, 0.171],
      [-0.12, 0.075, 0.044, 0.171, 2],
      [-0.1, 0.028, 0.034, 0.17],
    ])
    stack(0x363a41, [
      [-0.203, 0, 0, 0.244],
      [-0.182, 0.051, 0.077, 0.244, 0.7],
      [-0.145, 0.051, 0.084, 0.244],
      [-0.125, 0, 0, 0.244, 0.47],
    ])
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geometry.setIndex(faces)
  geometry.computeVertexNormals()
  const obj = new T.Mesh(geometry, packMaterial)
  if (hood) {
    for (const side of [-1, 1]) {
      const end = side < 0 ? -0.142 : -0.116
      const path = new T.CatmullRomCurve3([
        new T.Vector3(side * 0.036, 0.042, 0.115),
        new T.Vector3(side * 0.037, 0.032, 0.149),
        new T.Vector3(side * 0.043, -0.013, 0.164),
        new T.Vector3(side * 0.047, -0.08, woman ? 0.196 : 0.18),
        new T.Vector3(side * 0.044, end, woman ? 0.211 : 0.192),
      ])
      const cord = new T.Mesh(new T.TubeGeometry(path, 16, 0.0034, 7), drawstring)
      const eye = new T.Mesh(new T.TorusGeometry(0.006, 0.0016, 6, 16), hardware)
      eye.position.set(side * 0.037, 0.034, 0.14)
      eye.rotation.x = -0.35
      const tip = new T.Mesh(new T.CylinderGeometry(0.004, 0.004, 0.022, 8), hardware)
      tip.position.copy(path.getPoint(1))
      tip.position.y -= 0.009
      cord.castShadow = true
      obj.add(cord, eye, tip)
    }
  }
  if (name === '阿岚') {
    const lens = new T.Mesh(
      new T.CylinderGeometry(0.043, 0.046, 0.032, 14),
      new T.MeshStandardMaterial({ color: 0x515766, roughness: 0.35, metalness: 0.5 })
    )
    lens.rotation.x = Math.PI / 2
    lens.position.set(0, -0.164, 0.323)
    const glass = new T.Mesh(
      new T.CircleGeometry(0.034, 14),
      new T.MeshStandardMaterial({ color: 0x213248, roughness: 0.08, metalness: 0.4 })
    )
    glass.position.set(0, -0.164, 0.34)
    obj.add(lens, glass)
  }
  obj.quaternion.copy(joint.getWorldQuaternion(tmpQuat)).invert()
  obj.scale.setScalar(woman ? 0.92 : 1)
  obj.castShadow = obj.receiveShadow = true
  joint.add(obj)
}
const hardware = new T.MeshStandardMaterial({ color: 0x9b958d, metalness: 0.8, roughness: 0.34 })
const drawstring = new T.MeshStandardMaterial({ color: 0xe7dfcf, roughness: 0.84 })
const packMaterial = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, side: T.DoubleSide })
packMaterial.onBeforeCompile = (shader) => {
  Object.assign(shader.uniforms, fabrics)
  shader.vertexShader =
    'varying vec3 clothPoint;\n' +
    shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
    #include <begin_vertex>
    clothPoint=position;
  `
    )
  shader.fragmentShader =
    'uniform sampler2D knitMask,knitNormal; varying vec3 clothPoint;\n' +
    shader.fragmentShader.replace(
      '#include <normal_fragment_maps>',
      `
    #include <normal_fragment_maps>
    vec2 stitch=vec2(clothPoint.x+clothPoint.z*.62,clothPoint.y-.47*clothPoint.z)*2.81;
    float weave=texture2D(knitMask,stitch).r;
    diffuseColor.rgb*=clamp(.96+(weave-.95)*2.5,.53,1.36);
    normal=normalize(normal+.38*vec3(texture2D(knitNormal,stitch).rg*2.-1.,0.));
  `
    )
}

// Dye in bind space so seams, woven stripes and straps move with the skinned body.
function wardrobe(rig, style, woman, name) {
  const [, top, pants, , cut, , tone] = style
  const material = new T.MeshStandardMaterial({ map: rig.map, roughness: 0.82 })
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      age: { value: ['陈伯', '老陶', '陆叔'].includes(name) ? 1 : 0 },
      shortCut: { value: ['阿岚', '南星', '秋白', '白露', '小满', '许宁', '阿音'].includes(name) ? 1 : 0 },
      shirt: { value: new T.Color(top) },
      denim: { value: new T.Color(pants) },
      silhouette: { value: woman ? 1 : 0 },
      kind: { value: ['plain', 'vest', 'apron', 'sailor'].indexOf(cut) },
      tanScale: { value: tone },
    })
    shader.vertexShader =
      'varying vec3 rest;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nrest=position;')
    shader.fragmentShader =
      'varying vec3 rest; uniform float silhouette, kind, tanScale, age,shortCut; uniform vec3 shirt, denim;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
        #include <map_fragment>
        float y=rest.y/mix(1.80,1.68,silhouette);
        float x=abs(rest.x);
        vec3 base=diffuseColor.rgb;
        float lum=dot(base,vec3(.31,.61,.08));
        vec3 skin=base*tanScale;
        if(textureSize(map,0).x<=1) skin=vec3(.61,.31,.17)*tanScale;
        float arm=smoothstep(.22,.25,x-.29*(y-.57));
        float seam=x-.98*(y-.678)-.292;
        if(silhouette==1.) seam=x-1.65*(y-.647)-.247;
        float sleeve=1.-smoothstep(-.004,.001,seam);
        float collar=.809-.032*smoothstep(.015,.109,rest.z)+.29*x;
        float cloth=1.-smoothstep(collar-.005,collar,y);
        if (y>.845) cloth=0.;
        if (y>.38 && x>.205) cloth*=sleeve;
        if (y>.84) {
          float hair=1.-smoothstep(.027,.083,lum);
          if (age>0.) {
            float beard=smoothstep(.856,.866,y)*(1.-smoothstep(.885,.9,y))*smoothstep(.037,.058,rest.z);
            float lip=length(vec2(rest.x*31.,(y-.884)*125.));
            beard*=smoothstep(.66,1.02,lip);
            float grain=fract(34.12*fract(dot(floor(rest.xy*1000.),vec2(.114,.327))));
            skin=mix(skin,vec3(.055)+lum*2.7,hair*.75);
            skin=mix(skin,vec3(.042,.04,.038)+lum*.51+grain*.08,beard*.78);
          }
        }
        float v=clamp(.63+lum*.95,.58,1.35);
        // Rolled cuffs and shadow just below the neck binding.
        if(y>.59 && x>.205 && seam>-.035) v*=seam>-.027 ? 1.28:.61;
        if(y>.74 && collar-y<.018) v*=collar-y<.013?.69:1.19;
        if(y>.61 && y<.71 && x<.145) v*=.96+.06*cos(189.*y+sin(rest.x*22.));
        vec3 fabric=shirt;
        if(kind==3. && y>.605 && y<.77)
          fabric=mix(shirt,vec3(.56,.48,.36),smoothstep(.53,.59,fract(y*40.))*.78);
        if(kind==1. && x<.052+.26*(y-.6)) fabric=vec3(.73,.65,.54);
        if(kind==2. && rest.z>0. && y<.815 && y>.49) {
          if (abs(x-.091)<.014) fabric=vec3(.24,.115,.049);
          if (abs(abs(x-.091)-.012)<.002) fabric=vec3(.44,.22,.088);
        }
        vec3 trousers=denim*(.8+clamp(lum,.06,.23)*1.25);
        float waist=mix(.573,.60,silhouette);
        if(y<waist && (arm<.5 || y<.38 || x<.21)) {
          if (y>waist-.022) trousers=vec3(.09,.05,.031);
          if (y>waist-.019 && x<.023 && rest.z>0.) trousers=vec3(.49,.35,.17);
          fabric=trousers;
          if(y>.38 && x<.21) cloth=1.;
        }
        if(shortCut==1. && y<mix(.342,.415,silhouette)) cloth=1.-smoothstep(.10,.111,y);
        if (y<.094) fabric=y<.014 ? vec3(.022,.018,.016) : vec3(.087,.047,.031);

        if (kind==1. && y<.783 && y>.595 && x<.006 && rest.z>0.)
          fabric=vec3(.46,.37,.28);
        diffuseColor.rgb=mix(skin, fabric*v, cloth);
      `
      )
  }
  return material
}

const hats = new Map()
function headwear(type, color) {
  if (!hats.has(type)) {
    const profile = {
      straw: [
        [0, 0.119],
        [0.076, 0.125],
        [0.097, 0.097],
        [0.108, 0.028],
        [0.113, 0.025],
        [0.115, 0.005],
        [0.185, -0.01],
        [0.206, -0.02],
        [0.206, -0.024],
        [0.108, -0.003],
      ],
      knit: [
        [0, 0.147],
        [0.036, 0.135],
        [0.08, 0.104],
        [0.104, 0.068],
        [0.109, 0.038],
        [0.115, 0.037],
        [0.117, -0.004],
        [0.106, -0.007],
      ],
      cap: [
        [0, 0.122],
        [0.057, 0.117],
        [0.089, 0.086],
        [0.108, 0.042],
        [0.11, 0.004],
        [0.121, 0.008],
        [0.123, 0.002],
        [0.106, -0.005],
      ],
      captain: [
        [0, 0.123],
        [0.099, 0.127],
        [0.131, 0.087],
        [0.117, 0.047],
        [0.111, 0.036],
        [0.111, 0.003],
        [0.124, 0.007],
        [0.125, 0.002],
        [0.109, -0.005],
      ],
      band: [
        [0.081, 0.086],
        [0.101, 0.073],
        [0.113, 0.021],
        [0.109, 0.017],
      ],
    }[type]
    const hat = new T.LatheGeometry(
      profile.map((p) => new T.Vector2(...p)),
      28
    )
    const pos = hat.attributes.position
    const colors = []
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i),
        y = pos.getY(i)
      if (
        (type === 'cap' || type === 'captain') &&
        y <= 0.0081 &&
        z > 0 &&
        Math.hypot(pos.getX(i), z) > 0.118
      )
        pos.setZ(i, z + 0.07 * (z / 0.124) ** 2)
      pos.setZ(i, pos.getZ(i) * 1.1)
      const band = (type === 'straw' && y < 0.027 && y > 0) || (type === 'captain' && y < 0.04)
      const v = band ? 0.065 : 1
      colors.push(v, v, v)
    }
    hat.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    hat.computeVertexNormals()
    hats.set(type, hat)
  }
  const tint = { straw: 0xd9ad6b, captain: 0xe4dbc3, knit: 0xb44833, cap: color, band: color }[type]
  const obj = new T.Mesh(
    hats.get(type),
    new T.MeshStandardMaterial({ color: tint, vertexColors: true, side: T.DoubleSide, roughness: 0.87 })
  )
  obj.scale.set(1.06, 1.16, 1.095)
  obj.castShadow = obj.receiveShadow = true
  return obj
}

// Shoe last profiles. Keep the sole and upper in a single draw, anchored to
// the foot in bind space so ankle flexion does not flatten the heel.
const shoeMaterial = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.58 })
const lasts = new Map()
function boot(foot, side, woman, campus) {
  const key = (woman ? 1 : 0) + (campus ? 2 : 0)
  if (!lasts.has(key)) {
    const pos = [],
      colors = [],
      triangles = []
    const rings = campus
      ? [
          [-0.002, 0, 0, 0.062, 0x403f40],
          [-0.002, 0.063, 0.156, 0.055, 0x434247],
          [0.008, 0.066, 0.155, 0.055, 0x434247],
          [0.012, 0.069, 0.157, 0.055, 0xd6d7d1],
          [0.029, 0.07, 0.159, 0.055, 0xe6e5dc],
          [0.035, 0.067, 0.156, 0.055, 0xf6f3ec],
          [0.043, 0.066, 0.156, 0.054, 0x5e6871],
          [0.053, 0.065, 0.149, 0.049, 0x395674],
          [0.071, 0.065, 0.142, 0.045, 0xf3f0ea],
          [0.076, 0.064, 0.138, 0.043, 0xfffdf7],
          [0.094, 0.062, 0.105, 0.022, 0xcac9c6],
          [0.116, 0.062, 0.095, 0.006, 0xe1dfda],
          [0.123, 0.063, 0.094, 0.005, 0x60616b],
          [0.127, 0.045, 0.059, -0.016, 0x434858],
        ]
      : [
          [-0.002, 0, 0, 0, 0x201d1b],
          [-0.002, 0.066, 0.162, 0.053, 0x191917],
          [0.02, 0.067, 0.164, 0.053, 0x1d1b19],
          [0.024, 0.067, 0.164, 0.053, 0xa88659],
          [0.029, 0.067, 0.164, 0.053, 0xa1835b],
          [0.033, 0.066, 0.163, 0.053, 0x503023],
          [0.065, 0.064, 0.158, 0.049, 0x693e27],
          [0.081, 0.063, 0.143, 0.038, 0x805638],
          [0.11, 0.058, 0.114, 0.009, 0x603a26],
          [0.14, 0.054, 0.083, -0.021, 0x704831],
          [0.195, 0.058, 0.077, -0.029, 0x744831],
          [0.2, 0.06, 0.078, -0.029, 0x372520],
          [0.218, 0.061, 0.08, -0.029, 0x4a342a],
          [0.218, 0, 0, -0.029, 0x231c19],
        ]
    rings.forEach(([y, w, d, z, hex], k) => {
      const tint = new T.Color(hex)
      for (let j = 0; j < 16; j++) {
        const angle = (j * Math.PI) / 8
        const s = Math.sin(angle),
          c = Math.cos(angle)
        pos.push(w * s * (1 + 0.16 * c), y, d * c + z)
        colors.push(tint.r, tint.g, tint.b)
        const i = k * 16 + j,
          next = k * 16 + ((j + 1) % 16)
        if (k) triangles.push(i - 16, next - 16, i, next - 16, next, i)
      }
    })
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
    geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    geo.setIndex(triangles)
    geo.computeVertexNormals()
    if (woman) geo.scale(0.88, 0.88, 0.87)
    lasts.set(key, geo)
  }
  const shoe = new T.Mesh(lasts.get(key), shoeMaterial)
  shoe.receiveShadow = shoe.castShadow = true
  shoe.quaternion.copy(foot.getWorldQuaternion(tmpQuat)).invert()
  const origin = foot.getWorldPosition(new T.Vector3())
  shoe.position.set(0, -origin.y, -0.009).applyQuaternion(shoe.quaternion)
  shoe.rotateY(side * (woman ? 0.14 : 0.29))
  foot.add(shoe)
  return shoe
}

// Pair of soft contact shadows. Project the moving soles onto the paving and
// fade a footprint as that foot leaves the ground. The patch is not a hit target.
const patch = new T.PlaneGeometry(1.46, 2.3).rotateX(-Math.PI / 2)
function contact(root, shoes) {
  const soles = [new T.Vector3(), new T.Vector3()]
  const local = new T.Matrix4()
  const mat = new T.ShaderMaterial({
    uniforms: { soles: { value: soles } },
    vertexShader: `varying vec2 p;
      void main(){
        p=position.xz;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `varying vec2 p;
      uniform vec3 soles[2];
      void main(){
        float shadow=.24*exp(-dot(p,p)*9.);
        for(int i=0;i<2;i++){
          vec2 q=(p-soles[i].xz)*vec2(8.4,4.8);
          shadow+=.67*exp(-dot(q,q)-7.*max(0.,soles[i].y));
        }
        gl_FragColor=vec4(.018,.012,.008,min(shadow,.91));
      }`,
    depthWrite: false,
    transparent: true,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  })
  const plane = new T.Mesh(patch, mat)
  plane.position.y = 0.004
  plane.raycast = () => {}
  plane.onBeforeRender = () => {
    local.copy(root.matrixWorld).invert()
    for (let i = 0; i < 2; i++)
      soles[i].set(0, 0, 0.055).applyMatrix4(shoes[i].matrixWorld).applyMatrix4(local)
  }
  root.add(plane)
}

const aprons = new Map()
const leather = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.74, side: T.DoubleSide })
// The bib follows the spine. Blend the panels into the thighs below the belt
// so the leather bends over the knees when the carpenter sits on the bench.
function apron(woman, skeleton) {
  if (!aprons.has(woman)) {
    const pos = [],
      colors = [],
      triangles = [],
      indices = [],
      weights = []
    const sections = [
      [0.392, 0.192, 0.175, 0.125, 0x6e341b],
      [0.398, 0.191, 0.174, 0.125, 0xc28652],
      [0.402, 0.19, 0.174, 0.125, 0x804529],
      [0.47, 0.182, 0.159, 0.114, 0x8e4f2f],
      [0.515, 0.178, 0.151, 0.101, 0x754024],
      [0.535, 0.174, 0.151, 0.082, 0x955731],
      [0.551, 0.158, 0.149, 0.082, 0x6e3b22],
      [0.553, 0.154, 0.154, 0.085, 0x482510],
      [0.573, 0.149, 0.153, 0.084, 0x562f1c],
      [0.575, 0.144, 0.148, 0.078, 0xb77746],
      [0.6, 0.143, 0.148, 0.079, 0x814329],
      [0.667, 0.129, 0.162, 0.104, 0x8f502f],
      [0.707, 0.116, 0.172, 0.149, 0x9e5e38],
      [0.712, 0.116, 0.174, 0.149, 0xbf8554],
      [0.718, 0.116, 0.171, 0.145, 0x64331d],
    ]
    const count = 20
    sections.forEach(([y, w, center, edge, tint], row) => {
      const shade = new T.Color(tint)
      for (let j = 0; j <= count; j++) {
        const u = (j * 2) / count - 1
        const hem = T.MathUtils.smoothstep(0.57 - y, 0, 0.15)
        const chest = T.MathUtils.smoothstep(y, 0.555, 0.73)
        const fold = Math.cos(14 * u) * 0.007 * hem
        pos.push(u * w, y * (woman ? 1.68 : 1.8), T.MathUtils.lerp(center, edge, u * u) + fold)
        const grain = j === 1 || j === count - 1 ? 1.38 : 1 + fold * 26
        colors.push(shade.r * grain, shade.g * grain, shade.b * grain)
        const left = T.MathUtils.smoothstep(u, -0.46, 0.46)
        indices.push(0, 1, 5, 10)
        weights.push(1 - hem - chest, hem * left, hem * (1 - left), chest)
        const n = row * (count + 1) + j
        if (j > 0 && row > 0) triangles.push(n - count - 2, n - count - 1, n, n - count - 2, n, n - 1)
      }
    })
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
    geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    geo.setAttribute('skinIndex', new T.Uint8BufferAttribute(indices, 4))
    geo.setAttribute('skinWeight', new T.Float32BufferAttribute(weights, 4))
    geo.setIndex(triangles)
    geo.computeVertexNormals()
    aprons.set(woman, geo)
  }
  const mesh = new T.SkinnedMesh(aprons.get(woman), leather)
  mesh.bind(skeleton, invBind)
  mesh.castShadow = mesh.receiveShadow = true
  return mesh
}

// A dark layered bob or asymmetric fringe follows the head joint. Vertex shading
// separates the locks; the opening is cut above the eyes in bind space.
// Swept scalp and tapered locks share strand coordinates. The highlight follows
// the direction of the fibre instead of reflecting from a smooth hard shell.
const locks = new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide, roughness: 0.67 })
locks.onBeforeCompile = (shader) => {
  shader.vertexShader =
    'varying vec2 strandUv;\n' +
    shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
    #include <begin_vertex>
    strandUv=uv;
  `
    )
  shader.fragmentShader =
    'varying vec2 strandUv;\n' +
    shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `
    float u=strandUv.x+.012*sin(strandUv.y*4.+strandUv.x*23.)+.003*sin(strandUv.y*8.);
    float stripe=sin(296.*u)+.52*cos(146.*u);
    float fine=sin(2721.*u+3.4*stripe)*.15+sin(1191.*u+stripe)*.23;
    float strand=1.+.26*stripe+fine*(1.-smoothstep(.00045,.004,fwidth(u)));
    vec3 eyeDir=normalize(vViewPosition);
    vec3 fibre=normalize(dFdx(vViewPosition)*dFdy(strandUv.x)-dFdy(vViewPosition)*dFdx(strandUv.x));
    vec3 key=normalize(vec3(-.53,.81,.45));
    float cosine=dot(fibre,normalize(key+eyeDir));
    float gleam=pow(max(0.,1.-cosine*cosine),12.);
    float edge=pow(1.-abs(dot(eyeDir,normal)),3.);
    outgoingLight=(outgoingLight+.23*diffuseColor.rgb)*strand
      + (.013*gleam+.048*edge)*vec3(1.,.69,.51)*(.2+.8*max(0.,dot(normal,key)))*strand;
    #include <opaque_fragment>
  `
    )
}
function hairstyle(head, name) {
  const long = ['云姐', '阿音', '海棠', '知夏'].includes(name)
  const geometry = new T.BufferGeometry()
  const pos = [],
    colors = [],
    uv = [],
    index = []
  const tint = new T.Color(long ? 0x49322b : 0x332929)
  const phase = name.charCodeAt(0) % 13
  function column(a, extension, protrusion, join) {
    const c = Math.cos(a),
      s = Math.sin(a)
    const front = T.MathUtils.smoothstep(c, 0.555, 0.784)
    const length = long ? -0.116 : -0.024
    const tip =
      T.MathUtils.lerp(
        length + 0.02 * Math.cos(a * 5 + phase) + 0.009 * Math.sin(14 * a),
        0.167 + 0.027 * s + 0.007 * Math.sin(a * 4),
        front
      ) - extension
    const levels = [
      [tip, 0.774 + 0.207 * front],
      [T.MathUtils.lerp(tip, 0.2, 0.23), 0.989],
      [T.MathUtils.lerp(tip, 0.2, 0.57), 1.024],
      [T.MathUtils.lerp(tip, 0.207, 0.86), 1.005],
      [0.202, 0.89],
      [0.227, 0.74],
      [0.246, 0.545],
      [0.257, 0.326],
      [0.263, 0.122],
      [0.264, 0],
    ]
    for (let j = 0; j < levels.length; j++) {
      const [y, r] = levels[j]
      const wave = 0.0036 * Math.sin(13 * a + 7 * y + phase) + 0.0024 * Math.sin(17 * a - 11 * y)
      const sweep = (1 - front) * Math.max(0, 0.105 - y)
      const lift = protrusion * (1 - j / 9)
      const radius = r * (1 + lift)
      const side = s * radius * (0.108 + wave) - 0.003 + 0.08 * sweep
      const curtain = front * (1 - j / 9) ** 2
      pos.push(
        side - 0.028 * curtain + (0.018 * front * j) / 9 + 0.002 * Math.sin(y * 23 + a),
        y,
        0.127 * radius * c - 0.014 - 0.44 * sweep + wave * r
      )
      const v = (1 + 0.19 * Math.sin(13 * a) + 0.12 * Math.cos(7 * a + 2 * y)) * (j === 0 ? 0.52 : 1)
      colors.push(tint.r * v, tint.g * v, tint.b * v)
      uv.push(a / (2 * Math.PI) + (1 - j / 9) ** 2 * 0.017 * Math.sin(a * 4), j / 9)
      const next = pos.length / 3 - 1,
        last = next - levels.length
      if (join && j) index.push(last - 1, next - 1, next, last - 1, next, last)
    }
  }
  const n = 96
  for (let i = 0; i <= n; i++) column((i / n - 0.5) * Math.PI * 2, 0, 0, i > 0)
  for (let i = 0; i < 86; i++) {
    const a = ((i * 2.39996) % (2 * Math.PI)) - Math.PI
    const fringe = Math.cos(a) > 0.71
    const t = 0.5 + 0.5 * Math.sin(13.52 * i + phase)
    const width = fringe ? 0.0014 + 0.003 * t : 0.004 + 0.019 * t
    const len = fringe ? 0.0005 + 0.004 * t : 0.009 + 0.042 * t
    column(a - width, len, 0.023 + t * 0.04, false)
    column(a, len + 0.005, 0.04 + t * 0.043, true)
    column(a + width, len * 0.5, 0.023 + t * 0.04, true)
  }
  geometry.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  const style = new T.Mesh(geometry, locks)
  style.quaternion.copy(head.getWorldQuaternion(tmpQuat)).invert()
  style.castShadow = style.receiveShadow = true
  head.add(style)
}
const lensPane = new T.SphereGeometry(1, 22, 12).scale(0.029, 0.022, 0.003)
const lensGlass = new T.MeshStandardMaterial({
  color: 0xb4d3e3,
  metalness: 0.26,
  roughness: 0.11,
  transparent: true,
  opacity: 0.079,
  depthWrite: false,
})
const frameShapes = new Map()
const frameFinish = new T.MeshStandardMaterial({ color: 0x16191a, roughness: 0.25, metalness: 0.24 })
function glasses(head, woman, optical = false) {
  if (!frameShapes.has(optical)) {
    const pos = [],
      normals = [],
      index = []
    function append(g) {
      const offset = pos.length / 3
      pos.push(...g.attributes.position.array)
      normals.push(...g.attributes.normal.array)
      for (const j of g.index.array) index.push(offset + j)
    }
    for (const side of [-1, 1]) {
      const lens = optical ? new T.TorusGeometry(0.94, 0.043, 8, 32) : new T.SphereGeometry(1, 14, 8)
      append(
        lens
          .scale(0.032, 0.024, optical ? 0.032 : 0.006)
          .rotateY(side * 0.125)
          .translate(side * 0.036, 0, 0)
      )
      append(
        new T.BoxGeometry(0.004, 0.004, 0.106).rotateY(-side * 0.08).translate(side * 0.069, 0.006, -0.051)
      )
    }
    append(new T.BoxGeometry(0.032, 0.004, 0.005).translate(0, 0.008, 0.007))
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
    geometry.setAttribute('normal', new T.Float32BufferAttribute(normals, 3))
    geometry.setIndex(index)
    frameShapes.set(optical, geometry)
  }
  const frames = new T.Mesh(frameShapes.get(optical), frameFinish)
  if (optical)
    for (const side of [-1, 1]) {
      const lens = new T.Mesh(lensPane, lensGlass)
      lens.position.x = side * 0.036
      lens.rotation.y = side * 0.125
      frames.add(lens)
    }
  frames.quaternion.copy(head.getWorldQuaternion(tmpQuat)).invert()
  frames.position.set(0, woman ? 0.11 : 0.131, woman ? 0.108 : 0.12).applyQuaternion(frames.quaternion)
  if (optical) frames.position.add(new T.Vector3(0, -0.003, -0.004).applyQuaternion(frames.quaternion))
  head.add(frames)
  return frames
}
function rod() {
  const line = new T.BufferGeometry().setFromPoints([
    new T.Vector3(0, 0, -0.15),
    new T.Vector3(0, 0.91, 2.25),
    new T.Vector3(0, -2.2, 2.32),
  ])
  const obj = new T.Line(line, new T.LineBasicMaterial({ color: 0x3f3027 }))
  const pole = new T.Mesh(
    new T.CylinderGeometry(0.004, 0.014, 2.57, 8),
    new T.MeshStandardMaterial({ color: 0x633416 })
  )
  pole.rotation.x = 1.21
  pole.position.set(0, 0.45, 1.05)
  obj.add(pole)
  return obj
}
const ring = new T.RingGeometry(0.42, 0.45, 48).rotateX(-Math.PI / 2)
const ringMat = new T.MeshBasicMaterial({ color: 0xffe79b, side: T.DoubleSide })
const tmpQuat = new T.Quaternion()
const zAxis = new T.Vector3(0, 0, 1)
const xAxis = new T.Vector3(1, 0, 0)
const invBind = new T.Matrix4()
export function villager(scene, i, name, campus = false, entry) {
  if (campus && entry) {
    const marker = new T.Mesh(ring, ringMat)
    marker.position.y = 0.03
    return student(scene, entry, (costumes[name] || costumes.阿岚)[0], name, geometry, marker, contact)
  }
  loadOriginals()
  const woman = women.has(name)
  const rig = woman ? rigs.woman : rigs.man
  const style = costumes[name] || costumes.阿岚
  const [height, top, , hat, , width, tone] = style
  const look = campus ? autumn[name] || autumn.阿岚 : null
  const root = new T.Group(),
    body = new T.Group()
  scene.add(root)
  root.add(body)
  const lod = new T.LOD()
  body.add(lod)
  const bones = rig.bones.map(({ name, position, rotation }) => {
    const bone = new T.Bone()
    bone.name = name
    bone.position.fromArray(position)
    bone.quaternion.fromArray(rotation).normalize()
    return bone
  })
  rig.bones.forEach(({ parent }, j) => (bones[parent] || body).add(bones[j]))
  const joints = Object.fromEntries(bones.map((b) => [b.name, b]))
  body.updateMatrixWorld(true)
  const skeleton = new T.Skeleton(bones)
  const material = campus ? campusWear(rig, look, woman, tone, name) : wardrobe(rig, style, woman, name)
  function skinned(geo) {
    const mesh = new T.SkinnedMesh(campus ? tailor(geo, woman) : geo, material)
    mesh.bind(skeleton, invBind)
    mesh.boundingSphere = new T.Sphere(new T.Vector3(0, 0.92, 0), 1.19)
    mesh.castShadow = mesh.receiveShadow = true
    mesh.raycast = function (ray, hits) {
      if (this.visible) T.SkinnedMesh.prototype.raycast.call(this, ray, hits)
    }
    return mesh
  }
  const low = skinned(rig.far)
  lod.addLevel(low, 14, 0.12)
  lod.raycast = () => {}
  const shoes = [boot(joints.LeftFoot, 1, woman, campus), boot(joints.RightFoot, -1, woman, campus)]
  contact(root, shoes)
  if (campus) carry(joints.Spine, look, woman, name)
  else if (style[4] === 'apron') body.add(apron(woman, skeleton))
  // Use the same camera decision for shoes and body, including the initial frame.
  const chooseLevel = lod.update
  lod.update = function (camera) {
    chooseLevel.call(this, camera)
    for (const shoe of shoes) shoe.visible = !low.visible
    if (shades) shades.visible = !low.visible
  }
  const head = joints.Head
  head.scale.x = 0.95 + ((name?.charCodeAt(0) ?? i) % 8) * 0.012
  if (hat && !campus) {
    const hatMesh = headwear(hat, top)
    hatMesh.quaternion.copy(head.getWorldQuaternion(tmpQuat)).invert()
    hatMesh.position
      .set(-0.004, woman ? 0.15 : 0.174, woman ? -0.012 : 0.006)
      .applyQuaternion(hatMesh.quaternion)
    head.add(hatMesh)
  }
  if (campus && ['云姐', '阿音', '海棠', '知夏', '麦子', '秋白', '小满'].includes(name)) hairstyle(head, name)
  const eyewear = campus ? look[4] : ['星野', '南星', '老陶', '白露', '秋白'].includes(name)
  const shades = eyewear ? glasses(head, woman, campus) : null
  const marker = new T.Mesh(ring, ringMat)
  marker.position.y = 0.03
  root.add(marker)
  const scale = height / (woman ? 1.68 : 1.8)
  body.scale.set(width * scale, scale, width * scale)
  const { walk, run } = rig.motion
  const idle = bones.map((bone, j) => {
    if (j < 9) return bone.quaternion.clone()
    return walk.frames[0][j].clone().slerp(walk.frames[12][j], 0.5)
  })
  const phase = (name?.charCodeAt(0) ?? i) % 31
  const hips = joints.Hips,
    base = hips.position.y
  let step = phase / 31,
    weight = 0,
    sprint = false,
    pole,
    previousX,
    previousZ
  return {
    root,
    height,
    update(a, dt, t, selected) {
      if (lod.levels.length === 1 && rig.fine) {
        const close = skinned(rig.fine)
        close.visible = false
        lod.addLevel(close, 0)
      }
      const [x, z] = a.pos
      const travel = previousX === undefined ? 0 : Math.hypot(x - previousX, z - previousZ)
      previousX = x
      previousZ = z
      const moving = !!(a.route.length || a.walking)
      const active = !moving && a.acting > 0
      const sitting = active && a.status === '坐长椅休息'
      const fishing = !campus && active && a.status === '钓鱼'
      root.position.set(x, 0, z + (sitting ? 0.39 : 0))
      const delta = a.yaw - root.rotation.y
      root.rotation.y +=
        Math.atan2(Math.sin(delta), Math.cos(delta)) * (sitting || !dt ? 1 : Math.min(1, dt * 14))
      marker.visible = selected
      weight += ((moving ? 1 : 0) - weight) * (1 - Math.exp(-dt * 18))
      if (dt && moving) sprint = travel > dt * 3.1
      if (moving && dt) step = (step + Math.min(0.155, travel / (sprint ? 2.57 : 1.64))) % 1
      const clip = sprint ? run : walk
      const frame = step * (clip.frames.length - 1)
      const k = Math.floor(frame),
        r = frame - k
      for (let j = 0; j < bones.length; j++) {
        const q = bones[j].quaternion.copy(idle[j])
        if (weight > 0.001) q.slerp(tmpQuat.copy(clip.frames[k][j]).slerp(clip.frames[k + 1][j], r), weight)
      }
      const breathing = Math.sin(2.12 * t + phase)
      hips.position.y = sitting
        ? 0.686 / scale
        : base * (1 - weight) +
          weight * T.MathUtils.lerp(clip.lift[k], clip.lift[k + 1], r) +
          0.004 * breathing
      joints.Spine.rotateX(breathing * 0.012 + (active ? 0.045 : 0))
      joints.RightShoulder.quaternion.premultiply(
        tmpQuat.setFromAxisAngle(zAxis, (0.08 + 0.016 * breathing) * (1 - weight))
      )
      joints.LeftShoulder.quaternion.premultiply(
        tmpQuat.setFromAxisAngle(zAxis, (-0.08 + 0.016 * breathing) * (1 - weight))
      )
      head.rotateY(Math.sin(t * 0.74 + phase) * 0.15 * (1 - weight))
      head.rotateX(0.033 * Math.sin(t * 1.18 + phase) + (a.bubble > 0 ? 0.06 * Math.cos(t * 6) : 0))
      if (sitting) {
        for (const side of ['Left', 'Right']) {
          joints[side + 'UpLeg'].quaternion.premultiply(tmpQuat.setFromAxisAngle(xAxis, -1.5))
          joints[side + 'Leg'].rotateX(1.44)
        }
      }
      if (active || a.bubble > 0) {
        const swing =
          a.bubble > 0
            ? 0.47 + 0.22 * Math.sin(7 * t)
            : active && !fishing && !sitting
              ? 0.66 + 0.3 * Math.sin(6 * t)
              : 0.38
        joints.RightShoulder.quaternion.premultiply(tmpQuat.setFromAxisAngle(xAxis, -swing))
        joints.RightArm.rotateX(-swing)
        if (a.bubble > 0)
          joints.RightShoulder.quaternion.premultiply(
            tmpQuat.setFromAxisAngle(zAxis, -0.64 - 0.18 * Math.sin(t * 6))
          )
        if (fishing || sitting)
          joints.LeftShoulder.quaternion.premultiply(tmpQuat.setFromAxisAngle(xAxis, -0.85))
      }
      if (fishing) {
        if (!pole) {
          pole = rod()
          scene.add(pole)
        }
        joints.RightHand.localToWorld(pole.position.set(0, 0.065, 0))
        pole.rotation.set(0.035 * Math.sin(4 * t), root.rotation.y, 0, 'YXZ')
      }
      if (pole) pole.visible = fishing
    },
  }
}
