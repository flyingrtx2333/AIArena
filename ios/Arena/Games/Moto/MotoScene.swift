import SceneKit
import SwiftUI
import UIKit

enum MotoPalette {
  static let bikeColors: [UIColor] = [
    UIColor(red: 0.96, green: 0.22, blue: 0.24, alpha: 1),  // A: Player Racing Red
    UIColor(red: 0.18, green: 0.76, blue: 0.98, alpha: 1),  // B: Cyan
    UIColor(red: 0.98, green: 0.74, blue: 0.16, alpha: 1),  // C: Gold
    UIColor(red: 0.24, green: 0.86, blue: 0.46, alpha: 1),  // D: Emerald
    UIColor(red: 0.74, green: 0.38, blue: 0.98, alpha: 1),  // E: Violet
    UIColor(red: 0.98, green: 0.46, blue: 0.18, alpha: 1),  // F: Orange
    UIColor(red: 0.94, green: 0.36, blue: 0.68, alpha: 1),  // G: Magenta
    UIColor(red: 0.82, green: 0.90, blue: 0.96, alpha: 1),  // H: Silver
  ]

  static let carColors: [UIColor] = [
    UIColor(red: 0.86, green: 0.88, blue: 0.92, alpha: 1),
    UIColor(red: 0.20, green: 0.30, blue: 0.46, alpha: 1),
    UIColor(red: 0.64, green: 0.18, blue: 0.18, alpha: 1),
    UIColor(red: 0.28, green: 0.32, blue: 0.36, alpha: 1),
    UIColor(red: 0.78, green: 0.62, blue: 0.24, alpha: 1),
    UIColor(red: 0.16, green: 0.42, blue: 0.34, alpha: 1),
  ]

  static func makeRoadTexture(isNight: Bool) -> UIImage {
    let w: CGFloat = 512
    let h: CGFloat = 512
    let renderer = UIGraphicsImageRenderer(size: CGSize(width: w, height: h))
    return renderer.image { ctx in
      let cg = ctx.cgContext
      let asphalt = isNight
        ? UIColor(red: 0.10, green: 0.11, blue: 0.14, alpha: 1)
        : UIColor(red: 0.18, green: 0.19, blue: 0.22, alpha: 1)
      asphalt.setFill()
      cg.fill(CGRect(x: 0, y: 0, width: w, height: h))

      // Subtle asphalt grain stripes
      UIColor.white.withAlphaComponent(isNight ? 0.03 : 0.045).setFill()
      for i in stride(from: 0, to: Int(w), by: 16) {
        cg.fill(CGRect(x: CGFloat(i), y: 0, width: 3, height: h))
      }

      // Outer shoulder edge lines (white)
      UIColor.white.withAlphaComponent(0.88).setFill()
      cg.fill(CGRect(x: 18, y: 0, width: 7, height: h))
      cg.fill(CGRect(x: w - 25, y: 0, width: 7, height: h))

      // Double yellow center divider
      UIColor(red: 0.98, green: 0.76, blue: 0.16, alpha: 0.95).setFill()
      cg.fill(CGRect(x: w * 0.5 - 9, y: 0, width: 6, height: h))
      cg.fill(CGRect(x: w * 0.5 + 3, y: 0, width: 6, height: h))

      // Dashed lane markers at 1/4 and 3/4
      UIColor.white.withAlphaComponent(0.68).setFill()
      for y in stride(from: CGFloat(24), to: h, by: 128) {
        cg.fill(CGRect(x: w * 0.26 - 3, y: y, width: 6, height: 66))
        cg.fill(CGRect(x: w * 0.74 - 3, y: y, width: 6, height: 66))
      }
    }
  }
}

final class MotoBikeVisual {
  let root = SCNNode()
  private let tiltNode = SCNNode()
  private let bodyNode: SCNNode
  private let flameNode: SCNNode
  private let brakeLightNode: SCNNode
  private let guardShieldNode: SCNNode
  private let kickLeftLeg: SCNNode
  private let kickRightLeg: SCNNode
  private let bodyMat: SCNMaterial
  private let baseColor: UIColor

