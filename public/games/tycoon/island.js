import * as T from '/three.module.min.js'
import { sky } from './lanterns.js'
import { haven } from './coast.js'
import { kit, house } from './town.js'

const pi = Math.PI
const ivory = '#fff3de',
  jade = '#bae8cf'
const outer = { dx: 1.92, dz: 1.69, top: 0.44, across: 8, down: 6 }
const inner = { dx: 1.85, dz: 1.19, top: 0.49, across: 4, down: 4 }
function loop({ dx, dz, top, across, down }) {
  const list = []
  for (let i = 0; i < across; i++) list.push([i, 0])
  for (let i = 0; i < down; i++) list.push([across, i])
  for (let i = across; i > 0; i--) list.push([i, down])
  for (let i = down; i > 0; i--) list.push([0, i])
  return list.map(([x, z]) => new T.Vector3((x - across / 2) * dx, top, (z - down / 2) * dz))
}
export const points = [...loop(outer), ...loop(inner)]
export const sizeOf = (i) => (i < 28 ? outer : inner)

function waterMaterial() {
  return new T.ShaderMaterial({
    uniforms: { time: { value: 0 }, night: { value: 0 } },
    vertexShader: `varying vec2 water;
      void main(){
        vec4 p=modelMatrix*vec4(position,1.);
        water=p.xz;
        gl_Position=projectionMatrix*viewMatrix*p;
      }`,
    fragmentShader: `varying vec2 water;
      uniform float time, night;
      float hash(vec2 p){
        vec3 p3=fract(vec3(p.xyx)*.1031);
        p3+=dot(p3,p3.yzx+33.33);
        return fract((p3.x+p3.y)*p3.z);
      }
      float noise(vec2 p){
        vec2 i=floor(p),f=fract(p);
        f=f*f*(3.-2.*f);
        return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y);
      }
      float reef(vec2 p,vec2 extent){
        vec2 d=abs(p)-extent+.77;
        return length(max(d,0.))+min(max(d.x,d.y),0.)-.77;
      }
      float wake(vec2 p, float noiseVal) {
        float fade=smoothstep(.1,.86,p.x)*(1.-smoothstep(.8,3.5,p.x));
        float v=abs(p.y)-.294-p.x*.21+noiseVal*.115;
        float foam=(1.-smoothstep(.024,.112,abs(v)))*fade;
        return (foam+.24*fade*(1.-smoothstep(.04,.201,v)))*(.367+noiseVal);
      }
      float gleam(vec2 p, vec2 extent) {
        vec2 v = p / extent;
        return 1. / (1. + 3. * dot(v,v));
      }
      void main(){
        vec2 p=water;
        float t=time*.13;
        vec2 q=mat2(.95,.31,-.31,.95)*p;
        float tide=noise(q*.86+t*.12);
        float swell=noise(q*vec2(2.4,6.2)+t*.34+tide);
        float wave=noise(q*vec2(5.,19.)-t+swell*1.4);
        float light=noise(q*vec2(13.,53.)+t+tide*4.);
        float grain=.44*tide+.27*swell+.18*wave+.11*light;
        vec3 c=mix(vec3(.033,.338,.607),vec3(.068,.702,.742),.5+.48*cos(.171*p.x+.196*p.y+.6));
        c+=(grain-.5)*.184;
        c+=.17*smoothstep(.685,.89,.44*swell+.56*wave);
        vec2 a=p-vec2(.06,-.12);
        float d=abs(reef(a,vec2(7.68,5.07)))-.78;
        #ifdef DOUBLE_RING
          d=min(d,abs(reef(a,vec2(3.7,2.38)))-.62);
        #endif
        float isle=length((p-vec2(0.,.04))*vec2(.435,.79));
        float sand=isle-1.;
        #ifdef DOUBLE_RING
        vec2 pt=abs(p);
        sand=min(sand,length((pt-vec2(5.64,2.106))*vec2(1.19,.942))-1.);
        sand=min(sand,length((pt-vec2(5.4,6.71))*vec2(.404,1.032))-1.);
        sand=min(sand,length((p-vec2(0.,-6.71))*vec2(.41,1.067))-1.);
        sand=min(sand,length((pt-vec2(9.78,2.72))*vec2(.969,.439))-1.);
        #endif
        float shore=min(sand,d);
        c=mix(c,vec3(.125,.824,.828),.72*(1.-smoothstep(.018,1.,shore)));
        c=mix(c,vec3(.498,.914,.83),.777*(1.-smoothstep(.0,.231,sand)));
        float foam=cos(shore*31.-t*3.3+swell*3.3);
        c+=.188*smoothstep(.764,1.,foam)*(1.-smoothstep(.015,.433,shore))*(.45+swell);
        c+=.031*smoothstep(.831,.995,cos(shore*20.-t*2.8+tide*3.5))*(1.-smoothstep(.19,1.87,shore));
        c=mix(c,vec3(.45,.776,.714),.4*(1.-smoothstep(1.,1.65,isle)));
        c+=.14*smoothstep(.89,1.,cos(isle*36.-t*2.2+swell*3.))*(1.-smoothstep(.98,1.35,isle));
        // Blue hour. The darkest open water frames the ring. Lanterns break
        // into horizontal flecks near the quays and beneath the moving ferries.
        vec2 jitter=vec2(wave-.5,swell-.5);
        float flicker = smoothstep(.31,.88, .63*wave+.37*light);
        vec2 qv = p + jitter * vec2(.235,.184);
        if(night>.5){
          float band=cos(.29*p.x+.37*p.y+tide*.69);
          vec3 deep=mix(vec3(.026,.095,.229),vec3(.087,.211,.421),.54+.45*band);
          deep+=vec3(.134,.05,.109)*smoothstep(-4.,5.,p.x-p.y)*(.58+.42*band);
          vec3 shallows=mix(vec3(.026,.207,.422), vec3(.039,.54,.665),1.-smoothstep(.03,.93,shore+.28*jitter.x));
          vec3 sea=mix(shallows,deep,smoothstep(.24,2.4,shore+.5*jitter.x));
          sea+=.11*(grain-.5)+.029*flicker;
          sea+=vec3(.04,.215,.299)*smoothstep(.69,1.,foam)*(1.-smoothstep(.04,.56,shore));
          sea+=vec3(.02,.23,.273)*(1.-smoothstep(-.02,.226,shore));
          float lit=gleam(qv-vec2(.02,1.04),vec2(1.99,1.26));
          #ifdef DOUBLE_RING
          vec2 quays=abs(qv);
          lit+=gleam(quays-vec2(5.63,2.3),vec2(1.349,1.92));
          lit+=gleam(quays-vec2(5.67,6.766),vec2(2.968,1.56));
          lit+=gleam(quays-vec2(9.77,2.77),vec2(1.16,3.23));
          lit+=gleam(quays-vec2(2.46,7.92),vec2(.669,1.02));
          lit+=gleam(qv-vec2(.0,-6.916),vec2(2.613,1.72));
          #endif
          c=sea+vec3(.97,.354,.075)*lit*lit*(.39+1.14*flicker);
        }
        float glint = smoothstep(.818,.983,.4*light+.6*wave);
        c+=vec3(.96,1.,1.)*glint*(.35+night*.24);
        c*=.8+.20*smoothstep(-.01,.38,d);
        c*=.65+.35*smoothstep(-.06,.13,d);
        #ifdef DOUBLE_RING
        vec2 ferryA=vec2(mod(time*.763+6.,30.)-15.,8.83);
        vec2 ferryB=vec2(mod(time*.763+15.,30.)-15.,8.83);
        c+=night*vec3(1.,.472,.109)*flicker*(gleam(ferryA-qv,vec2(1.1,1.5))+gleam(ferryB+qv,vec2(1.1,1.5)));
        c+=.573*(wake(ferryA-p,wave)+wake(ferryB+p,wave));
        #endif
        gl_FragColor=vec4(c,1.);
      }`,
  })
}

