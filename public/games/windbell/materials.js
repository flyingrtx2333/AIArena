import * as T from '/three.module.min.js'

// Tileable scans shipped with the game. Only base colour and sky use sRGB.
export function surfaces(renderer, campus = false) {
  const loader = new T.TextureLoader()
  const anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 8)
  const pending = []
  function texture(name, color = false) {
    const t = new T.Texture()
    t.wrapS = t.wrapT = T.RepeatWrapping
    t.anisotropy = anisotropy
    if (color) t.colorSpace = T.SRGBColorSpace
    pending.push(
      new Promise((resolve) => {
        loader.load(
          '/games/windbell/' + name + '.webp',
          (image) => {
            t.image = image.image
            t.needsUpdate = true
            resolve()
          },
          undefined,
          () => {
            // A missed asset should never make navigation or playback unusable.
            const canvas = document.createElement('canvas')
            canvas.width = canvas.height = 1
            const ctx = canvas.getContext('2d')
            ctx.fillStyle = name.endsWith('-n') ? '#8080ff' : name === 'sky' ? '#7ebdec' : '#efefef'
            ctx.fillRect(0, 0, 1, 1)
            t.image = canvas
            t.needsUpdate = true
            resolve()
          }
        )
      })
    )
    return t
  }
  const standard = (options) => new T.MeshStandardMaterial(options)
  function scan(name, normal, brightness, roughness, arm = false) {
    const masks = arm && texture(name + '-arm')
    const m = standard({
      map: texture(name, true),
      normalMap: texture(name + '-n'),
      normalScale: new T.Vector2(normal, normal),
      roughness,
      ...(arm ? { aoMap: masks, aoMapIntensity: 0.76, roughnessMap: masks } : {}),
    })
    m.color.setScalar(brightness)
    return m
  }
  const sky = texture('sky', true)
  sky.wrapT = T.ClampToEdgeWrapping
  sky.anisotropy = 1
  const materials = {
    plain: standard({ roughness: 0.79 }),
    metal: standard({ roughness: 0.38, metalness: 0.68 }),
    glass: standard({ roughness: 0.12, metalness: 0.43, envMapIntensity: 1.5 }),
    wood: scan('wood', 0.74, 1.55, 0.69),
    rock: scan('rock', 1.35, 1.15, 0.89),
    ...(campus
      ? {
          cladding: scan('cladding', 0.68, 3.12, 0.93, true),
          render: scan('render', 0.49, 2.26, 0.91, true),
          bark: scan('bark', 1.05, 0.89, 0.95, true),
          needle: texture('needle', true),
          spray: texture('spray', true),
          cedar: scan('cedar', 1.36, 1.43, 0.95, true),
          road: scan('road', 0.72, 0.77, 0.91),
          court: scan('court', 0.71, 1.26, 0.82),
          turf: scan('turf', 0.82, 0.95, 0.86),
        }
      : {
          stucco: scan('stucco', 0.48, 1.68, 0.85),
          stone: scan('stone', 0.94, 1.45, 0.79),
          roof: scan('roof', 1.15, 1, 0.95, true),
          paving: scan('paving', 1.05, 1.4, 0.91, true),
          quay: scan('quay', 0.85, 1.3, 0.88, true),
          grass: scan('grass', 0.93, 1, 0.88),
        }),
    sky,
  }
  materials.ready = Promise.all(pending)
  return materials
}