  init(color: UIColor) {
    self.baseColor = color
    root.addChildNode(tiltNode)

    let mat = SCNMaterial()
    mat.diffuse.contents = color
    mat.specular.contents = UIColor.white
    mat.shininess = 0.75
    self.bodyMat = mat

    let darkMat = SCNMaterial()
    darkMat.diffuse.contents = UIColor(white: 0.12, alpha: 1)
    darkMat.roughness.contents = 0.6

    let chromeMat = SCNMaterial()
    chromeMat.diffuse.contents = UIColor(white: 0.78, alpha: 1)
    chromeMat.metalness.contents = 0.75

    // Rear & front wheels
    let wheelGeo = SCNCylinder(radius: 0.34, height: 0.22)
    wheelGeo.firstMaterial = darkMat
    let rearWheel = SCNNode(geometry: wheelGeo)
    rearWheel.eulerAngles = SCNVector3(0, 0, Float.pi * 0.5)
    rearWheel.position = SCNVector3(0, 0.34, 0.74)
    tiltNode.addChildNode(rearWheel)

    let frontWheel = SCNNode(geometry: wheelGeo)
    frontWheel.eulerAngles = SCNVector3(0, 0, Float.pi * 0.5)
    frontWheel.position = SCNVector3(0, 0.34, -0.78)
    tiltNode.addChildNode(frontWheel)

    // Fairing / body chassis
    let chassisGeo = SCNBox(width: 0.52, height: 0.56, length: 1.82, chamferRadius: 0.14)
    chassisGeo.firstMaterial = mat
    bodyNode = SCNNode(geometry: chassisGeo)
    bodyNode.position = SCNVector3(0, 0.66, 0)
    tiltNode.addChildNode(bodyNode)

    // Front windshield
    let shieldGeo = SCNBox(width: 0.42, height: 0.34, length: 0.42, chamferRadius: 0.08)
    let glassMat = SCNMaterial()
    glassMat.diffuse.contents = UIColor(red: 0.1, green: 0.16, blue: 0.24, alpha: 0.85)
    glassMat.specular.contents = UIColor.white
    shieldGeo.firstMaterial = glassMat
    let wind = SCNNode(geometry: shieldGeo)
    wind.position = SCNVector3(0, 1.02, -0.58)
    wind.eulerAngles = SCNVector3(-0.45, 0, 0)
    tiltNode.addChildNode(wind)

    // Handlebar
    let barGeo = SCNCylinder(radius: 0.035, height: 0.76)
    barGeo.firstMaterial = chromeMat
    let bar = SCNNode(geometry: barGeo)
    bar.eulerAngles = SCNVector3(0, 0, Float.pi * 0.5)
    bar.position = SCNVector3(0, 0.96, -0.52)
    tiltNode.addChildNode(bar)

    // Rider torso
    let suitMat = SCNMaterial()
    suitMat.diffuse.contents = UIColor(white: 0.16, alpha: 1)
    let torsoGeo = SCNCapsule(capRadius: 0.20, height: 0.72)
    torsoGeo.firstMaterial = suitMat
    let torso = SCNNode(geometry: torsoGeo)
    torso.position = SCNVector3(0, 1.24, 0.12)
    torso.eulerAngles = SCNVector3(-0.42, 0, 0)
    tiltNode.addChildNode(torso)

    // Rider helmet
    let helmetGeo = SCNSphere(radius: 0.21)
    let helmetMat = SCNMaterial()
    helmetMat.diffuse.contents = color
    helmetMat.specular.contents = UIColor.white
    helmetGeo.firstMaterial = helmetMat
    let helmet = SCNNode(geometry: helmetGeo)
    helmet.position = SCNVector3(0, 1.56, -0.08)
    tiltNode.addChildNode(helmet)

    // Tail / brake light
    let tailGeo = SCNBox(width: 0.34, height: 0.10, length: 0.08, chamferRadius: 0.02)
    let tailMat = SCNMaterial()
    tailMat.diffuse.contents = UIColor.red
    tailMat.emission.contents = UIColor(red: 0.7, green: 0.05, blue: 0.05, alpha: 1)
    tailGeo.firstMaterial = tailMat
    brakeLightNode = SCNNode(geometry: tailGeo)
    brakeLightNode.position = SCNVector3(0, 0.80, 0.94)
    tiltNode.addChildNode(brakeLightNode)

    // Nitro exhaust flame
    let flameGeo = SCNCone(topRadius: 0.02, bottomRadius: 0.18, height: 0.95)
    let flameMat = SCNMaterial()
    flameMat.diffuse.contents = UIColor(red: 0.2, green: 0.85, blue: 1.0, alpha: 0.9)
    flameMat.emission.contents = UIColor(red: 0.3, green: 0.92, blue: 1.0, alpha: 1)
    flameGeo.firstMaterial = flameMat
    flameNode = SCNNode(geometry: flameGeo)
    flameNode.eulerAngles = SCNVector3(Float.pi * 0.5, 0, 0)
    flameNode.position = SCNVector3(0, 0.50, 1.38)
    flameNode.isHidden = true
    tiltNode.addChildNode(flameNode)

    // Kick legs (hidden unless kicking)
    let legGeo = SCNCapsule(capRadius: 0.09, height: 0.78)
    legGeo.firstMaterial = suitMat
    kickLeftLeg = SCNNode(geometry: legGeo)
    kickLeftLeg.eulerAngles = SCNVector3(0, 0, Float.pi * 0.5)
    kickLeftLeg.position = SCNVector3(-0.62, 0.86, 0.05)
    kickLeftLeg.isHidden = true
    tiltNode.addChildNode(kickLeftLeg)

    kickRightLeg = SCNNode(geometry: legGeo)
    kickRightLeg.eulerAngles = SCNVector3(0, 0, Float.pi * 0.5)
    kickRightLeg.position = SCNVector3(0.62, 0.86, 0.05)
    kickRightLeg.isHidden = true
    tiltNode.addChildNode(kickRightLeg)

    // Guard aura
    let auraGeo = SCNSphere(radius: 1.05)
    let auraMat = SCNMaterial()
    auraMat.diffuse.contents = UIColor(red: 0.25, green: 0.9, blue: 1.0, alpha: 0.18)
    auraMat.emission.contents = UIColor(red: 0.2, green: 0.8, blue: 1.0, alpha: 0.28)
    auraGeo.firstMaterial = auraMat
    guardShieldNode = SCNNode(geometry: auraGeo)
    guardShieldNode.position = SCNVector3(0, 0.9, 0)
    guardShieldNode.isHidden = true
    tiltNode.addChildNode(guardShieldNode)
  }

