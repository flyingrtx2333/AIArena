import * as T from '/three.module.min.js'

const smooth = (a, b, x) => T.MathUtils.smoothstep(x, a, b)
const skyDome = `
uniform sampler2D clouds;
uniform vec3 sun;
uniform float night,amber;
varying vec3 ray;
void main(){
  vec3 d=normalize(ray);
  vec2 uv=vec2(atan(d.z,d.x)*0.159154943+0.5,asin(max(0.,d.y))*0.31830989+0.5);
  vec3 photo=texture2D(clouds,uv).rgb;
  float horizon=exp(-abs(d.y)*4.);
  float alignment=max(0.,dot(sun,d));
  vec3 azure=mix(vec3(.038,.236,.5),vec3(.36,.64,.92),horizon);
  float cover=smoothstep(.035,.85,photo.r);
  vec3 daylight=mix(azure,vec3(.96,.965,1.025),cover)*1.36;
  vec3 dusk=mix(vec3(.087,.18,.44),vec3(.95,.41,.16),horizon);
  dusk+=vec3(.72,.51,.47)*cover;
  vec3 c=mix(daylight,dusk,amber*.89);
  c=mix(c,vec3(.004,.012,.047)+vec3(.04,.073,.13)*(horizon+cover*.27),night);
  c+=vec3(1.,.46,.135)*(1.-night)*(pow(alignment,8.)*.38+pow(alignment,98.)*1.32+pow(alignment,900.)*2.7+smoothstep(.99987,.99992,alignment)*21.);
  gl_FragColor=vec4(c,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`

export function daylight(renderer, scene, materials, campus = false) {
  const mobile = matchMedia('(pointer: coarse)').matches
  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  const sun = new T.DirectionalLight(),
    fill = new T.HemisphereLight()
  sun.castShadow = true
  const map = mobile ? 2048 : Math.min(4096, renderer.capabilities.maxTextureSize)
  sun.shadow.mapSize.set(map, map)
  sun.shadow.normalBias = 0.026
  sun.shadow.bias = -0.00013
  scene.add(sun, sun.target, fill)
  const lantern = new T.PointLight(0xffaf68, 0, 13, 2)
  scene.add(lantern)
  scene.fog = new T.FogExp2(0xffebd6, 0.006)
  // PMREM for specular reflections and diffuse skylight. The visible sky follows the clock independently.
  const env = materials.sky.clone()
  env.mapping = T.EquirectangularReflectionMapping
  env.needsUpdate = true
  scene.environment = env
  const uniforms = {
    clouds: { value: materials.sky },
    sun: { value: new T.Vector3() },
    night: { value: 0 },
    amber: { value: 0 },
  }
  const sky = new T.Mesh(
    new T.SphereGeometry(1, 32, 18),
    new T.ShaderMaterial({
      uniforms,
      side: T.BackSide,
      depthWrite: false,
      vertexShader: `varying vec3 ray;
    void main(){
      ray=position;
      gl_Position=(projectionMatrix*vec4(mat3(viewMatrix)*position,1.)).xyww;
    }`,
      fragmentShader: skyDome,
    })
  )
  sky.frustumCulled = false
  sky.renderOrder = 500
  scene.add(sky)
  const warm = new T.Color(0xffaa64),
    cool = new T.Color(0x8eafff),
    blue = new T.Color(0x789ae2)
  const ground = new T.Color(0x435288),
    fog = new T.Color(0x586b95),
    haze = new T.Color(0xffd4ac)
  let previousHour = -1,
    span = 0
  function update(hour, focus, r) {
    const amber = 1 - smooth(0.05, 0.72, Math.sin(((hour - 5.5) * Math.PI) / 13.6)),
      night = smooth(18, 19.9, hour)
    if (Math.abs(previousHour - hour) > 0.01) {
      previousHour = hour
      const azimuth = (12.8 - hour) * 0.163
      const altitude = Math.max(0.13, 1.08 * Math.sin(((hour - 5.65) * Math.PI) / 12.85))
      uniforms.sun.value.set(
        Math.sin(azimuth) * Math.cos(altitude),
        Math.sin(altitude),
        Math.cos(azimuth) * Math.cos(altitude)
      )
      uniforms.night.value = night
      uniforms.amber.value = amber
      sun.color.set(0xfff5dd).lerp(warm, amber).lerp(cool, night)
      sun.intensity = (3.6 + amber * 1.05) * (1 - night) + 0.28 * night
      fill.color.set(0xd2e6ff).lerp(blue, night)
      fill.groundColor.set(0xffd3ae).lerp(ground, night)
      fill.intensity = 1.02 - night * (campus ? 0.28 : 0.46)
      scene.environmentIntensity = 0.35 - 0.25 * night
      scene.fog.color
        .set(0xb6d4e8)
        .lerp(haze, amber * 0.67)
        .lerp(fog, night)

      renderer.toneMappingExposure = 1.06 + 0.04 * amber + 0.05 * night
    }
    // The entire campus must stay legible when the camera rises above the haze.
    scene.fog.density = (0.0048 + amber * 0.0007) * (campus ? 0.69 / (1 + Math.max(r - 65, 0) * 0.012) : 1)
    // Keep each shadow texel anchored to the ground during pans.
    const range = r < 18 ? 26 : r < 52 ? 56 : campus && r > 85 ? (r > 152 ? 232 : 145) : 86
    if (range !== span) {
      span = range
      Object.assign(sun.shadow.camera, {
        left: -span,
        right: span,
        top: span,
        bottom: -span,
        near: 1,
        far: campus ? 690 : 340,
      })
      sun.shadow.camera.updateProjectionMatrix()
    }
    const step = (span * 2) / map
    sun.target.position.set(Math.round(focus.x / step) * step, 0, Math.round(focus.z / step) * step)
    sun.position.copy(sun.target.position).addScaledVector(uniforms.sun.value, campus ? 330 : 175)
    lantern.intensity = night * (campus ? 33 : 21)
    lantern.position.set(focus.x, 4.55, focus.z + 3.2)
    return night
  }
  return { uniforms, update }
}

