import * as T from '/three.module.min.js'

// Direction, sunlight, radiance, sky fill, canyon bounce, haze and sky white balance.
const stages = [
  [[0.72, 0.79, 0.14], 0xffefcf, 6.2, 0xaddefe, 0x829da7, 0xc0dfed, 0xdcefff],
  [[0.51, 0.58, 0.8], 0x85b6ff, 1.85, 0x8d9eda, 0x826c87, 0x37436b, 0x192348],
  [[-0.41, 0.53, -0.75], 0xfff1d5, 4.54, 0xddeefa, 0x708967, 0xb3c2bc, 0xcbded9],
  [[-0.71, 0.69, -0.2], 0xa3bee5, 2.2, 0xb5c7de, 0x81909c, 0x738298, 0x71829a],
  [[0.51, 0.63, 0.42], 0xf1f7ff, 3.6, 0xe5edff, 0xb6c8e4, 0xd7e6fc, 0xd6e3ff],
  [[-0.74, 0.27, -0.67], 0xffae66, 7.6, 0xcaceff, 0xf39875, 0xf8c2a0, 0xffcca7],
  [[0.42, 0.287, -0.9], 0xffd7a5, 7.7, 0xadcfff, 0xd9916a, 0xefdbcb, 0xfff6f0],
  [[0.86, 1.14, 0.46], 0xfff5e4, 5.35, 0xc5dfff, 0xe4b38c, 0xdbe5f4, 0xf1faff],
  [[-0.74, 0.27, -0.67], 0xffae66, 7.6, 0xcaceff, 0xf39875, 0xf8c2a0, 0xffcca7],
]