  func update(
    bike: MotoBikeState,
    track: MotoTrackGeometry,
    time: Double,
    braking: Bool,
    boosting: Bool
  ) {
    let pt = track.sample(at: bike.s)
    let pos = pt.pos + pt.right * Float(bike.x)
    root.position = SCNVector3(pos.x, pos.y, pos.z)
    root.eulerAngles = SCNVector3(pt.pitch, -pt.heading, 0)

    if bike.down > 0 {
      // Crashed tumble pose
      let roll = Float(bike.side) * 1.38
      tiltNode.eulerAngles = SCNVector3(0, Float(bike.side) * 0.35, roll)
      tiltNode.position = SCNVector3(0, 0.12, 0)
    } else {
      // Smooth continuous manual lean angle (matches web scene)
      let roll = Float(-bike.lean * 0.62)
      let yawSlip = Float(-MotoTrafficMath.clamp(bike.vx / max(10, bike.v), -0.22, 0.22))
      tiltNode.eulerAngles = SCNVector3(0, yawSlip, roll)
      tiltNode.position = SCNVector3(0, 0, 0)
    }

    flameNode.isHidden = !boosting || bike.down > 0
    if !flameNode.isHidden {
      let flicker = Float(0.85 + 0.3 * sin(time * 48))
      flameNode.scale = SCNVector3(1, flicker, 1)
    }

    let kicking = bike.kickUntil > time && bike.down <= 0
    kickLeftLeg.isHidden = !(kicking && bike.kickSide < 0)
    kickRightLeg.isHidden = !(kicking && bike.kickSide > 0)
    guardShieldNode.isHidden = !(bike.guardUntil > time && bike.down <= 0)

    if let tailMat = brakeLightNode.geometry?.firstMaterial {
      tailMat.emission.contents = braking
        ? UIColor(red: 1.0, green: 0.12, blue: 0.12, alpha: 1)
        : UIColor(red: 0.45, green: 0.04, blue: 0.04, alpha: 1)
    }

    let hitFlash = max(0, 1 - (time - bike.hit) * 3.0)
    bodyMat.emission.contents = hitFlash > 0.05
      ? UIColor(red: 1, green: 0.35, blue: 0.25, alpha: CGFloat(hitFlash * 0.75))
      : UIColor.black
  }
}

