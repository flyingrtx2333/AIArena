import * as T from '/three.module.min.js'
import { Model } from './sculpt.js'

function texture(file) {
  if (file !== 'dawn' && matchMedia('(width < 1800px)').matches) file = 'compact/' + file
  const tex = new T.TextureLoader().load('/games/tiandao/' + file + '.webp', () =>
    window.dispatchEvent(new Event('valley-loaded')),
  )
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}
export const atlas = texture('materials'),
  dawn = texture('dawn'),
  leaves = texture('grove')

// Sample a repeating patch inside one texture atlas. Mirroring at tile edges
// avoids visible seams across the long stairs and the faces of cliffs.
export function finish(model, parent, patch = 0, size = 5, options = {}) {
  const shader = new T.MeshPhongMaterial({
    map: atlas,
    side: T.DoubleSide,
    vertexColors: true,
    specular: patch === 0 ? 0x161820 : 0x544937,
    shininess: patch === 0 ? 8 : 28,
    ...options,
  })
  shader.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace(
      '#include <map_fragment>',
      `
      vec2 st=1.-abs(mod(vMapUv,2.)-1.);
      st=st*.493+vec2(${(patch % 2) * 0.5 + 0.0035},${patch < 2 ? 0.5035 : 0.0035});
      diffuseColor*=texture2D(map,st);
    `,
    )
  }
  shader.customProgramCacheKey = () => String(patch)
  const mesh = model.mesh(parent, shader)
  const original = mesh.geometry
  const g = original.toNonIndexed()
  mesh.geometry = g
  original.dispose()
  g.computeVertexNormals()
  const uv = [],
    p = g.attributes.position,
    n = g.attributes.normal
  for (let i = 0; i < p.count; i++) {
    const x = Math.abs(n.getX(i)),
      y = Math.abs(n.getY(i)),
      z = Math.abs(n.getZ(i))
    if (y > Math.max(x, z)) uv.push(p.getX(i) / size, p.getZ(i) / size)
    else uv.push((x > z ? p.getZ(i) : p.getX(i)) / size, p.getY(i) / size)
  }
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  mesh.castShadow = mesh.receiveShadow = true
  return mesh
}
export function inlay(parent, x, y, z, r, vertical = false) {
  const material = new T.MeshPhongMaterial({ map: atlas, shininess: 48, specular: 0x6c5546, side: T.DoubleSide })
  const g = new T.CircleGeometry(r, 96)
  const uv = g.attributes.uv
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.486 + 0.007, uv.getY(i) * 0.486 + 0.007)
  const disk = new T.Mesh(g, material)
  disk.rotation.x = vertical ? 0 : -Math.PI / 2
  disk.position.set(x, y, z)
  disk.receiveShadow = true
  parent.add(disk)
  return disk
}

export function garden(scene, rng) {
  const m = new Model(),
    uv = []
  function card(index, x, y, z, w, h, a, slope = 0, shade = 0xffffff) {
    const c = w * 0.5 * Math.cos(a),
      s = w * 0.5 * Math.sin(a)
    const f = 0.5 * (index % 2),
      t = index < 2 ? 0.5 : 0
    m.face(
      [x - c, y, z - s],
      [x + c, y, z + s],
      [x + c - s * slope, y + h, z + s + c * slope],
      [x - c - s * slope, y + h, z - s + c * slope],
      shade,
    )
    uv.push(f + 0.004, t + 0.005, f + 0.496, t + 0.005, f + 0.496, t + 0.495, f + 0.004, t + 0.495)
  }
  return {
    tree(x, y, z, h, red = false) {
      const angle = (rng() - 0.5) * 0.9
      for (let j = 0; j < 3; j++) {
        card(+red, x, y - h * 0.065, z, h, h * (1 - j * 0.055), angle + j * 1.05, 0.14, red ? 0xffbaa0 : 0xadb9b1)
      }
    },
    grass(x, y, z, h) {
      const a = rng() * Math.PI
      for (let i = 0; i < 2; i++) card(3, x, y - h * 0.12, z, h * 0.78, h, a + i * 1.63, 0.38)
    },
    build() {
      const material = new T.MeshLambertMaterial({
        side: T.DoubleSide,
        map: leaves,
        vertexColors: true,
        alphaTest: 0.4,
      })
      const mesh = m.mesh(scene, material)
      mesh.geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
      mesh.castShadow = mesh.receiveShadow = true
    },
  }
}

