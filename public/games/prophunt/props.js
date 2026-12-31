// Local, metre-scaled yard equipment. Origin on the floor, unrotated ramp climbs toward +X.
import * as T from '/three.module.min.js'
import { RoundedBoxGeometry } from './addons.min.js'
import { mergeGeometries } from './addons.min.js'

const PI = Math.PI, half = PI / 2
const rgb = (r, g, b) => new T.Color().setRGB(r, g, b)
const names = ['plywood', 'rough_wood', 'metal_plate_02', 'metal_plate', 'corrugated_iron_02', 'rusty_painted_metal']
let inventory

async function materials() {
  const loader = new T.TextureLoader()
  const sets = await Promise.all(names.map(async name => {
    const [map, normalMap, arm] = await Promise.all(['color','normal','arm'].map(async type => {
      const path = new URL('./props/' + name + '_' + type + '.jpg', import.meta.url)
      const texture = await loader.loadAsync(path.href)
      texture.wrapS = texture.wrapT = T.RepeatWrapping
      texture.anisotropy = 8
      if (type === 'color') texture.colorSpace = T.SRGBColorSpace
      return texture
    }))
    return {map, normalMap, aoMap:arm, roughnessMap:arm}
  }))
  function finish(i, color, metalness, roughness, normal, meters, gain = 1) {
    const mat = new T.MeshStandardMaterial({...sets[i], color, metalness, roughness,
      normalScale:new T.Vector2(normal,normal), aoMapIntensity:gain})
    mat.userData.meters = meters
    return mat
  }
  const m = {
    ply:finish(0,rgb(1.62,1.39,1.08),0,1,.7,1.85),
    timber:finish(1,rgb(2.2,1.38,.76),0,1,.66,1.8),
    steel:finish(2,rgb(1.55,2.15,2.82),.55,.92,.9,1.55),
    graphite:finish(2,rgb(.45,.64,.84),.46,.98,1.05,1),
    bolt:finish(2,rgb(4.2,5.3,6.5),.68,.62,.45,.54),
    strap:finish(2,rgb(.22,.26,.29),.44,.83,.45,.65),
    tread:finish(3,rgb(3.9,4.8,6.6),.62,.74,1.16,1.24,1.18),
    sheet:finish(4,rgb(1.18,1.63,1.99),.54,.85,1.1,2.65),
    oxide:finish(5,rgb(1.42,1.14,.97),.26,1,.86,1.68),
    yellow:finish(2,rgb(5.1,3.02,.39),.31,.99,.63,.94),
  }
  // Zinc finish over weathered diamond plate. Preserve a hint of the old paint.
  m.tread.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
      #include <map_fragment>
      float zinc = dot(diffuseColor.rgb,vec3(.2126,.7152,.0722));
      diffuseColor.rgb=mix(diffuseColor.rgb,zinc*vec3(.94,1.02,1.09),.82);
    `)
  }
  m.sheet.vertexColors = true
  m.ply.vertexColors = true
  m.mark = decalFactory(sets[2])
  return m
}

// Generate stencilled paint, printed freight labels and wear on their own surfaces.
function decalFactory(surface) {
  const cache = new Map()
  return (kind, id='') => {
    const key = kind + id
    if (cache.has(key)) return cache.get(key)
    const canvas = document.createElement('canvas')
    const w = canvas.width = 768
    const h = canvas.height = ({hazard:96, cargo:512, handling:240, arrow:512, sign:340, rating:220})[kind]
    const c = canvas.getContext('2d')
    let seed = 9983 + (id.charCodeAt(1) || 0)
    const rnd = () => (seed = (Math.imul(1664525,seed) + 1013904223) >>> 0) / 4294967296
    const ink = '#161b1b', cream = '#e9e2c8', yellow = '#efb52d'
    function rect(color, x, y, a, b) { c.fillStyle = color; c.fillRect(x,y,a,b) }
    function text(value, x, y, size, color=ink) {
      c.font = '900 ' + size + 'px "Arial Black",Arial,sans-serif'
      c.fillStyle = color
      c.fillText(value,x,y,w-x-20)
    }
    function poly(color, ...pts) {
      c.fillStyle = color
      c.beginPath()
      for (let i=0;i<pts.length;i+=2) c.lineTo(pts[i],pts[i+1])
      c.closePath()
      c.fill()
    }
    const num = id.slice(1).padStart(2,'0')
    if (kind==='hazard') {
      rect(ink,0,0,w,h)
      for (let x=-128;x<w+128;x+=192) poly(yellow,x,0,x+96,0,x+8,h,x-88,h)
    } else if (kind==='arrow') {
      for (let i=0;i<2;i++) {
        const x=60+i*340
        poly(cream,x,24,x+130,24,x+308,256,x+130,488,x,488,x+188,256)
      }
    } else if (kind==='cargo') {
      rect(cream,0,0,w,h)
      rect(ink,18,18,w-36,68)
      text('EXPORT    /    GENERAL CARGO',38,67,38,cream)
      text('WH  84-' + num,32,200,103)
      rect(ink,30,227,700,4)
      text('PORT OF ORIGIN     /     CN   NGB',31,278,31)
      text('GROSS WT    850 KG      •      LOT  7064',31,322,28)
      for (let x=35;x<730;) {
        const a=3+Math.floor(rnd()*10)
        rect(ink,x,345,a,105)
        x+=a+3+Math.floor(rnd()*7)
      }
      text('0   8   4   0   1   7   6   0   9   3   6   7   4   2   ' + num,46,490,23)
    } else if (kind==='handling') {
      c.strokeStyle=ink; c.lineWidth=10
      for (const x of [10,270,530]) c.strokeRect(x,10,222,217)
      for (const x of [80,160]) {
        poly(ink,x-34,95,x,35,x+34,95)
        rect(ink,x-12,92,24,84)
      }
      rect(ink,46,188,147,13)
      poly(ink,329,42,435,42,421,112,392,131,392,181,432,181,432,196,331,196,331,181,373,181,373,131,343,112)
      c.fillStyle=ink;c.beginPath();c.arc(641,125,78,PI,2*PI);c.fill()
      c.beginPath();c.moveTo(641,35);c.lineTo(641,168);c.arc(621,167,20,0,PI);c.stroke()
    } else if (kind==='sign') {
      rect('#19292b',0,0,w,h)
      rect(yellow,16,16,736,308);rect(ink,24,24,720,292)
      text('ZONE  /  04',50,91,45,yellow)
      text('B-' + num,38,277,202,cream)
      rect(yellow,576,53,138,232)
      poly(ink,640,85,592,185,629,185,629,253,653,253,653,185,698,185)
    } else if (kind==='rating') {
      rect(yellow,0,0,w,h)
      text('MAX    2 500   KG',29,125,77)
      text('LOADING RAMP    /    ' + id,35,188,36)
    }
    // Flecks, scraped edges and short scratches break up the painted marks.
    const paint = kind === 'hazard' || kind === 'arrow' || kind === 'handling'
    for (let i=0; i<w*h*.032; i++) {
      const x=rnd()*w,y=rnd()*h,chip = paint && rnd()>.65
      c.globalCompositeOperation = chip ? 'destination-out' : 'source-atop'
      c.globalAlpha = chip ? .98 : rnd()*.26
      rect(rnd()<.7?'#362719':'#fff',x,y,1+rnd()**6*18,1+rnd()**4*6)
    }
    c.globalAlpha=1
    c.globalCompositeOperation='source-over'
    const map = new T.CanvasTexture(canvas)
    map.colorSpace = T.SRGBColorSpace
    map.anisotropy = 8
    if (kind==='hazard') map.wrapS=map.wrapT=T.RepeatWrapping
    const mat = new T.MeshStandardMaterial({...surface,map,roughness:1,metalness:paint?.21:.06,
      normalScale:new T.Vector2(.5,.5),alphaTest:.38,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2})
    cache.set(key,mat)
    return mat
  }
}

// Batch by material within a prop so it stays independently movable.
function kit(model, m) {
  const batches = new Map()
  let yaw=0, n=Number(model.id.slice(1))*17
  function add(mat, g, x,y,z, rz=0, rx=0) {
    if (g.index) g=g.toNonIndexed()
    g.clearGroups()
    if (rx) g.rotateX(rx)
    if (rz) g.rotateZ(rz)
    g.translate(x,y,z)
    if (yaw) g.rotateY(yaw)
    if (!batches.has(mat)) batches.set(mat,[])
    batches.get(mat).push(g)
  }
  function block(mat, w,h,d, x,y,z, r=.006, rz=0) {
    const shell = mat===m.ply && h>1
    const g = shell ? new T.BoxGeometry(w,h,d,18,18,18).toNonIndexed()
      : r ? new RoundedBoxGeometry(w,h,d,1,r) : new T.BoxGeometry(w,h,d).toNonIndexed()
    const uv = g.attributes.uv, scale=mat.userData.meters
    const shade = mat.vertexColors ? new Float32Array(3*uv.count) : null
    const ox=(++n*.413)%1, oy=(n*.687)%1
    for (let i=0;i<uv.count;i++) {
      const side = Math.floor(i*3/uv.count)
      const a=side===0?d:w, b=side===1?d:h
      let u=uv.getX(i)*a, v=uv.getY(i)*b
      if (shade) {
        // Contact darkening against the inside of the packing frame and straps.
        const edge = Math.min(u,a-u,v,b-v)
        const ao = T.MathUtils.smoothstep(edge, .085, .235)
        const strap = Math.abs(Math.abs(u-w/2)-model.w*.254)
        const value = (.56 + .44*ao) * (side===2 ? .79+.21*T.MathUtils.smoothstep(strap,0,.08) : 1)
        shade.set([value,value,value],3*i)
      }
      if (mat===m.timber && w>=h && w>=d) [u,v]=[v,-u]
      if (mat===m.ply && (side===0||side===2)) [u,v]=[v,-u]
      uv.setXY(i,u/scale+ox,v/scale+oy)
    }
    if(shade) g.setAttribute('color',new T.BufferAttribute(shade,3))
    add(mat,g,x,y,z,rz)
  }
  function plate(mat, w,h,x,y,z, rz=0, rx=0, repeat=1) {
    const g = new T.PlaneGeometry(w,h)
    const uv=g.attributes.uv
    for(let i=0;i<uv.count;i++) uv.setX(i,uv.getX(i)*repeat)
    add(mat,g,x,y,z,rz,rx)
  }
  function bolt(x,y,z, radius=.021) {
    add(m.graphite,new T.CylinderGeometry(radius*1.35,radius*1.35,.005,10),x,y,z,0,half)
    add(m.bolt,new T.CylinderGeometry(radius*.84,radius,.014,6),x,y,z+.007,0,half)
  }
  function finish() {
    const group = new T.Group()
    group.name = model.id
    for (const [mat, geometries] of batches) {
      const geometry = mergeGeometries(geometries)
      // The wedge tapers to the floor. Trim the toe of the tread and deck rails flush.
      if (model.kind==='ramp') {
        const p=geometry.attributes.position
        for (let i=0;i<p.count;i++) {
          p.setXYZ(i,Math.min(p.getX(i),model.w/2),Math.max(0,p.getY(i)),p.getZ(i))
        }
      }
      const mesh = new T.Mesh(geometry,mat)
      mesh.castShadow = mesh.receiveShadow = true
      group.add(mesh)
    }
    // Align outer fasteners to the collision envelope. Parent transforms stay untouched.
    const box = new T.Box3().setFromObject(group)
    const size = box.getSize(new T.Vector3())
    const center = box.getCenter(new T.Vector3())
    for (const mesh of group.children) {
      mesh.geometry.translate(-center.x,-box.min.y,-center.z)
      mesh.geometry.scale(model.w/size.x,model.h/size.y,model.d/size.z)
    }
    return group
  }
  return {add,block,plate,bolt,finish,face:a=>{yaw=a}}
}

function barrier(o,m) {
  const {add,block,plate,bolt,finish,face}=kit(o,m)
  const l=Math.max(o.w,o.d), h=o.h, d=Math.min(o.w,o.d)
  const bays=Math.max(1,Math.ceil(l/2.95)), bay=(l-.19)/bays
  const align=o.w<o.d?half:0
  face(align)
  block(m.graphite,l-.08,h-.11,d-.18,0,h/2,0)
  for (let i=0;i<=bays;i++) {
    const x=bay*(i-bays/2)
    block(m.steel,.15,h-.03,d-.067,x,h/2,0,.009)
    block(m.steel,.19,.11,d,x,.055,0,.008)
    block(m.bolt,.17,.025,d-.035,x,h-.013,0,.005)
  }
  // Face-fluted cold rolled sheet, recessed between the steel posts.
  for (const angle of [align,align+PI]) {
    face(angle)
    const g=new T.PlaneGeometry(l-.15,h-.2,Math.ceil(l*58),5)
    const {position,uv}=g.attributes
    const brightness=new Float32Array(position.count*3)
    for (let i=0;i<position.count;i++) {
      const x=position.getX(i)
      const rib=Math.cos(x*2*PI/.113)
      const y=([0,.055,.14,.86,.945,1][Math.round(uv.getY(i)*5)]-.5)*(h-.2)
      position.setY(i,y)
      position.setZ(i,.019*rib)
      uv.setXY(i,x/2.65,y/2.65+.5)
      const post = Math.abs((x/bay+bays*.5)-Math.round(x/bay+bays*.5))*bay
      const ao = T.MathUtils.smoothstep(Math.min(post,h*.5-Math.abs(y)),.08,.31)
      const value = (.57+.43*ao)*(.91+.09*rib)
      brightness.set([value,value,value],3*i)
    }
    g.setAttribute('color',new T.BufferAttribute(brightness,3))
    g.computeVertexNormals()
    add(m.sheet,g,0,h/2,d/2-.068)
    for(const y of [.14,h-.095]) block(m.steel,l-.09,.142,.1,0,y,d/2-.071,.009)
    for(let i=0;i<=bays;i++) {
      const x=bay*(i-bays/2)
      block(m.graphite,.168,h-.165,.028,x,h/2,d/2-.032)
      block(m.steel,.107,h-.20,.018,x,h/2,d/2-.018)
      for(const y of [.22,.34,h/2,h-.31,h-.19]) bolt(x,y,d/2-.011,.018)
      if(!i || i===bays) {
        block(m.yellow,.121,.69,.026,x,.735,d/2-.015)
        plate(m.mark('hazard'),.68,.105,x,.735,d/2-.001,half)
      }
    }
    const x=bay*(.5-bays/2)
    block(m.steel,.63,.289,.056,x,h*.69,d/2-.048,.008)
    plate(m.mark('sign',o.id),.604,.267,x,h*.69,d/2-.018)
    for (const end of [-1,1]) bolt(x+.29*end,h*.69,d/2-.016,.01)
  }
  face(align)
  block(m.steel,l-.04,.085,d-.044,0,h-.043,0,.009)
  for (const end of [-1,1]) {
    face(align+half*end)
    block(m.oxide,d-.065,h-.15,.039,0,h/2,l/2-.021)
    plate(m.mark('hazard'),.85,.175,0,.74,l/2+.001,half)
  }
  return finish()
}

function crate(o,m) {
  const {block,plate,bolt,finish,face}=kit(o,m)
  const {w,h,d}=o, middle=(h+.18)/2
  // Forklift runners, cross decking, plywood shell and upright corner battens.
  for (const x of [-w*.399,0,w*.399]) block(m.timber,.155,.132,d-.067,x,.066,0)
  block(m.timber,w-.035,.085,d-.035,0,.157,0)
  block(m.ply,w-.19,h-.28,d-.19,0,middle,0)
  for (const sign of [-1,1]) for (const end of [-1,1]) {
    block(m.timber,.156,h-.235,.156,(w/2-.12)*sign,middle,(d/2-.12)*end,.01)
  }
  for (let side=0;side<4;side++) {
    face(side*half)
    const L=side%2?d:w, D=side%2?w:d
    const z=D/2
    for (const y of [.303,h-.143]) {
      block(m.timber,L-.105,.189,.095,0,y,z-.084,.008)
      for (const s of [-1,1]) for (const dx of [.11,.183]) bolt((L/2-dx)*s,y,z-.036,.014)
    }
    for (const s of [-1,1]) {
      const x=(L/2-.132)*s
      for (const y of [.445,h-.28,middle]) bolt(x,y,z-.042,.014)
      block(m.graphite,.19,.16,.018,x,.313,z-.028,.004)
      for (const dx of [-.061,.061]) bolt(x+dx,.313,z-.017,.013)
    }
    if (side%2) {
      // Diagonal braces run from cleat to cleat rather than across the label.
      const run=L-.452,rise=h-.707
      const angle = Math.atan2(rise,run)
      block(m.timber,Math.hypot(run,rise),.153,.064,0,middle,z-.064,.007,angle)
      for (const s of [-1,1]) bolt(s*run*.445,middle+s*rise*.445,z-.032,.016)
      plate(m.mark('handling'),.526,.165,-L*.18,h*.723,z-.094)
      plate(m.mark('cargo',o.id),.37,.247,L*.2,.635,z-.094)
    } else {
      plate(m.mark('handling'),.505,.158,0,h*.752,z-.094)
      plate(m.mark('cargo',o.id),.422,.281,.018,h*.508,z-.094)
      for (const sign of [-1,1]) {
        const x=sign*L*.254
        block(m.strap,.058,h-.154,.011,x,(h+.135)/2,z-.026,.003)
        block(m.bolt,.083,.124,.021,x,.657,z-.019,.004)
        block(m.strap,.068,.069,.014,x,.655,z-.008,.003)
        block(m.steel,.074,.018,.016,x,.663,z-.004,.003)
      }
    }
  }
  face(0)
  block(m.ply,w-.19,.078,d-.19,0,h-.097,0)
  for (const s of [-1,1]) {
    block(m.timber,.158,.06,d-.08,s*(w/2-.12),h-.046,0)
    block(m.timber,w-.405,.06,.158,0,h-.046,s*(d/2-.12))
    block(m.strap,.058,.013,d-.043,s*w*.254,h-.011,0,.003)
  }
  plate(m.mark('handling'),.67,.21,0,h-.048,0,0,-half)
  return finish()
}

function ramp(o,m) {
  const {block,add,plate,bolt,finish,face}=kit(o,m)
  const {w,d,h}=o, rise=Math.atan2(h,w), run=Math.hypot(w,h)
  const slope=(along,lift,z=0)=>[along*Math.cos(rise)-lift*Math.sin(rise), h/2+along*Math.sin(rise)+lift*Math.cos(rise),z]
  // Loading wedge with an enclosed back, longitudinal rails and riveted gussets.
  block(m.steel,.13,h-.185,d-.12,w/2-.073,(h-.185)/2,0)
  for(let i=0;i<4;i++) {
    const width=run/4
    block(m.tread,width-.011,.064,d-.12,...slope((i-1.5)*width,-.037),.009,rise)
    for(const side of [-1,1]) for(const end of [-1,1]) {
      const along=(i-1.5)*width + end*(width/2-.075)
      add(m.bolt,new T.CylinderGeometry(.022,.027,.009,8),...slope(along,-.002,side*(d/2-.265)),rise)
    }
  }
  for (const s of [-1,1]) {
    block(m.yellow,run-.04,.087,.177,...slope(0,-.039,s*(d/2-.105)),.009,rise)
    plate(m.mark('hazard'),run-.065,.147,...slope(0,.007,s*(d/2-.104)),rise,-half,4)
    face(s===1?0:PI)
    const z=d/2-.056
    const a=-s*(w/2-.33), b=s*(w/2-.12)
    const panel=new T.BufferGeometry()
    const points=[a,.063,z-.068,b,.063,z-.068,b,h-.19,z-.068]
    if(s===-1) points.push(...points.splice(3,3))
    panel.setAttribute('position',new T.Float32BufferAttribute(points,3))
    const uv=[]
    for(let i=0;i<9;i+=3) uv.push(points[i]/1.8,points[i+1]/1.8)
    panel.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
    panel.computeVertexNormals()
    add(m.graphite,panel,0,0,0)
    block(m.steel,w-.3,.14,.1,s*.12,.076,z,.007)
    block(m.steel,run-.34,.13,.095,s*.118,h/2-.082,z,.007,s*rise)
    const len=(w-.47)/4
    for (let i=1;i<=4;i++) {
      const x=a+s*len*i,y=(x*s+w/2)*h/w-.22
      block(m.steel,.115,y,.094,x,y/2,z,.006)
      for(const by of [.086,y-.021]) bolt(x,by,z+.048,.019)
      if(i<4) {
        const cross=Math.hypot(len-.09,y-.16)
        block(m.steel,cross,.072,.056,x+s*len*.5,y*.5+.04,z-.027,.004,-s*Math.atan2(y-.16,len-.09))
      }
    }
    const sign=b-s*.48
    block(m.steel,.68,.21,.033,sign,.816,z+.027,.004)
    plate(m.mark('rating',o.id),.624,.18,sign,.816,z+.045)
    for(const dx of [-.32,.32]) bolt(sign+dx,.816,z+.043,.012)
    face(0)
  }
  for (const along of [-.74,.74]) plate(m.mark('arrow'),.67,.61,...slope(along,.001),rise,-half)
  return finish()
}

export async function props(objects) {
  const m=await (inventory ||= materials())
  return objects.map(o=>({wall:barrier,box:crate,ramp}[o.kind])(o,m))
}