final class MotoSceneController {
  let scene = SCNScene()
  let cameraNode = SCNNode()
  private let rootNode = SCNNode()
  private var bikeVisuals: [MotoBikeVisual] = []
  private var carNodes: [SCNNode] = []
  private var track: MotoTrackGeometry?
  private var course: MotoCourse?
  private var shakeTime: Double = 0
  private var smoothedCamPos: SIMD3<Float>?
  private var smoothedLookAt: SIMD3<Float>?

  init() {
    scene.rootNode.addChildNode(rootNode)
    let cam = SCNCamera()
    cam.zNear = 0.4
    cam.zFar = 520
    cam.fieldOfView = 62
    cameraNode.camera = cam
    scene.rootNode.addChildNode(cameraNode)

    // Lighting
    let sun = SCNNode()
    sun.light = SCNLight()
    sun.light?.type = .directional
    sun.light?.intensity = 1050
    sun.eulerAngles = SCNVector3(-0.78, 0.52, 0)
    scene.rootNode.addChildNode(sun)

    let ambient = SCNNode()
    ambient.light = SCNLight()
    ambient.light?.type = .ambient
    ambient.light?.intensity = 520
    scene.rootNode.addChildNode(ambient)
  }

  func load(simulation: MotoSimulation) {
    for child in rootNode.childNodes { child.removeFromParentNode() }
    bikeVisuals.removeAll()
    carNodes.removeAll()
    smoothedCamPos = nil
    smoothedLookAt = nil
    shakeTime = 0

    let course = simulation.frame.course
    let track = simulation.geometry
    self.course = course
    self.track = track

    let world = course.world
    scene.background.contents = world.skyColor
    scene.fogColor = world.fogColor
    scene.fogStartDistance = 135
    scene.fogEndDistance = 420
    scene.fogDensityExponent = 1.35

    buildGroundPlane(world: world)
    buildRoadAndRails(track: track, world: world)
    buildStartFinishGantries(track: track)
    buildRoadsideScenery(track: track, world: world)

    // Build player + AI bike visuals
    let totalBikes = 1 + simulation.ais.count
    for i in 0..<totalBikes {
      let color = MotoPalette.bikeColors[i % MotoPalette.bikeColors.count]
      let visual = MotoBikeVisual(color: color)
      rootNode.addChildNode(visual.root)
      bikeVisuals.append(visual)
    }

    // Build traffic pool (max 36 visible at once)
    for i in 0..<36 {
      let node = makeCarNode(color: MotoPalette.carColors[i % MotoPalette.carColors.count], truck: i % 5 == 0)
      node.isHidden = true
      rootNode.addChildNode(node)
      carNodes.append(node)
    }

    sync(simulation: simulation, controls: MotoControls())
  }

