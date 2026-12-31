import * as T from '../../three.module.min.js'

const maps = new Map()
function map(name) {
  if (!maps.has(name)) {
    const t = new T.TextureLoader().load('/games/starorbit/planets/' + name + '.webp')
    t.wrapS = T.RepeatWrapping
    t.anisotropy = 8
    maps.set(name, t)
  }
  return maps.get(name)
}

// The overview keeps the original light maps. Only the inspected body owns
// full-size GPU textures, and a late network response cannot replace a new target.
function closeup(root, uniforms, name) {
  root.userData.surface = name
  root.userData.inspect = () => {
    let active = true
    const restore = []
    function upgrade(slot, source) {
      const preview = slot.value
      const texture = new T.TextureLoader().load('/games/starorbit/planets/hd_' + source + '.webp', (hd) => {
        if (active) slot.value = hd
      })
      texture.wrapS = T.RepeatWrapping
      texture.anisotropy = 8
      restore.push(() => {
        slot.value = preview
        texture.dispose()
      })
    }
    upgrade(uniforms.albedo, name)
    if (name === 'earth_daymap') upgrade(uniforms.cloud, 'earth_clouds')
    return () => {
      active = false
      for (const release of restore) release()
    }
  }
}

const vertex = `
  varying vec2 tex;
  varying vec3 worldNormal, point, axis;
  void main(){
    tex=uv;
    worldNormal=mat3(modelMatrix)*normal;
    axis=normalize(modelMatrix[1].xyz);
    vec4 p=modelMatrix*vec4(position,1.);
    point=p.xyz;
    gl_Position=projectionMatrix*viewMatrix*p;
  }`

const surface = `
  varying vec2 tex;
  varying vec3 worldNormal, point, axis;
  uniform sampler2D albedo, cloud, night, bandsMap;
  uniform vec3 sun, air, tint;
  uniform bool water, storms, rock, ice, rings;
  uniform float time;
  void main(){
    vec3 n=normalize(worldNormal), v=normalize(cameraPosition-point), l=normalize(sun-point);
    float facing=clamp(dot(n,v),0.,1.);
    float day=dot(n,l);
    float rim=pow(1.-facing,3.3);
    vec3 a=texture2D(albedo,tex).rgb;
    // Preserve the small-scale contrast of terrain and gas bands at oblique angles.
    vec2 du=vec2(max(fwidth(tex.x),.0007),0.);
    vec2 dv=vec2(0.,max(fwidth(tex.y),.0014));
    vec3 avg=(texture2D(albedo,tex-du).rgb+texture2D(albedo,tex+du).rgb+
              texture2D(albedo,tex-dv).rgb+texture2D(albedo,tex+dv).rgb)*.25;
    a=max(vec3(0.),a+.58*(a-avg));
    if(ice){
      float wind=texture2D(bandsMap,tex+vec2(time*.001,.003*sin(tex.y*104.))).g;
      a*=.78+.32*wind+.023*sin(tex.y*164.);
    }
    if(rock){
      float h=dot(a,vec3(.36,.51,.13));
      vec3 dx=dFdx(point), dy=dFdy(point);
      vec3 tx=cross(dy,n), ty=cross(n,dx);
      float det=dot(dx,tx);
      vec3 slope=(dFdx(h)*tx+dFdy(h)*ty)*sign(det);
      vec3 relief=normalize(max(abs(det),1e-9)*n-.004*slope);
      day=mix(day,dot(relief,l),.51*facing);
      a=pow(a,vec3(1.18))*1.17;
    }
    vec3 city=vec3(0.);
    if(storms){
      vec2 q=vec2(tex.x+.002*time,tex.y);
      float f=texture2D(cloud,q).r;
      vec3 wind=texture2D(bandsMap,tex+vec2(.0012*time,(f-.5)*.012)).rgb;
      float bands=dot(wind,vec3(.40,.44,.16));
      a*=.37+bands*.89;
      a+=air*.14*smoothstep(.24,.9,f);
      a=mix(a,vec3(.72,.89,.98),f*f*.31);
    }
    if(water){
      // Offset the cloud deck towards the eye and project its shadow along
      // the sunlight. Parallax increases near the limb and stops at the poles.
      vec3 east=cross(axis,n);
      float lat=length(east);
      east/=max(lat,.001);
      vec3 north=cross(n,east);
      vec2 scale=vec2(.00064/max(lat,.23),.00128)*smoothstep(.015,.28,lat);
      vec2 q=tex+vec2(time*.0007,0.);
      vec2 sight=scale*vec2(dot(v,east),dot(v,north))/max(.32,facing);
      vec2 cloudOffset=scale*vec2(dot(l,east),dot(l,north))/max(.23,day);
      float fog=texture2D(cloud,q+sight).r;
      float thin=texture2D(cloud,q+1.68*sight+vec2(.001*time,0.)).r;
      float shadow=texture2D(cloud,q+cloudOffset).r;
      float sea=smoothstep(.035,.15,a.b-a.r);
      float glint=clamp(dot(reflect(-l,n),v),0.,1.);
      a=mix(a,vec3(.004,.056,.17)+a*.63,sea);
      a*=1.-.59*shadow;
      a+=sea*(1.-fog)*(.32*pow(glint,23.)+.92*pow(glint,156.))*vec3(1.,.91,.76);
      float cover=smoothstep(.035,.89,fog+.25*thin);
      float silver=smoothstep(.01,.32,fog-texture2D(cloud,q+sight+cloudOffset*.75).r);
      vec3 vapour=mix(vec3(.98,.58,.36),vec3(.89,.93,1.),smoothstep(-.08,.32,day));
      a=mix(a,vapour*(.89+.32*silver+.12*thin),cover);
      city=pow(texture2D(night,tex).rgb,vec3(1.34))*vec3(3.3,2.14,1.15)
        *(1.-smoothstep(-.27,.03,day))*(1.-cover*.64);
    }
    float sunlit=pow(clamp((day+.135)/1.135,0.,1.),.54);
    if(rings){
      float denom=dot(l,axis);
      float t=-dot(n,axis)/(abs(denom)<.001?.001:denom);
      float d=length(n+t*l);
      float occ=smoothstep(1.22,1.32,d)*(1.-smoothstep(2.24,2.34,d))*smoothstep(.014,.046,abs(d-1.98));
      if(t>0.) sunlit*=1.-.42*occ*(.92+.08*cos(d*75.));
    }
    vec3 color=a*(vec3(.046,.062,.104)+vec3(1.12,1.075,1.04)*sunlit)+city;
    if(water){
      float distanceToLimb=1.-facing;
      float scatter=pow(distanceToLimb,1.45)*smoothstep(-.22,.48,day);
      color=mix(color,vec3(.18,.48,.96),.34*scatter);
      color+=vec3(.69,.21,.048)*exp(-17.*abs(day+.02))*(.095+rim*.72);
    }
    if(!rock){
      float haze=(.12+1.38*smoothstep(-.27,.61,day))*(rim+.15*pow(1.-facing,1.6));
      color+=air*haze+vec3(.76,.84,1.)*pow(1.-facing,9.)*sunlit*.53;
      color+=vec3(.41,.18,.07)*pow(max(0.,1.-abs(day)),12.)*rim;
    } else color+=vec3(.17,.23,.39)*rim*.27;
    gl_FragColor=vec4(color*tint,1.);
  }`

