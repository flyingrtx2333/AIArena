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

// Asphalt 04 by Sergej Majboroda & Jenelle van Heerden, Poly Haven, CC0.
// https://polyhaven.com/a/asphalt_04 (1K diffuse + OpenGL normal, WebP)
function pavement(seed, map, normalMap, world) {
  const wear = wearMask(seed)
  map.colorSpace = T.SRGBColorSpace
  normalMap.colorSpace = T.NoColorSpace
  for (const t of [map, normalMap]) {
    t.wrapS = t.wrapT = T.RepeatWrapping
    t.anisotropy = 8
  }
  normalMap.repeat.set(width / 4, length / 4)
  const mat = new T.MeshStandardMaterial({ map, normalMap })
  mat.addEventListener('dispose', () => {
    normalMap.dispose()
    wear.dispose()
  })
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.wear = { value: wear }
    shader.uniforms.surface = {
      value: new T.Vector3(
        ['city', 'pass'].includes(world) ? 1 : 0,
        world === 'snow' ? 1 : 0,
        world === 'city' ? 1 : 0,
      ),
    }
    shader.fragmentShader =
      'uniform sampler2D wear; uniform vec3 surface;\n' +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
        vec3 marks = texture2D(wear,vMapUv).rgb;
        vec3 grit = texture2D(map,vNormalMapUv).rgb;
        float grain = dot(grit,vec3(1.7));
        float cloud = texture2D(map,vNormalMapUv*.243+0.71).g;
        float mottle = texture2D(map,vNormalMapUv*vec2(.47,.049)+.29).r;
        float fleck = texture2D(map,vNormalMapUv*2.73).g;
        float rubber = marks.g*(.76+1.34*mottle);
        float dust = clamp(marks.b*(.22+cloud*4.),0.,1.);
        float stripe = marks.r*smoothstep(.29,.88,grain)*(.78+.22*smoothstep(.12,.24,fleck));
        vec3 pigment = abs(vMapUv.x-.5)<.035 ? vec3(.79,.38,.023) : vec3(.71,.7,.61);
        vec3 tar = grit * vec3(.30,.31,.326) * (.30+cloud*2.29+fleck*.63+mottle*.89);
        tar = mix(tar,pigment*(.76+grain*.21),stripe);
        tar *= 1.-.72*min(1.,rubber);
        diffuseColor.rgb = mix(tar,grit*vec3(1.1,.69,.315),dust);
        float puddle=surface.x*smoothstep(.17,.40,cloud+.41*mottle);
        float frost=surface.y*smoothstep(.16,.32,mottle+.43*cloud)*max(0.,1.-rubber-.6*stripe);
        diffuseColor.rgb *= 1.-puddle*.48;
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.69,.75,.83),frost*.73);
        float pool=pow(max(0.,cos(vMapUv.y*6.2831853*3.+mottle)),6.)*pow(abs(vMapUv.x-.5)*2.,1.65);
        diffuseColor.rgb+=surface.z*pool*(.6+puddle)*mix(vec3(.04,.62,1.),vec3(1.,.04,.2),step(.5,vMapUv.x));
      `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `
        float roughnessFactor=clamp(.78+.20*(grain-1.)-.44*rubber-.12*stripe+.21*dust,.44,.95);
        roughnessFactor=mix(roughnessFactor,.165,puddle);
      `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
        vec3 aggregate = texture2D(normalMap,vNormalMapUv).xyz*2.-1.;
        aggregate.xy += .26*(texture2D(normalMap,vNormalMapUv*2.73).xy*2.-1.);
        aggregate.xy *= 1.28-.35*stripe-.19*rubber;
        normal = normalize(tbn*aggregate);
      `,
        )
  }
  return mat
}

export function layRoad(group, path, end, track, strip, albedo, normals) {
  strip(
    group,
    path,
    -80,
    end,
    [
      [-7, 0],
      [7, 0],
    ],
    pavement(track.sun, albedo, normals, track.world),
    length,
  )
  const margin = new T.MeshStandardMaterial({ map: albedo, color: '#8f8072', roughness: 0.97 })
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