  func sync(simulation: MotoSimulation, controls: MotoControls) {
    guard let track, let course else { return }
    let t = simulation.time

    if simulation.lastCollisionImpulse > 0.25 {
      shakeTime = max(shakeTime, 0.24)
    }
    if shakeTime > 0 { shakeTime = max(0, shakeTime - 1.0 / 60.0) }

    // Update bikes
    let braking = controls.brake
    let boosting = !braking && controls.boost && simulation.me.nitro >= 0.5 && simulation.countdown <= 0
    if !bikeVisuals.isEmpty {
      bikeVisuals[0].update(
        bike: simulation.me, track: track, time: t, braking: braking, boosting: boosting)
    }
    for (idx, ai) in simulation.ais.enumerated() where idx + 1 < bikeVisuals.count {
      bikeVisuals[idx + 1].update(bike: ai, track: track, time: t, braking: false, boosting: false)
    }

    // Update visible traffic cars near player
    var poolIdx = 0
    let playerS = simulation.me.s
    for car in course.traffic {
      let z = MotoTrafficMath.carDistance(car, at: t)
      if z < playerS - 28 || z > playerS + 260 { continue }
      guard poolIdx < carNodes.count else { break }
      let cx = MotoTrafficMath.carLane(car, at: t)
      let pt = track.sample(at: z)
      let pos = pt.pos + pt.right * Float(cx)
      let node = carNodes[poolIdx]
      node.isHidden = false
      node.position = SCNVector3(pos.x, pos.y, pos.z)
      let flip: Float = car.v < 0 ? Float.pi : 0
      node.eulerAngles = SCNVector3(pt.pitch * (car.v < 0 ? -1 : 1), -pt.heading + flip, 0)
      poolIdx += 1
    }
    while poolIdx < carNodes.count {
      carNodes[poolIdx].isHidden = true
      poolIdx += 1
    }

    // Update chase camera
    let me = simulation.me
    let pt = track.sample(at: me.s)
    let aheadPt = track.sample(at: min(track.length, me.s + 24))
    let bikeWorld = pt.pos + pt.right * Float(me.x)
    let targetCam =
      bikeWorld
      - pt.forward * 7.2
      + SIMD3<Float>(0, 3.05, 0)
      - pt.right * Float(me.lean * 0.45)
    let targetLook =
      aheadPt.pos
      + aheadPt.right * Float(me.x * 0.55)
      + SIMD3<Float>(0, 1.35, 0)

    let camPos: SIMD3<Float>
    let lookAt: SIMD3<Float>
    if let prevCam = smoothedCamPos, let prevLook = smoothedLookAt {
      camPos = simd_mix(prevCam, targetCam, SIMD3<Float>(repeating: 0.24))
      lookAt = simd_mix(prevLook, targetLook, SIMD3<Float>(repeating: 0.28))
    } else {
      camPos = targetCam
      lookAt = targetLook
    }
    smoothedCamPos = camPos
    smoothedLookAt = lookAt

    var shake = SIMD3<Float>.zero
    if shakeTime > 0 {
      let amp = Float(shakeTime * 0.85)
      shake = SIMD3<Float>(
        sin(Float(t * 72)) * amp,
        cos(Float(t * 88)) * amp * 0.6,
        0
      )
    }
    cameraNode.position = SCNVector3(camPos.x + shake.x, camPos.y + shake.y, camPos.z + shake.z)
    cameraNode.look(at: SCNVector3(lookAt.x, lookAt.y, lookAt.z))

    let speedNorm = max(0, min(1, me.v / 76.0))
    let desiredFov = 58.0 + speedNorm * 16.0 + (boosting ? 4.5 : 0)
    if let cam = cameraNode.camera {
      cam.fieldOfView += (desiredFov - cam.fieldOfView) * 0.12
    }
  }

  private func buildGroundPlane(world: MotoWorld) {
    let ground = SCNFloor()
    ground.reflectivity = world == .coast ? 0.16 : 0.0
    let mat = SCNMaterial()
    mat.diffuse.contents = world.groundColor
    mat.roughness.contents = 0.9
    ground.firstMaterial = mat
    let node = SCNNode(geometry: ground)
    node.position = SCNVector3(0, -0.35, 0)
    rootNode.addChildNode(node)
  }

  private func buildRoadAndRails(track: MotoTrackGeometry, world: MotoWorld) {
    let pts = track.samples
    guard pts.count >= 2 else { return }

    // 1. Road ribbon mesh (width 15.2m -> -7.6 ... +7.6)
    let halfW: Float = 7.6
    var verts: [SCNVector3] = []
    var normals: [SCNVector3] = []
    var uvs: [CGPoint] = []
    var indices: [Int32] = []
    verts.reserveCapacity(pts.count * 2)
    normals.reserveCapacity(pts.count * 2)
    uvs.reserveCapacity(pts.count * 2)
    indices.reserveCapacity((pts.count - 1) * 6)

    for (i, pt) in pts.enumerated() {
      let left = pt.pos - pt.right * halfW
      let right = pt.pos + pt.right * halfW
      verts.append(SCNVector3(left.x, left.y, left.z))
      verts.append(SCNVector3(right.x, right.y, right.z))
      normals.append(SCNVector3(0, 1, 0))
      normals.append(SCNVector3(0, 1, 0))
      let vCoord = CGFloat(pt.s / 18.0)
      uvs.append(CGPoint(x: 0, y: vCoord))
      uvs.append(CGPoint(x: 1, y: vCoord))

      if i > 0 {
        let base = Int32((i - 1) * 2)
        indices.append(contentsOf: [base, base + 1, base + 2, base + 1, base + 3, base + 2])
      }
    }

    let roadGeo = SCNGeometry(
      sources: [
        SCNGeometrySource(vertices: verts),
        SCNGeometrySource(normals: normals),
        SCNGeometrySource(textureCoordinates: uvs),
      ],
      elements: [SCNGeometryElement(indices: indices, primitiveType: .triangles)]
    )
    let roadMat = SCNMaterial()
    roadMat.diffuse.contents = MotoPalette.makeRoadTexture(isNight: world.isNight)
    roadMat.diffuse.wrapS = .clamp
    roadMat.diffuse.wrapT = .repeat
    roadMat.roughness.contents = 0.78
    roadGeo.firstMaterial = roadMat
    rootNode.addChildNode(SCNNode(geometry: roadGeo))

    // 2. Left & right guardrails
    let railMat = SCNMaterial()
    railMat.diffuse.contents = world.railColor
    railMat.isDoubleSided = true
    if world == .city {
      railMat.emission.contents = UIColor(red: 0.12, green: 0.65, blue: 0.98, alpha: 0.65)
    }

    for side in [-1.0 as Float, 1.0 as Float] {
      var rVerts: [SCNVector3] = []
      var rIdx: [Int32] = []
      rVerts.reserveCapacity(pts.count * 2)
      rIdx.reserveCapacity((pts.count - 1) * 6)
      for (i, pt) in pts.enumerated() {
        let p = pt.pos + pt.right * (side * 7.55)
        rVerts.append(SCNVector3(p.x, p.y, p.z))
        rVerts.append(SCNVector3(p.x, p.y + 0.95, p.z))
        if i > 0 {
          let b = Int32((i - 1) * 2)
          rIdx.append(contentsOf: [b, b + 1, b + 2, b + 1, b + 3, b + 2])
        }
      }
      let railGeo = SCNGeometry(
        sources: [SCNGeometrySource(vertices: rVerts)],
        elements: [SCNGeometryElement(indices: rIdx, primitiveType: .triangles)]
      )
      railGeo.firstMaterial = railMat
      rootNode.addChildNode(SCNNode(geometry: railGeo))
    }
  }

