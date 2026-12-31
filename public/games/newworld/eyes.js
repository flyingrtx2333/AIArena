import * as T from '../../three.module.min.js'
import { eyeLevel } from './hands.js'

const width = 640,
  height = 360
export function cameraFor(a, land) {
  const camera = new T.PerspectiveCamera(78, width / height, 0.035, 110)
  const pitch = (a.pitch * Math.PI) / 180
  camera.position.set(a.x, land.height(a.x, a.z) + eyeLevel(a), a.z)
  const forward = new T.Vector3(
    Math.sin(a.angle) * Math.cos(pitch),
    -Math.sin(pitch),
    Math.cos(a.angle) * Math.cos(pitch),
  )
  camera.lookAt(camera.position.clone().add(forward))
  camera.updateMatrixWorld()
  return camera
}

// Read the residents' own cameras, with canopy cutaways restored and no observer UI.
export function retina() {
  const target = new T.WebGLRenderTarget(width, height, { samples: 2 })
  target.texture.colorSpace = T.SRGBColorSpace
  const bytes = new Uint8Array(width * height * 4)
  const out = document.createElement('canvas')
  out.width = width
  out.height = height
  const ctx = out.getContext('2d')
  const pixels = ctx.createImageData(width, height)
  function capture(renderer, scene, person, camera, targets) {
    const saved = renderer.getRenderTarget()
    person.head.visible = false
    try {
      renderer.setRenderTarget(target)
      renderer.render(scene, camera)
      renderer.setRenderTarget(saved)
      renderer.readRenderTargetPixels(target, 0, 0, width, height, bytes)
    } finally {
      person.head.visible = true
      renderer.setRenderTarget(saved)
    }
    const stride = width * 4
    for (let i = 0; i < height; i++)
      pixels.data.set(bytes.subarray(i * stride, (i + 1) * stride), (height - i - 1) * stride)
    ctx.putImageData(pixels, 0, 0)
    const frame = out.toDataURL('image/jpeg', 0.84)
    const project = (u, v) => {
      const ray = new T.Raycaster()
      ray.setFromCamera({ x: 2 * u - 1, y: 1 - 2 * v }, camera)
      const hit = ray.intersectObjects(targets, false)[0]
      const { x, y, z } = hit?.point ?? ray.ray.at(4, new T.Vector3())
      return { x, y, z }
    }
    return { frame, project }
  }
  return { capture, dispose: () => target.dispose() }
}
