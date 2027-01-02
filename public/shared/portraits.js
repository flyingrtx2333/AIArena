import { character, characters, localCast, publicCast } from './model-names.js'
import { actorURL, prepareActors, renderActors, drawActor, needsFallback, actorReady } from '/shared/actors/renderer.js'

// Portrait sheets in reading order: idle, thinking, cheering, attacking, hit, defeated.
// Boundaries between columns on the 1254px sheets vary with hair and gestures.
function sheet(color, a = 418, b = 836, c = 418, d = 836) {
  return {
    color,
    cuts: [
      [0, a, b, 1254],
      [0, c, d, 1254],
    ],
  }
}

const portraits = {
  unassigned: { color:'#85acde', still:'/mark.svg' },
  ...Object.fromEntries(publicCast.map(key => [key, {
    color:characters[key].color, still:'/shared/actors/faces/' + key + '.webp',
  }])),
  deepseek: sheet('#70baff', 419, 831, 442, 834),
  claude: sheet('#ffa965', 432, 831, 432, 840),
  inkling: sheet('#5be1d4'),
  solar: sheet('#d09dfa'),
  mimo: sheet('#ff873e'),
  doubao: sheet('#ff6759', 418, 836, 445),
  qwen: sheet('#a783ff'),
  gemini: sheet('#ac9dff', 418, 832, 445, 837),
  openai: sheet('#e5dcff'),
  minimax: sheet('#ff719f'),
  grok: sheet('#ffb064', 418, 836, 428),
  hunyuan: sheet('#54e9bb'),
  nvidia: sheet('#a5e348', 418, 836, 430),
  meta: sheet('#629eff', 418, 836, 440),
  mistral: sheet('#ff9035', 418, 836, 448),
  kimi: sheet('#7697ff', 418, 836, 430),
  baichuan: sheet('#46cfcc'),
  yi: sheet('#ef9b73', 418, 836, 461, 851),
  stepfun: sheet('#9790ff', 418, 836, 460),
  zhipu: sheet('#62c2ff', 418, 836, 418, 840),
  // The raised elbow and the next portrait's curls overlap horizontally.
  cohere: { ...sheet('#65e3c7', 418, 836, 418), elbow: true },
}

export function portraitFor(key, label, index) {
  if (!key || key === 'local') return localCast[index]
  const name = character(key) || character(label)
  return Object.hasOwn(portraits, name) ? name : ''
}

export const reduced = matchMedia('(prefers-reduced-motion: reduce)')

// Opt in per page. Keep the normal renderer and reduced-motion sheets intact.
const useStage = new URLSearchParams(globalThis.location?.search).get('portraits') === '3d'

// Start only the selected cast while the first frame is in flight. Image
// requests share the renderer's same-origin URL and the browser's cache.
export function warmPortraits(match, labels) {
  if (!match || match.roomSeats || useStage || reduced.matches || navigator.connection?.saveData) return
  const names = Object.values(match.config.cast_models || match.config.models).map((key, i) => portraitFor(key, labels?.[key], i))
  for (const name of new Set(names)) {
    if (!name || needsFallback(name)) continue
    const image = new Image()
    image.src = portraits[name].still || actorURL(name)
  }
}

let stage, surface, requested = false, wake
function stopStage(error) {
  console.warn('三维角色不可用，恢复原版立绘', error)
  stage?.dispose()
  stage = surface = null
  wake?.()
}