  private func buildStartFinishGantries(track: MotoTrackGeometry) {
    for (s, isFinish) in [(4.0, false), (track.length, true)] {
      let pt = track.sample(at: s)
      let gantry = SCNNode()
      gantry.position = SCNVector3(pt.pos.x, pt.pos.y, pt.pos.z)
      gantry.eulerAngles = SCNVector3(0, -pt.heading, 0)

      let pillarMat = SCNMaterial()
      pillarMat.diffuse.contents = isFinish ? UIColor.white : UIColor(white: 0.85, alpha: 1)
      let pillarGeo = SCNBox(width: 0.65, height: 6.8, length: 0.65, chamferRadius: 0.06)
      pillarGeo.firstMaterial = pillarMat

      for side in [-8.2 as Float, 8.2 as Float] {
        let p = SCNNode(geometry: pillarGeo)
        p.position = SCNVector3(side, 3.4, 0)
        gantry.addChildNode(p)
      }

      let bannerGeo = SCNBox(width: 17.2, height: 1.5, length: 0.55, chamferRadius: 0.06)
      let bannerMat = SCNMaterial()
      bannerMat.diffuse.contents = isFinish
        ? UIColor(red: 0.98, green: 0.78, blue: 0.14, alpha: 1)
        : UIColor(red: 0.18, green: 0.74, blue: 0.96, alpha: 1)
      bannerMat.emission.contents = isFinish
        ? UIColor(red: 0.45, green: 0.34, blue: 0.04, alpha: 1)
        : UIColor(red: 0.06, green: 0.25, blue: 0.40, alpha: 1)
      bannerGeo.firstMaterial = bannerMat
      let banner = SCNNode(geometry: bannerGeo)
      banner.position = SCNVector3(0, 6.2, 0)
      gantry.addChildNode(banner)

      rootNode.addChildNode(gantry)
    }
  }

