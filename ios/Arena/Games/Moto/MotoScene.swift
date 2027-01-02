import SceneKit
import SwiftUI
import UIKit

enum MotoPalette {
  static let bikeColors: [UIColor] = [
    UIColor(red: 0.90, green: 0.14, blue: 0.18, alpha: 1),  // A: Ducati Red
    UIColor(red: 0.10, green: 0.68, blue: 0.96, alpha: 1),  // B: Electric Cyan
    UIColor(red: 0.96, green: 0.72, blue: 0.10, alpha: 1),  // C: Racing Gold
    UIColor(red: 0.14, green: 0.80, blue: 0.42, alpha: 1),  // D: Kawasaki Green
    UIColor(red: 0.62, green: 0.28, blue: 0.96, alpha: 1),  // E: Neon Violet
    UIColor(red: 0.98, green: 0.42, blue: 0.12, alpha: 1),  // F: KTM Orange
    UIColor(red: 0.92, green: 0.24, blue: 0.58, alpha: 1),  // G: Magenta
    UIColor(red: 0.84, green: 0.88, blue: 0.94, alpha: 1),  // H: Pearl Silver
  ]

  static let carColors: [UIColor] = [
    UIColor(red: 0.90, green: 0.91, blue: 0.94, alpha: 1),
    UIColor(red: 0.14, green: 0.22, blue: 0.36, alpha: 1),
    UIColor(red: 0.58, green: 0.12, blue: 0.14, alpha: 1),
    UIColor(red: 0.22, green: 0.25, blue: 0.29, alpha: 1),
    UIColor(red: 0.74, green: 0.58, blue: 0.22, alpha: 1),
    UIColor(red: 0.12, green: 0.36, blue: 0.28, alpha: 1),
  ]

  static func bundledImage(_ name: String) -> UIImage? {
    UIImage(named: name + ".webp")
      ?? Bundle.main.url(forResource: name, withExtension: "webp").flatMap {
        UIImage(contentsOfFile: $0.path)
      }
  }

  static func makeRoadTexture(isNight: Bool) -> UIImage {
    let w: CGFloat = 1024
    let h: CGFloat = 1024
    let renderer = UIGraphicsImageRenderer(size: CGSize(width: w, height: h))
    return renderer.image { ctx in
      let cg = ctx.cgContext
      if let base = bundledImage("moto-asphalt") {
        // Tile real asphalt texture twice horizontally for fine grain
        base.draw(in: CGRect(x: 0, y: 0, width: w * 0.5, height: h * 0.5))
        base.draw(in: CGRect(x: w * 0.5, y: 0, width: w * 0.5, height: h * 0.5))
        base.draw(in: CGRect(x: 0, y: h * 0.5, width: w * 0.5, height: h * 0.5))
        base.draw(in: CGRect(x: w * 0.5, y: h * 0.5, width: w * 0.5, height: h * 0.5))
        UIColor(white: 0.0, alpha: isNight ? 0.55 : 0.22).setFill()
        cg.fill(CGRect(x: 0, y: 0, width: w, height: h))
      } else {
        UIColor(white: isNight ? 0.10 : 0.20, alpha: 1).setFill()
        cg.fill(CGRect(x: 0, y: 0, width: w, height: h))
      }

      // Subtle darker tire tracks in each of the 4 lanes
      UIColor.black.withAlphaComponent(0.14).setFill()
      for cx in [w * 0.14, w * 0.37, w * 0.63, w * 0.86] {
        cg.fill(CGRect(x: cx - 32, y: 0, width: 16, height: h))
        cg.fill(CGRect(x: cx + 16, y: 0, width: 16, height: h))
      }

      // Outer white shoulder lines
      UIColor.white.withAlphaComponent(0.90).setFill()
      cg.fill(CGRect(x: 30, y: 0, width: 12, height: h))
      cg.fill(CGRect(x: w - 42, y: 0, width: 12, height: h))

      // Double yellow center divider
      UIColor(red: 0.98, green: 0.76, blue: 0.14, alpha: 0.95).setFill()
      cg.fill(CGRect(x: w * 0.5 - 16, y: 0, width: 11, height: h))
      cg.fill(CGRect(x: w * 0.5 + 5, y: 0, width: 11, height: h))

      // Dashed white lane lines
      UIColor.white.withAlphaComponent(0.76).setFill()
      for y in stride(from: CGFloat(40), to: h, by: 256) {
        cg.fill(CGRect(x: w * 0.26 - 5, y: y, width: 10, height: 132))
        cg.fill(CGRect(x: w * 0.74 - 5, y: y, width: 10, height: 132))
      }
    }
  }

  static func makeSkyTexture(world: MotoWorld) -> Any {
    guard let sierra = bundledImage("moto-sierra") else { return world.skyColor }
    if world == .coast || world == .snow { return sierra }
    let size = CGSize(width: 1024, height: 512)
    let renderer = UIGraphicsImageRenderer(size: size)
    return renderer.image { ctx in
      sierra.draw(in: CGRect(origin: .zero, size: size))
      let tint: UIColor = switch world {
      case .city: UIColor(red: 0.04, green: 0.06, blue: 0.18, alpha: 0.78)
      case .pass: UIColor(red: 0.10, green: 0.14, blue: 0.22, alpha: 0.68)
      case .forest: UIColor(red: 0.24, green: 0.36, blue: 0.34, alpha: 0.32)
      case .dunes: UIColor(red: 0.88, green: 0.48, blue: 0.18, alpha: 0.42)
      default: UIColor.clear
      }
      tint.setFill()
      ctx.cgContext.fill(CGRect(origin: .zero, size: size))
    }
  }

  static func pbrPaint(_ color: UIColor, metalness: CGFloat = 0.42, roughness: CGFloat = 0.18, clearCoat: CGFloat = 1.0) -> SCNMaterial {
    let mat = SCNMaterial()
    mat.lightingModel = .physicallyBased
    mat.diffuse.contents = color
    mat.metalness.contents = metalness
    mat.roughness.contents = roughness
    mat.clearCoat.contents = clearCoat
    mat.clearCoatRoughness.contents = 0.08
    return mat
  }

  static func pbrMetal(_ color: UIColor = UIColor(white: 0.78, alpha: 1), roughness: CGFloat = 0.24) -> SCNMaterial {
    let mat = SCNMaterial()
    mat.lightingModel = .physicallyBased
    mat.diffuse.contents = color
    mat.metalness.contents = 0.92
    mat.roughness.contents = roughness
    return mat
  }

  static func pbrRubber() -> SCNMaterial {
    let mat = SCNMaterial()
    mat.lightingModel = .physicallyBased
    mat.diffuse.contents = UIColor(white: 0.09, alpha: 1)
    mat.metalness.contents = 0.04
    mat.roughness.contents = 0.86
    return mat
  }

  static func pbrGlass() -> SCNMaterial {
    let mat = SCNMaterial()
    mat.lightingModel = .physicallyBased
    mat.diffuse.contents = UIColor(red: 0.05, green: 0.09, blue: 0.14, alpha: 0.92)
    mat.metalness.contents = 0.35
    mat.roughness.contents = 0.06
    mat.clearCoat.contents = 1.0
    mat.clearCoatRoughness.contents = 0.04
    return mat
  }
}