// The four bends have a wider radius on the outside so the lane reads as
// a continuous loop, even when no properties have been bought yet.
function ceramic({ dx, dz, top }, bend) {
  const w = dx / 2 - 0.104,
    h = dz / 2 - 0.104
  const path = new T.Shape()
  for (let j = 0; j < 4; j++) {
    const a = (j * pi) / 2,
      r = bend === j ? Math.min(0.866, h * 1.47) : 0.093
    const x = (j === 0 || j === 3 ? 1 : -1) * (w - r),
      y = (j < 2 ? 1 : -1) * (h - r)
    path.absarc(x, y, r, a, a + pi / 2, false)
  }
  path.closePath()
  const mesh = new T.ExtrudeGeometry(path, {
    depth: top - 0.14,
    bevelSegments: 5,
    steps: 1,
    bevelSize: 0.082,
    bevelThickness: 0.088,
    curveSegments: 8,
  })
    .rotateX(-pi / 2)
    .translate(0, 0.052, 0)
  // Project the face engraving in world units, independent of the bevel UVs.
  const { position, uv } = mesh.attributes
  const tints = [],
    tint = new T.Color()
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i)
    uv.setXY(i, position.getX(i) / dx + 0.5, 0.5 - position.getZ(i) / dz)
    const shade = 0.61 + 0.39 * T.MathUtils.smoothstep(y, 0, top - 0.06)
    if (y < top - 0.081) tint.set(y > 0.09 ? (top === inner.top ? '#389580' : '#db923c') : '#25334c')
    else tint.setRGB(shade, shade, shade)
    tints.push(tint.r, tint.g, tint.b)
  }
  mesh.setAttribute('color', new T.Float32BufferAttribute(tints, 3))
  return mesh
}

