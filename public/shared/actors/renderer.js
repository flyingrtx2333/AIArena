import { loadParts } from './portrait-parts.js'
import { speechArt } from './speech-art.js'
import { createMotion } from './dynamics.js'
import { perform } from './performance.js'
import { hasRig, publicRig } from './public-rigs.js'

const assets = name => new URL(name, import.meta.url).href

async function read(name) {
  const res = await fetch(assets(name))
  if (!res.ok) throw new Error(name + ' HTTP ' + res.status)
  return res.text()
}

function program(gl, vertex, fragment, variant) {
  const p = gl.createProgram()
  for (const [type, code] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ]) {
    const shader = gl.createShader(type)
    gl.shaderSource(shader, variant ? code.replace('300 es', '300 es\n#define ' + variant) : code)
    gl.compileShader(shader)
    gl.attachShader(p, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    const errors = gl
      .getAttachedShaders(p)
      .map(s => gl.getShaderInfoLog(s))
      .join(' ')
    throw new Error(errors || gl.getProgramInfoLog(p))
  }
  const sheet = gl.getUniformLocation(p, 'sheet')
  if (sheet) {
    gl.useProgram(p)
    gl.uniform1i(sheet, 1)
    const mouths = gl.getUniformLocation(p, 'mouths')
    if (mouths) gl.uniform1i(mouths, 2)
  }
  const uniforms = []
  for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
    const { name, type } = gl.getActiveUniform(p, i)
    if (name === 'base' || name === 'sheet' || name === 'mouths' || name === 'part') continue
    uniforms.push([name, type, gl.getUniformLocation(p, name)])
  }
  const part = gl.getUniformLocation(p, 'part')
  return (values, noBack, mesh) => {
    gl.useProgram(p)
    for (const [name, type, loc] of uniforms) {
      if (type === gl.FLOAT_MAT3) gl.uniformMatrix3fv(loc, false, values[name])
      else if (type === gl.FLOAT_VEC3) gl.uniform3fv(loc, values[name])
      else gl.uniform4fv(loc, values[name])
    }
    if (mesh) {
      gl.bindVertexArray(mesh.vao)
      gl.drawArrays(gl.TRIANGLE_STRIP, mesh.start, mesh.rear * mesh.length)
      gl.drawElements(gl.TRIANGLES, subdivisions ** 2 * 6, gl.UNSIGNED_SHORT, 0)
      gl.drawArrays(gl.TRIANGLE_STRIP, mesh.start + mesh.rear * mesh.length, (mesh.count - mesh.rear) * mesh.length)
      if (mesh.parts) {
        const {vao,texture,count,behind} = mesh.parts
        gl.bindVertexArray(vao)
        gl.bindTexture(gl.TEXTURE_2D,texture)
        if (behind) {
          // Long streamers disappear behind the shoulder and bodice.
          gl.uniform1i(part,1)
          gl.blendFunc(gl.ONE_MINUS_DST_ALPHA,gl.ONE)
          gl.drawElements(gl.TRIANGLES,behind,gl.UNSIGNED_SHORT,0)
        }
        // The soft shadow can only darken existing cloth, never blank space.
        gl.uniform1i(part,2)
        gl.blendFuncSeparate(gl.DST_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ZERO,gl.ONE)
        gl.drawElements(gl.TRIANGLES,count-behind,gl.UNSIGNED_SHORT,behind*2)
        gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA)
        gl.uniform1i(part,1)
        gl.drawElements(gl.TRIANGLES,count-behind,gl.UNSIGNED_SHORT,behind*2)
        gl.uniform1i(part,0)
      }
      gl.bindVertexArray(null)
      return
    }
    for (let i = noBack ? 1 : 0; i < 3; i++) {
      gl.uniform1i(part, i)
      gl.drawElements(gl.TRIANGLES, subdivisions ** 2 * 6, gl.UNSIGNED_SHORT, 0)
    }
  }
}

// Facial detail is sampled per fragment. A grid just needs to resolve the neck,
// sleeve and free hair weights at the size of an in-game portrait.
const subdivisions = 72
function init(surface) {
  const gl = surface.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    preserveDrawingBuffer: true,
  })
  if (!gl) return null
  const coords = [],
    indices = [],
    n = subdivisions
  for (let y = 0; y <= n; y++) {
    for (let x = 0; x <= n; x++) {
      coords.push(x / n, y / n)
      const k = y * (n + 1) + x
      if (y < n && x < n) indices.push(k, k + 1, k + n + 1, k + n + 1, k + 1, k + n + 2)
    }
  }
  for (const [target, data] of [
    [gl.ARRAY_BUFFER, new Float32Array(coords)],
    [gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices)],
  ]) {
    gl.bindBuffer(target, gl.createBuffer())
    gl.bufferData(target, data, gl.STATIC_DRAW)
  }
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  return { gl, programs: new Map() }
}