function backdrop(texture, sun) {
  const sky = new T.Mesh(
    new T.SphereGeometry(650, 48, 24),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms: {
        plate: { value: texture },
        mountains: { value: 0 },
        overcast: { value: 0 },
        city: { value: false },
        horizonTint: { value: new T.Color() },
        skyDrift: { value: 0 },
        tint: { value: new T.Color() },
        sunDir: { value: sun },
        warmth: { value: new T.Color() },
        probe: { value: false },
      },
      vertexShader: `varying vec3 ray;
        void main(){ ray=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `uniform sampler2D plate;
        uniform vec3 tint, sunDir, warmth;
        uniform bool probe,city;
        uniform vec3 horizonTint;
        uniform float mountains,overcast,skyDrift;
        varying vec3 ray;
        void main(){
          vec3 dir=normalize(ray);
          // Rejoin different parts of the plate behind the camera. Mirroring
          // at a right angle to the grid made the mountains form perfect Vs.
          float u=fract(.5+atan(dir.x,-dir.z)/3.14159265+skyDrift*.00021*smoothstep(.29,.52,dir.y));
          float h=mix(.186,.126,mountains)+asin(dir.y)*.94;
          vec2 uv=vec2(u*.91+.045,clamp(h,.005,.997));
          vec3 c=textureLod(plate,uv,0.).rgb;
          if(u<.05) c=mix(textureLod(plate,uv+vec2(.91,0.),0.).rgb,c,smoothstep(-.05,.05,u));
          if(u>.95) c=mix(c,textureLod(plate,uv-vec2(.91,0.),0.).rgb,smoothstep(.95,1.05,u));
          vec3 land=mix(vec3(.37,.215,.122),vec3(.024,.067,.088),mountains);
          c=mix(land,c,smoothstep(.0,.115,h));
          // Aerial perspective at the far ridges and a cooler zenith.
          float horizon=1.-smoothstep(.245,.48,h);
          c=pow(max(c,vec3(.001)),vec3(1.18))*vec3(.84,1.,1.12);
          c=mix(c,vec3(dot(c,vec3(.2126,.7152,.0722))),overcast);
          c=mix(c*tint,vec3(.48,.59,.71)*tint,(.48-.29*mountains)*horizon);
          c=mix(c,vec3(.062,.203,.435)*tint,smoothstep(.86,1.1,h));
          float a=length(dir-sunDir);
          float air=exp(-3.3*a);
          c+=warmth*(air*.33+.021/(a*a+.036));
          float disc=1.-smoothstep(.007,.0095,a);
          c+=warmth*(exp(-a*36.)*5.6+disc*33.);
          // Fade the base of the photographic ridge into the same mist as
          // the distant tree cards. Keep snow and rock contrast at the peaks.
          if(mountains>.5){
            float bank=1.-smoothstep(.018,.29,dir.y);
            c=mix(c,horizonTint,bank*.84);
          }
          if(city){
            // Match the skyline to the same linear radiance as distant fog.
            // Use only the cloud band, never the dark desert silhouette.
            float y=clamp(dir.y,0.,1.);
            vec3 layer=textureLod(plate,vec2(uv.x,.49+.4*y),1.5).rgb;
            float clouds=smoothstep(.18,.78,dot(layer,vec3(.21,.72,.07)));
            vec3 deck=mix(vec3(.012,.021,.062),vec3(.055,.077,.145),clouds);
            float glow=pow(max(0.,1.-y),6.);
            c=mix(horizonTint,deck,smoothstep(.03,.65,y));
            c+=glow*vec3(.038,.018,.016)*smoothstep(0.,.16,y);
          }
          if(probe){
            // Reflect the darker road under the bike, with a band of sandstone
            // around its perimeter. Keep the disc out of the diffuse convolution.
            float ridge=.07+.09*sin(11.*dir.x+2.*dir.z)+.062*sin(31.*dir.z-5.*dir.x);
            float lit=smoothstep(-.9,.6,dot(dir.xz,-sunDir.xz));
            vec3 ground=mix(vec3(.045,.042,.041),land*(.16+lit),smoothstep(-.42,-.08,dir.y));
            c=mix(ground,c,smoothstep(ridge-.01,ridge+.01,dir.y));
            c=mix(ground,min(c,vec3(5.2)),smoothstep(-.065,.08,dir.y));
          }
          gl_FragColor=vec4(c,1.);
          #include <colorspace_fragment>
        }`,
    }),
  )
  sky.renderOrder = -100
  return sky
}

function reflections(renderer, sky) {
  const probe = new T.Scene()
  const dome = sky.clone()
  dome.scale.setScalar(0.1)
  probe.add(dome)
  const cache = []
  const generator = new T.PMREMGenerator(renderer)
  return (kind) => {
    if (!cache[kind]) {
      dome.material.uniforms.probe.value = true
      cache[kind] = generator.fromScene(probe, 0, 0.1, 100)
      dome.material.uniforms.probe.value = false
    }
    return cache[kind].texture
  }
}

// Both lights face the same direction. Blend their contributions across a band
// inside the finer map, so a passing tree cannot pop out of shadow at its edge.
// This hook is per-material: leave other Three scenes and the PMREM pass alone.
const begin = T.ShaderChunk.lights_fragment_begin
const direct = 'getDirectionalLightInfo( directionalLight, directLight );'
const shadow = 'directionalLightShadow = directionalLightShadows[ i ];'
const cascades = begin
  .replace(
    shadow,
    `
  ${shadow}
  #if UNROLLED_LOOP_INDEX == (NUM_DIR_LIGHT_SHADOWS - 1)
    {
      vec2 limits=abs(vDirectionalShadowCoord[ i ].xy*2.-1.);
      directionalLightShadow.shadowIntensity *= 1.-smoothstep(.78,.985,max(limits.x,limits.y));
    }
  #endif`,
  )
  .replace(
    direct,
    `
  #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
    {
      vec2 nearUV=abs(vDirectionalShadowCoord[0].xy*2.-1.);
      float edge=smoothstep(.71,.975,max(nearUV.x,nearUV.y));
      // Project broken cloud cover in world metres, stable through camera cuts.
      vec3 wp=cameraPosition+(vec4(geometryPosition,0.)*viewMatrix).xyz;
      vec3 L=(vec4(directionalLight.direction,0.)*viewMatrix).xyz;
      vec2 p=wp.xz-L.xz*(wp.y/L.y)-vec2(.72,.29)*skyDrift;
      float cloud=sin(p.x*.036+p.y*.022)+.56*cos(p.y*.075-p.x*.034)+.23*sin(dot(p,vec2(.11,.097)));
      directionalLight.color *= 1.-.60*smoothstep(.78,1.57,cloud);
      #if NUM_DIR_LIGHT_SHADOWS == 2
        directionalLight.color *= (UNROLLED_LOOP_INDEX == 0) ? (1.-edge) : edge;
      #endif
    }
  #endif
  ${direct}`,
  )

const done = new WeakSet()
function applyCascades(root, skyDrift, probe) {
  root.traverse(({ material: m }) => {
    if (!(m?.isMeshStandardMaterial || m?.isMeshLambertMaterial || m?.isMeshPhongMaterial) || done.has(m))
      return
    done.add(m)
    const garment = probe && m.name === 'racing-suit'
    const polished =
      probe && (m.userData.bikeFinish || m.name === 'helmet-lacquer' || m.name === 'helmet-shield')
    const compile = m.onBeforeCompile
    const key = m.customProgramCacheKey()
    function inject(shader, renderer) {
      compile.call(this, shader, renderer)
      if (probe && !m.transparent) {
        // In the HDR chase pass alpha is a velocity mask. Keep the bikes and
        // riders sharp even at the edge of the frame, including the visor.
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          '#include <opaque_fragment>\ngl_FragColor.a=0.;',
        )
      }
      if (garment || polished) {
        shader.uniforms.vergeCube = { value: probe.texture }
        // Supply local radiance *before* the physical BRDF. The roughness,
        // Fresnel and damaged clearcoat masks still control each layer.
        shader.fragmentShader =
          'uniform samplerCube vergeCube;\n' +
          shader.fragmentShader.replace(
            '#include <lights_fragment_end>',
            `
          vec3 reflected=(vec4(reflect(-geometryViewDir,geometryNormal),0.)*viewMatrix).xyz;
          vec3 bank=textureLod(vergeCube,reflected,.42+4.6*material.roughness).rgb;
          #ifdef RACING_SUIT
            // Coarse mips integrate a broad lobe of road, shopfronts and sky.
            // Light only nearby riders from this camera-local capture.
            vec3 worldN=(vec4(geometryNormal,0.)*viewMatrix).xyz;
            float nearBike=1.-smoothstep(8.,24.,length(geometryPosition));
            vec3 bounce=textureLod(vergeCube,worldN,5.6).rgb;
            iblIrradiance=mix(iblIrradiance,PI*min(bounce,vec3(1.4)),.56*nearBike);
            float mirror=.24+.34*cap+.34*exposed;
            radiance=mix(radiance,min(bank,vec3(4.)),mirror*nearBike);
          #else
            radiance=mix(radiance,bank, .84*(1.-smoothstep(.27,.75,material.roughness)));
          #endif
          #ifdef USE_CLEARCOAT
            vec3 surfaceRay=(vec4(reflect(-geometryViewDir,geometryClearcoatNormal),0.)*viewMatrix).xyz;
            vec3 coat=textureLod(vergeCube,surfaceRay,.31+4.1*material.clearcoatRoughness).rgb;
            clearcoatRadiance=mix(clearcoatRadiance,coat,.84);
          #endif
          #include <lights_fragment_end>
        `,
          )
      }
      shader.uniforms.skyDrift = skyDrift
      shader.fragmentShader =
        'uniform float skyDrift;\n' +
        shader.fragmentShader.replace('#include <lights_fragment_begin>', cascades)
    }
    m.onBeforeCompile = inject
    m.customProgramCacheKey = () =>
      key + '/cascades' + (polished || garment ? '/local' : probe ? '/bike' : '')
  })
}

