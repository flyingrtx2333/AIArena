import * as T from './three.module.min.js'

const maps = new Map()
function map(name) {
  if (!maps.has(name)) {
    const t = new T.TextureLoader().load('/planets/' + name + '.webp')
    t.wrapS = T.RepeatWrapping
    t.anisotropy = 4
    maps.set(name, t)
  }
  return maps.get(name)
}

const vertex = `
  varying vec2 tex;
  varying vec3 worldNormal, point;
  void main(){
    tex=uv;
    worldNormal=mat3(modelMatrix)*normal;
    vec4 p=modelMatrix*vec4(position,1.);
    point=p.xyz;
    gl_Position=projectionMatrix*viewMatrix*p;
  }`

const surface = `
  varying vec2 tex;
  varying vec3 worldNormal, point;
  uniform sampler2D albedo, cloud, night, bandsMap;
  uniform vec3 sun, air, tint;
  uniform bool water, storms;
  uniform float time;
  void main(){
    vec3 n=normalize(worldNormal), v=normalize(cameraPosition-point), l=normalize(sun-point);
    float facing=max(0.,dot(n,v));
    float day=dot(n,l);
    float rim=pow(1.-facing,3.3);
    vec3 a=texture2D(albedo,tex).rgb;
    vec3 city=vec3(0.);
    if(storms){
      vec2 q=vec2(tex.x+.002*time,tex.y);
      float f=texture2D(cloud,q).r;
      vec3 wind=texture2D(bandsMap,tex+vec2(.0012*time,(f-.5)*.012)).rgb;
      float bands=dot(wind,vec3(.40,.44,.16));
      a*=.14+bands*1.08;
      a+=air*.14*smoothstep(.24,.9,f);
      a=mix(a,vec3(.72,.89,.98),f*f*.31);
    }
    if(water){
      vec2 q=vec2(tex.x+time*.0007,tex.y);
      float fog=texture2D(cloud,q).r;
      float sea=smoothstep(.035,.15,a.b-a.r);
      a=mix(a,vec3(.024,.18,.35)+a*.3,sea);
      a*=1.-.45*texture2D(cloud,q+vec2(.002,0.)).r;
      a+=sea*pow(max(dot(reflect(-l,n),v),0.),68.)*vec3(.68,.82,1.);
      a=mix(a,vec3(1.),smoothstep(.07,.94,fog)*.92);
      city=pow(texture2D(night,tex).rgb,vec3(1.5)) * vec3(2.55,1.95,1.18) * (1.-smoothstep(-.3,.035,day)) * (1.-fog*.64);
    }
    vec3 color=a*(.105+1.04*pow(max(0.,(day+.2)/1.2),.51))+city;
    color+=air*(.1+1.32*smoothstep(-.38,.56,day))*(rim+.18*pow(1.-facing,1.3));
    color+=vec3(.33,.15,.06)*pow(1.-abs(day),10.)*rim;
    gl_FragColor=vec4(color*tint,1.);
  }`