// A gilt inlay follows the outside bend of each corner block. The lower
// edge has a faint wave motif so the playable surface stays quiet at a distance.
function enamel({ dx, dz }, bend, colour) {
  const canvas = document.createElement('canvas')
  canvas.width = 384
  canvas.height = Math.round((canvas.width * dz) / dx)
  const ctx = canvas.getContext('2d')
  const w = canvas.width,
    h = canvas.height
  const mint = colour === jade
  const grad = ctx.createLinearGradient(w * 0.18, 0, w * 0.41, h)
  grad.addColorStop(0, mint ? '#d4fbe8' : '#fffdf1')
  grad.addColorStop(0.66, colour)
  grad.addColorStop(1, mint ? '#99d6c4' : '#f2deb9')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, w, h)
  for (let row = 0; row < 3; row++) {
    ctx.beginPath()
    for (let j = -1; j < 8; j++) {
      const r = w / 12
      ctx.arc((j * 2 + (row % 2)) * r, h - 8 - row * 17, r, pi, pi * 2)
    }
    ctx.lineWidth = 3
    ctx.strokeStyle = mint ? '#459d8a1c' : '#bb894019'
    ctx.stroke()
  }
  const corners = [1, 0, 3, 2]
  for (const [inset, stroke] of [
    [23, '#fff9'],
    [18, mint ? '#419678b5' : '#bf8a41dc'],
  ]) {
    ctx.beginPath()
    ctx.roundRect(
      inset,
      inset,
      w - inset * 2,
      h - inset * 2,
      corners.map((j) => (j === bend ? Math.min(165, h * 0.67) : 22)),
    )
    ctx.strokeStyle = stroke
    ctx.lineWidth = 4
    ctx.stroke()
  }
  // A pair of pinstripes follows the bevel, engraved into the glaze.
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  texture.anisotropy = 4
  return new T.MeshStandardMaterial({ map: texture, emissiveMap: texture, vertexColors: true, roughness: 0.63 })
}
function lane(scene, coords, start, shape, paint) {
  const { across, down } = shape
  const bends = [across, 0, 2 * across + down, across + down]
  const pieces = new Map()

  for (let i = 0; i < (across + down) * 2; i++) {
    const corner = bends.indexOf(i)
    if (!pieces.has(corner)) pieces.set(corner, [ceramic(shape, corner), enamel(shape, corner, paint)])
    const tile = new T.Mesh(...pieces.get(corner))
    const { x, z } = coords[start + i]
    tile.position.set(x, 0, z)
    tile.receiveShadow = tile.castShadow = true
    scene.add(tile)
  }
}

function bridge(k, a, b) {
  const angle = Math.atan2(b.x - a.x, b.z - a.z)
  const len = a.distanceTo(b)
  const deck = (d, across = 0) => [
    a.x + Math.sin(angle) * d + across * Math.cos(angle),
    0.387,
    a.z + Math.cos(angle) * d - across * Math.sin(angle),
  ]
  const vertical = Math.abs(a.z - b.z) > 1
  const start = vertical ? 0.832 : 0.896,
    end = len - (vertical ? 0.57 : 0.926)
  const mid = (end + start) / 2
  const planks = Math.ceil((end - start) / 0.182)
  const depth = (end - start) / planks
  k.part('box', '#965233', ...deck(mid), 0.94, 0.066, end - start, 0, 0, angle)
  for (let j = 0; j < planks; j++) {
    const [x, y, z] = deck(start + (j + 0.5) * depth)
    k.part('box', j % 2 ? '#edb470' : '#f2c37c', x, y + 0.034, z, 0.904, 0.068, depth - 0.011, 0, 0, angle)
  }
  for (const side of [-1, 1]) {
    const posts = [start + 0.049, mid, end - 0.049]
    const [x, y, z] = deck(mid, side * 0.486)
    k.part('box', '#bd6432', x, y + 0.107, z, 0.072, 0.101, end - start, 0, 0, angle)
    k.part('box', '#ffe1a0', x, y + 0.163, z, 0.078, 0.037, end - start, 0, 0, angle)
    for (const d of posts) {
      const [x, , z] = deck(d, side * 0.482)
      k.part('cylinder', '#985331', x, 0.31, z, 0.146, 0.706)
      k.part('cylinder', '#ffcc67', x, 0.639, z, 0.176, 0.085)
      k.part('bulb', '#ffebae', x, 0.714, z, 0.132, 0.118)
      k.part('halo', '#ffac34', x, 0.74, z, 0.615)
    }
    for (const d of [mid - 0.162, mid + 0.142]) {
      const [x, , z] = deck(d, side * 0.113)
      k.part('box', '#163651', x, 0.475, z, 0.089, 0.036, 0.317, 0, 0, angle - side * 0.844)
    }
  }
}

