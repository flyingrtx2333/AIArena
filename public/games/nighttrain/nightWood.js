import * as T from '/three.module.min.js'

// The grain and the landscape must stay identical across camera cuts and replays.
function randomStream(seed) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
}

function grain(seed) {
  const random = randomStream(seed)
  const table = Float32Array.from({ length: 128 * 128 }, () => random() - .5)
  return (x, y, w, h) => {
    x *= w
    y *= h
    const ix = Math.floor(x), iy = Math.floor(y)
    const u = x - ix, v = y - iy
    const x0 = ix & (w - 1), x1 = (ix + 1) & (w - 1)
    const y0 = (iy & (h - 1)) << 7, y1 = ((iy + 1) & (h - 1)) << 7
    return (table[x0+y0]*(1-u) + table[x1+y0]*u)*(1-v)
      + (table[x0+y1]*(1-u) + table[x1+y1]*u)*v
  }
}

export function surfaceMaps() {
  const random = randomStream(82)
  const field = grain(8354)
  function texture(size, sample) {
    const pixels = new Uint8Array(4 * size * size)
    for (let i = 0; i < size * size; i++) {
      const value = Math.max(1, Math.min(255, 255 * sample((i % size) / size, Math.floor(i / size) / size)))
      pixels[i*4] = pixels[i*4+1] = pixels[i*4+2] = value
      pixels[i*4+3] = 255
    }
    const map = new T.DataTexture(pixels, size, size)
    map.wrapS = map.wrapT = T.RepeatWrapping
    map.generateMipmaps = true
    map.minFilter = T.LinearMipmapLinearFilter
    map.magFilter = T.LinearFilter
    map.anisotropy = 4
    map.needsUpdate = true
    return map
  }
  const wood = texture(1024, (x, y) => {
    const burl = field(x,y,8,8) + .32*field(x,y,16,16)
    const flow = y + .069*field(x,y,4,4) + .065*burl**3 + .006*field(x,y,16,32)
    const ring = Math.sin(Math.PI * 2 * (flow*37 + 1.9*field(x,flow,4,8)))
    const pores = field(x,flow*4,64,128) + .6*field(x,flow*2,16,128)
    const fiber = field(x*2,flow*4,128,128)
    return .48 + .29*field(x,flow,4,16) + .24*field(x,flow,8,64) + .16*burl
      + .2*pores + .43*fiber + .046*ring - .08*ring**8 + (random()-.5)*.21
  })
  const velvet = texture(512, (x,y) => {
    const clumps = field(x,y,16,16)*.18 + field(x,y,64,64)*.25 + field(x,y,128,128)*.22
    return .49 + clumps + (random()-.5)*.58 + (random()>.982 ? .33 : 0)
  })
  const mica = texture(256, (x,y) => .67 + .63*field(x,y,16,16) + .42*field(x,y,32,32)
    + .36*field(x,y,64,64) + (random()-.5)*.19)
  return { wood, velvet, mica }
}

export function fadeMap() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const c = canvas.getContext('2d')
  const g = c.createRadialGradient(64,64,0,64,64,64)
  for (const [t, a] of [[0,1],[.22,.7],[.5,.22],[.8,.03],[1,0]]) g.addColorStop(t, 'rgba(255,255,255,' + a + ')')
  c.fillStyle = g
  c.fillRect(0,0,128,128)
  return new T.CanvasTexture(canvas)
}

// Each channel is a different, seamless depth layer. Branches are drawn only once.
function landscape() {
  const canvas = document.createElement('canvas')
  const w = canvas.width = 2048, h = canvas.height = 768
  const c = canvas.getContext('2d')
  const random = randomStream(733), noise = grain(145)
  c.fillStyle = '#000'
  c.fillRect(0,0,w,h)
  c.globalCompositeOperation = 'lighter'
  for (let x = 0; x < w; x++) {
    const u = x / w
    const ridge = n => noise(u,.1,n,4)
    const slope = ridge(8)*.21 + ridge(16)*.095 + ridge(32)*.044 + ridge(128)*.018 + (random()-.5)*.008
    const y = Math.round(h * (.437 + slope))
    c.fillStyle = '#f00000'
    c.fillRect(x,y,1,h-y)
  }
  function spruce(c, x, y, size) {
    const lean = (random()-.5) * size * .035
    c.beginPath()
    c.rect(x-size*.008,y-size,size*.016,size)
    for (const sign of [1,-1]) {
      for (let i = 1; i <= 96; i++) {
        const t = i / 96
        const mid = x + lean*(1-t)
        const edge = sign * size * (.009 + .156*t**.79) * (.40 + random()*.68)
        const by = y-size*(1-t), rise = size * (.012 + random()*.032 + t*.042)
        c.moveTo(mid,by-rise)
        for (let j=1; j<=6; j++) {
          c.lineTo(mid+edge*j/6,by-rise*(1-j/6)-size*.014*random())
          c.lineTo(mid+edge*(j-.38)/6,by-rise*(1-j/6)+size*.019*random())
        }
        c.lineTo(mid,by)
        c.closePath()
      }
      c.fill()
      c.beginPath()
    }
  }
  for (const [color, count, height] of [['#00ff00',82,.51],['#0000ff',26,.79]]) {
    const layer = document.createElement('canvas')
    layer.width = w
    layer.height = h
    const mask = layer.getContext('2d')
    // Draw on a separate mask so overlapping needles cannot erase another channel.
    mask.fillStyle = color
    for (let i=0; i<count; i++) {
      const x = random()*w, size = h * height * (.29 + .85*random())
      for (const dx of [0, x < w/2 ? w : -w]) {
        if (x+dx < -size*.25 || x+dx > w+size*.25) continue
        spruce(mask, x+dx, h*1.04, size)
      }
    }
    c.drawImage(layer,0,0)
  }
  const map = new T.CanvasTexture(canvas)
  map.wrapS = T.RepeatWrapping
  return map
}