  private func buildRoadsideScenery(track: MotoTrackGeometry, world: MotoWorld) {
    let spacing = world == .coast ? 80.0 : 52.0
    var s = 40.0
    while s < track.length - 40 {
      let pt = track.sample(at: s)
      switch world {
      case .coast:
        // Bridge red arch towers
        let towerMat = SCNMaterial()
        towerMat.diffuse.contents = UIColor(red: 0.84, green: 0.24, blue: 0.18, alpha: 1)
        let colGeo = SCNBox(width: 1.1, height: 18, length: 1.4, chamferRadius: 0.1)
        colGeo.firstMaterial = towerMat
        for side in [-9.2 as Float, 9.2 as Float] {
          let p = pt.pos + pt.right * side
          let node = SCNNode(geometry: colGeo)
          node.position = SCNVector3(p.x, p.y + 8.5, p.z)
          node.eulerAngles = SCNVector3(0, -pt.heading, 0)
          rootNode.addChildNode(node)
        }
      case .city:
        // Glowing street lamps
        let poleMat = SCNMaterial()
        poleMat.diffuse.contents = UIColor(white: 0.25, alpha: 1)
        let bulbMat = SCNMaterial()
        bulbMat.diffuse.contents = UIColor(red: 0.5, green: 0.9, blue: 1.0, alpha: 1)
        bulbMat.emission.contents = UIColor(red: 0.4, green: 0.88, blue: 1.0, alpha: 1)
        let poleGeo = SCNCylinder(radius: 0.14, height: 7.5)
        poleGeo.firstMaterial = poleMat
        let bulbGeo = SCNSphere(radius: 0.42)
        bulbGeo.firstMaterial = bulbMat
        for side in [-8.6 as Float, 8.6 as Float] {
          let p = pt.pos + pt.right * side
          let pole = SCNNode(geometry: poleGeo)
          pole.position = SCNVector3(p.x, p.y + 3.75, p.z)
          let bulb = SCNNode(geometry: bulbGeo)
          bulb.position = SCNVector3(0, 3.8, 0)
          pole.addChildNode(bulb)
          rootNode.addChildNode(pole)
        }
      case .forest, .snow:
        // Pine / alpine trees
        let leafMat = SCNMaterial()
        leafMat.diffuse.contents = world == .snow
          ? UIColor(red: 0.72, green: 0.84, blue: 0.88, alpha: 1)
          : UIColor(red: 0.12, green: 0.34, blue: 0.18, alpha: 1)
        let coneGeo = SCNCone(topRadius: 0.1, bottomRadius: 2.4, height: 7.5)
        coneGeo.firstMaterial = leafMat
        for side in [-11.5 as Float, 11.5 as Float] {
          let p = pt.pos + pt.right * side
          let tree = SCNNode(geometry: coneGeo)
          tree.position = SCNVector3(p.x, p.y + 3.75, p.z)
          rootNode.addChildNode(tree)
        }
      case .dunes:
        // Desert red rock pillars
        let rockMat = SCNMaterial()
        rockMat.diffuse.contents = UIColor(red: 0.68, green: 0.34, blue: 0.20, alpha: 1)
        let rockGeo = SCNBox(width: 4.5, height: 9.0, length: 4.5, chamferRadius: 0.8)
        rockGeo.firstMaterial = rockMat
        for side in [-14.0 as Float, 14.0 as Float] {
          let p = pt.pos + pt.right * side
          let rock = SCNNode(geometry: rockGeo)
          rock.position = SCNVector3(p.x, p.y + 4.0, p.z)
          rock.eulerAngles = SCNVector3(0, Float(s * 0.03), 0)
          rootNode.addChildNode(rock)
        }
      case .pass:
        // Storm chevron marker posts
        let postMat = SCNMaterial()
        postMat.diffuse.contents = UIColor(red: 0.98, green: 0.78, blue: 0.12, alpha: 1)
        postMat.emission.contents = UIColor(red: 0.4, green: 0.3, blue: 0.02, alpha: 1)
        let postGeo = SCNBox(width: 0.6, height: 1.6, length: 0.18, chamferRadius: 0.04)
        postGeo.firstMaterial = postMat
        for side in [-8.4 as Float, 8.4 as Float] {
          let p = pt.pos + pt.right * side
          let post = SCNNode(geometry: postGeo)
          post.position = SCNVector3(p.x, p.y + 1.1, p.z)
          post.eulerAngles = SCNVector3(0, -pt.heading, 0)
          rootNode.addChildNode(post)
        }
      }
      s += spacing
    }
  }