export function makeIsland(canvas, state, colors) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  renderer.shadowMap.autoUpdate = false
  const scene = new T.Scene(),
    tick = []
  scene.background = new T.Color('#6dd8f5')

  const sun = new T.DirectionalLight('#fff2e5', 1.97)
  sun.position.set(-7, 13, 5)
  sun.castShadow = true
  Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 0.35, far: 34 })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.normalBias = 0.016
  sun.shadow.bias = -0.00016
  const ocean = new T.Mesh(new T.PlaneGeometry(140, 140), waterMaterial())
  ocean.rotation.x = -pi / 2
  ocean.position.y = -0.066
  scene.add(ocean)
  const k = kit(scene)
  lane(scene, points, 0, outer, ivory)
  if (state.board.length > 28) {
    ocean.material.defines.DOUBLE_RING = 1
    lane(scene, points, 28, inner, jade)
  }
  for (const [start, end] of Object.entries(state.bridges || {})) bridge(k, points[start], points[end])
  haven(k, scene, tick, state.board.length > 28)
  k.finish()
  const light = sky(scene, sun, ocean.material)

  // Build the three estate sizes once for each player and share their geometry.
  const templates = new Map()
  const estates = new Map()
  const template = (owner, level, icon) => {
    const style = [6, 9, 17, 21].includes(icon) ? 1 : [4, 7, 8, 18, 20].includes(icon) ? 2 : 0
    const key = owner + level + ':' + style
    if (!templates.has(key)) {
      const group = new T.Group(),
        pieces = kit(group)
      house(pieces, level, colors[owner], style)
      pieces.finish()
      templates.set(key, group)
    }
    return templates.get(key)
  }
  function update(state) {
    for (const [i, site] of state.board.entries()) {
      const current = estates.get(i)
      const key = site.owner + site.level
      if (current?.name === key) continue
      if (current) {
        current.removeFromParent()
        current.children.forEach((m) => m.dispose())
        estates.delete(i)
      }
      if (site.owner) {
        const building = template(site.owner, site.level, site.icon).clone()
        building.position.copy(points[i])
        building.name = key
        scene.add(building)
        estates.set(i, building)
      }
    }
    renderer.shadowMap.needsUpdate = true
  }
  return {
    update,
    resize(w, h, dpr) {
      renderer.setPixelRatio(dpr)
      renderer.setSize(w, h, false)
    },
    paint(camera, t, occupied, layout, night) {
      light(night)
      for (const [i, group] of estates) {
        const visible = !occupied.has(i) || layout[i].share
        const prev = group.userData.layout,
          next = layout[i]
        if (
          visible !== group.visible ||
          prev?.yaw !== next.yaw ||
          prev?.offset !== next.offset ||
          prev?.growth !== next.growth
        )
          renderer.shadowMap.needsUpdate = true
        group.userData.layout = next
        group.visible = visible
        // Face the camera while leaving the front half of the tile for its name.
        const { yaw, offset, scale, beside } = layout[i]
        group.rotation.y = yaw
        group.scale.setScalar(scale * next.growth)
        group.position.copy(points[i])
        if (beside) group.translateX(-offset)
        else group.translateZ(-offset)
        group.rotateY(-0.2)
      }
      ocean.material.uniforms.time.value = t
      for (const fn of tick) fn(t)
      renderer.render(scene, camera)
    },
    dispose() {
      for (const group of templates.values()) scene.add(group)
      scene.traverse((o) => {
        if (o.isInstancedMesh) o.dispose()
        if (o.isMesh) {
          o.geometry.dispose()
          o.material.map?.dispose()
          o.material.dispose()
        }
      })
      sun.shadow.dispose()
      renderer.dispose()
    },
  }
}