export function planet(parent, name, radius, pos, sun, variant = 0) {
  const root = new T.Group()
  root.position.copy(pos)
  parent.add(root)
  const water = name === 'earth_daymap'
  const rock = ['moon','mercury','mars'].includes(name)
  const ice = name === 'neptune' || name === 'uranus'
  const storms = variant > 0 && !rock
  const air = new T.Color(
    storms && ['neptune', 'uranus'].includes(name)
      ? '#3585fa'
      : water
        ? '#54aeff'
        : name === 'neptune' || name === 'uranus'
          ? '#6eccff'
          : '#b5825f',
  )
  const material = new T.ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: surface,
    uniforms: {
      tint: {
        value: new T.Color(
          variant ? ['#f3caca', '#b1deff', '#fff1c8', '#b8efe9', '#e0c5ff'][variant % 5] : '#ffffff',
        ).convertLinearToSRGB(),
      },
      albedo: { value: map(name) },
      water: { value: water },
      sun: { value: sun },
      air: { value: air },
      storms: { value: storms },
      rock: { value: rock },
      ice: { value: ice },
      rings: { value: name === 'saturn' },
      cloud: { value: water || storms ? map('earth_clouds') : null },
      bandsMap: { value: ice || storms ? map('jupiter') : null },
      night: { value: water ? map('earth_nightmap') : null },
      time: { value: 0 },
    },
  })
  closeup(root, material.uniforms, name)
  const world = new T.Mesh(new T.SphereGeometry(radius, 160, 96), material)
  root.add(world)
  world.rotation.y = variant ? 0.91 * variant : water ? -1.38 : 0.64
  world.rotation.z = storms && name !== 'saturn' ? -0.37 : name === 'saturn' ? -0.31 : water ? 0.26 : 0.08
  if (!rock) {
    root.add(
      new T.Mesh(
        new T.SphereGeometry(radius * (water ? 1.043 : 1.028), 144, 88),
        new T.ShaderMaterial({
          vertexShader: vertex,
          transparent: true,
          depthWrite: false,
          blending: T.AdditiveBlending,
          side: T.BackSide,
          uniforms: material.uniforms,
          fragmentShader: `
        varying vec3 worldNormal,point; uniform vec3 air,sun;
        void main(){
          vec3 n=normalize(worldNormal);
          float d=abs(dot(n,normalize(cameraPosition-point)));
          float sunward=dot(n,normalize(sun-point));
          float shade=smoothstep(-.36,.5,sunward);
          float edge=pow(smoothstep(.0,.285,d),3.);
          vec3 hue=mix(air,vec3(1.,.45,.15),.6*exp(-12.*abs(sunward)));
          gl_FragColor=vec4(hue,edge*(.14+shade*.89));
        }`,
        }),
      ),
    )
  }
  if (name === 'saturn') {
    const rings = new T.Mesh(
      new T.RingGeometry(1.25, 2.34, 160, 2),
      new T.ShaderMaterial({
        vertexShader: vertex,
        transparent: true,
        side: T.DoubleSide,
        depthWrite: false,
        uniforms: { sun: { value: sun }, center: { value: root.position }, radius: { value: radius } },
        fragmentShader: `
        varying vec2 tex;
        varying vec3 point;
        uniform vec3 sun;
        uniform vec3 center;
        uniform float radius;
        void main(){
          vec2 xy=(tex-.5)*4.68; float d=length(xy);
          float aa=fwidth(d);
          float band=.77+.10*sin(d*24.)+.085*sin(d*73.)*(1.-smoothstep(.014,.065,aa))+.06*sin(d*212.)*(1.-smoothstep(.005,.023,aa));
          float shade=smoothstep(1.23,1.65,d)*(1.-smoothstep(2.22,2.34,d));
          shade*=smoothstep(.018,.052+aa,abs(d-1.98))*smoothstep(.0,.022,abs(d-2.21));
          band+=.058*sin(d*418.)*(1.-smoothstep(.001,.012,aa));
          vec3 p=(point-center)/radius, l=normalize(sun-point);
          float cover=length(p-l*min(dot(p,l),0.));
          band*=.19+.81*smoothstep(.94,1.04,cover);
          shade*=.6+.4*smoothstep(1.34,1.56,d);
          float grain=.5+.5*sin(d*967.+1.6*sin(d*295.));
          band*=1.-.12*grain*(1.-smoothstep(.001,.006,aa));
          float frost=smoothstep(1.37,1.78,d)*(1.-smoothstep(1.92,2.29,d));
          vec3 ice=mix(vec3(.84,.67,.56),vec3(1.,.935,.84),frost);
          gl_FragColor=vec4(ice*band,shade*(.68+.3*frost));
        }`,
      }),
    )
    rings.scale.setScalar(radius)
    rings.rotation.order = 'ZXY'
    rings.rotation.x = -Math.PI / 2 + 0.09
    rings.rotation.z = world.rotation.z
    root.add(rings)
  }
  return {
    root,
    tick(t, dt) {
      world.rotation.y += 0.027 * dt
      material.uniforms.time.value = t
    },
  }
}