// Project a second, mirrored camera onto the bay. Oblique near clipping removes submerged
// geometry. The projection matrix is cached with its texture between reflection updates.
export function bay(scene, renderer, light, campus = false) {
  const level = -0.94,
    mirror = new T.PerspectiveCamera()
  const size = matchMedia('(pointer: coarse)').matches ? 512 : 1024
  const target = new T.WebGLRenderTarget(size, Math.round(size * 0.62), {
    type: renderer.extensions.has('EXT_color_buffer_float') ? T.HalfFloatType : T.UnsignedByteType,
  })
  const uniforms = {
    ...light.uniforms,
    mirror: { value: target.texture },
    projector: { value: new T.Matrix4() },
    time: { value: 0 },
  }
  const sea = new T.Mesh(
    campus ? new T.PlaneGeometry(244, 86) : new T.PlaneGeometry(930, 930),
    new T.ShaderMaterial({
      uniforms,
      vertexShader: `varying vec3 world;
      void main(){
        world=(modelMatrix*vec4(position,1.)).xyz;
        gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
      }`,
      defines: campus ? { LAKE: 1 } : {},
      fragmentShader: `varying vec3 world;
      uniform mat4 projector;
      uniform sampler2D mirror;
      uniform vec3 sun;
      uniform float time,night,amber;
      float hash(vec2 p){
        vec3 x=fract(p.xyx*.1031); x+=dot(x,x.yzx+33.33);return fract((x.x+x.y)*x.z);
      }
      float noise(vec2 p){
        vec2 i=floor(p),u=fract(p); u=u*u*(3.-2.*u);
        return mix(mix(hash(i),hash(i+vec2(1,0)),u.x),mix(hash(i+vec2(0,1)),hash(i+1.),u.x),u.y);
      }
      vec2 waves(vec2 p){
        float t=time*.53;
        vec2 a=p*vec2(.39,1.21);
        vec2 b=mat2(.79,-.61,.61,.79)*p*vec2(1.2,2.73);
        vec2 c=p*vec2(3.2,5.8);
        return vec2(noise(a+t*.4)+.52*noise(b-t)+.24*noise(c+t),
                    noise(a*1.57-t*.54)+.63*noise(b*1.26+t)+.29*noise(c*1.63-t))*2.-vec2(1.76,1.92);
      }
      void main(){
        vec3 eye=cameraPosition-world;float dist=length(eye);eye/=dist;
        vec2 p=world.xz;
        float slope=smoothstep(0.,.5,eye.y);
        vec2 rip=waves(p)*mix(.36,1.,slope);
        #ifdef LAKE
        rip*=.48;
        #endif
        vec3 n=normalize(vec3(rip.x*.092,1.,rip.y*.123));
        float f=.05+.93*pow(1.-max(dot(eye,n),0.),4.);
        vec4 proj=projector*vec4(world,1.);
        vec2 coord=.5+.5*proj.xy/proj.w+rip*vec2(.014,.038)*clamp(48./dist,.36,1.);
        vec3 refl=texture2D(mirror,clamp(coord,.001,.999)).rgb;
        float d=length(max(abs(p-vec2(0.,-14.))-vec2(61.,48.),0.));
        float bank=1.-smoothstep(0.,24.,d+4.*noise(p*.23));
        float swell=.5+.5*sin(1.1*p.y+time+noise(p*.81)*3.);
        vec3 sea=mix(vec3(.001,.044,.089),vec3(.006,.248,.222),bank*.71+swell*.095);
        #ifdef LAKE
        sea=mix(vec3(.005,.038,.034),vec3(.035,.109,.081),noise(p*.17));
        f+=.15;
        #endif
        sea*=.82+.3*noise(p*1.32)+.17*rip.y;
        sea*=1.-.85*night;
        float halo=max(dot(reflect(-eye,n),sun),0.);
        vec3 c=mix(sea,refl,clamp(f+.18,.0,.97));
        c+=vec3(1.,.81,.57)*(1.-night)*(pow(halo,110.)*.53+pow(halo,1600.)*9.);
        #ifndef LAKE
        float foam=1.-smoothstep(.1,.66,d+swell*.26);
        c=mix(c,vec3(.76,.89,.81),foam*noise(p*4.+time*.5)*.43*(1.-night));
        #endif
        #ifdef LAKE
        c=mix(c,vec3(.024,.135,.111)*(1.-night*.88),smoothstep(70.,300.,dist)*.86);
        #else
        c=mix(c,mix(vec3(.42,.6,.68),vec3(.075,.13,.21),night),smoothstep(80.,390.,dist));
        #endif
        gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    })
  )
  sea.rotation.x = -Math.PI / 2
  sea.position.y = level
  scene.add(sea)
  const direction = new T.Vector3(),
    plane = new T.Plane(),
    up = new T.Vector3(0, 1, 0),
    clip = new T.Vector4(),
    q = new T.Vector4()
  const frustum = new T.Frustum(),
    projection = new T.Matrix4()
  const lakes = [
    [-117, -49],
    [31, 111],
  ].map(([left, right]) => new T.Box3(new T.Vector3(left, level, -43), new T.Vector3(right, level, 38)))
  const last = new T.Matrix4()
  let then = -1,
    previousSun = 2
  return (camera, t) => {
    uniforms.time.value = t
    if (campus) {
      frustum.setFromProjectionMatrix(
        projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      )
      sea.visible = lakes.some((b) => frustum.intersectsBox(b))
      if (!sea.visible) return
    }
    const stable =
      last.equals(camera.matrixWorld) && mirror.aspect === camera.aspect && mirror.near === camera.near
    if (stable && t - then < 0.145 && Math.abs(uniforms.sun.value.x - previousSun) < 0.001) return
    then = t
    previousSun = uniforms.sun.value.x
    last.copy(camera.matrixWorld)
    mirror.copy(camera)
    mirror.position.y = level * 2 - camera.position.y
    camera.getWorldDirection(direction)
    direction.y *= -1
    mirror.up.set(0, -1, 0)
    mirror.lookAt(direction.add(mirror.position))
    mirror.updateMatrixWorld()
    const m = mirror.projectionMatrix.elements
    plane.set(up, -level).applyMatrix4(mirror.matrixWorldInverse)
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant)
    q.set((Math.sign(clip.x) + m[8]) / m[0], (Math.sign(clip.y) + m[9]) / m[5], -1, (1 + m[10]) / m[14])
    clip.multiplyScalar(2 / clip.dot(q))
    m[2] = clip.x
    m[6] = clip.y
    m[10] = clip.z + 1
    m[14] = clip.w
    uniforms.projector.value.multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse)
    sea.visible = false
    const auto = renderer.shadowMap.autoUpdate
    renderer.shadowMap.autoUpdate = false
    renderer.setRenderTarget(target)
    renderer.render(scene, mirror)
    renderer.setRenderTarget(null)
    renderer.shadowMap.autoUpdate = auto
    sea.visible = true
  }
}