final class MotoBikeVisual {
  let root = SCNNode()
  private let tiltNode = SCNNode()
  private let rearWheelNode = SCNNode()
  private let frontWheelNode = SCNNode()
  private let flameOuter: SCNNode
  private let flameCore: SCNNode
  private let brakeLightNode: SCNNode
  private let guardShieldNode: SCNNode
  private let kickLeftLeg: SCNNode
  private let kickRightLeg: SCNNode
  private let paintMat: SCNMaterial
  private var wheelSpin: Float = 0

  init(color: UIColor) {
    root.addChildNode(tiltNode)

    let paint = MotoPalette.pbrPaint(color, metalness: 0.48, roughness: 0.16, clearCoat: 1.0)
    self.paintMat = paint
    let carbon = MotoPalette.pbrPaint(UIColor(white: 0.11, alpha: 1), metalness: 0.2, roughness: 0.42, clearCoat: 0.35)
    let chrome = MotoPalette.pbrMetal(UIColor(white: 0.84, alpha: 1), roughness: 0.18)
    let engineMetal = MotoPalette.pbrMetal(UIColor(white: 0.32, alpha: 1), roughness: 0.36)
    let rubber = MotoPalette.pbrRubber()
    let glass = MotoPalette.pbrGlass()

    let leather = SCNMaterial()
    leather.lightingModel = .physicallyBased
    leather.diffuse.contents = UIColor(white: 0.13, alpha: 1)
    leather.roughness.contents = 0.56
    leather.metalness.contents = 0.08
    if let leatherNor = MotoPalette.bundledImage("moto-leather-normal") {
      leather.normal.contents = leatherNor
      leather.normal.intensity = 0.65
    }

    let accentLeather = MotoPalette.pbrPaint(color, metalness: 0.15, roughness: 0.45, clearCoat: 0.2)

    // Build realistic spoked wheels (SCNTorus tire + rim + brake disc)
    func buildWheel(into container: SCNNode, parent: SCNNode, z: Float, tireWidth: CGFloat) {
      container.position = SCNVector3(0, 0.34, z)
      let tire = SCNTorus(ringRadius: 0.255, pipeRadius: tireWidth)
      tire.ringSegmentCount = 24
      tire.pipeSegmentCount = 12
      tire.firstMaterial = rubber
      let tireNode = SCNNode(geometry: tire)
      tireNode.eulerAngles = SCNVector3(0, 0, Float.pi * 0.5)
      container.addChildNode(tireNode)

      let rim = SCNCylinder(radius: 0.20, height: tireWidth * 1.15)
      rim.firstMaterial = chrome
      let rimNode = SCNNode(geometry: rim)
      rimNode.eulerAngles = SCNVector3(0, 0, Float.pi * 0.5)
      container.addChildNode(rimNode)

      let hub = SCNCylinder(radius: 0.12, height: tireWidth * 1.45)
      hub.firstMaterial = engineMetal
      let hubNode = SCNNode(geometry: hub)
      hubNode.eulerAngles = SCNVector3(0, 0, Float.pi * 0.5)
      container.addChildNode(hubNode)

      parent.addChildNode(container)
    }
    buildWheel(into: rearWheelNode, parent: tiltNode, z: 0.74, tireWidth: 0.105)
    buildWheel(into: frontWheelNode, parent: tiltNode, z: -0.78, tireWidth: 0.082)

    // Lower engine block + swingarm
    let engineBlock = SCNNode(geometry: SCNBox(width: 0.38, height: 0.36, length: 0.62, chamferRadius: 0.06))
    engineBlock.geometry?.firstMaterial = engineMetal
    engineBlock.position = SCNVector3(0, 0.44, 0.02)
    tiltNode.addChildNode(engineBlock)

    let swingarm = SCNNode(geometry: SCNBox(width: 0.26, height: 0.10, length: 0.64, chamferRadius: 0.03))
    swingarm.geometry?.firstMaterial = engineMetal
    swingarm.position = SCNVector3(0, 0.38, 0.44)
    tiltNode.addChildNode(swingarm)

    // Twin front fork tubes (angled sportbike rake)
    let forkGeo = SCNCylinder(radius: 0.028, height: 0.76)
    forkGeo.firstMaterial = chrome
    for side in [-0.12 as Float, 0.12 as Float] {
      let fork = SCNNode(geometry: forkGeo)
      fork.position = SCNVector3(side, 0.68, -0.64)
      fork.eulerAngles = SCNVector3(0.36, 0, 0)
      tiltNode.addChildNode(fork)
    }

    // Twin chrome exhaust mufflers
    let pipeGeo = SCNCylinder(radius: 0.055, height: 0.72)
    pipeGeo.firstMaterial = chrome
    for side in [-0.21 as Float, 0.21 as Float] {
      let pipe = SCNNode(geometry: pipeGeo)
      pipe.position = SCNVector3(side, 0.44, 0.60)
      pipe.eulerAngles = SCNVector3(Float.pi * 0.5 - 0.18, 0, 0)
      tiltNode.addChildNode(pipe)
    }

    // Sculpted aerodynamic front fairing + side cowls
    let nose = SCNNode(geometry: SCNBox(width: 0.46, height: 0.42, length: 0.88, chamferRadius: 0.18))
    nose.geometry?.firstMaterial = paint
    nose.position = SCNVector3(0, 0.72, -0.52)
    nose.eulerAngles = SCNVector3(0.18, 0, 0)
    tiltNode.addChildNode(nose)

    // Side fairing wings
    let sideCowlGeo = SCNBox(width: 0.54, height: 0.44, length: 0.74, chamferRadius: 0.14)
    sideCowlGeo.firstMaterial = paint
    let sideCowl = SCNNode(geometry: sideCowlGeo)
    sideCowl.position = SCNVector3(0, 0.60, -0.22)
    tiltNode.addChildNode(sideCowl)

    // Sculpted fuel tank
    let tank = SCNNode(geometry: SCNCapsule(capRadius: 0.21, height: 0.62))
    tank.geometry?.firstMaterial = paint
    tank.eulerAngles = SCNVector3(Float.pi * 0.5 - 0.12, 0, 0)
    tank.position = SCNVector3(0, 0.88, -0.14)
    tiltNode.addChildNode(tank)

    // Tail cowl + seat
    let seat = SCNNode(geometry: SCNBox(width: 0.34, height: 0.12, length: 0.52, chamferRadius: 0.05))
    seat.geometry?.firstMaterial = carbon
    seat.position = SCNVector3(0, 0.82, 0.26)
    tiltNode.addChildNode(seat)

    let tail = SCNNode(geometry: SCNBox(width: 0.36, height: 0.20, length: 0.62, chamferRadius: 0.09))
    tail.geometry?.firstMaterial = paint
    tail.position = SCNVector3(0, 0.88, 0.64)
    tail.eulerAngles = SCNVector3(0.20, 0, 0)
    tiltNode.addChildNode(tail)

    // Tinted aerodynamic windshield
    let shield = SCNNode(geometry: SCNBox(width: 0.38, height: 0.34, length: 0.44, chamferRadius: 0.12))
    shield.geometry?.firstMaterial = glass
    shield.position = SCNVector3(0, 1.00, -0.58)
    shield.eulerAngles = SCNVector3(-0.56, 0, 0)
    tiltNode.addChildNode(shield)

    // Clip-on handlebars
    let bar = SCNNode(geometry: SCNCylinder(radius: 0.024, height: 0.68))
    bar.geometry?.firstMaterial = carbon
    bar.eulerAngles = SCNVector3(0, 0, Float.pi * 0.5)
    bar.position = SCNVector3(0, 0.94, -0.46)
    tiltNode.addChildNode(bar)

    // Dual LED headlights
    let headMat = SCNMaterial()
    headMat.diffuse.contents = UIColor.white
    headMat.emission.contents = UIColor(red: 1.0, green: 0.97, blue: 0.88, alpha: 1)
    let headGeo = SCNBox(width: 0.14, height: 0.08, length: 0.06, chamferRadius: 0.02)
    headGeo.firstMaterial = headMat
    for side in [-0.11 as Float, 0.11 as Float] {
      let hl = SCNNode(geometry: headGeo)
      hl.position = SCNVector3(side, 0.78, -0.94)
      tiltNode.addChildNode(hl)
    }

    // Sleek LED tail / brake light bar
    let tailMat = SCNMaterial()
    tailMat.diffuse.contents = UIColor.red
    tailMat.emission.contents = UIColor(red: 0.9, green: 0.06, blue: 0.06, alpha: 1)
    let tailGeo = SCNBox(width: 0.30, height: 0.07, length: 0.07, chamferRadius: 0.02)
    tailGeo.firstMaterial = tailMat
    brakeLightNode = SCNNode(geometry: tailGeo)
    brakeLightNode.position = SCNVector3(0, 0.94, 0.96)
    tiltNode.addChildNode(brakeLightNode)

    // Dual-layer glowing Nitro flame
    let outerGeo = SCNCone(topRadius: 0.01, bottomRadius: 0.18, height: 1.15)
    let outerMat = SCNMaterial()
    outerMat.diffuse.contents = UIColor(red: 0.15, green: 0.65, blue: 1.0, alpha: 0.85)
    outerMat.emission.contents = UIColor(red: 0.25, green: 0.82, blue: 1.4, alpha: 1)
    outerGeo.firstMaterial = outerMat
    flameOuter = SCNNode(geometry: outerGeo)
    flameOuter.eulerAngles = SCNVector3(Float.pi * 0.5, 0, 0)
    flameOuter.position = SCNVector3(0, 0.46, 1.48)
    flameOuter.isHidden = true
    tiltNode.addChildNode(flameOuter)

    let coreGeo = SCNCone(topRadius: 0.01, bottomRadius: 0.09, height: 0.72)
    let coreMat = SCNMaterial()
    coreMat.diffuse.contents = UIColor.white
    coreMat.emission.contents = UIColor(red: 1.2, green: 1.3, blue: 1.5, alpha: 1)
    coreGeo.firstMaterial = coreMat
    flameCore = SCNNode(geometry: coreGeo)
    flameCore.eulerAngles = SCNVector3(Float.pi * 0.5, 0, 0)
    flameCore.position = SCNVector3(0, 0.46, 1.28)
    flameCore.isHidden = true
    tiltNode.addChildNode(flameCore)

    // Rider in tucked MotoGP posture (leather suit + shoulder pads + arms + legs + helmet + visor)
    let torso = SCNNode(geometry: SCNCapsule(capRadius: 0.185, height: 0.64))
    torso.geometry?.firstMaterial = leather
    torso.position = SCNVector3(0, 1.16, 0.12)
    torso.eulerAngles = SCNVector3(-0.78, 0, 0)
    tiltNode.addChildNode(torso)

    let hump = SCNNode(geometry: SCNCapsule(capRadius: 0.11, height: 0.34))
    hump.geometry?.firstMaterial = accentLeather
    hump.position = SCNVector3(0, 1.30, 0.18)
    hump.eulerAngles = SCNVector3(-0.82, 0, 0)
    tiltNode.addChildNode(hump)

    // Rider arms reaching handlebars
    let armGeo = SCNCapsule(capRadius: 0.068, height: 0.48)
    armGeo.firstMaterial = leather
    for side in [-1.0 as Float, 1.0 as Float] {
      let arm = SCNNode(geometry: armGeo)
      arm.position = SCNVector3(side * 0.24, 1.06, -0.22)
      arm.eulerAngles = SCNVector3(1.15, side * 0.22, side * 0.18)
      tiltNode.addChildNode(arm)

      let shoulder = SCNNode(geometry: SCNSphere(radius: 0.09))
      shoulder.geometry?.firstMaterial = accentLeather
      shoulder.position = SCNVector3(side * 0.21, 1.24, -0.04)
      tiltNode.addChildNode(shoulder)

      // Tucked leg gripping tank
      let leg = SCNNode(geometry: SCNCapsule(capRadius: 0.08, height: 0.46))
      leg.geometry?.firstMaterial = leather
      leg.position = SCNVector3(side * 0.23, 0.72, 0.16)
      leg.eulerAngles = SCNVector3(0.45, 0, side * 0.12)
      tiltNode.addChildNode(leg)
    }

    // Full-face aerodynamic helmet + chrome mirror visor
    let helmet = SCNNode(geometry: SCNSphere(radius: 0.195))
    helmet.geometry?.firstMaterial = paint
    helmet.scale = SCNVector3(0.95, 1.0, 1.16)
    helmet.position = SCNVector3(0, 1.40, -0.18)
    tiltNode.addChildNode(helmet)

    let visor = SCNNode(geometry: SCNSphere(radius: 0.188))
    visor.geometry?.firstMaterial = glass
    visor.scale = SCNVector3(0.96, 0.56, 0.92)
    visor.position = SCNVector3(0, 1.40, -0.26)
    tiltNode.addChildNode(visor)

    // Kick legs (extended during side kick)
    let kickGeo = SCNCapsule(capRadius: 0.085, height: 0.78)
    kickGeo.firstMaterial = leather
    kickLeftLeg = SCNNode(geometry: kickGeo)
    kickLeftLeg.eulerAngles = SCNVector3(0, 0, Float.pi * 0.5)
    kickLeftLeg.position = SCNVector3(-0.62, 0.84, 0.06)
    kickLeftLeg.isHidden = true
    tiltNode.addChildNode(kickLeftLeg)

    kickRightLeg = SCNNode(geometry: kickGeo)
    kickRightLeg.eulerAngles = SCNVector3(0, 0, Float.pi * 0.5)
    kickRightLeg.position = SCNVector3(0.62, 0.84, 0.06)
    kickRightLeg.isHidden = true
    tiltNode.addChildNode(kickRightLeg)

    // Guard aura
    let auraGeo = SCNSphere(radius: 1.05)
    let auraMat = SCNMaterial()
    auraMat.diffuse.contents = UIColor(red: 0.2, green: 0.85, blue: 1.0, alpha: 0.16)
    auraMat.emission.contents = UIColor(red: 0.2, green: 0.9, blue: 1.2, alpha: 0.35)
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

    // Spin wheels proportionally to speed
    wheelSpin -= Float(bike.v * (1.0 / 60.0) / 0.34)
    rearWheelNode.eulerAngles = SCNVector3(wheelSpin, 0, 0)
    frontWheelNode.eulerAngles = SCNVector3(wheelSpin, 0, 0)

    if bike.down > 0 {
      let roll = Float(bike.side) * 1.38
      tiltNode.eulerAngles = SCNVector3(0, Float(bike.side) * 0.35, roll)
      tiltNode.position = SCNVector3(0, 0.12, 0)
    } else {
      let roll = Float(-bike.lean * 0.64)
      let yawSlip = Float(-MotoTrafficMath.clamp(bike.vx / max(10, bike.v), -0.22, 0.22))
      tiltNode.eulerAngles = SCNVector3(0, yawSlip, roll)
      tiltNode.position = SCNVector3(0, 0, 0)
    }

    let showFlame = boosting && bike.down <= 0
    flameOuter.isHidden = !showFlame
    flameCore.isHidden = !showFlame
    if showFlame {
      let flicker = Float(0.85 + 0.32 * sin(time * 52))
      flameOuter.scale = SCNVector3(1, flicker, 1)
      flameCore.scale = SCNVector3(1, flicker * 0.95, 1)
    }

    let kicking = bike.kickUntil > time && bike.down <= 0
    kickLeftLeg.isHidden = !(kicking && bike.kickSide < 0)
    kickRightLeg.isHidden = !(kicking && bike.kickSide > 0)
    guardShieldNode.isHidden = !(bike.guardUntil > time && bike.down <= 0)

    if let tailMat = brakeLightNode.geometry?.firstMaterial {
      tailMat.emission.contents = braking
        ? UIColor(red: 1.6, green: 0.14, blue: 0.10, alpha: 1)
        : UIColor(red: 0.55, green: 0.04, blue: 0.04, alpha: 1)
    }

    let hitFlash = max(0, 1 - (time - bike.hit) * 3.0)
    paintMat.emission.contents = hitFlash > 0.05
      ? UIColor(red: 1.2, green: 0.35, blue: 0.22, alpha: CGFloat(hitFlash * 0.8))
      : UIColor.black
  }
}