export function star(parent, radius, tint, pos, halo) {
  const root = new T.Group()
  parent.add(root)
  root.position.copy(pos)
  const hue = new T.Color(tint).convertLinearToSRGB()
  const mat = new T.ShaderMaterial({
    vertexShader: vertex,
    uniforms: { albedo: { value: map('sun') }, hue: { value: hue }, time: { value: 0 } },
    fragmentShader: `
      varying vec2 tex; varying vec3 worldNormal,point;
      uniform sampler2D albedo;uniform vec3 hue;uniform float time;
      void main(){
        vec2 u=tex+vec2(time*.0014,0.);
        float n=texture2D(albedo,u).g;
        float f=texture2D(albedo,u*vec2(3.,1.)-vec2(time*.001,0.)).g;
        float core=clamp(dot(normalize(worldNormal),normalize(cameraPosition-point)),0.,1.);
        float v=smoothstep(.16,.84,n*.79+f*.21);
        float grain=texture2D(albedo,u*vec2(5.,2.)+vec2(.0,f*.008)).g;
        float penumbra=smoothstep(.1,.5,n);
        vec3 c=mix(hue*hue*hue*hue*.41,hue*1.15,v)*(.94+.18*grain);
        c*=.79+.25*sqrt(core);
        c+=.14*core+.27*pow(1.-core,5.)+.18*smoothstep(.61,.98,v)*penumbra;
        gl_FragColor=vec4(c,1.);
      }`,
  })
  closeup(root, mat.uniforms, 'sun')
  root.add(new T.Mesh(new T.SphereGeometry(radius, 160, 96), mat))
  const haloColor = hue.clone().multiply(hue)
  halo(root, haloColor, radius * 10, 0.46)
  halo(root, haloColor, radius * 23, 0.2)
  halo(root, tint, radius * 17, 0.64).scale.y = radius * 0.17
  const glow = new T.Mesh(
    new T.PlaneGeometry(4 * radius, 4 * radius),
    new T.ShaderMaterial({
      transparent: true,
      blending: T.AdditiveBlending,
      depthWrite: false,
      uniforms: mat.uniforms,
      vertexShader: `varying vec2 p;void main(){p=4.*(uv-.5);gl_Position=projectionMatrix*(modelViewMatrix*vec4(0.,0.,0.,1.)+vec4(position.xy,0.,0.));}`,
      fragmentShader: `
      varying vec2 p; uniform vec3 hue; uniform float time; uniform sampler2D albedo;
      void main(){
        float r=length(p),a=atan(p.y,p.x);
        float fall=max(0.,r-1.);
        float twist=a+fall*.16*sin(9.*a+.23*time);
        vec2 polar=vec2(cos(twist),sin(twist));
        float plasma=texture2D(albedo,vec2(.5)+polar*(.24+fall*.16)+vec2(time*.0013,0.)).g;
        float tufts=texture2D(albedo,vec2(.5)+polar*(.42+fall*.011)+vec2(-time*.004,0.)).g;
        float corona=exp(-fall*10.)*(.65+plasma)+exp(-fall*2.8)*(.08+.52*tufts*tufts);
        float loops=abs(fall-.25*sin(8.*twist+time*.09)*sin(15.*twist));
        float arc=exp(-loops*97.)*smoothstep(.46,.74,plasma)*(1.-smoothstep(.9,1.3,r));
        vec3 color=mix(hue*hue,vec3(1.,.37,.098),.6*smoothstep(.02,.2,fall));
        gl_FragColor=vec4(color,(corona+.56*arc)*(1.-smoothstep(1.42,2.,r)));
      }`,
    }),
  )
  glow.frustumCulled = false
  root.add(glow)
  return {
    root,
    tick(t) {
      mat.uniforms.time.value = t
    },
  }
}

