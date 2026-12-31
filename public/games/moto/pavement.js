import * as T from '/three.module.min.js'
import { paint, seeded } from './textures.js'

// Metres per repeat. The fine aggregate is scanned at 4 m, the painted
// markings, sealant and rubber streaks repeat independently every 52 m.
const width = 14
const length = 52

function wearMask(seed) {
  const rand = seeded(seed)
  // Store three linear masks in one texture. R = worn paint, G = rubber
  // and seam repairs, B = dust blown over from the shoulders.
  const mask = paint(1024, 2048, (c, w, h) => {
    c.fillStyle = '#000'
    c.fillRect(0, 0, w, h)
    c.scale(w / width, h / length)
    c.translate(width / 2, 0)
    for (const side of [-1, 1]) {
      c.fillStyle = '#ed0000'
      c.fillRect(side * 0.113 - 0.054, 0, 0.108, length)
      c.fillRect(side * 6.42 - 0.081, 0, 0.162, length)
      for (let s = 0; s < length; s += 13) c.fillRect(side * 3.265 - 0.064, s + 3, 0.128, 4.3)
      // Chips cluster on the edges of the paint, where the asphalt shows through first.
      for (const [x, half] of [
        [0.113, 0.054],
        [3.265, 0.064],
        [6.42, 0.081],
      ]) {
        for (let j = 0; j < 1680; j++) {
          const offset = (rand() - 0.5) * 2 * half
          c.fillStyle = j % 3 ? '#8c0000' : '#190000'
          const y = rand() * length
          if (x === 3.265 && (y % 13 < 3 || y % 13 > 7.24)) continue
          c.fillRect(side * x + offset, y, 0.006 + rand() ** 4 * 0.031, 0.011 + rand() ** 4 * 0.122)
        }
      }
    }
    c.globalCompositeOperation = 'lighter'
    for (const side of [-1, 1]) {
      const g = c.createLinearGradient(side * 5.35, 0, side * 7, 0)
      g.addColorStop(0, '#000')
      g.addColorStop(0.55, '#000020')
      g.addColorStop(1, '#0000c8')
      c.fillStyle = g
      c.fillRect(-7, 0, 14, length)
      // Slightly polished wheel paths. The irregular edge gives a soft,
      // broad change in roughness as the camera swings across the lane.
      for (const center of [0.85, 2.51, 4.08, 5.72]) {
        const x = side * center
        const lane = c.createLinearGradient(x - 0.82, 0, x + 0.82, 0)
        lane.addColorStop(0, '#000')
        lane.addColorStop(0.5, '#003800')
        lane.addColorStop(1, '#000')
        c.fillStyle = lane
        c.fillRect(x - 0.82, 0, 1.64, length)
        c.fillStyle = '#000c00'
        for (let j = 0; j < 110; j++)
          c.fillRect(x + rand() - 0.5, rand() * length - 1, 0.01 + rand() * 0.055, 0.3 + rand() * 8)
      }
    }
    for (let j = 0; j < 13; j++) {
      const x = rand() * 12 - 6,
        y = rand() * (length - 12) + 1,
        run = 2.4 + rand() * 8,
        drift = rand() * 1.6 - 0.8
      const g = c.createLinearGradient(0, y, 0, y + run)
      g.addColorStop(0, '#000')
      g.addColorStop(0.52, '#006b00')
      g.addColorStop(1, '#000')
      c.strokeStyle = g
      c.lineWidth = 0.07 + rand() * 0.09
      c.beginPath()
      c.moveTo(x, y)
      c.quadraticCurveTo(x, y + run * 0.5, x + drift, y + run)
      c.stroke()
    }
    // Irregular bitumen joins at the edges of individual paving passes.
    for (const center of [-6.21, -3.15, 0.0, 3.15, 6.21]) {
      c.lineCap = 'round'
      let x = center
      for (let j = 0; j < 180; j++) {
        const y = (length * j) / 180
        const next = center + 0.78 * (x - center) + (rand() - 0.5) * 0.049
        if (rand() > 0.09) {
          c.strokeStyle = rand() < 0.2 ? '#002f00' : '#004700'
          c.lineWidth = 0.012 + rand() * 0.035
          c.beginPath()
          c.moveTo(x, y)
          c.lineTo(next, y + 0.3)
          c.stroke()
        }
        x = next
      }
    }
    for (let j = 0; j < 20; j++) {
      const x = rand() * 14 - 7,
        y = rand() * 39 + 5
      let r = 0
      c.beginPath()
      c.moveTo(x, y)
      for (let i = 0; i < 24 + j; i++) {
        r += rand() * 0.24 - 0.12
        if (j % 3) c.lineTo(x + r, y + i * 0.17)
        else c.lineTo(x - i * 0.19, y + r)
      }
      c.lineWidth = 0.015 + rand() * 0.03
      c.strokeStyle = '#008900'
      c.stroke()
    }
  })
  mask.colorSpace = T.NoColorSpace
  return mask
}