final class MotoSceneController {
  let scene = SCNScene()
  let cameraNode = SCNNode()
  private let rootNode = SCNNode()
  private let sunNode = SCNNode()
  private let ambientNode = SCNNode()
  private var bikeVisuals: [MotoBikeVisual] = []
  private var carNodes: [SCNNode] = []
  private var track: MotoTrackGeometry?
  private var course: MotoCourse?
  private var shakeTime: Double = 0
  private var smoothedCamPos: SIMD3<Float>?
  private var smoothedLookAt: SIMD3<Float>?

  init() {
    scene.rootNode.addChildNode(rootNode)

    // HDR Camera with cinematic Bloom
    let cam = SCNCamera()
    cam.zNear = 0.4
    cam.zFar = 560
    cam.fieldOfView = 62
    cam.wantsHDR = true
    cam.wantsExposureAdaptation = false
    cam.exposureOffset = 0.12
    cam.bloomIntensity = 0.42
    cam.bloomThreshold = 0.92
    cam.bloomBlurRadius = 8.0
    cameraNode.camera = cam
    scene.rootNode.addChildNode(cameraNode)

    // Primary directional Sun with real-time 2048px soft shadows
    let sun = SCNLight()
    sun.type = .directional
    sun.intensity = 1350
    sun.color = UIColor(red: 1.0, green: 0.96, blue: 0.88, alpha: 1)
    sun.castsShadow = true
    sun.shadowMode = .deferred
    sun.shadowMapSize = CGSize(width: 2048, height: 2048)
    sun.shadowRadius = 3.5
    sun.shadowSampleCount = 8
    sun.shadowColor = UIColor.black.withAlphaComponent(0.48)
    sun.automaticallyAdjustsShadowProjection = false
    sun.orthographicScale = 42
    sun.zNear = 5
    sun.zFar = 140
    sunNode.light = sun
    sunNode.eulerAngles = SCNVector3(-0.78, 0.56, 0)
    scene.rootNode.addChildNode(sunNode)

    let ambient = SCNLight()
    ambient.type = .ambient
    ambient.intensity = 320
    ambientNode.light = ambient
    scene.rootNode.addChildNode(ambientNode)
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
    let sky = MotoPalette.makeSkyTexture(world: world)
    scene.background.contents = sky
    scene.lightingEnvironment.contents = sky
    scene.lightingEnvironment.intensity = world.isNight ? 0.55 : 1.35

    sunNode.light?.intensity = world.isNight ? 520 : 1450
    sunNode.light?.color = switch world {
    case .city: UIColor(red: 0.65, green: 0.78, blue: 1.0, alpha: 1)
    case .dunes: UIColor(red: 1.0, green: 0.86, blue: 0.64, alpha: 1)
    case .pass: UIColor(red: 0.74, green: 0.82, blue: 0.94, alpha: 1)
    default: UIColor(red: 1.0, green: 0.96, blue: 0.88, alpha: 1)
    }

    scene.fogColor = world.fogColor
    scene.fogStartDistance = 150
    scene.fogEndDistance = 460
    scene.fogDensityExponent = 1.35

    buildGroundPlane(world: world)
    buildRoadAndRails(track: track, world: world)
    buildStartFinishGantries(track: track)
    buildRoadsideScenery(track: track, world: world)

    let totalBikes = 1 + simulation.ais.count
    for i in 0..<totalBikes {
      let color = MotoPalette.bikeColors[i % MotoPalette.bikeColors.count]
      let visual = MotoBikeVisual(color: color)
      rootNode.addChildNode(visual.root)
      bikeVisuals.append(visual)
    }

    for i in 0..<36 {
      let node = makeCarNode(color: MotoPalette.carColors[i % MotoPalette.carColors.count], truck: i % 5 == 0)
      node.isHidden = true
      rootNode.addChildNode(node)
      carNodes.append(node)
    }

    sync(simulation: simulation, controls: MotoControls())
  }