export function atmosphere(scene, rng) {
  const time = { value: 0 }
  const sky = new T.Mesh(
    new T.SphereGeometry(155, 64, 40),
    new T.ShaderMaterial({
      uniforms: { panorama: { value: dawn }, tone: { value: new T.Color() } },
      side: T.BackSide,
      depthWrite: false,
      vertexShader: `varying vec3 ray;
      void main(){ray=position;gl_Position=projectionMatrix*viewMatrix*vec4(position+cameraPosition,1.);}`,
      fragmentShader: `varying vec3 ray;
      uniform sampler2D panorama;
      uniform vec3 tone;
      void main(){
        vec3 d=normalize(ray);
        float a=atan(d.x,-d.z);
        float u=1.-abs(mod(a/2.21+.53,2.)-1.);
        float v=.52+asin(d.y)*1.11;
        vec3 clouds=texture2D(panorama,vec2(u,clamp(v,.002,.998))).rgb;
        clouds=mix(clouds,vec3(.28,.34,.45),smoothstep(.09,.47,-v+.1));
        gl_FragColor=vec4(clouds*tone,1.);
        #include <colorspace_fragment>
      }`,
    }),
  )
  sky.frustumCulled = false
  sky.renderOrder = -10
  scene.add(sky)
  const fog = new T.Mesh(
    new T.PlaneGeometry(190, 190),
    new T.ShaderMaterial({
      uniforms: { time, haze: { value: new T.Color() } },
      side: T.DoubleSide,
      transparent: true,
      depthWrite: false,
      vertexShader: `varying vec3 wp;
    void main(){wp=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);}`,
      fragmentShader: `varying vec3 wp;
    uniform float time;
    uniform vec3 haze;
    float hash(vec2 p){vec3 q=fract(p.xyx*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z);}
    float noise(vec2 p){
      vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
      return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);
    }
    void main(){
      vec2 q=wp.xz*.136+vec2(time*.032,time*.019);
      float n=.5*noise(q)+.25*noise(q*2.43)+.14*noise(q*5.1)+.08*noise(q*11.)+.04*noise(q*21.);
      float alpha=(.26+smoothstep(.29,.78,n)*.74)*(1.-smoothstep(34.,75.,length(wp.xz)));
      gl_FragColor=vec4(haze*(.69+n*.65),alpha);
      #include <colorspace_fragment>
    }`,
    }),
  )
  fog.rotation.x = -Math.PI / 2
  fog.position.y = -4.6
  scene.add(fog)
  const geo = new T.BufferGeometry(),
    positions = new Float32Array(1080)
  const start = Array.from(positions, () => rng())
  const attribute = new T.BufferAttribute(positions, 3)
  geo.setAttribute('position', attribute)
  const dust = new T.Points(
    geo,
    new T.PointsMaterial({ size: 0.046, color: 0xffdf93, transparent: true, opacity: 0.86, depthWrite: false }),
  )
  dust.frustumCulled = false
  scene.add(dust)
  const sun = new T.DirectionalLight(0xffddad, 3.6)
  sun.position.set(14, 20, -24)
  sun.castShadow = true
  const limit = 26
  Object.assign(sun.shadow.camera, { top: limit, bottom: -limit, left: -limit, right: limit, near: 0.1, far: 76 })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.normalBias = 0.044
  sun.shadow.bias = -0.00025
  sun.shadow.autoUpdate = false
  sun.shadow.needsUpdate = true
  const ambient = new T.HemisphereLight(0xdbe3ff, 0x907b78, 1.27)
  const fill = new T.DirectionalLight(0xffeee9, 0.94)
  fill.position.set(-7, 6, 9)
  scene.add(sun, ambient, fill)
  scene.fog = new T.FogExp2(0xb1bdcc, 0.019)
  const tones = {
    魔修入侵: [0x9d82af, 0xff7c68, 0xb85e78],
    天降灵雨: [0xa1b5d4, 0xc3ebff, 0x98cffa],
    灵气枯竭: [0xd4b795, 0xffc67b, 0xfdc999],
    上古仙府: [0xf0c396, 0xffce84, 0xffe1ad],
    风平浪静: [0xa6b4c7, 0xffd69a, 0xffffff],
  }
  return (t, weather, dist) => {
    const [mist, light, tint] = tones[weather] || tones.风平浪静
    time.value = t
    scene.fog.density = 0.0165 * Math.min(1, 24 / dist)
    scene.fog.color.setHex(mist)
    sky.material.uniforms.tone.value.setHex(tint)
    fog.material.uniforms.haze.value.setHex(mist)
    sun.color.setHex(light)
    const rain = weather === '天降灵雨'
    dust.material.color.setHex(rain ? 0xcbffff : 0xffd179)
    for (let i = 0; i < positions.length; i += 3) {
      positions[i] = start[i] * 35 - 17 + Math.sin(t + i) * 0.82
      positions[i + 1] = ((start[i + 1] * 14 + t * (rain ? 8 : 0.55)) % 14) * (rain ? -1 : 1) + (rain ? 12 : -3)
      positions[i + 2] = start[i + 2] * 39 - 21
    }
    attribute.needsUpdate = true
  }
}

// Mipmapped soft light for lamps, spell cores and the gate.
const glowMap = new T.DataTexture(new Uint8Array(64 * 64 * 4), 64, 64)
for (let i = 0; i < 4096; i++) {
  const d = Math.hypot((i % 64) - 31.5, Math.floor(i / 64) - 31.5) / 32
  glowMap.image.data.set([255, 255, 255, Math.round(255 * Math.max(0, 1 - d) ** 3)], 4 * i)
}
glowMap.magFilter = T.LinearFilter
glowMap.needsUpdate = true
export function glow(scene, x, y, z, size, color = 0xffa333, strength = 0.82) {
  const sprite = new T.Sprite(
    new T.SpriteMaterial({
      map: glowMap,
      color,
      opacity: strength,
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
    }),
  )
  sprite.position.set(x, y, z)
  sprite.scale.setScalar(size)
  scene.add(sprite)
  return sprite
}