export function preparePortraits(cast, now, width, invalidate) {
  const reducedMotion = reduced.matches
  const useStudio = useStage && !cast.some(a => a && portraits[a.name]?.still)
  if (useStudio) {
    wake = invalidate
    if (!requested && !reducedMotion && cast.some(Boolean)) {
      requested = true
      import('./actors/studio/stage.js').then(({ createStage }) => {
        surface = document.createElement('canvas')
        stage = createStage(surface)
        surface.addEventListener('webglcontextlost', stopStage, { once: true })
        wake?.()
      }).catch(stopStage)
    }
  }
  for (const actor of cast) {
    if (!actor) continue
    const dt = Math.max(0, now - (actor.lastSample ?? now))
    actor.lastSample = now
    actor.attention += (Number(actor.thinking) - actor.attention) * (1 - Math.exp(-dt / 100))
  }
  if (stage && useStudio) {
    try {
      const w = Math.max(16, Math.min(640, Math.ceil(width / 16) * 16))
      stage.render(reducedMotion ? [] : cast, now, w, Math.round(w * 732 / 540))
      if (!reducedMotion) {
        prepareActors([], invalidate)
        for (const actor of cast) if (actor) actor.fallback = false
        return
      }
    } catch (error) {
      stopStage(error)
    }
  }
  prepareActors(reducedMotion ? [] : cast.map(a => a && a.name !== 'unassigned' ? a.name : null), invalidate)
  for (const actor of cast) {
    if (!actor) continue
    const { name } = actor
    actor.fallback = name === 'unassigned' || reducedMotion || needsFallback(name)
    if (!useStudio) actor.studioRect = null
    const needStill = actor.fallback || (portraits[name]?.still && !actorReady(name))
    if (needStill && !portraits[name].image) {
      const image = new Image()
      image.onload = invalidate
      image.onerror = () => { if (portraits[name].image === image) portraits[name].image = null }
      image.src = portraits[name].still || '/shared/actors/poses/' + name + '.webp'
      portraits[name].image = image
    }
  }
  if (!reducedMotion) renderActors(cast, now, width)
}

function fallbackPose({ current, thinking }) {
  if (current.poses) return 0 // Static sheets have no authored facial controls.
  if (current.outcome) return current.outcome === 'win' ? 2 : 5
  if (current.effect === 'hit') return 4
  if (current.effect === 'attack') return 3
  if (current.effect === 'clear' || current.effect === 'block') return 2
  if (thinking) return 1
  return current.danger ? 4 : current.line.text ? 3 : 0
}

// Old sheets stay available for reduced motion, missing assets and WebGL loss.
function fallback(ctx, actor, width, h, top, cx) {
  const { still, image } = portraits[actor.name]
  if (still) {
    if (!image?.naturalWidth) return false
    if (actor.name === 'unassigned') width *= .6
    width = Math.min(width, h * image.naturalWidth / image.naturalHeight)
    const height = width * image.naturalHeight / image.naturalWidth
    ctx.drawImage(image, cx - width / 2, top + (h - height) * .6, width, height)
    return true
  }
  const pose = fallbackPose(actor)
  const flip = (actor.name === 'claude') !== (actor.side === 1)
  actor = portraits[actor.name]
  if (!actor.image?.naturalWidth) return false
  const row = Math.floor(pose / 3)
  const x = actor.cuts[row][pose % 3]
  const sw = actor.cuts[row][(pose % 3) + 1] - x
  ctx.save()
  ctx.translate(cx, top)
  if (flip) ctx.scale(-1, 1)
  if (actor.elbow && (pose === 3 || pose === 4)) {
    ctx.scale(width / 448, h / 627)
    ctx.translate(-x - sw / 2, -627)
    const edge = pose === 3 ? 0 : 836
    ctx.beginPath()
    ctx.moveTo(edge, 627)
    ctx.lineTo(418, 627)
    ctx.lineTo(418, 990)
    ctx.lineTo(444, 1036)
    ctx.lineTo(444, 1254)
    ctx.lineTo(edge, 1254)
    ctx.clip()
    ctx.drawImage(actor.image, 0, 0)
  } else {
    ctx.drawImage(actor.image, x + 1, row * 627 + 1, sw - 2, 624, -width / 2, 0, width, h)
  }
  ctx.restore()
  return true
}

export function drawPortrait(ctx, actor, cx, top, width, h, glow = true) {
  if (glow) {
    const cy = top + h / 2
    const light = ctx.createRadialGradient(cx, cy, 0, cx, cy, width * 0.84)
    light.addColorStop(0, portraits[actor.name].color + '52')
    light.addColorStop(1, portraits[actor.name].color + '00')
    ctx.fillStyle = light
    ctx.fillRect(cx - width, cy - width, width * 2, width * 2)
  }
  if (stage && !actor.fallback && actor.studioRect) {
    ctx.drawImage(surface, ...actor.studioRect, cx - width / 2, top, width, h)
    return true
  }
  if (actor.fallback) return fallback(ctx, actor, width, h, top, cx)
  return drawActor(ctx, actor, cx - width / 2, top, width, h) ||
    (portraits[actor.name]?.still ? fallback(ctx, actor, width, h, top, cx) : false)
}