  func loadReplay(stage: MotoReplayStage) {
    for child in rootNode.childNodes { child.removeFromParentNode() }
    bikeVisuals.removeAll()
    carNodes.removeAll()
    smoothedCamPos = nil
    smoothedLookAt = nil
    shakeTime = 0

    let course = stage.course
    let track = stage.geometry
    self.course = course
    self.track = track

    let world = course.world
    let sky = MotoPalette.makeSkyTexture(world: world)
    scene.background.contents = sky
    scene.lightingEnvironment.contents = sky
    scene.lightingEnvironment.intensity = world.isNight ? 0.55 : 1.35

    sunNode.light?.intensity = world.isNight ? 520 : 1450
    sunNode.light?.color = switch world {
    case .city: UIColor(red: 0.65, green: 0.78, blue: 1.0, alpha: 1)
    case .dunes: UIColor(red: 1.0, green: 0.86, blue: 0.64, alpha: 1)
    case .pass: UIColor(red: 0.74, green: 0.82, blue: 0.94, alpha: 1)
    default: UIColor(red: 1.0, green: 0.96, blue: 0.88, alpha: 1)
    }

    scene.fogColor = world.fogColor
    scene.fogStartDistance = 150
    scene.fogEndDistance = 460
    scene.fogDensityExponent = 1.35

    buildGroundPlane(world: world)
    buildRoadAndRails(track: track, world: world)
    buildStartFinishGantries(track: track)
    buildRoadsideScenery(track: track, world: world)

    for i in 0..<stage.seats.count {
      let color = MotoPalette.bikeColors[i % MotoPalette.bikeColors.count]
      let visual = MotoBikeVisual(color: color)
      rootNode.addChildNode(visual.root)
      bikeVisuals.append(visual)
    }

    for i in 0..<36 {
      let node = makeCarNode(color: MotoPalette.carColors[i % MotoPalette.carColors.count], truck: i % 5 == 0)
      node.isHidden = true
      rootNode.addChildNode(node)
      carNodes.append(node)
    }

    syncReplay(stage: stage, time: 0, focusIndex: 0)
  }

