import * as T from '/three.module.min.js'
import { BRAND_SVGS, matchModelBrand } from '/logos.js'
import { paint, seeded } from './textures.js'

// Decode the site's vector marks once, before baking them into the leather grain.
const marks = new Map()
function suitMark(model) {
  const id = matchModelBrand(model)
  if (!id) return null
  if (!marks.has(id)) {
    const { viewBox, body } = BRAND_SVGS[id]
    const img = new Image()
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="${viewBox}" fill="white" fill-rule="evenodd">${body}</svg>`
    img.src = 'data:image/svg+xml,' + encodeURIComponent(svg)
    marks.set(
      id,
      img.decode().then(
        () => img,
        () => null,
      ),
    )
  }
  return marks.get(id)
}

export async function suitLogos(models) {
  const entries = Object.entries(models).map(async ([seat, model]) => [seat, await suitMark(model)])
  return Object.fromEntries(await Promise.all(entries))
}

// Bake two atlases from the same cuts: team colours + print, and shared
// tailoring. Before the normal bake, red is height and green is roughness.
// The upper half wraps the torso. Each strip below runs from a joint to the next.
let surface
const ink = '#303033',
  hide = '#404144',
  trim = '#d8d3c7'
const hideRG = '#80b800',
  weaveRG = '#69ea00',
  guardRG = '#ac8400',
  stripeRG = '#92a900'

function pattern(c, color, number, linear, logo) {
  const dark = linear ? hideRG : ink
  const grey = linear ? weaveRG : hide
  const white = linear ? stripeRG : trim
  const armour = linear ? guardRG : '#424449'
  const slider = linear ? '#d36100' : '#999893'
  const team = linear
    ? hideRG
    : '#' + new T.Color(color).lerp(new T.Color('#73716b'), 0.14).multiplyScalar(0.52).getHexString()
  const stitch = linear ? '#b6d000' : '#c6b59c9a'
  const channel = linear ? '#37bd00' : '#090b0e'
  function rect(x, y, w, h, fill) {
    c.fillStyle = fill
    c.fillRect(x, y, w, h)
  }
  function patch(d, fill, seam = false) {
    const p = new Path2D(d)
    c.fillStyle = fill
    c.fill(p)
    if (!seam) return
    c.strokeStyle = channel
    c.lineWidth = 6.2
    c.stroke(p)
    c.strokeStyle = linear ? '#98c400' : '#545458'
    c.lineWidth = 3.1
    c.stroke(p)
    c.lineWidth = 1.6
    c.setLineDash([3, 2])
    c.strokeStyle = stitch
    c.stroke(p)
    c.setLineDash([])
  }
  rect(0, 0, 1024, 1024, dark)
  rect(0, 0, 1024, 152, team)
  for (const side of [-1, 1]) {
    c.save()
    if (side === -1) {
      c.translate(1024, 0)
      c.scale(-1, 1)
    }
    // The stretch panels are let into the side seams of the jacket.
    patch('M0 40 L120 55 Q180 150 300 165 L406 152 L341 362 L210 400 L0 275Z', grey, true)
    patch('M0 58 L130 66 L162 137 L32 203 L0 198Z', team, true)
    patch('M8 174 L156 121 L161 136 L8 195Z', white)
    patch('M223 51 L384 52 L407 165 L362 323 L299 382 L251 324 L275 196Z', team, true)
    patch('M269 112 L386 73 L393 96 L274 152Z', white)
    patch('M283 154 L391 106 L380 124Z', dark)
    patch('M393 127 L434 168 L414 286 L289 366 L289 346 L385 255Z', white)
    patch('M368 289 L422 264 L420 275 L326 326Z', team)
    patch('M155 337 Q287 395 414 410 L462 545 L228 549Z', grey, true)
    patch('M300 401 L398 432 L382 496 L279 440Z', team, true)
    c.restore()
  }
  // One continuous print panel across the curved spine protector.
  patch('M379 12 Q512 -6 645 12 L686 118 L658 231 L567 312 L457 312 L366 231 L338 118Z', dark, true)
  patch('M397 48 Q512 30 627 48 L674 136 L651 230 L552 263 L472 263 L373 230 L350 136Z', grey, true)
  patch('M380 86 L644 86 L667 142 L645 218 L512 235 L379 218 L357 142Z', dark, true)
  // Perforated bib with a contrast binding. The print bridges the small
  // perforations, rather than duplicating every mark into the height map.
  c.save()
  c.clip(new Path2D('M403 93 H621 L638 146 L627 212 L512 226 L397 212 L386 146Z'))
  for (let y = 94; y < 227; y += 6) {
    for (let x = 386 + (y % 4); x < 638; x += 6) rect(x, y, 2, 2, linear ? '#54b600' : '#1011159c')
  }
  c.restore()
  patch('M440 239 L584 239 L559 252 L465 252Z', team)
  // Piping welded around the number panel and reflective shoulder welts.
  for (const side of [-1, 1]) {
    c.save()
    c.translate(512, 0)
    c.scale(side, 1)
    patch('M102 82 L126 93 L149 144 L132 207 L109 217 L129 148Z', team)
    patch('M117 84 L138 105 L154 141 L149 147Z', white)
    patch('M105 221 L127 210 L102 234 L40 248Z', white)
    patch('M99 82 L112 100 L124 145 L116 156Z', armour)
    patch('M92 97 L99 100 L117 143 L112 172 L109 147Z', white)
    patch('M131 153 L127 195 L124 202 L126 160Z', white)
    patch('M151 145 L196 120 L226 177 L204 218 L195 152Z', dark, true)
    for (let i = 0; i < 3; i++) patch(`M${161 + 5 * i} ${152 + 12 * i} l18 -11 3 5 -18 10Z`, grey)
    c.restore()
  }
  rect(0, 0, 1024, 20, channel)
  rect(0, 19, 1024, 6, white)
  rect(0, 25, 1024, 5, team)
  for (let i = 0; i < 8; i++) {
    const y = 294 + i * 10
    patch(`M391 ${y} Q512 ${y + 34} 633 ${y} L637 ${y + 5} Q512 ${y + 43} 387 ${y + 5}Z`, armour)
  }
  // Edge binding and the two expansion panels either side of the back plate.
  for (const d of [-1, 1]) {
    c.save()
    c.translate(512, 0)
    c.scale(d, 1)
    patch('M75 274 L120 256 L173 362 L137 392 L94 370Z', grey, true)
    for (let k = 0; k < 6; k++) {
      const x = 90 + 4 * k,
        y = 283 + 14 * k
      patch(`M${x} ${y} l33 -14 3 5 -33 15Z`, dark)
    }
    patch('M117 394 L172 387 L219 461 L244 549 L64 548 L47 493Z', dark, true)
    patch('M133 407 L163 402 L190 440 L154 424Z', team)
    patch('M193 327 L247 209 L252 216 L211 336Z', team)
    c.restore()
  }
  rect(0, 395, 1024, 26, channel)
  rect(0, 399, 1024, 12, dark)
  rect(0, 398, 1024, 1.5, stitch)
  rect(0, 416, 1024, 1.5, stitch)
  rect(303, 403, 418, 4, team)
  for (const x of [337, 646]) {
    rect(x, 392, 41, 31, channel)
    rect(x + 2, 394, 37, 27, dark)
    rect(x + 6, 397, 29, 2, stitch)
    rect(x + 6, 415, 29, 2, stitch)
  }
  patch('M280 472 Q320 452 364 494 L414 544 L313 541Z', team, true)
  patch('M744 472 Q704 452 660 494 L610 544 L711 541Z', team, true)
  patch('M394 405 L630 405 L592 462 L432 462Z', dark, true)
  for (const x of [0, 1024]) {
    rect(x - 10, 26, 20, 347, channel)
    rect(x - 5, 27, 10, 337, armour)
    for (let y = 34; y < 364; y += 6) rect(x - 5, y, 10, 2, stitch)
    rect(x - 8, 56, 16, 32, white)
  }
  patch('M38 63 L126 77 L141 103 L43 100Z', dark, true)
  patch('M985 63 L898 77 L883 103 L980 100Z', dark, true)
  // Shoulder, glove cuff, thigh slider and high boot.
  for (let i = 0; i < 4; i++) {
    c.save()
    c.translate(i * 256, 570)
    rect(0, 0, 256, 454, grey)
    patch('M30 0 H226 L208 241 L244 385 L220 454 H36 L12 385 L48 241Z', dark, true)
    if (i === 0) {
      patch('M0 0 H256 V204 L193 275 L54 310 L0 218Z', team, true)
      rect(0, 0, 256, 10, team)
      patch('M48 46 Q130 9 207 52 L190 166 Q137 215 65 169Z', dark, true)
      patch('M66 64 Q127 32 190 68 L176 151 Q133 181 80 155Z', armour, true)
      // Compound moulding over the shoulder, with a brushed skid plate,
      // a black rubber gasket and recessed, countersunk vents.
      patch('M67 59 Q108 38 187 50 L183 109 Q165 139 84 144Z', channel)
      patch('M71 63 Q110 42 184 54 L178 103 Q166 132 87 139Z', slider)
      patch('M73 65 Q112 47 183 56 L177 63 Q122 53 78 79Z', white)
      patch('M82 87 Q108 66 173 68 L167 96 Q144 118 91 119Z', armour)
      patch('M110 126 L172 105 L164 115 L129 125Z', grey)
      for (const [x, y] of [
        [84, 80],
        [173, 65],
        [94, 129],
        [164, 104],
      ]) {
        rect(x - 3, y - 3, 6, 6, channel)
        rect(x - 2, y - 2, 4, 4, slider)
        rect(x - 1, y - 1, 2, 2, channel)
      }
      patch('M56 62 L12 114 L19 128 L55 92Z', white)
      patch('M192 61 L227 76 L237 97 L197 88Z', white)
      patch('M88 143 L169 121 L157 140 L101 154Z', team)
      for (let k = 0; k < 5; k++) {
        const x = 92 + k * 15,
          y = 94 - k * 4
        patch(`M${x} ${y} l11 -4 -4 17 -7 2Z`, channel)
        rect(x + 1, y + 13, 6, 2, grey)
      }
      patch('M6 221 L250 168 L226 209 L24 259Z', white)
      patch('M7 258 L247 208 L207 229 L39 266Z', dark)
      patch('M76 339 L180 312 L193 454 L66 454Z', armour, true)
      patch('M88 345 L164 333 L186 425 L102 442 L72 393Z', dark, true)
      for (let y = 351; y < 398; y += 13) rect(102, y, 55, 5, armour)
    } else if (i === 1) {
      patch('M60 0 H195 L169 163 L86 169Z', armour, true)
      patch('M42 140 L222 70 L197 275 L58 302Z', team, true)
      rect(0, 259, 256, 22, white)
      rect(0, 295, 256, 57, dark)
      rect(0, 308, 256, 8, team)
      patch('M38 372 Q128 310 222 372 V424 H38Z', armour, true)
    } else if (i === 2) {
      patch('M36 18 L163 90 L207 156 L154 331 L125 276 L126 159 L62 102Z', team, true)
      patch('M52 84 L129 128 L118 206 L96 148Z', white)
      patch('M155 79 L234 109 L200 140 L216 243 L184 214Z', grey, true)
      patch('M33 86 L96 176 L106 203 L30 118Z', white)
      patch('M43 122 L89 164 L110 276 L56 218Z', armour, true)
      patch('M81 364 L155 291 L214 332 L209 454 L59 454Z', team, true)
      patch('M100 372 L163 320 L197 339 L191 450 L86 450Z', armour, true)
    } else {
      rect(0, 109, 256, 25, white)
      rect(0, 134, 256, 9, team)
      patch('M50 156 L196 167 L226 356 L129 414 L53 350Z', armour, true)
      patch('M54 154 L118 172 L96 304 L64 253Z', team)
      rect(0, 413, 256, 14, channel)
    }
    c.restore()
  }
  const rng = seeded(378)
  // Compression creases gather at the waist and the insides of bent
  // elbows and knees. Pair a dark trough with a raised, glossier lip.
  for (const [x, y, w, h] of [
    [176, 165, 110, 123],
    [721, 165, 110, 123],
    [130, 302, 267, 94],
    [654, 303, 224, 86],
    [323, 430, 136, 77],
    [564, 435, 129, 71],
    [11, 760, 220, 85],
    [264, 624, 199, 68],
    [537, 873, 195, 105],
    [770, 787, 238, 94],
  ]) {
    for (let j = 0; j < 13; j++) {
      const a = x + rng() * w * 0.56,
        b = y + rng() * h
      const span = (0.18 + rng() * 0.27) * w,
        slope = (rng() - 0.5) * 0.58
      c.save()
      c.translate(a, b)
      c.rotate(slope)
      c.scale(span, 3 + rng() * 6)
      const edge = c.createLinearGradient(0, -1, 0, 1)
      edge.addColorStop(0, '#00000000')
      edge.addColorStop(0.38, linear ? '#37ad00ca' : '#05070b96')
      edge.addColorStop(0.65, linear ? '#bfa500b0' : '#baa7912b')
      edge.addColorStop(1, '#00000000')
      c.beginPath()
      c.ellipse(0.5, 0, 0.5, 1, 0, 0, Math.PI * 2)
      c.fillStyle = edge
      c.fill()
      c.restore()
    }
  }
  // Vented leather is recessed and dyed inside each perforation.
  c.fillStyle = linear ? '#27bd00' : '#060606a6'
  for (const [x, y, w, h] of [
    [240, 140, 55, 105],
    [728, 140, 55, 105],
    [449, 258, 125, 29],
    [18, 601, 207, 25],
    [380, 730, 64, 62],
    [586, 771, 40, 53],
    [351, 472, 120, 47],
    [556, 472, 120, 47],
  ]) {
    for (let j = 0; j < h; j += 7)
      for (let k = 0; k < w; k += 7) c.fillRect(x + k + (j % 2) * 3, y + j, 3.3, 2.9)
  }
  if (!linear) {
    // Reserve the top half of the colour atlas alpha range for transfer
    // ink. This also covers arbitrary SVG marks and their antialiased edges.
    c.save()
    c.globalCompositeOperation = 'destination-out'
    rect(0, 0, 1024, 1024, '#00000080')
    c.restore()
    c.textAlign = 'center'
    c.fillStyle = trim
    c.font = 'italic 1000 133px "Arial Black", sans-serif'
    c.strokeStyle = '#111218'
    c.lineWidth = 5
    c.lineJoin = 'round'
    if (logo) {
      // Cut the two halves on a bias to compensate for the raised spine.
      c.save()
      c.translate(443, 165)
      c.transform(1, 0.23, 0, 1, 0, 0)
      c.drawImage(logo, -62, -56, 124, 112)
      c.restore()
      c.save()
      c.translate(577, 218)
      c.transform(1, -0.23, 0, 1, 0, 0)
      c.strokeText(number, 0, 0, 128)
      c.fillText(number, 0, 0, 128)
      c.restore()
    } else {
      c.strokeText(number, 508, 214, 181)
      c.fillText(number, 508, 214, 181)
    }
    c.font = 'italic 900 29px Arial, sans-serif'
    c.fillText('SR  /  RACING', 512, 441, 144)
    c.font = 'italic 900 21px Arial, sans-serif'
    c.fillText('SIERRA', 88, 95, 78)
    c.fillText(number, 939, 96, 67)
  }
  const pixels = c.getImageData(0, 0, 1024, 1024)
  const a = pixels.data
  // Keep the grain in tangent space. Mips average the *slopes* of seams,
  // instead of differencing two blurred heights at chase-camera distances.
  const height = linear ? new Float32Array(1024 * 1024) : null
  for (let i = 0; i < 1024 * 1024; i++) {
    const x = i % 1024,
      y = i >> 10,
      j = i * 4
    const grain = rng() - 0.5
    if (linear) {
      const rough = a[j + 1]
      const textile = rough > 216,
        hard = rough < 150
      const hole =
        !textile &&
        !hard &&
        y > 65 &&
        ((y < 395 && Math.abs(x - 512) > 142) || (y > 650 && y < 904)) &&
        (x + ((y >> 3) & 1) * 4) % 8 < 2 &&
        y % 8 < 2
      const rib = textile ? ((x + y) % 5 < 2 ? 11 : -8) : hard ? ((x - y) & 4 ? 4 : -3) : 0
      height[i] = (a[j] + rib + grain * 8 - (hole ? 52 : 0)) / 255
      a[j + 2] = rough + grain * 15
    } else {
      const value = 1 + grain * 0.13
      for (let k = 0; k < 3; k++) a[j + k] *= value
    }
  }
  if (linear) {
    for (let i = 0; i < height.length; i++) {
      const dx = height[(i - 1) & 1048575] - height[(i + 1) & 1048575],
        dy = height[(i + 1024) & 1048575] - height[(i - 1024) & 1048575]
      const j = 4 * i
      a[j] = 128 + dx * 155
      a[j + 1] = 128 + dy * 155
      a[j + 3] = 255
    }
  }
  c.putImageData(pixels, 0, 0)
}

export function leathers(color, number, hideNormal) {
  if (!surface) {
    surface = paint(1024, 1024, (c) => pattern(c, null, null, true))
    surface.colorSpace = T.NoColorSpace
  }
  const water = { value: 0 }
  const abrasion = new T.Vector2()
  const material = new T.MeshPhysicalMaterial({
    name: 'racing-suit',
    vertexColors: true,
    roughnessMap: surface,
    normalMap: hideNormal,
    roughness: 1,
    metalness: 0,
    sheen: 0.51,
    sheenColor: 0xd9d1c0,
    sheenRoughness: 0.83,
    specularIntensity: 0.62,
  })
  material.defines.RACING_SUIT = ''
  material.onBeforeCompile = (shader) => {
    shader.uniforms.dampness = water
    shader.uniforms.slide = { value: abrasion }
    shader.fragmentShader =
      'uniform float dampness; uniform vec2 slide;\n' +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `
          diffuseColor.rgb*=vColor.r;
          float wear=dot(slide,vColor.gb);
          float printMask=clamp(2.*sampledDiffuseColor.a-1.,0.,1.);
        `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `
        vec3 panel=texture2D(roughnessMap,vRoughnessMapUv).rgb;
        vec2 stitches=panel.rg*2.-1.;
        float cloth=smoothstep(.79,.88,panel.b);
        float cap=1.-smoothstep(.54,.65,panel.b);
        float hide=1.-cloth-cap;
        float plate=1.-smoothstep(.4,.474,panel.b);
        vec2 cut=vMapUv*vec2(2.3,1.72);
        vec2 pores=texture2D(normalMap,cut).xy*2.-1.;
        vec2 folds=texture2D(normalMap,cut*.19).xy*2.-1.;
        float loft=clamp(.5+dot(folds,vec2(.79,1.2)),0.,1.);
        // Waxed leather beads up. Stretch fabric absorbs water and
        // darkens, retaining a broad lobe. Printed ink seals the grain.
        float exposed=clamp(dampness*(.36+.92*loft+.26*folds.y),0.,1.);
        float film=exposed*(1.-.78*cloth);
        float roughnessFactor=clamp(panel.b+.15*(loft-.5)-film*(.31+.045*cap)-printMask*.105,.246,.97);
        diffuseColor.rgb*=mix(1.,.70,exposed)*(1.-.46*length(stitches))*(.87+.24*loft);
        // Slight directional variation in the dye, most visible on team colours.
        diffuseColor.rgb*=1.+clamp(pores.y*.47+folds.x*.42,-.25,.25)*hide;
        // A slide breaks the dye along fine directional scratches. Sample
        // the same mip-filtered scan so the streaks cannot crawl on replay.
        vec2 skid=texture2D(normalMap,mat2(1.4,.26,1.2,-.22)*cut).xy-.5;
        float rubbed=smoothstep(.19,.91,wear*(1.+.42*folds.y+.53*pores.x));
        float fray=wear*smoothstep(-.015,.11,skid.r+.33*skid.g)*rubbed;
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.18,.135,.092),.32*rubbed);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.43,.39,.32),.72*fray);
        roughnessFactor=mix(roughnessFactor,.86,rubbed*.64);
        diffuseColor.rgb*=1.+plate*clamp(skid.r*1.9,-.32,.34);
      `,
        )
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor=.72*plate*(1.-rubbed);')
        .replace(
          '#include <normal_fragment_maps>',
          `
        vec2 slopes=stitches*(.91-.22*cap)+(pores*.91+folds*.68)*(.31+.63*hide);
        slopes*=1.-.23*film-.39*printMask;
        // Lift the cut edge of the transfer in screen space, without a
        // fixed painted shadow. Diffuse wrap remains locked to the UVs.
        vec3 inkEdge=dFdx(printMask)*vec3(1.,0.,0.)+dFdy(printMask)*vec3(0.,1.,0.);
        normal=normalize(tbn*vec3(slopes,1.)-.22*inkEdge);
      `,
        )
        .replace(
          '#include <lights_physical_fragment>',
          `
        #include <lights_physical_fragment>
        material.specularColor*=mix(.83+.37*cap+.77*film-.28*printMask,1.,plate);
        material.sheenColor*=mix(.093,.58,cloth)*(1.-.68*exposed)*(1.-.86*printMask);
      `,
        )
        .replace(
          '#include <lights_fragment_end>',
          `
        iblIrradiance*=1.19;
        // Fuzzy textile edges catch broad sky light, while worn leather
        // rolls into a sharper highlight and the metal sliders stay clear.
        float grazing=pow(1.-clamp(dot(geometryViewDir,nonPerturbedNormal),0.,1.),3.);
        float nap=(.017+.047*cloth)*(1.-cap)*(1.-.69*film)*(1.-printMask);
        reflectedLight.indirectSpecular+=(iblIrradiance+irradiance)*nap*grazing;
        #include <lights_fragment_end>
      `,
        )
  }
  // The garage reuses the same bike across stages and even different races.
  let printed
  function setLogo(logo) {
    if (material.map && logo === printed) return
    material.map?.dispose()
    material.map = paint(1024, 1024, (c) => pattern(c, color, number, false, logo))
    printed = logo
  }
  return {
    material,
    setLogo,
    dampen(level, scuffs) {
      water.value = level
      abrasion.fromArray(scuffs)
    },
  }
}