export function winterWindow(width, height) {
  const material = new T.ShaderMaterial({
    uniforms: { seconds: { value: 0 }, forest: { value: landscape() } },
    vertexShader: `
      varying vec2 pane, eye;
      void main() {
        pane = uv;
        vec3 d = cameraPosition - modelMatrix[3].xyz;
        eye = vec2(dot(d, modelMatrix[0].xyz), d.y) / max(.3, dot(d, modelMatrix[2].xyz));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }
    `,
    fragmentShader: `
      uniform float seconds;
      uniform sampler2D forest;
      varying vec2 pane, eye;
      float hash(vec2 p) {
        vec3 q = fract(vec3(p.xyx) * vec3(.1031,.1030,.0973));
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }
      float cloud(vec2 p) {
        vec2 f = fract(p), i = floor(p);
        f = f*f*(3.-2.*f);
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
                   mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
      }
      float snow(vec2 uv, float scale, float speed) {
        vec2 p = vec2(uv.x, uv.y + uv.x*.34) * scale * vec2(.35,1.);
        p -= vec2(seconds*speed,0.);
        vec2 id = floor(p);
        vec2 f = fract(p) - .5;
        f.y -= (hash(id)-.5)*.76;
        float opacity = pow(hash(id + 13.7),4.);
        return (1.-smoothstep(.01,.23,length(f*vec2(.75,3.8))))*opacity;
      }
      void main() {
        vec2 parallax = clamp(eye - vec2(-.376,.063),vec2(-.63),vec2(.63));
        vec2 p = pane - parallax*.29;
        float grain = hash(floor(pane*1100.));
        float mist = cloud(p*vec2(5.,9.))*.65 + cloud(p*vec2(18.,41.))*.35;
        vec2 moon = (p-vec2(.497,.752))*vec2(.94,1.);
        float d = length(moon), halo = exp(-10.*d);
        vec3 blue = vec3(.34,.58,1.);
        vec3 sky = mix(vec3(.06,.106,.23),vec3(.002,.006,.017),smoothstep(.35,.88,p.y));
        sky *= .48 + mist;
        sky += blue*step(.999, hash(floor(p*320.)))*.55;
        sky += blue*(halo*(.22+.28*mist)+exp(-29.*d)*.52);
        sky += vec3(.61,.82,1.) * (1.-smoothstep(.036,.039,d)) * (.36+2.*cloud(p*108.));
        float y = clamp(p.y,0.,1.);
        float peaks = texture2D(forest,vec2(p.x*.44 - seconds*.002, y)).r;
        float firs = texture2D(forest,vec2(p.x*.48 - seconds*.044, y)).g;
        float u = (pane.x - parallax.x*.14)*.39 - seconds*.125;
        float near = .5*texture2D(forest,vec2(u,y)).b
                   + .25*texture2D(forest,vec2(u-.003,y)).b + .25*texture2D(forest,vec2(u+.003,y)).b;
        vec3 c = mix(sky,blue*(.02+.047*mist+.049*halo),peaks);
        c = mix(c,blue*(.007+.018*mist+.03*halo),firs*.96);
        c = mix(c,vec3(.002,.005,.015),near*.93);
        c += blue*.023*mist + vec3(.032,.019,.012)*smoothstep(.68,.98,pane.x);
        float flakes = snow(p,93.,7.)*.5 + snow(pane,44.,10.)*.68 + snow(pane,21.,11.)*.24;
        c += vec3(.48,.71,1.) * flakes*(.6+halo);
        vec2 edge = min(pane,1.-pane);
        float border = min(edge.x,edge.y*.68);
        float ice = 1.-smoothstep(.006,.045,(border-.005)*(.35+cloud(pane*49.)+grain));
        c += blue*ice*(.07 + grain*grain*.44);
        c += (grain-.5)*.014;
        gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
  return new T.Mesh(new T.PlaneGeometry(width, height), material)
}