  func syncReplay(stage: MotoReplayStage, time: Double, focusIndex: Int) {
    guard let track, let course else { return }
    let focus = min(max(0, focusIndex), max(0, stage.seats.count - 1))
    var focusBike = MotoBikeState(seat: "A", aiIndex: 0, s: 0, x: 0)
    var focusBoosting = false

    for i in 0..<min(stage.seats.count, bikeVisuals.count) {
      let bike = stage.bikeState(seatIndex: i, at: time)
      let flags = stage.flags(seatIndex: i, at: time)
      let braking = (flags & 8) != 0
      let boosting = (flags & 2) != 0
      bikeVisuals[i].update(bike: bike, track: track, time: time, braking: braking, boosting: boosting)
      if i == focus {
        focusBike = bike
        focusBoosting = boosting
      }
    }

    var poolIdx = 0
    let focusS = focusBike.s
    for car in course.traffic {
      let z = MotoTrafficMath.carDistance(car, at: time)
      if z < focusS - 28 || z > focusS + 260 { continue }
      guard poolIdx < carNodes.count else { break }
      let cx = MotoTrafficMath.carLane(car, at: time)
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

    let pt = track.sample(at: focusBike.s)
    let aheadPt = track.sample(at: min(track.length, focusBike.s + 24))
    let bikeWorld = pt.pos + pt.right * Float(focusBike.x)

    let sunFocus = pt.pos + pt.forward * 14
    sunNode.position = SCNVector3(sunFocus.x + 24, sunFocus.y + 44, sunFocus.z + 24)
    sunNode.look(at: SCNVector3(sunFocus.x, sunFocus.y, sunFocus.z))

    let targetCam =
      bikeWorld
      - pt.forward * 7.2
      + SIMD3<Float>(0, 2.95, 0)
      - pt.right * Float(focusBike.lean * 0.4)
    let targetLook =
      aheadPt.pos
      + aheadPt.right * Float(focusBike.x * 0.5)
      + SIMD3<Float>(0, 1.35, 0)

    let camPos: SIMD3<Float>
    let lookAt: SIMD3<Float>
    if let prevCam = smoothedCamPos, let prevLook = smoothedLookAt {
      camPos = simd_mix(prevCam, targetCam, SIMD3<Float>(repeating: 0.22))
      lookAt = simd_mix(prevLook, targetLook, SIMD3<Float>(repeating: 0.26))
    } else {
      camPos = targetCam
      lookAt = targetLook
    }
    smoothedCamPos = camPos
    smoothedLookAt = lookAt
    cameraNode.position = SCNVector3(camPos.x, camPos.y, camPos.z)
    cameraNode.look(at: SCNVector3(lookAt.x, lookAt.y, lookAt.z))

    let speedNorm = max(0, min(1, focusBike.v / 76.0))
    let desiredFov = 58.0 + speedNorm * 15.0 + (focusBoosting ? 4.0 : 0)
    if let cam = cameraNode.camera {
      cam.fieldOfView += (desiredFov - cam.fieldOfView) * 0.12
    }
  }

  func sync(simulation: MotoSimulation, controls: MotoControls) {
    guard let track, let course else { return }
    let t = simulation.time

    if simulation.lastCollisionImpulse > 0.25 {
      shakeTime = max(shakeTime, 0.24)
    }
    if shakeTime > 0 { shakeTime = max(0, shakeTime - 1.0 / 60.0) }

    let braking = controls.brake
    let boosting = !braking && controls.boost && simulation.me.nitro >= 0.5 && simulation.countdown <= 0
    if !bikeVisuals.isEmpty {
      bikeVisuals[0].update(
        bike: simulation.me, track: track, time: t, braking: braking, boosting: boosting)
    }
    for (idx, ai) in simulation.ais.enumerated() where idx + 1 < bikeVisuals.count {
      bikeVisuals[idx + 1].update(bike: ai, track: track, time: t, braking: false, boosting: false)
    }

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

    let me = simulation.me
    let pt = track.sample(at: me.s)
    let aheadPt = track.sample(at: min(track.length, me.s + 24))
    let bikeWorld = pt.pos + pt.right * Float(me.x)

    // Keep directional shadow frustum centered near player
    let sunFocus = pt.pos + pt.forward * 14
    sunNode.position = SCNVector3(sunFocus.x + 24, sunFocus.y + 44, sunFocus.z + 24)
    sunNode.look(at: SCNVector3(sunFocus.x, sunFocus.y, sunFocus.z))

    let targetCam =
      bikeWorld
      - pt.forward * 6.9
      + SIMD3<Float>(0, 2.85, 0)
      - pt.right * Float(me.lean * 0.45)
    let targetLook =
      aheadPt.pos
      + aheadPt.right * Float(me.x * 0.55)
      + SIMD3<Float>(0, 1.32, 0)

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
    let mat = SCNMaterial()
    mat.lightingModel = .physicallyBased

    switch world {
    case .coast:
      ground.reflectivity = 0.28
      mat.diffuse.contents = UIColor(red: 0.06, green: 0.36, blue: 0.58, alpha: 1)
      mat.roughness.contents = 0.18
      mat.metalness.contents = 0.15
    case .forest:
      ground.reflectivity = 0.0
      mat.diffuse.contents = MotoPalette.bundledImage("moto-forest") ?? world.groundColor
      mat.diffuse.wrapS = .repeat
      mat.diffuse.wrapT = .repeat
      mat.diffuse.contentsTransform = SCNMatrix4MakeScale(120, 120, 1)
      mat.roughness.contents = 0.92
    case .dunes:
      ground.reflectivity = 0.0
      mat.diffuse.contents = MotoPalette.bundledImage("moto-sand") ?? world.groundColor
      mat.diffuse.wrapS = .repeat
      mat.diffuse.wrapT = .repeat
      mat.diffuse.contentsTransform = SCNMatrix4MakeScale(100, 100, 1)
      mat.roughness.contents = 0.88
    case .pass:
      ground.reflectivity = 0.06
      mat.diffuse.contents = MotoPalette.bundledImage("moto-cliff") ?? world.groundColor
      mat.diffuse.wrapS = .repeat
      mat.diffuse.wrapT = .repeat
      mat.diffuse.contentsTransform = SCNMatrix4MakeScale(90, 90, 1)
      if let nor = MotoPalette.bundledImage("moto-cliff-normal") {
        mat.normal.contents = nor
        mat.normal.wrapS = .repeat
        mat.normal.wrapT = .repeat
        mat.normal.contentsTransform = SCNMatrix4MakeScale(90, 90, 1)
      }
      mat.roughness.contents = 0.65
    default:
      ground.reflectivity = world == .city ? 0.14 : 0.04
      mat.diffuse.contents = world.groundColor
      mat.roughness.contents = world == .city ? 0.35 : 0.82
    }

    ground.firstMaterial = mat
    let node = SCNNode(geometry: ground)
    node.position = SCNVector3(0, -0.65, 0)
    rootNode.addChildNode(node)
  }

  private func buildRoadAndRails(track: MotoTrackGeometry, world: MotoWorld) {
    let pts = track.samples
    guard pts.count >= 2 else { return }

    // 1. PBR Asphalt ribbon with normal map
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
      let vCoord = CGFloat(pt.s / 20.0)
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
    roadMat.lightingModel = .physicallyBased
    roadMat.diffuse.contents = MotoPalette.makeRoadTexture(isNight: world.isNight)
    roadMat.diffuse.wrapS = .clamp
    roadMat.diffuse.wrapT = .repeat
    if let normalImg = MotoPalette.bundledImage("moto-asphalt-normal") {
      roadMat.normal.contents = normalImg
      roadMat.normal.wrapS = .repeat
      roadMat.normal.wrapT = .repeat
      roadMat.normal.contentsTransform = SCNMatrix4MakeScale(2, 2, 1)
      roadMat.normal.intensity = 0.85
    }
    roadMat.roughness.contents = world == .pass || world == .city ? 0.42 : 0.78
    roadMat.metalness.contents = 0.04
    roadGeo.firstMaterial = roadMat
    rootNode.addChildNode(SCNNode(geometry: roadGeo))

    // 2. Metallic highway W-beam guardrails (upper + lower beam)
    let railMat = MotoPalette.pbrMetal(world.railColor, roughness: 0.30)
    railMat.isDoubleSided = true
    if world == .city {
      railMat.emission.contents = UIColor(red: 0.12, green: 0.72, blue: 1.2, alpha: 0.75)
    }

    for side in [-1.0 as Float, 1.0 as Float] {
      for (yLo, yHi) in [(0.42 as Float, 0.86 as Float), (0.04 as Float, 0.24 as Float)] {
        var rVerts: [SCNVector3] = []
        var rNorms: [SCNVector3] = []
        var rIdx: [Int32] = []
        rVerts.reserveCapacity(pts.count * 2)
        rNorms.reserveCapacity(pts.count * 2)
        rIdx.reserveCapacity((pts.count - 1) * 6)
        for (i, pt) in pts.enumerated() {
          let p = pt.pos + pt.right * (side * 7.58)
          let n = -pt.right * side
          rVerts.append(SCNVector3(p.x, p.y + yLo, p.z))
          rVerts.append(SCNVector3(p.x, p.y + yHi, p.z))
          rNorms.append(SCNVector3(n.x, n.y, n.z))
          rNorms.append(SCNVector3(n.x, n.y, n.z))
          if i > 0 {
            let b = Int32((i - 1) * 2)
            rIdx.append(contentsOf: [b, b + 1, b + 2, b + 1, b + 3, b + 2])
          }
        }
        let railGeo = SCNGeometry(
          sources: [SCNGeometrySource(vertices: rVerts), SCNGeometrySource(normals: rNorms)],
          elements: [SCNGeometryElement(indices: rIdx, primitiveType: .triangles)]
        )
        railGeo.firstMaterial = railMat
        rootNode.addChildNode(SCNNode(geometry: railGeo))
      }
    }
  }

  private func buildStartFinishGantries(track: MotoTrackGeometry) {
    let steel = MotoPalette.pbrMetal(UIColor(white: 0.78, alpha: 1), roughness: 0.28)
    for (s, isFinish) in [(4.0, false), (track.length, true)] {
      let pt = track.sample(at: s)
      let gantry = SCNNode()
      gantry.position = SCNVector3(pt.pos.x, pt.pos.y, pt.pos.z)
      gantry.eulerAngles = SCNVector3(0, -pt.heading, 0)

      let pillarGeo = SCNBox(width: 0.65, height: 7.0, length: 0.65, chamferRadius: 0.08)
      pillarGeo.firstMaterial = steel
      for side in [-8.3 as Float, 8.3 as Float] {
        let p = SCNNode(geometry: pillarGeo)
        p.position = SCNVector3(side, 3.5, 0)
        gantry.addChildNode(p)
      }

      let bannerGeo = SCNBox(width: 17.6, height: 1.5, length: 0.55, chamferRadius: 0.08)
      let bannerMat = MotoPalette.pbrPaint(
        isFinish ? UIColor(red: 0.98, green: 0.78, blue: 0.14, alpha: 1) : UIColor(red: 0.14, green: 0.72, blue: 0.98, alpha: 1),
        metalness: 0.3, roughness: 0.25
      )
      bannerMat.emission.contents = isFinish
        ? UIColor(red: 0.65, green: 0.48, blue: 0.06, alpha: 1)
        : UIColor(red: 0.08, green: 0.36, blue: 0.56, alpha: 1)
      bannerGeo.firstMaterial = bannerMat
      let banner = SCNNode(geometry: bannerGeo)
      banner.position = SCNVector3(0, 6.4, 0)
      gantry.addChildNode(banner)

      rootNode.addChildNode(gantry)
    }
  }

  private func buildRoadsideScenery(track: MotoTrackGeometry, world: MotoWorld) {
    let spacing = world == .coast ? 92.0 : 54.0
    var s = 44.0
    var idx = 0
    while s < track.length - 44 {
      let pt = track.sample(at: s)
      switch world {
      case .coast:
        // Red suspension bridge arch tower + cables + sailboats in bay
        let towerMat = MotoPalette.pbrPaint(UIColor(red: 0.82, green: 0.20, blue: 0.16, alpha: 1), metalness: 0.45, roughness: 0.32)
        let cableMat = MotoPalette.pbrMetal(UIColor(white: 0.76, alpha: 1), roughness: 0.35)
        let arch = SCNNode()
        arch.position = SCNVector3(pt.pos.x, pt.pos.y, pt.pos.z)
        arch.eulerAngles = SCNVector3(0, -pt.heading, 0)

        let colGeo = SCNBox(width: 1.2, height: 21, length: 1.4, chamferRadius: 0.12)
        colGeo.firstMaterial = towerMat
        for side in [-9.4 as Float, 9.4 as Float] {
          let col = SCNNode(geometry: colGeo)
          col.position = SCNVector3(side, 10.0, 0)
          arch.addChildNode(col)
          for dz in [-14.0 as Float, 14.0 as Float] {
            let cable = SCNNode(geometry: SCNCylinder(radius: 0.08, height: 22))
            cable.geometry?.firstMaterial = cableMat
            cable.position = SCNVector3(side, 10.5, dz * 0.5)
            cable.eulerAngles = SCNVector3(dz > 0 ? -0.58 : 0.58, 0, 0)
            arch.addChildNode(cable)
          }
        }
        let crossBeam = SCNNode(geometry: SCNBox(width: 20.0, height: 1.2, length: 1.2, chamferRadius: 0.1))
        crossBeam.geometry?.firstMaterial = towerMat
        crossBeam.position = SCNVector3(0, 18.0, 0)
        arch.addChildNode(crossBeam)
        rootNode.addChildNode(arch)

        // Sailboat off the bridge
        let boatSide: Float = idx % 2 == 0 ? 28.0 : -28.0
        let bp = pt.pos + pt.right * boatSide
        let boat = SCNNode()
        boat.position = SCNVector3(bp.x, -0.4, bp.z)
        let hull = SCNNode(geometry: SCNBox(width: 3.2, height: 1.0, length: 8.5, chamferRadius: 0.45))
        hull.geometry?.firstMaterial = MotoPalette.pbrPaint(.white, metalness: 0.1, roughness: 0.25)
        boat.addChildNode(hull)
        let sail = SCNNode(geometry: SCNPyramid(width: 0.3, height: 11.5, length: 5.5))
        sail.geometry?.firstMaterial = MotoPalette.pbrPaint(
          idx % 2 == 0 ? UIColor(red: 0.92, green: 0.34, blue: 0.18, alpha: 1) : UIColor(red: 0.18, green: 0.72, blue: 0.88, alpha: 1),
          metalness: 0.05, roughness: 0.75, clearCoat: 0
        )
        sail.position = SCNVector3(0, 0.5, 0)
        boat.addChildNode(sail)
        rootNode.addChildNode(boat)

      case .city:
        let poleMat = MotoPalette.pbrMetal(UIColor(white: 0.22, alpha: 1), roughness: 0.35)
        let bulbMat = SCNMaterial()
        bulbMat.diffuse.contents = UIColor.white
        bulbMat.emission.contents = UIColor(red: 0.5, green: 1.1, blue: 1.5, alpha: 1)
        let poleGeo = SCNCylinder(radius: 0.14, height: 8.0)
        poleGeo.firstMaterial = poleMat
        let bulbGeo = SCNBox(width: 1.2, height: 0.22, length: 0.36, chamferRadius: 0.06)
        bulbGeo.firstMaterial = bulbMat
        for side in [-8.6 as Float, 8.6 as Float] {
          let p = pt.pos + pt.right * side
          let pole = SCNNode(geometry: poleGeo)
          pole.position = SCNVector3(p.x, p.y + 4.0, p.z)
          let lamp = SCNNode(geometry: bulbGeo)
          lamp.position = SCNVector3(side > 0 ? -0.6 : 0.6, 4.0, 0)
          pole.addChildNode(lamp)
          rootNode.addChildNode(pole)
        }
        // High-rise glass tower backdrop
        let bSide: Float = idx % 2 == 0 ? 22.0 : -22.0
        let bp = pt.pos + pt.right * bSide
        let h = CGFloat(24 + (idx % 4) * 10)
        let bldg = SCNNode(geometry: SCNBox(width: 12, height: h, length: 12, chamferRadius: 0.2))
        let bMat = MotoPalette.pbrPaint(UIColor(red: 0.08, green: 0.11, blue: 0.18, alpha: 1), metalness: 0.65, roughness: 0.18)
        bMat.emission.contents = UIColor(red: 0.06, green: 0.12, blue: 0.24, alpha: 1)
        bldg.geometry?.firstMaterial = bMat
        bldg.position = SCNVector3(bp.x, Float(h * 0.5) - 1.0, bp.z)
        rootNode.addChildNode(bldg)

      case .forest, .snow:
        let trunkMat = MotoPalette.pbrPaint(UIColor(red: 0.28, green: 0.18, blue: 0.12, alpha: 1), metalness: 0, roughness: 0.9, clearCoat: 0)
        let leafMat = MotoPalette.pbrPaint(
          world == .snow ? UIColor(red: 0.78, green: 0.88, blue: 0.92, alpha: 1) : UIColor(red: 0.11, green: 0.30, blue: 0.15, alpha: 1),
          metalness: 0, roughness: 0.85, clearCoat: 0
        )
        for side in [-11.8 as Float, 11.8 as Float] {
          let p = pt.pos + pt.right * side
          let tree = SCNNode()
          tree.position = SCNVector3(p.x, p.y, p.z)
          let trunk = SCNNode(geometry: SCNCylinder(radius: 0.32, height: 3.0))
          trunk.geometry?.firstMaterial = trunkMat
          trunk.position = SCNVector3(0, 1.5, 0)
          tree.addChildNode(trunk)
          for tier in 0..<3 {
            let r = CGFloat(2.8 - Double(tier) * 0.65)
            let cone = SCNNode(geometry: SCNCone(topRadius: 0.08, bottomRadius: r, height: 3.8))
            cone.geometry?.firstMaterial = leafMat
            cone.position = SCNVector3(0, Float(3.6 + Double(tier) * 2.1), 0)
            tree.addChildNode(cone)
          }
          rootNode.addChildNode(tree)
        }

      case .dunes:
        let rockMat = SCNMaterial()
        rockMat.lightingModel = .physicallyBased
        rockMat.diffuse.contents = MotoPalette.bundledImage("moto-cliff") ?? UIColor(red: 0.68, green: 0.34, blue: 0.20, alpha: 1)
        if let nor = MotoPalette.bundledImage("moto-cliff-normal") {
          rockMat.normal.contents = nor
          rockMat.normal.intensity = 0.9
        }
        rockMat.roughness.contents = 0.88
        let rockGeo = SCNBox(width: 6.5, height: 11.5, length: 6.5, chamferRadius: 1.4)
        rockGeo.firstMaterial = rockMat
        for side in [-15.5 as Float, 15.5 as Float] {
          let p = pt.pos + pt.right * side
          let rock = SCNNode(geometry: rockGeo)
          rock.position = SCNVector3(p.x, p.y + 4.8, p.z)
          rock.eulerAngles = SCNVector3(0, Float(s * 0.04), 0)
          rootNode.addChildNode(rock)
        }

      case .pass:
        let postMat = MotoPalette.pbrPaint(UIColor(red: 0.98, green: 0.78, blue: 0.10, alpha: 1), metalness: 0.2, roughness: 0.3)
        postMat.emission.contents = UIColor(red: 0.55, green: 0.42, blue: 0.02, alpha: 1)
        let postGeo = SCNBox(width: 0.68, height: 1.7, length: 0.18, chamferRadius: 0.05)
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
      idx += 1
    }
  }

  private func makeCarNode(color: UIColor, truck: Bool) -> SCNNode {
    let root = SCNNode()
    let paint = MotoPalette.pbrPaint(color, metalness: 0.45, roughness: 0.18, clearCoat: 1.0)
    let glass = MotoPalette.pbrGlass()
    let rubber = MotoPalette.pbrRubber()
    let chrome = MotoPalette.pbrMetal(UIColor(white: 0.80, alpha: 1), roughness: 0.22)

    let len: CGFloat = truck ? 5.8 : 4.4
    let h: CGFloat = truck ? 2.15 : 0.92
    let bodyGeo = SCNBox(width: 1.98, height: h, length: len, chamferRadius: truck ? 0.14 : 0.22)
    bodyGeo.firstMaterial = paint
    let body = SCNNode(geometry: bodyGeo)
    body.position = SCNVector3(0, Float(h * 0.5 + 0.32), 0)
    root.addChildNode(body)

    if !truck {
      let cabinGeo = SCNBox(width: 1.66, height: 0.62, length: 2.18, chamferRadius: 0.18)
      cabinGeo.firstMaterial = glass
      let cabin = SCNNode(geometry: cabinGeo)
      cabin.position = SCNVector3(0, 1.46, 0.12)
      root.addChildNode(cabin)

      let roofGeo = SCNBox(width: 1.54, height: 0.08, length: 1.52, chamferRadius: 0.04)
      roofGeo.firstMaterial = paint
      let roof = SCNNode(geometry: roofGeo)
      roof.position = SCNVector3(0, 1.76, 0.12)
      root.addChildNode(roof)
    }

    // 4 realistic wheels with chrome rims
    let wheelZ: [Float] = truck ? [-1.9, 1.8] : [-1.36, 1.36]
    for z in wheelZ {
      for side in [-0.94 as Float, 0.94 as Float] {
        let tire = SCNNode(geometry: SCNTorus(ringRadius: 0.26, pipeRadius: 0.10))
        tire.geometry?.firstMaterial = rubber
        tire.eulerAngles = SCNVector3(0, 0, Float.pi * 0.5)
        tire.position = SCNVector3(side, 0.36, z)
        root.addChildNode(tire)

        let rim = SCNNode(geometry: SCNCylinder(radius: 0.19, height: 0.16))
        rim.geometry?.firstMaterial = chrome
        rim.eulerAngles = SCNVector3(0, 0, Float.pi * 0.5)
        rim.position = SCNVector3(side, 0.36, z)
        root.addChildNode(rim)
      }
    }

    // Bright LED headlights
    let headMat = SCNMaterial()
    headMat.diffuse.contents = UIColor.white
    headMat.emission.contents = UIColor(red: 1.3, green: 1.25, blue: 1.05, alpha: 1)
    let headGeo = SCNBox(width: 0.44, height: 0.16, length: 0.08, chamferRadius: 0.03)
    headGeo.firstMaterial = headMat
    for side in [-0.64 as Float, 0.64 as Float] {
      let l = SCNNode(geometry: headGeo)
      l.position = SCNVector3(side, 0.76, Float(-len * 0.5 - 0.02))
      root.addChildNode(l)
    }

    // Full-width glowing red LED taillight bar
    let tailMat = SCNMaterial()
    tailMat.diffuse.contents = UIColor.red
    tailMat.emission.contents = UIColor(red: 1.4, green: 0.10, blue: 0.08, alpha: 1)
    let tailGeo = SCNBox(width: 1.68, height: 0.14, length: 0.08, chamferRadius: 0.03)
    tailGeo.firstMaterial = tailMat
    let tail = SCNNode(geometry: tailGeo)
    tail.position = SCNVector3(0, 0.86, Float(len * 0.5 + 0.02))
    root.addChildNode(tail)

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
    view.antialiasingMode = .multisampling4X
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

// MARK: - Live PBR 3D Lobby Showcase (No Video)

final class MotoLobbyShowcaseRenderer: NSObject, SCNSceneRendererDelegate {
  let controller = MotoSceneController()
  private let sim: MotoSimulation
  private var startTime: TimeInterval?

  override init() {
    let course = MotoCourse(
      world: .coast,
      length: 1400,
      timeLimit: 120,
      weather: "",
      phase: 0,
      bends: [
        MotoBend(start: 80, end: 320, angle: 0.56, safe: 55),
        MotoBend(start: 380, end: 640, angle: -0.68, safe: 52),
        MotoBend(start: 710, end: 980, angle: 0.62, safe: 54),
        MotoBend(start: 1040, end: 1280, angle: -0.48, safe: 56),
      ],
      hills: [
        MotoHill(start: 140, end: 380, height: 7.5),
        MotoHill(start: 540, end: 820, height: 9.0),
        MotoHill(start: 920, end: 1180, height: 6.5),
      ],
      traffic: [
        MotoTrafficCar(s: 140, x: -3.4, v: 22, half: 2.35, kind: "sedan", change: nil, brake: nil, swerve: 0, handling: false, waits: [], impulses: [], kicks: [], tip: nil, origin: -3.4, passing: nil, spill: nil, veer: 0),
        MotoTrafficCar(s: 260, x: 3.6, v: -20, half: 2.35, kind: "sedan", change: nil, brake: nil, swerve: 0, handling: false, waits: [], impulses: [], kicks: [], tip: nil, origin: 3.6, passing: nil, spill: nil, veer: 0),
        MotoTrafficCar(s: 390, x: 1.8, v: 24, half: 2.35, kind: "sedan", change: nil, brake: nil, swerve: 0, handling: false, waits: [], impulses: [], kicks: [], tip: nil, origin: 1.8, passing: nil, spill: nil, veer: 0),
        MotoTrafficCar(s: 520, x: -3.8, v: -21, half: 2.35, kind: "sedan", change: nil, brake: nil, swerve: 0, handling: false, waits: [], impulses: [], kicks: [], tip: nil, origin: -3.8, passing: nil, spill: nil, veer: 0),
        MotoTrafficCar(s: 670, x: 3.2, v: 21, half: 2.35, kind: "sedan", change: nil, brake: nil, swerve: 0, handling: false, waits: [], impulses: [], kicks: [], tip: nil, origin: 3.2, passing: nil, spill: nil, veer: 0),
        MotoTrafficCar(s: 830, x: -2.6, v: -23, half: 2.35, kind: "sedan", change: nil, brake: nil, swerve: 0, handling: false, waits: [], impulses: [], kicks: [], tip: nil, origin: -2.6, passing: nil, spill: nil, veer: 0),
        MotoTrafficCar(s: 980, x: 2.8, v: 20, half: 2.35, kind: "sedan", change: nil, brake: nil, swerve: 0, handling: false, waits: [], impulses: [], kicks: [], tip: nil, origin: 2.8, passing: nil, spill: nil, veer: 0),
      ]
    )
    let dummyTrack = [MotoAISample(s: 0, x: 0, v: 55, flags: 0, kick: 0, vx: 0)]
    let frame = MotoDuelFrame(
      course: course,
      seats: ["A", "B", "C", "D"],
      dt: 0.2,
      ais: [dummyTrack, dummyTrack, dummyTrack],
      gridX: [-0.8, 1.8, -2.2, 0.9]
    )
    self.sim = MotoSimulation(frame: frame)
    self.sim.countdown = 0
    super.init()
    controller.load(simulation: sim)
    updateDemo(elapsed: 0)
  }

  func renderer(_ renderer: SCNSceneRenderer, updateAtTime time: TimeInterval) {
    if startTime == nil { startTime = time }
    updateDemo(elapsed: time - (startTime ?? time))
  }

  private func updateDemo(elapsed: Double) {
    let baseS = 45.0 + (elapsed * 48.0).truncatingRemainder(dividingBy: 1050.0)
    let pt = sim.geometry.sample(at: baseS)
    let curveLean = MotoTrafficMath.clamp(Double(pt.curvature) * 190.0, -0.80, 0.80)

    sim.time = elapsed
    let heroX = -0.6 + sin(elapsed * 0.85) * 1.6
    let heroVx = cos(elapsed * 0.85) * 1.6 * 0.85
    sim.me.s = baseS
    sim.me.x = heroX
    sim.me.v = 60
    sim.me.vx = heroVx
    sim.me.lean = MotoTrafficMath.clamp(curveLean + heroVx * 0.22, -0.92, 0.92)
    sim.me.nitro = 80

    let pack: [(ds: Double, baseX: Double, freq: Double, amp: Double, phase: Double)] = [
      (4.6, 2.1, 0.72, 1.3, 1.2),
      (8.8, -2.4, 0.82, 1.4, 2.5),
      (-3.8, 1.4, 0.95, 1.2, 3.8),
    ]
    for (idx, cfg) in pack.enumerated() where idx < sim.ais.count {
      let x = cfg.baseX + sin(elapsed * cfg.freq + cfg.phase) * cfg.amp
      let vx = cos(elapsed * cfg.freq + cfg.phase) * cfg.amp * cfg.freq
      sim.ais[idx].s = baseS + cfg.ds
      sim.ais[idx].x = x
      sim.ais[idx].v = 60
      sim.ais[idx].vx = vx
      sim.ais[idx].lean = MotoTrafficMath.clamp(curveLean + vx * 0.22, -0.92, 0.92)
    }

    var ctrl = MotoControls()
    ctrl.boost = sin(elapsed * 1.35) > 0.25
    controller.sync(simulation: sim, controls: ctrl)
  }
}

struct MotoLobbyShowcaseView: UIViewRepresentable {
  let active: Bool

  func makeCoordinator() -> MotoLobbyShowcaseRenderer {
    MotoLobbyShowcaseRenderer()
  }

  func makeUIView(context: Context) -> SCNView {
    let view = SCNView()
    view.scene = context.coordinator.controller.scene
    view.pointOfView = context.coordinator.controller.cameraNode
    view.delegate = context.coordinator
    view.backgroundColor = .black
    view.antialiasingMode = .multisampling4X
    view.preferredFramesPerSecond = 60
    view.rendersContinuously = active
    view.isPlaying = active
    view.isUserInteractionEnabled = false
    return view
  }

  func updateUIView(_ uiView: SCNView, context: Context) {
    if uiView.isPlaying != active {
      uiView.isPlaying = active
      uiView.rendersContinuously = active
    }
  }
}