  private func makeCarNode(color: UIColor, truck: Bool) -> SCNNode {
    let root = SCNNode()
    let mat = SCNMaterial()
    mat.diffuse.contents = color
    mat.specular.contents = UIColor.white

    let len: CGFloat = truck ? 5.6 : 4.2
    let h: CGFloat = truck ? 2.2 : 1.25
    let bodyGeo = SCNBox(width: 1.95, height: h, length: len, chamferRadius: 0.18)
    bodyGeo.firstMaterial = mat
    let body = SCNNode(geometry: bodyGeo)
    body.position = SCNVector3(0, Float(h * 0.5 + 0.28), 0)
    root.addChildNode(body)

    if !truck {
      let cabinGeo = SCNBox(width: 1.65, height: 0.65, length: 2.1, chamferRadius: 0.14)
      let glassMat = SCNMaterial()
      glassMat.diffuse.contents = UIColor(red: 0.12, green: 0.18, blue: 0.25, alpha: 1)
      cabinGeo.firstMaterial = glassMat
      let cabin = SCNNode(geometry: cabinGeo)
      cabin.position = SCNVector3(0, 1.65, 0.15)
      root.addChildNode(cabin)
    }

    // Headlights (front = -z)
    let headMat = SCNMaterial()
    headMat.diffuse.contents = UIColor.white
    headMat.emission.contents = UIColor(red: 1, green: 0.96, blue: 0.82, alpha: 1)
    let headGeo = SCNBox(width: 0.42, height: 0.18, length: 0.08, chamferRadius: 0.02)
    headGeo.firstMaterial = headMat
    for side in [-0.62 as Float, 0.62 as Float] {
      let l = SCNNode(geometry: headGeo)
      l.position = SCNVector3(side, 0.72, Float(-len * 0.5 - 0.02))
      root.addChildNode(l)
    }

    // Taillights (rear = +z)
    let tailMat = SCNMaterial()
    tailMat.diffuse.contents = UIColor.red
    tailMat.emission.contents = UIColor(red: 1, green: 0.1, blue: 0.08, alpha: 1)
    let tailGeo = SCNBox(width: 0.46, height: 0.18, length: 0.08, chamferRadius: 0.02)
    tailGeo.firstMaterial = tailMat
    for side in [-0.62 as Float, 0.62 as Float] {
      let l = SCNNode(geometry: tailGeo)
      l.position = SCNVector3(side, 0.76, Float(len * 0.5 + 0.02))
      root.addChildNode(l)
    }

    return root
  }
}

struct MotoSceneView: UIViewRepresentable {
  let controller: MotoSceneController

  func makeUIView(context: Context) -> SCNView {
    let view = SCNView()
    view.scene = controller.scene
    view.pointOfView = controller.cameraNode
    view.backgroundColor = .black
    view.antialiasingMode = .multisampling2X
    view.preferredFramesPerSecond = UIScreen.main.maximumFramesPerSecond
    view.rendersContinuously = true
    view.isPlaying = true
    view.isUserInteractionEnabled = false
    return view
  }

  func updateUIView(_ uiView: SCNView, context: Context) {
    uiView.scene = controller.scene
    uiView.pointOfView = controller.cameraNode
  }
}

struct MotoMinimapView: View {
  let geometry: MotoTrackGeometry
  let playerS: Double
  let aiS: [Double]

  var body: some View {
    Canvas { ctx, size in
      let pad: CGFloat = 7
      let w = size.width - pad * 2
      let h = size.height - pad * 2
      guard geometry.minimapPoints.count >= 2 else { return }

      var path = Path()
      for (i, pt) in geometry.minimapPoints.enumerated() {
        let p = CGPoint(x: pad + CGFloat(pt.x) * w, y: pad + CGFloat(pt.y) * h)
        if i == 0 { path.move(to: p) } else { path.addLine(to: p) }
      }
      ctx.stroke(path, with: .color(.white.opacity(0.35)), style: StrokeStyle(lineWidth: 2.4, lineCap: .round, lineJoin: .round))

      for (idx, s) in aiS.enumerated() {
        let pt = geometry.minimapPosition(s: s)
        let p = CGPoint(x: pad + CGFloat(pt.x) * w, y: pad + CGFloat(pt.y) * h)
        let color = Color(MotoPalette.bikeColors[(idx + 1) % MotoPalette.bikeColors.count])
        ctx.fill(Path(ellipseIn: CGRect(x: p.x - 3, y: p.y - 3, width: 6, height: 6)), with: .color(color))
      }

      let myPt = geometry.minimapPosition(s: playerS)
      let mp = CGPoint(x: pad + CGFloat(myPt.x) * w, y: pad + CGFloat(myPt.y) * h)
      ctx.fill(Path(ellipseIn: CGRect(x: mp.x - 4.2, y: mp.y - 4.2, width: 8.4, height: 8.4)), with: .color(.white))
      ctx.fill(Path(ellipseIn: CGRect(x: mp.x - 2.8, y: mp.y - 2.8, width: 5.6, height: 5.6)), with: .color(.red))
    }
    .frame(width: 72, height: 72)
    .background(.black.opacity(0.55), in: RoundedRectangle(cornerRadius: 12))
    .overlay(RoundedRectangle(cornerRadius: 12).stroke(.white.opacity(0.18)))
  }
}
