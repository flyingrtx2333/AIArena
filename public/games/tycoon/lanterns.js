import * as T from '/three.module.min.js'

// Shared by the town, moving boats and cloned properties. Keep the light count
// independent of the number of windows and lanterns visible on the board.
export const windows = new T.MeshStandardMaterial({ emissive: '#ffb245', emissiveIntensity: 0 })
export const bulbs = new T.MeshBasicMaterial({ color: '#fff1bc' })
export const halos = new T.ShaderMaterial({
  transparent: true,
  blending: T.AdditiveBlending,
  depthWrite: false,
  uniforms: { brightness: { value: 0 } },
  vertexShader: `varying vec2 local;
    varying vec3 tint;
    void main(){
      local = 2.0 * uv - 1.0;
      tint = instanceColor;
      mat4 world = modelMatrix * instanceMatrix;
      vec4 center = viewMatrix * world[3];
      center.xy += position.xy * vec2(length(world[0].xyz),length(world[1].xyz));
      center.z += .08;
      gl_Position = projectionMatrix * center;
    }`,
  fragmentShader: `varying vec2 local;
    varying vec3 tint;
    uniform float brightness;
    void main(){
      float k = max(0.,1. - length(local));
      gl_FragColor = vec4(tint, (1.25*k*k*k*k + .17*k) * brightness);
    }`,
})

export function sky(scene, sun, water) {
  const rim = new T.DirectionalLight()
  rim.position.set(4, 4, -6)
  const ambient = new T.HemisphereLight('#ecf7ff', '#f3dbbe')
  const gold = new T.PointLight('#ff9541', 0, 4.6, 1.6)
  gold.position.set(-0.1, 1.65, 1.35)
  scene.add(sun, rim, ambient, gold)
  const tiles = new Set()
  for (const mesh of scene.children) {
    if (mesh.material?.emissiveMap) tiles.add(mesh.material)
  }
  let previous
  return (night) => {
    if (night === previous) return
    previous = night
    sun.color.set(night ? '#b4caff' : '#fff2de')
    sun.intensity = night ? 1.02 : 2.11
    rim.color.set(night ? '#ffb596' : '#aee5ff')
    rim.intensity = night ? 1.36 : 0.62
    ambient.color.set(night ? '#98b6ff' : '#ecf7ff')
    ambient.groundColor.set(night ? '#9977bb' : '#ffdeb6')
    ambient.intensity = night ? 1.25 : 1.45
    gold.intensity = night ? 3.9 : 0
    windows.emissiveIntensity = night ? 1.7 : 0
    bulbs.color.set(night ? '#fff7d1' : '#ffdc84')
    halos.uniforms.brightness.value = night ? 1 : 0.06
    water.uniforms.night.value = night ? 1 : 0
    for (const m of tiles) {
      m.emissive.set(night ? '#fff8df' : '#000000')
      m.emissiveIntensity = night ? 0.47 : 0
    }
  }
}

export function festoon(k, start, end, height, count) {
  let last
  for (let j = 0; j <= count; j++) {
    const t = j / count
    const x = T.MathUtils.lerp(start[0], end[0], t)
    const z = T.MathUtils.lerp(start[1], end[1], t)
    const y = height - 0.18 * Math.sin(Math.PI * t)
    if (!j || j === count) {
      k.part('cylinder', '#73452e', x, height * 0.5, z, 0.046, height + 0.078)
      k.part('cylinder', '#ffc974', x, height, z, 0.088, 0.11)
    }
    if (last) k.pole('#623440', last, [x, y, z], 0.014)
    last = [x, y, z]
    k.part('bulb', '#ffffff', x, y - 0.045, z, 0.076, 0.098, 0.076)
    k.part('halo', '#ff9238', x, y - 0.045, z, 0.45)
  }
}