export function orbit(parent, radius, a = 0.26) {
  const pts = Array.from(
    { length: 240 },
    (_, i) =>
      new T.Vector3(Math.cos((i * Math.PI) / 120) * radius, 0, Math.sin((i * Math.PI) / 120) * radius),
  )
  parent.add(
    new T.LineLoop(
      new T.BufferGeometry().setFromPoints(pts),
      new T.LineBasicMaterial({
        transparent: true,
        opacity: a,
        color: 0xbeccd9,
        depthWrite: false,
      }),
    ),
  )
}

export function debris(parent, radius, seed) {
  const rand = () => {
    seed = (1664525 * seed + 1013904223) >>> 0
    return seed / 4294967296
  }
  const stone = new T.IcosahedronGeometry(1, 1)
  const vertices = stone.attributes.position
  const p = new T.Vector3()
  for (let i = 0; i < vertices.count; i++) {
    p.fromBufferAttribute(vertices, i)
    p.multiplyScalar(.9 + .13 * Math.sin(14 * p.x + 11 * p.z) * Math.cos(6 * p.y))
    vertices.setXYZ(i, p.x, p.y, p.z)
  }
  stone.computeVertexNormals()
  const rocks = new T.InstancedMesh(
    stone,
    new T.MeshStandardMaterial({
      roughness: 1,
      flatShading: true,
    }),
    1800,
  )
  const scale = radius / 13.35
  const rock = new T.Object3D()
  for (let i = 0; i < rocks.count; i++) {
    const a = rand() * Math.PI * 2,
      r = radius + (rand() + rand() - 1) * 1.65 * scale,
      size = (.008 + Math.pow(rand(), 6) * .056) * scale
    rock.position.set(r * Math.cos(a), (rand() - 0.5) * .44 * scale, r * Math.sin(a))
    rock.scale.set(size, size * (0.4 + rand() * 0.5), size * (0.66 + rand()))
    rock.rotation.set(rand() * 6, rand() * 5, rand() * 4)
    rock.updateMatrix()
    rocks.setMatrixAt(i, rock.matrix)
    rocks.setColorAt(i, new T.Color(0xa89782).multiplyScalar(0.33 + rand() * 0.91))
  }
  // Feather nearby fragments out of the lens rather than crossing the
  // camera with a single enormous rock when inspecting a moon.
  rocks.material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vec3 center=(modelMatrix*instanceMatrix[3]).xyz;
      transformed*=smoothstep(.85,4.8,distance(cameraPosition,center));
    `)
  }
  parent.add(rocks)
  return rocks
}