function bindMesh(gl, rig, texture) {
  const indices = rig.indices ? gl.createBuffer() : gl.getParameter(gl.ELEMENT_ARRAY_BUFFER_BINDING)
  const vao = gl.createVertexArray(), buffer = gl.createBuffer()
  gl.bindVertexArray(vao)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices)
  if (rig.indices) gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,rig.indices,gl.STATIC_DRAW)
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, rig.vertices, gl.STATIC_DRAW)
  for (const [attribute, size, offset] of [[0,2,0],[1,4,8],[2,4,24]]) {
    gl.enableVertexAttribArray(attribute)
    gl.vertexAttribPointer(attribute, size, gl.FLOAT, false, 40, offset)
  }
  gl.bindVertexArray(null)
  if (rig.indices) return {vao,buffer,indices,texture,count:rig.indices.length,behind:rig.behind}
  const parts = rig.pieces && bindMesh(gl,rig.pieces,texture)
  return { vao, buffer, parts, start:rig.start, rear:rig.rear, count:rig.count, length:rig.length }
}

// Per-atlas anchors are in source pixels. Each eye has separate corners,
// eyelid extrema, iris center and radii, and a brow baseline.
function binding(meta, index) {
  const { bind, prop, tint = [1, 0.867, 0.817], brow = 0.77 } = meta
  if (!bind) return {}
  const [headFit, [mid, edge, limit, bottom, scale, dy = 0], [hx, hy, sx, sy, dx, top = -151], near, far, lips] = bind
  const unpack = ([l, r, a, b, h, d, x, y, w, v, br]) => [
    [l, r, a, b],
    [h, d, br, brow],
    [x, y, w, v],
  ]
  const [nearEdge, nearCurve, nearIris] = unpack(near)
  const [farEdge, farCurve, farIris] = unpack(far)
  return {
    accessory: [+!!meta.glasses, index, 0, meta.headBottom ?? 1024],
    headFit,
    bodyFit: [mid, limit, scale, bottom],
    backFit: [hx, hy, sx, sy],
    neckFit: [dy, dx, top, edge],
    nearEdge,
    nearCurve,
    nearIris,
    farEdge,
    farCurve,
    farIris,
    lips,
    tint,
    prop,
  }
}

const compact = matchMedia('(width < 1800px)')
export function actorURL(name) {
  if (hasRig(name)) return assets('faces/' + name + '.webp')
  return assets((compact.matches ? 'compact/' : '') + name + '.webp')
}

async function expressionSheet(name) {
  if (!hasRig(name)) return null
  const image = new Image()
  image.src = assets('faces/' + name + '-poses.webp')
  try {
    await image.decode()
    if (image.naturalWidth === image.naturalHeight && image.naturalWidth >= 1000) return image
  } catch {}
  console.warn('表情图集不可用，保留原有动画', name)
  return null
}

async function actorTexture(name) {
  if (hasRig(name)) {
    const image = new Image()
    image.src = actorURL(name)
    await image.decode()
    return image
  }
  // Shader UVs are normalized against the original atlas. Keep full-size
  // sheets for big stages and video capture, and recover on a missing variant.
  if (compact.matches) {
    const image = new Image()
    image.src = actorURL(name)
    try {
      await image.decode()
      if (image.naturalWidth === 960 && image.naturalHeight === 640) return image
    } catch {}
  }
  return fullTexture(name)
}

async function fullTexture(name) {
  const image = new Image()
  image.src = assets(name + '.webp')
  await image.decode()
  if (image.naturalWidth !== 1536 || image.naturalHeight !== 1024) throw new Error('Invalid atlas ' + name)
  return image
}