export function daylight(scene, renderer, plate, lightweight, hdr) {
  const direction = new T.Vector3()
  const sky = backdrop(plate, direction)
  const bounce = new T.HemisphereLight(0xffffff, 0xffffff, hdr ? 0.61 : 1.28)
  scene.add(sky, bounce)
  const environment = hdr ? reflections(renderer, sky) : () => null
  scene.environmentIntensity = 0.79
  scene.fog = new T.FogExp2(0xffe2c3, 0.00335)
  const right = new T.Vector3(),
    up = new T.Vector3()
  const lamps = (lightweight ? [38] : [14, 104]).map((radius, i) => {
    const light = new T.DirectionalLight()
    const size = lightweight ? 1536 : 2048
    const texel = (2 * radius) / size
    light.castShadow = true
    const map = light.shadow
    map.mapSize.set(size, size)
    Object.assign(map.camera, {
      left: -radius,
      right: radius,
      bottom: -radius,
      top: radius,
      near: 1,
      far: 2 * radius + 150,
    })
    map.camera.updateProjectionMatrix()
    map.normalBias = texel * 0.46
    map.bias = (-texel * 0.56) / map.camera.far
    scene.add(light, light.target)
    return { light, radius, texel }
  })
  let nominal = 1
  function atmosphere(intensity, flash) {
    // Both directional shadow cascades share one sun.
    for (const { light } of lamps) light.intensity = nominal * (1 - 0.16 * intensity) + flash
    scene.environmentIntensity = 0.79 - 0.06 * intensity
  }
  function set(kind, world, ridge) {
    const palette = ['coast', 'city', 'forest', 'pass', 'snow', 'dunes'].indexOf(world)
    kind = palette < 0 ? kind + 6 : palette
    sky.material.uniforms.skyDrift.value = 0
    scene.fog.density = 0.00335
    const [vec, tint, power, blue, earth, haze, skyTint] = stages[kind]
    sky.material.uniforms.plate.value = ridge || plate
    sky.material.uniforms.mountains.value = ridge ? 1 : 0
    sky.material.uniforms.overcast.value = world === 'pass' ? 0.87 : world === 'snow' ? 0.36 : 0
    nominal = power
    atmosphere(0, 0)
    direction.fromArray(vec).normalize()
    right.crossVectors(T.Object3D.DEFAULT_UP, direction).normalize()
    up.crossVectors(direction, right)
    for (const { light } of lamps) {
      light.color.set(tint)
    }
    bounce.color.set(blue)
    bounce.groundColor.set(earth)
    sky.material.uniforms.tint.value.set(skyTint)
    sky.material.uniforms.warmth.value.set(tint)
    if (world === 'city' || world === 'pass') sky.material.uniforms.warmth.value.multiplyScalar(0.001)
    scene.fog.color.set(haze).multiplyScalar(0.7)
    sky.material.uniforms.city.value = world === 'city'
    sky.material.uniforms.horizonTint.value.copy(scene.fog.color)
    scene.environment = environment(kind)
  }
  function move(eye, anchor, time) {
    sky.material.uniforms.skyDrift.value = time
    sky.position.copy(eye)
    // Snap the shadows in light space. The track travels up to 78 m/s.
    for (const { light, radius, texel } of lamps) {
      const p = light.target.position.copy(anchor)
      for (const axis of [right, up]) {
        const d = p.dot(axis)
        p.addScaledVector(axis, Math.round(d / texel) * texel - d)
      }
      light.position.copy(p).addScaledVector(direction, radius + 75)
    }
  }
  return {
    direction,
    set,
    move,
    atmosphere,
    prepare: (root, probe) => applyCascades(root, sky.material.uniforms.skyDrift, probe),
    sun: lamps.at(-1).light,
  }
}
