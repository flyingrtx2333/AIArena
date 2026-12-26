import * as T from '/three.module.min.js'
import { kit } from './town.js'
import { halos } from './lanterns.js'

// Individual gores have a raised seam, with an open skirt above the burner.
function envelope() {
  const profile = [
    [0.125, 0.51],
    [0.17, 0.66],
    [0.29, 0.83],
    [0.49, 1.11],
    [0.612, 1.363],
    [0.64, 1.575],
    [0.606, 1.77],
    [0.531, 1.93],
    [0.39, 2.06],
    [0.234, 2.125],
    [0.11, 2.155],
    [0, 2.159],
  ]
  const geometry = new T.LatheGeometry(
    profile.map((p) => new T.Vector2(...p)),
    6,
    0,
    Math.PI / 6,
  )
  const v = geometry.attributes.position
  for (let i = 0; i < v.count; i++) {
    const spread = 0.934 + 0.066 * Math.sin((Math.floor(i / profile.length) * Math.PI) / 6)
    v.setXYZ(i, v.getX(i) * spread, v.getY(i), v.getZ(i) * spread)
  }
  geometry.computeVertexNormals()
  return geometry
}

export function regatta(scene, tick) {
  const shell = envelope()
  function balloon(x, z, scale, hue) {
    const carrier = new T.Group()
    const rig = kit(carrier)
    const panels = new T.InstancedMesh(
      shell,
      new T.MeshStandardMaterial({ roughness: 0.4, emissive: '#6f2419', emissiveIntensity: 0.47 }),
      12,
    )
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6
      panels.setMatrixAt(i, new T.Matrix4().makeRotationY(a))
      panels.setColorAt(i, new T.Color(i % 2 ? '#fff3c5' : hue))
      rig.part('bulb', '#ffcb55', 0.59 * Math.sin(a), 1.35, 0.59 * Math.cos(a), 0.043)
      if (i % 3 === 0)
        rig.pole(
          '#fff4ca',
          [0.082 * Math.sin(a), 0.12, 0.082 * Math.cos(a)],
          [0.16 * Math.sin(a), 0.68, 0.16 * Math.cos(a)],
          0.014,
        )
    }
    carrier.add(panels)
    for (const [y, r] of [
      [0.58, 0.301],
      [1.34, 1.266],
      [2.14, 0.309],
    ])
      rig.part('ring', '#ffb635', 0, y, 0, r, r, r, 0, Math.PI / 2)
    rig.part('cylinder', hue, 0, 2.172, 0, 0.21, 0.045)
    rig.part('hull', '#ad593b', 0, 0.065, 0, 0.238, 0.196, 0.236)
    rig.part('cylinder', '#e9a451', 0, 0.154, 0, 0.248, 0.051)
    rig.part('bulb', '#ffb343', 0, 0.414, 0, 0.114, 0.206, 0.114)
    rig.part('halo', '#ffaa32', 0, 0.445, 0, 0.962)
    rig.finish()
    carrier.children.forEach((m) => (m.castShadow = false))
    carrier.scale.setScalar(scale)
    scene.add(carrier)
    tick.push((t) => {
      const a = t * 0.32 + x
      carrier.position.set(x + 0.355 * Math.sin(a), 0.702 + 0.235 * Math.cos(a * 0.89), z + 0.28 * Math.cos(0.72 * a))
      carrier.rotation.set(0.083 * Math.sin(a), 0.124 * t, 0.073 * Math.cos(a * 1.3))
    })
  }
  balloon(-5.71, -9.94, 1.52, '#ff5038')
  balloon(-3.06, -10.49, 0.88, '#16b9ee')
  balloon(3.99, 10.48, 1.184, '#ff8243')

  // Sweep a tapering cone around the lamp. Fade out before the next street.
  const beam = new T.Mesh(
    new T.CylinderGeometry(0.091, 0.545, 2.84, 30, 1, true).translate(0, -1.42, 0).rotateX(-Math.PI / 2),
    new T.ShaderMaterial({
      transparent: true,
      blending: T.AdditiveBlending,
      depthWrite: false,
      uniforms: { brightness: halos.uniforms.brightness },
      vertexShader: `varying float power; void main() {
        power=uv.y*uv.y;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
      fragmentShader: `uniform float brightness; varying float power;
        void main(){gl_FragColor=vec4(1.,.822,.473,.56*power*brightness);}`,
    }),
  )
  beam.position.set(5.689, 1.81, 2.368)
  scene.add(beam)
  tick.push((t) => beam.rotation.set(0.061, t * 0.768, 0, 'YXZ'))
}
