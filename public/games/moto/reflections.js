import * as T from '/three.module.min.js'

// A small planar render only on rain stages. Use the tangent under the
// subject, not world Y=0: the mountain road climbs and descends for kilometres.
export function roadMirror(renderer, lite, hdr) {
  const target = new T.WebGLRenderTarget(1, 1, {
    type: hdr ? T.HalfFloatType : T.UnsignedByteType,
    generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter,
  })
  const vp = new T.Matrix4()
  const lens = new T.PerspectiveCamera()
  const normal = new T.Vector3(),
    aim = new T.Vector3()
  const plane = new T.Plane(),
    clip = new T.Vector4(),
    corner = new T.Vector4()
  const uniforms = {
    mirrorImage: { value: target.texture },
    mirrorVP: { value: vp },
    mirrorStrength: { value: 0 },
  }
  function capture(scene, camera, anchor, asphalt) {
    uniforms.mirrorStrength.value = 0
    if (!asphalt.userData.rain) return
    normal.set(-Math.sin(anchor.yaw) * anchor.slope, 1, Math.cos(anchor.yaw) * anchor.slope).normalize()
    plane.setFromNormalAndCoplanarPoint(normal, anchor.pos)
    const height = plane.distanceToPoint(camera.position)
    if (height <= 0.15 || height > 14) return
    const width = Math.min(lite ? 336 : 640, Math.ceil(renderer.domElement.width * 0.48))
    target.setSize(width, Math.min(lite ? 464 : 576, Math.ceil(width / camera.aspect)))
    lens.position.copy(camera.position).addScaledVector(normal, -2 * height)
    lens.up.set(0, 1, 0).applyQuaternion(camera.quaternion).reflect(normal)
    camera.getWorldDirection(aim).reflect(normal).add(lens.position)
    lens.lookAt(aim)
    lens.updateMatrixWorld()
    lens.projectionMatrix.copy(camera.projectionMatrix)
    // Replace the mirror camera's near plane by the local road plane. This
    // rejects the underside of bridge decks and terrain behind the mirror.
    plane.applyMatrix4(lens.matrixWorldInverse)
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant + 0.025)
    corner.set(Math.sign(clip.x), Math.sign(clip.y), 1, 1).applyMatrix4(camera.projectionMatrixInverse)
    clip.multiplyScalar(2 / clip.dot(corner))
    const e = lens.projectionMatrix.elements
    e[2] = clip.x
    e[6] = clip.y
    e[10] = clip.z + 1
    e[14] = clip.w
    lens.projectionMatrixInverse.copy(lens.projectionMatrix).invert()
    vp.multiplyMatrices(lens.projectionMatrix, lens.matrixWorldInverse)
    const previous = renderer.getRenderTarget()
    const auto = renderer.shadowMap.autoUpdate
    const visible = asphalt.visible
    try {
      asphalt.visible = false
      renderer.shadowMap.autoUpdate = false
      renderer.setRenderTarget(target)
      renderer.render(scene, lens)
      uniforms.mirrorStrength.value = 1
    } finally {
      renderer.setRenderTarget(previous)
      renderer.shadowMap.autoUpdate = auto
      asphalt.visible = visible
    }
  }
  return { uniforms, capture }
}