// Poly Haven Asphalt 04. The worn rubber, stone and road paint use different
// normal amplitudes and roughness. All coordinates below are measured along the road.
function pavement(seed, map, normalMap, arm, mirror, weather) {
  const wear = wearMask(seed)
  map.colorSpace = T.SRGBColorSpace
  for (const t of [map, normalMap, arm]) {
    t.wrapS = t.wrapT = T.RepeatWrapping
    t.anisotropy = 8
  }
  normalMap.repeat.set(width / 4, length / 4)
  const mat = new T.MeshStandardMaterial({ map, normalMap })
  mat.addEventListener('dispose', () => {
    normalMap.dispose()
    wear.dispose()
    arm.dispose()
  })
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, mirror, {
      wear: { value: wear },
      armMap: { value: arm },
      weather: { value: weather },
      roadSeed: { value: seed },
    })
    shader.fragmentShader =
      `
    uniform sampler2D wear,armMap,mirrorImage;
    uniform vec3 weather;
    uniform float roadSeed,mirrorStrength;
    uniform mat4 mirrorVP;
    float hashRoad(vec2 p){
      vec3 q=fract(p.xyx*vec3(.1099,.11369,.13787));
      q+=dot(q,q.yzx+19.19);
      return fract((q.x+q.y)*q.z);
    }
    float erosion(vec2 p){
      vec2 i=floor(p),f=fract(p);
      f=f*f*(3.-2.*f);
      return mix(mix(hashRoad(i),hashRoad(i+vec2(1,0)),f.x),
                 mix(hashRoad(i+vec2(0,1)),hashRoad(i+1.),f.x),f.y);
    }
    ` +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
        vec2 metres=(vMapUv-vec2(.5,0.))*vec2(${width.toFixed(1)},${length.toFixed(1)});
        vec2 tile=vNormalMapUv;
        vec3 marks=texture2D(wear,vMapUv).rgb;
        vec3 grit=texture2D(map,tile).rgb;
        vec2 arm=texture2D(armMap,tile).rg;
        float roughScan=clamp((arm.g-.93)*21.,-.36,.36);
        float ao=clamp(1.+(arm.r-.97)*7.,.56,1.);
        float fine=texture2D(map,tile*2.739+.13).g;
        float flecks=texture2D(map,tile.yx*vec2(.94,1.38)+.14).r;
        float seams=erosion(metres*vec2(.59,.14)+roadSeed);
        float grain=clamp((grit.g-.22)*3.5+(fine-.22)*1.9+(flecks-.22)*.8,-.55,1.);
        float swell=erosion(metres*vec2(.95,.42))+.28*erosion(metres*2.3)+grain*.16;
        float dust=clamp(marks.b*(.4+1.4*seams)+smoothstep(6.3,7.5,abs(metres.x))*.35*swell,0.,1.);
        float rubber=clamp(marks.g*(.4+.9*swell+.57*seams),0.,1.);
        float paint=marks.r*smoothstep(-.54,-.13,grain)*(.97-.3*smoothstep(.84,1.16,swell));
        float lane=step(.46,abs(metres.x));
        vec3 pigment=mix(vec3(.785,.41,.044),vec3(.76,.754,.701),lane);
        vec3 tar=grit*vec3(.305,.321,.34)*(.74+.38*seams+.45*grain+.09*swell);
        tar*=1.-.83*rubber;
        tar=mix(tar,pigment*(.79+.35*grain),paint);
        vec3 verge=weather.y>0.?vec3(.5,.54,.58):vec3(.22,.15,.089);
        diffuseColor.rgb=mix(tar,verge*(1.+grain),dust)*ao;
        // Position matches the spray crossings in story.js. The irregular
        // shore is part of the asphalt, so it also follows grade and camber.
        float waterS=138.+317.*floor((metres.y-138.)/317.+.5);
        vec2 delta=metres-vec2(2.35+1.48*sin(waterS+roadSeed),waterS);
        float shore=length(delta*vec2(.55,.47))-.34*swell-.16*grain;
        float wetSpot=(1.-smoothstep(.85,1.06,shore))*step(0.,waterS);
        float wet=clamp(weather.x*(.5+.69*swell+.21*seams)+wetSpot*.74,0.,1.);
        float puddle=smoothstep(.63,.98,wet);
        float frost=weather.y*smoothstep(.25,.87,swell+.39*dust-.86*rubber-.28*paint);
        diffuseColor.rgb*=1.-wet*.52;
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.56,.63,.7)*(1.+grain*.4),frost*.91);
      `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `
        float roughnessFactor=clamp(.79+roughScan*.41+.14*grain-.72*rubber-.18*paint+.1*dust,.38,.97);
        roughnessFactor=mix(roughnessFactor,.265-.14*puddle,wet);
        roughnessFactor=mix(roughnessFactor,.78,frost);
      `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
        vec3 aggregate=texture2D(normalMap,tile).xyz*2.-1.;
        aggregate.xy+=.51*(texture2D(normalMap,tile*2.739+.13).xy*2.-1.);
        aggregate.xy*=1.49-.65*paint-.53*rubber;
        vec2 micro=aggregate.xy;
        aggregate.xy*=1.-.8*puddle;
        normal=normalize(tbn*aggregate);
      `,
        )
        .replace(
          '#include <opaque_fragment>',
          `
        if(mirrorStrength>0. && wet>.03){
          vec3 worldPoint=cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz;
          vec4 projected=mirrorVP*vec4(worldPoint,1.);
          vec2 uv=.5+.5*projected.xy/max(.001,projected.w);
          vec2 edge=min(uv,1.-uv);
          float dist=length(vViewPosition);
          float valid=smoothstep(.0,.07,min(edge.x,edge.y))*(1.-smoothstep(31.,85.,dist));
          float facing=clamp(dot(normal,normalize(vViewPosition)),0.,1.);
          float fresnel=.054+.84*pow(1.-facing,4.);
          float ripples=sin(metres.y*178.+weather.z*9.+seams*112.)*.0014;
          uv+=vec2(micro.x*.021,micro.y*.062+ripples)*(.35+1.45*(1.-puddle));
          float mip=.62+(1.-puddle)*2.16;
          vec3 ref=textureLod(mirrorImage,uv,mip).rgb;
          vec3 trail=textureLod(mirrorImage,uv+vec2(0.,.024),mip+1.).rgb;
          trail+=textureLod(mirrorImage,uv-vec2(0.,.024),mip+1.).rgb;
          ref=mix(ref,.5*trail,.27+.28*(1.-puddle));
          outgoingLight=mix(outgoingLight,ref,valid*wet*clamp(.12+.33*puddle+.67*fresnel,.0,.83));
        }
        #include <opaque_fragment>
      `,
        )
  }
  return mat
}

export function layRoad(group, path, end, track, strip, albedo, normals, arm, mirror) {
  const rain = ['city', 'pass'].includes(track.world)
  const weather = new T.Vector3(rain ? 0.78 : 0, track.world === 'snow' ? 1 : 0, 0)
  const road = strip(
    group,
    path,
    -80,
    end,
    [
      [-7, 0],
      [7, 0],
    ],
    pavement(track.sun, albedo, normals, arm.clone(), mirror, weather),
    length,
  )
  road.userData.rain = rain
  road.userData.weather = weather
  group.userData.asphalt = road
  const edgeMap = albedo.clone()
  edgeMap.repeat.set(0.23, 1)
  const margin = new T.MeshStandardMaterial({ map: edgeMap, color: '#8f8072', roughness: 0.97 })
  for (const d of [-1, 1]) {
    const edge = [
      [6.98, 0.003],
      [7.13, -0.036],
      [7.38, -0.093],
    ].map(([x, y]) => [d * x, y])
    if (d < 0) edge.reverse()
    strip(group, path, -80, end, edge, margin, 2)
  }
}
