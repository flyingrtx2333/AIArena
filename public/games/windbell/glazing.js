import * as T from '/three.module.min.js'

// A single mirrored view shared by the panes of the dominant elevation.
// Oblique clipping discards the inside of the building and its window frames.
export function glazing(scene, renderer, buildings) {
  const mobile = matchMedia('(pointer: coarse)').matches
  const mirror = new T.PerspectiveCamera()
  const target = new T.WebGLRenderTarget(mobile ? 384 : 896, mobile ? 288 : 592, {
    type: renderer.extensions.has('EXT_color_buffer_float') ? T.HalfFloatType : T.UnsignedByteType,
    minFilter: T.LinearMipmapLinearFilter,
    generateMipmaps: true,
  })
  const uniforms = {
    glassView: { value: null },
    glassPlane: { value: new T.Vector4() },
    glassMatrix: { value: new T.Matrix4() },
    glassNight: { value: 0 },
  }
  const sides = []
  for (const b of buildings) {
    if (b.kind === 'gate') continue
    const w = (b.rot ? b.d : b.w) * 0.5,
      d = (b.rot ? b.w : b.d) * 0.5
    const centre = new T.Vector3(b.x, b.floors * 1.6, b.z)
    for (const s of [-1, 1]) {
      for (const [x, z, size, span] of [
        [s, 0, w, d],
        [0, s, d, w],
      ]) {
        const normal = new T.Vector3(x, 0, z)
        const origin = centre.clone().addScaledVector(normal, size)
        sides.push({ normal, origin, span, h: centre.y, offset: origin.dot(normal) })
      }
    }
  }
  const look = new T.Vector3(),
    ray = new T.Vector3(),
    last = new T.Matrix4()
  const up = new T.Vector3(0, 1, 0),
    clip = new T.Vector4(),
    plane = new T.Plane(),
    q = new T.Vector4()
  let current,
    then = -1,
    hourAt = -1
  function capture(camera, t, hour, night) {
    uniforms.glassNight.value = night
    camera.getWorldDirection(look)
    let best = null,
      score = 0
    if (camera.position.y < 62)
      for (const side of sides) {
        const { normal, origin, span, h, offset } = side
        const facing = -normal.dot(look)
        if (facing < 0.2) continue
        const gap = camera.position.dot(normal) - offset
        if (gap < 1.3 || gap > 94) continue
        const depth = gap / facing
        ray.copy(camera.position).addScaledVector(look, depth).sub(origin)
        const miss = Math.hypot(
          Math.max(0, Math.abs(ray.y) - h),
          Math.max(0, Math.hypot(ray.x, ray.z) - span)
        )
        if (miss > depth * 0.55) continue
        const weight =
          ((facing * Math.min(1, (span * 2) / depth)) / (4 + depth + miss * 6)) *
          (side === current ? 1.12 : 1)
        if (weight > score) {
          best = side
          score = weight
        }
      }
    if (!best) {
      current = null
      uniforms.glassView.value = null
      uniforms.glassPlane.value.set(0, 0, 0, 999)
      return
    }
    const still = last.equals(camera.matrixWorld)
    if (
      current === best &&
      Math.abs(hourAt - hour) < 0.04 &&
      camera.aspect === mirror.aspect &&
      (t > then || (still && t === then)) &&
      t - then < (still ? 0.17 : mobile ? 0.105 : 0.04)
    )
      return
    current = best
    then = t
    hourAt = hour
    last.copy(camera.matrixWorld)
    const { normal, offset } = best
    mirror.copy(camera)
    mirror.position.addScaledVector(normal, -2 * (camera.position.dot(normal) - offset))
    mirror.up.copy(up)
    mirror.lookAt(look.reflect(normal).add(mirror.position))
    mirror.updateMatrixWorld()
    const m = mirror.projectionMatrix.elements
    plane.set(normal, -offset - 0.62).applyMatrix4(mirror.matrixWorldInverse)
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant)
    q.set((Math.sign(clip.x) + m[8]) / m[0], (Math.sign(clip.y) + m[9]) / m[5], -1, (1 + m[10]) / m[14])
    clip.multiplyScalar(2 / clip.dot(q))
    m[2] = clip.x
    m[6] = clip.y
    m[10] = clip.z + 1
    m[14] = clip.w
    uniforms.glassMatrix.value.multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse)
    const before = renderer.getRenderTarget(),
      auto = renderer.shadowMap.autoUpdate
    uniforms.glassView.value = null
    uniforms.glassPlane.value.set(0, 0, 0, 999)
    renderer.shadowMap.autoUpdate = false
    try {
      renderer.setRenderTarget(target)
      renderer.render(scene, mirror)
    } finally {
      renderer.setRenderTarget(before)
      renderer.shadowMap.autoUpdate = auto
    }
    uniforms.glassPlane.value.set(normal.x, normal.y, normal.z, -offset)
    uniforms.glassView.value = target.texture
  }
  function apply(shader, curtain) {
    Object.assign(shader.uniforms, uniforms)
    const vary = 'varying vec3 panePosition,paneNormal; varying vec2 paneUv; varying float room;\n'
    shader.vertexShader =
      vary +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      panePosition=(instanceMatrix*vec4(position,1.)).xyz;
      paneNormal=normalize(instanceMatrix[2].xyz);
      paneUv=uv;
      room=fract(dot(instanceMatrix[3].xyz, vec3(.327,.862,.391)));
    `
      )
    shader.fragmentShader =
      vary +
      `
      uniform sampler2D glassView;
      uniform float glassNight;
      uniform vec4 glassPlane;
      uniform mat4 glassMatrix;
    ` +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
      vec3 viewDir=normalize(cameraPosition-panePosition);
      float incidence=clamp(dot(viewDir,paneNormal),0.,1.);
      float fresnel=pow(1.-incidence,3.);
      float distanceToPlane=abs(dot(glassPlane,vec4(panePosition,1.)));
      float front=step(.99,dot(glassPlane.xyz,paneNormal))*(1.-smoothstep(2.,3.8,distanceToPlane));
      vec3 reflected=reflect(-viewDir,paneNormal);
      vec3 outdoors=mix(vec3(.046,.063,.055),vec3(.29,.44,.58),smoothstep(-.08,.24,reflected.y));
      outdoors*=1.-.95*glassNight;
      if(front>0.){
        vec4 proj=glassMatrix*vec4(panePosition,1.);
        vec2 at=.5+.5*proj.xy/proj.w;
        at+=.002*sin(3.14159*paneUv.yx)*sin(6.283*paneUv.xy+room*.72);
        vec2 edge=min(at,1.-at);
        outdoors=mix(outdoors,textureLod(glassView,clamp(at,.003,.997),.48+room*.92).rgb,
          smoothstep(.0,.036,min(edge.x,edge.y))*front);
      }
      vec2 border=min(paneUv,1.-paneUv);
      float bevel=smoothstep(0.,.024,min(border.x,border.y));
      float blind=step(.60,room)*smoothstep(.0,.013,paneUv.y-(.34+fract(room*5.)*.6));
      float slats=.74+.22*sin(paneUv.y*145.)*(1.-smoothstep(.008,.022,fwidth(paneUv.y)));
      vec3 inside=outgoingLight*(.38+.36*room)+vec3(.14,.136,.111)*blind*slats*(1.-glassNight*.72);
      vec3 coat=vec3(.62,.82,.88)*(.94+.13*room);
      float reflectance=mix(${curtain ? '.55' : '.38'},.91,fresnel);
      outgoingLight=mix(inside,coat*outdoors,reflectance)*(.33+.67*bevel);
      outgoingLight+=totalEmissiveRadiance*.55;
      #include <opaque_fragment>
    `
      )
  }
  return { apply, capture }
}