export function planet(parent, name, radius, pos, sun, variant = 0) {
  const root = new T.Group()
  root.position.copy(pos)
  parent.add(root)
  const water = name === 'earth_daymap'
  const storms = variant > 0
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
      cloud: { value: water || storms ? map('earth_clouds') : null },
      bandsMap: { value: storms ? map('jupiter') : null },
      night: { value: water ? map('earth_nightmap') : null },
      time: { value: 0 },
    },
  })
  const world = new T.Mesh(new T.SphereGeometry(radius, 96, 64), material)
  root.add(world)
  world.rotation.y = variant ? 0.91 * variant : water ? -1.38 : 0.64
  world.rotation.z = storms && name !== 'saturn' ? -0.37 : name === 'saturn' ? -0.31 : water ? 0.26 : 0.08
  if (water || storms) {
    root.add(
      new T.Mesh(
        new T.SphereGeometry(radius * 1.055, 96, 64),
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
          float shade=smoothstep(-.52,.52,dot(n,normalize(sun-point)));
          gl_FragColor=vec4(air,pow(smoothstep(.015,.335,d),3.)*(.13+shade*.82));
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
        fragmentShader: `
        varying vec2 tex;
        void main(){
          vec2 xy=(tex-.5)*4.68; float d=length(xy);
          float aa=fwidth(d);
          float band=.77+.10*sin(d*24.)+.085*sin(d*73.)*(1.-smoothstep(.014,.065,aa))+.06*sin(d*212.)*(1.-smoothstep(.005,.023,aa));
          float shade=smoothstep(1.23,1.65,d)*(1.-smoothstep(2.22,2.34,d));
          shade*=smoothstep(.018,.052+aa,abs(d-1.98))*smoothstep(.0,.022,abs(d-2.21));
          shade*=.7+.3*smoothstep(-.4,.8,xy.x);
          gl_FragColor=vec4(vec3(1.,.85,.67)*band,shade*.9);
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
        vec2 u=tex;
        float n=texture2D(albedo,u).g;
        float f=texture2D(albedo,u*vec2(2.,1.)+vec2(time*.001,0.)).g;
        float core=max(0.,dot(normalize(worldNormal),normalize(cameraPosition-point)));
        float v=smoothstep(.18,.76,n*.76+f*.24);
        vec3 c=mix(hue*hue*hue*.62,hue*1.08,v)+.105*core+.17*pow(1.-core,4.);
        c+=.14*smoothstep(.65,1.,v);
        gl_FragColor=vec4(c,1.);
      }`,
  })
  root.add(new T.Mesh(new T.SphereGeometry(radius, 96, 64), mat))
  const haloColor = hue.clone().multiply(hue)
  halo(root, haloColor, radius * 12, 0.62)
  halo(root, haloColor, radius * 30, 0.22)
  halo(root, tint, radius * 11, 0.58).scale.y = radius * 0.2
  const glow = new T.Mesh(
    new T.PlaneGeometry(4 * radius, 4 * radius),
    new T.ShaderMaterial({
      transparent: true,
      blending: T.AdditiveBlending,
      depthWrite: false,
      uniforms: mat.uniforms,
      vertexShader: `varying vec2 p;void main(){p=4.*(uv-.5);gl_Position=projectionMatrix*(modelViewMatrix*vec4(0.,0.,0.,1.)+vec4(position.xy,0.,0.));}`,
      fragmentShader: `
      varying vec2 p; uniform vec3 hue; uniform float time;
      void main(){
        float r=length(p),a=atan(p.y,p.x);
        float w=sin(a*39.+sin(11.*a+time)*2.5+r*7.)*.08+sin(a*14.+time)*.09+.83;
        float fall=max(0.,r-1.);
        gl_FragColor=vec4(hue*hue,(exp(-fall*11.)*.66+exp(-fall*2.7)*.22)*w*(1.-smoothstep(1.45,2.,r)));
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
  const rocks = new T.InstancedMesh(
    new T.IcosahedronGeometry(1),
    new T.MeshStandardMaterial({
      roughness: 1,
      flatShading: true,
    }),
    1800,
  )
  const rock = new T.Object3D()
  for (let i = 0; i < rocks.count; i++) {
    const a = rand() * Math.PI * 2,
      r = radius + (rand() + rand() - 1) * 1.65,
      size = 0.009 + Math.pow(rand(), 6) * 0.065
    rock.position.set(r * Math.cos(a), (rand() - 0.5) * 0.44, r * Math.sin(a))
    rock.scale.set(size, size * (0.4 + rand() * 0.5), size * (0.66 + rand()))
    rock.rotation.set(rand() * 6, rand() * 5, rand() * 4)
    rock.updateMatrix()
    rocks.setMatrixAt(i, rock.matrix)
    rocks.setColorAt(i, new T.Color(0xa89782).multiplyScalar(0.33 + rand() * 0.91))
  }
  parent.add(rocks)
  return rocks
}