// A preview opened over a running match must not replace its textures or motion clocks.
export function createActorRenderer() {
  // One offscreen context, one mesh and one viewport per seat. Seats using the
  // same model share a texture, but have independent timing and expressions.
  const surface = document.createElement('canvas')
  const textures = new Map()
  const motions = []
  let pipeline,
    manifest,
    unavailable = false,
    lost = false
  let revision = 0,
    active = '',
    last = -Infinity,
    refresh

  async function loadActor(name, version) {
    const portrait = actorTexture(name)
    const [[entries, vertex, fragment], image, art, extra, speech] = await Promise.all([
      manifest, portrait, expressionSheet(name), loadParts(name, assets, portrait), speechArt(name, assets),
    ])
    if (version !== revision || lost) return
    const rig = hasRig(name) && publicRig(name, image.naturalWidth, image.naturalHeight, subdivisions, !!extra)
    const index = rig ? entries.length + rig.index : entries.findIndex(a => a.key === name)
    const meta = rig ? {energy:rig.energy, lift:93} : entries[index]
    if (!meta) throw new Error('Invalid atlas ' + name)
    const { gl, programs } = pipeline
    const variant = rig ? 'CAST\n#define PORTRAIT' + (art ? '\n#define PAINTED' : '') +
        (art && speech ? '\n#define SPEECH' : '')
      : name === 'openai' ? 'GPT' : name === 'hunyuan' ? '' : 'CAST'
    if (!programs.has(variant)) programs.set(variant, program(gl, vertex, fragment, variant))
    function upload(image, premultiply = false) {
      const texture = gl.createTexture()
      const target = gl.TEXTURE_2D
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(target, texture)
      while (gl.getError() !== gl.NO_ERROR) {}
      if (premultiply) gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
      try {
        gl.texImage2D(target, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
      } finally {
        if (premultiply) gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
      }
      if (rig) gl.generateMipmap(target)
      const err = gl.getError()
      if (err !== gl.NO_ERROR) {
        gl.deleteTexture(texture)
        throw new Error('WebGL texture upload failed: ' + err)
      }
      gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, rig ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
      gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      return texture
    }
    const texture = upload(extra ? extra.body : image)
    const parts = extra && upload(extra.locks)
    const sheet = art ? upload(art) : null
    const mouths = art && speech ? upload(speech, true) : null
    textures.set(name, { meta, index, texture, sheet, mouths, uniforms: rig ? rig.uniforms : binding(meta, index), draw: programs.get(variant),
      mesh: rig ? bindMesh(gl,rig,parts) : null, canPromote: !rig && image.naturalWidth === 960 })
  }

  // Warm small portraits first. Promote just the actors used at large pixel sizes,
  // retaining a working compact texture if the optional full-size request fails.
  async function promote(name, entry) {
    entry.canPromote = false
    try {
      const image = await fullTexture(name)
      if (lost || textures.get(name) !== entry) return
      const { gl } = pipeline
      gl.bindTexture(gl.TEXTURE_2D, entry.texture)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
      last = -Infinity
      refresh?.(name)
    } catch (error) {
      console.warn('高清立绘加载失败，保留当前立绘', name, error)
    }
  }

  function prepareActors(names, invalidate) {
    refresh = invalidate
    const key = names.join('/')
    if (key === active || lost || unavailable) return
    active = key
    motions.length = 0
    const version = ++revision
    last = -Infinity
    if (!pipeline && names.some(Boolean)) {
      pipeline = init(surface)
      if (!pipeline) {
        unavailable = true
        return
      }
      manifest = Promise.all([read('cast.json').then(JSON.parse), read('actor.vert'), read('actor.frag')])
    }
    for (const [name, entry] of textures) {
      if (!names.includes(name)) {
        if (entry.texture) pipeline.gl.deleteTexture(entry.texture)
        if (entry.sheet) pipeline.gl.deleteTexture(entry.sheet)
        if (entry.mouths) pipeline.gl.deleteTexture(entry.mouths)
        if (entry.mesh) {
          pipeline.gl.deleteVertexArray(entry.mesh.vao)
          pipeline.gl.deleteBuffer(entry.mesh.buffer)
          const parts = entry.mesh.parts
          if (parts) {
            pipeline.gl.deleteTexture(parts.texture)
            pipeline.gl.deleteVertexArray(parts.vao)
            pipeline.gl.deleteBuffer(parts.buffer)
            pipeline.gl.deleteBuffer(parts.indices)
          }
        }
        textures.delete(name)
      }
    }
    for (const name of new Set(names.filter(Boolean))) {
      if (textures.has(name)) continue
      loadActor(name, version)
        .catch(err => {
          if (version !== revision || lost) return
          console.warn('角色加载失败，使用备用立绘', name, err)
          textures.set(name, { failed: true })
        })
        .finally(() => {
          if (version !== revision) return
          last = -Infinity
          refresh?.()
        })
    }
  }

  surface.addEventListener('webglcontextlost', event => {
    event.preventDefault()
    lost = true
    revision++
    textures.clear()
    refresh?.()
  })
  surface.addEventListener('webglcontextrestored', () => {
    lost = false
    active = ''
    pipeline = null
    refresh?.()
  })

  function needsFallback(name) {
    return unavailable || lost || textures.get(name)?.failed
  }

  function actorReady(name) {
    return !unavailable && !lost && !!textures.get(name)?.texture
  }

  // Give close-ups their own viewport without making every other seat render
  // at broadcast resolution. Pack by size but keep the original motion slots.
  function layout(cast, width) {
    const standard = Math.min(1024, Math.ceil(width / 16) * 16)
    const tiles = cast.map((a, i) => ({ i, w: a?.renderWidth || standard })).sort((a, b) => b.w - a.w)
    const area = tiles.reduce((sum, t) => sum + t.w * t.w, 0)
    const row = Math.max(Math.ceil(Math.sqrt(area)), tiles[0].w + (tiles[1]?.w || 0))
    const rects = []
    let x = 0, y = 0, right = 0, bottom = 0
    for (const { i, w } of tiles) {
      const h = Math.round(w * 732 / 540)
      if (x + w > row) {
        x = 0
        y = bottom
      }
      rects[i] = [x, y, w, h]
      x += w
      right = Math.max(right, x)
      bottom = Math.max(bottom, y + h)
    }
    return { rects, right, bottom }
  }

  function renderActors(cast, now, width) {
    if (!pipeline || lost || unavailable || !cast.length) return
    const { gl } = pipeline
    const { rects, right, bottom } = layout(cast, width)
    if (surface.width !== right || surface.height !== bottom) {
      surface.width = right
      surface.height = bottom
      last = -Infinity
    }
    if (
      now >= last &&
      now - last < 1000 / 30 - 1 &&
      cast.every((a, i) => !a || a.viewport?.[2] === rects[i][2] || !textures.get(a.name)?.texture)
    )
      return
    last = now
    gl.clear(gl.COLOR_BUFFER_BIT)
    cast.forEach((actor, i) => {
      if (!actor) return
      const entry = textures.get(actor.name)
      if (!entry?.texture) return
      const { meta, index, uniforms, texture, draw } = entry
      // Keep inertia across turns, including when two seats share a texture.
      // Scrubbing, tab suspension and switching matches start from rest.
      const { turn, start } = actor.current
      const previous = motions[i]
      const elapsed = now - previous?.at
      if (
        !previous ||
        elapsed < 0 ||
        elapsed > 240 ||
        previous.match !== actor.id ||
        previous.seat !== actor.seat ||
        previous.motion.name !== actor.name ||
        turn < previous.turn ||
        turn > previous.turn + 1 ||
        (start == null && !actor.current.preview && (turn !== previous.turn || previous.start != null))
      ) {
        motions[i] = { motion: createMotion(actor.name), match: actor.id, seat: actor.seat }
      }
      const slot = motions[i]
      slot.motion.advance((now - (slot.at ?? now)) / 1000)
      slot.at = now
      slot.turn = turn
      slot.start = start
      const pose = perform(actor.current, now, actor.attention, index, i, meta.energy, slot.motion)
      if (uniforms.accessory) {
        uniforms.accessory[2] =
          0.116 * pose.eye[3] - 0.084 * pose.mood[1] + 0.076 * pose.nuance[0] - 0.07 * pose.mood[2]
      }
      const [x, y, w, h] = rects[i]
      if (entry.canPromote && (w > 448 || !compact.matches)) promote(actor.name, entry)
      actor.viewport = rects[i]
      gl.viewport(x, surface.height - y - h, w, h)
      if (entry.sheet) {
        // The drawing already supplies the iris highlights and lashes.
        // Don't flash a second set of symbols as the eyelids open.
        // This also applies to the easing tail after returning to neutral.
        pose.irisFx.fill(0)
        pose.lidFx[0] = 0
        gl.activeTexture(gl.TEXTURE1)
        gl.bindTexture(gl.TEXTURE_2D, entry.sheet)
        if (entry.mouths) {
          gl.activeTexture(gl.TEXTURE2)
          gl.bindTexture(gl.TEXTURE_2D, entry.mouths)
        }
        gl.activeTexture(gl.TEXTURE0)
      }
      gl.bindTexture(gl.TEXTURE_2D, texture)
      draw(
        { ...uniforms, ...pose, camera: [270, 318 + (meta.lift || 0), meta.zoom || 1, actor.side ? -1 : 1] },
        meta.noBack, entry.mesh,
      )
    })
  }

  function drawActor(ctx, actor, x, y, width, height) {
    if (!actor.viewport || !textures.get(actor.name)?.texture || lost) return false
    // Canvas interpolation may otherwise sample a neighbouring seat at the seam.
    const [sx, sy, w, h] = actor.viewport
    if (width === w && height === h) ctx.drawImage(surface, sx, sy, w, h, x, y, width, height)
    else ctx.drawImage(surface, sx + 1, sy + 1, w - 2, h - 2, x, y, width, height)
    return true
  }

  return { prepareActors, renderActors, needsFallback, actorReady, drawActor }
}

export const { prepareActors, renderActors, needsFallback, actorReady, drawActor } = createActorRenderer()
