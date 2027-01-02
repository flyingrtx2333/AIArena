import SceneKit
import SwiftUI
import UIKit

private final class MotoBikeVisual {
  let root = SCNNode()
  private let frame = SCNNode()
  private let rear = SCNNode()
  private let front = SCNNode()
  private let joints = (0..<16).map { _ in SCNNode() }
  private let poses: [String: [MotoJoint]]
  private let brake = SCNNode()
  private let jets = [SCNNode(), SCNNode()]
  private let lamp = SCNMaterial()
  private let finish: SCNMaterial?
  private var brakeOn = false

  init(pack: MotoPack, rider: Int) {
    poses = pack.poses
    root.addChildNode(frame)
    rear.simdPosition = SIMD3(0, 0.328, 0.72)
    front.simdPosition = SIMD3(0, 0.328, -0.74)
    for node in joints + [rear, front] { frame.addChildNode(node) }
    var materials: [String: SCNMaterial] = [:]
    for part in pack.parts {
      let mesh = part.mesh
      let geo = part.geometry()
      if !mesh.map.isEmpty {
        if materials[mesh.map] == nil { materials[mesh.map] = mesh.material(rider: rider) }
        geo.firstMaterial = materials[mesh.map]
      } else {
        geo.firstMaterial = mesh.material()
      }
      let node = SCNNode(geometry: geo)
      switch mesh.part {
      case "rear": rear.addChildNode(node)
      case "front": front.addChildNode(node)
      case "body": frame.addChildNode(node)
      default:
        if let index = Int(mesh.part.dropFirst(5)), joints.indices.contains(index) {
          joints[index].addChildNode(node)
        }
      }
    }

    finish = materials["finish"]

    // Contact shadows remain under the tyres as the frame banks.
    for (w, h, z) in [(1.65, 3.21, 0.0), (0.48, 0.87, 0.72), (0.48, 0.87, -0.74)] {
      let plane = SCNPlane(width: w, height: h)
      let shadow = SCNMaterial()
      shadow.lightingModel = .constant
      shadow.diffuse.contents = UIColor.black
      shadow.transparent.contents = MotoPalette.image("halo")
      shadow.transparencyMode = .aOne
      shadow.transparency = z == 0 ? 0.8 : 0.96
      shadow.writesToDepthBuffer = false
      plane.firstMaterial = shadow
      let contact = SCNNode(geometry: plane)
      contact.eulerAngles.x = -.pi / 2
      contact.simdPosition = SIMD3(0, 0.018, Float(z))
      contact.castsShadow = false
      root.addChildNode(contact)
    }
    lamp.lightingModel = .constant
    lamp.diffuse.contents = UIColor.red
    lamp.transparent.contents = MotoPalette.image("halo")
    lamp.transparencyMode = .aOne
    lamp.transparency = 0.062
    lamp.blendMode = .add
    lamp.writesToDepthBuffer = false
    brake.geometry = SCNPlane(width: 0.64, height: 0.29)
    brake.geometry?.firstMaterial = lamp
    brake.simdPosition = SIMD3(0, 0.94, 0.99)
    brake.castsShadow = false
    frame.addChildNode(brake)
    for (i, jet) in jets.enumerated() {
      let sign: Float = i == 0 ? -1 : 1
      jet.simdPosition = SIMD3(sign * 0.272, 0.54, 0.814)
      jet.simdOrientation = simd_quatf(
        from: SIMD3(0, 1, 0), to: simd_normalize(SIMD3(-sign * 0.014, 0.176, 0.435)))
      for (r, h, color) in [(0.047, 0.39, 0x187bff), (0.031, 0.24, 0x9bf6ff)] {
        let cone = SCNCone(topRadius: 0.002, bottomRadius: r, height: h)
        let fire = SCNMaterial()
        fire.lightingModel = .constant
        fire.diffuse.contents = MotoPalette.rgb(color)
        fire.blendMode = .add
        fire.writesToDepthBuffer = false
        cone.firstMaterial = fire
        let node = SCNNode(geometry: cone)
        node.position.y = Float(h / 2)
        node.castsShadow = false
        jet.addChildNode(node)
      }
      frame.addChildNode(jet)
    }
  }

  func update(
    _ bike: MotoBikeState, track: MotoTrackGeometry, time: Double, braking: Bool, boosting: Bool
  ) {
    let p = track.sample(at: bike.s)
    root.simdPosition = p.pos + p.right * Float(bike.x)
    let yaw = Float(MotoTrafficMath.clamp(atan2(bike.vx, max(4, bike.v)), -0.36, 0.36))
    root.eulerAngles = SCNVector3(p.pitch, -p.heading - yaw, 0)
    let lateral = bike.ax + Double(p.curvature) * bike.v * bike.v
    let bank =
      -Float(MotoTrafficMath.clamp(atan2(lateral, 9.81), -0.78, 0.78)) * Float(min(1, bike.v / 6))
    let down = bike.down > 0
    let roll = down ? -Float(bike.side) * 1.22 : bank
    let shock = Float(max(0, 1 - (time - bike.hit) * 2.8))
    let pitch: Float = down ? 0 : (braking ? -0.036 : boosting ? 0.05 : 0.006) + shock * 0.056
    frame.eulerAngles = SCNVector3(pitch, 0, roll)
    frame.position.y = down ? 0.26 : 0.069 * (1 - cos(roll)) + 0.73 * abs(sin(pitch))
    let spin = -Float(bike.s / 0.328)
    rear.eulerAngles.x = spin
    front.eulerAngles = SCNVector3(spin, -Float(atan2(1.46 * lateral, max(16, bike.v * bike.v))), 0)
    if brakeOn != braking {
      brakeOn = braking
      lamp.transparency = braking ? 0.352 : 0.062
      finish?.setValue(braking ? Float(1) : Float(0), forKey: "braking")
    }
    for (i, jet) in jets.enumerated() {
      jet.isHidden = !boosting || down
      if !jet.isHidden { jet.scale.y = Float(0.88 + 0.17 * sin(time * 56 + Double(i) * 2)) }
    }
    guard let base = poses["ride"], let turn = poses[bank > 0 ? "left" : "right"] else { return }
    let kicking = bike.kickUntil > time && !down
    let action =
      kicking
      ? poses[bike.kickSide < 0 ? "kickL" : "kickR"]
      : bike.guardUntil > time ? poses["guard"] : poses["tuck"]
    let mix: Float =
      kicking
      ? min(1, Float(bike.kickUntil - time) * 12)
      : bike.guardUntil > time || boosting ? 1 : Float(max(0, min(0.56, (bike.v - 42) / 45)))
    for i in joints.indices {
      var joint = base[i]
      joint.blend(turn[i], abs(bank) / 0.78)
      if let action, mix > 0 { joint.blend(action[i], mix) }
      let node = joints[i]
      node.simdPosition = joint.position
      node.simdOrientation = joint.orientation
      node.simdScale = joint.scale
    }
  }
}

enum MotoCamera: String, CaseIterable {
  case chase, pack, front, aerial

  var title: String {
    switch self {
    case .chase: tr("追车", "Chase")
    case .pack: tr("车阵", "Pack")
    case .front: tr("迎面", "Front")
    case .aerial: tr("航拍", "Aerial")
    }
  }
}

final class MotoSceneController {
  let scene = SCNScene()
  let cameraNode = SCNNode()
  private let rootNode = SCNNode()
  private let sunNode = SCNNode()
  private let ambientNode = SCNNode()
  private var bikes: [MotoBikeVisual] = []
  private var carNodes: [Int: SCNNode] = [:]
  private var road: MotoRoad?
  private var sunDirection = SIMD3<Float>(0, 1, 0)
  private var weather: MotoWeather?
  private let headlamp = SCNNode()
  private var lastCamera: (MotoBikeState, MotoTrackGeometry, Float)?
  private var replay = false
  var mode = MotoCamera.chase
  var viewport = CGSize(width: 800, height: 600) {
    didSet {
      if viewport != oldValue, let (hero, track, lift) = lastCamera {
        positionCamera(hero, track: track, lift: lift)
      }
    }
  }
  var reducedMotion = false

  init() {
    scene.rootNode.addChildNode(rootNode)
    let cam = SCNCamera()
    cam.zNear = 0.075
    cam.zFar = 620
    cam.projectionDirection = .vertical
    cam.wantsHDR = true
    cam.wantsExposureAdaptation = false
    cam.bloomIntensity = 0.16
    cam.bloomThreshold = 1.1
    cam.bloomBlurRadius = 6
    cameraNode.camera = cam
    scene.rootNode.addChildNode(cameraNode)
    let sun = SCNLight()
    sun.type = .directional
    sun.castsShadow = true
    sun.shadowMode = .deferred
    sun.shadowMapSize = CGSize(width: 1536, height: 1536)
    sun.shadowRadius = 2
    sun.shadowSampleCount = 4
    sun.shadowColor = UIColor.black.withAlphaComponent(0.7)
    sun.automaticallyAdjustsShadowProjection = false
    sun.orthographicScale = 38
    sun.zNear = 1
    sun.zFar = 226
    sunNode.light = sun
    scene.rootNode.addChildNode(sunNode)
    let ambient = SCNLight()
    ambient.type = .ambient
    ambientNode.light = ambient
    scene.rootNode.addChildNode(ambientNode)
  }

  private func load(course: MotoCourse, track: MotoTrackGeometry, count: Int) {
    for child in rootNode.childNodes { child.removeFromParentNode() }
    bikes.removeAll()
    carNodes.removeAll()
    let world = course.world
    let sky = MotoPalette.image("sky-" + world.rawValue)
    scene.background.contents = sky
    scene.lightingEnvironment.contents = sky
    scene.lightingEnvironment.intensity = world.isNight ? 0.94 : 0.65
    weather = MotoWeather(course: course)
    if let weather { rootNode.addChildNode(weather.node) }
    if world.isNight {
      let light = SCNLight()
      light.type = .spot
      light.color = MotoPalette.rgb(0xe4f0ff)
      light.intensity = 1450
      light.spotInnerAngle = 23
      light.spotOuterAngle = 66
      light.attenuationStartDistance = 3
      light.attenuationEndDistance = 35
      headlamp.light = light
      rootNode.addChildNode(headlamp)
    }
    let light: (SIMD3<Float>, Int, CGFloat, Int, Int, CGFloat) =
      switch world {
      case .coast: (SIMD3(0.72, 0.79, 0.14), 0xffefcf, 1560, 0xaddefe, 0xc0dfed, 370)
      case .city: (SIMD3(0.51, 0.58, 0.8), 0x98c2ff, 815, 0x8d9eda, 0x37436b, 194)
      case .forest: (SIMD3(-0.41, 0.53, -0.75), 0xfff1d5, 1320, 0xddeefa, 0xb3c2bc, 214)
      case .pass: (SIMD3(-0.71, 0.69, -0.2), 0xa3bee5, 720, 0xb5c7de, 0x738298, 158)
      case .snow: (SIMD3(0.51, 0.63, 0.42), 0xf1f7ff, 860, 0xe5edff, 0xd7e6fc, 207)
      case .dunes: (SIMD3(-0.74, 0.27, -0.67), 0xffae66, 1730, 0xcaceff, 0xf8c2a0, 255)
      }
    sunDirection = simd_normalize(light.0)
    sunNode.light?.intensity = light.2
    sunNode.light?.color = MotoPalette.rgb(light.1)
    ambientNode.light?.color = MotoPalette.rgb(light.3)
    ambientNode.light?.intensity = world == .city ? 580 : world.isNight ? 395 : 260
    scene.fogColor = MotoPalette.rgb(light.4)
    cameraNode.camera?.contrast = world.isNight ? 0 : 0.10
    scene.fogStartDistance = 24
    scene.fogEndDistance = light.5
    scene.fogDensityExponent = 1.45
    let road = MotoRoad(course: course, track: track)
    self.road = road
    rootNode.addChildNode(road.root)
    if let pack = MotoPack("racer") {
      for i in 0..<count {
        let bike = MotoBikeVisual(pack: pack, rider: i % 8)
        rootNode.addChildNode(bike.root)
        bikes.append(bike)
      }
    }
    var prototypes: [String: SCNNode] = [:]
    for (i, car) in course.traffic.enumerated() {
      let id = car.asset
      if prototypes[id] == nil { prototypes[id] = MotoPack(id)?.model() }
      guard let node = prototypes[id]?.clone() else { continue }
      if id.hasPrefix("car"), let shell = node.childNode(withName: "paint", recursively: false),
        let geometry = shell.geometry?.copy() as? SCNGeometry,
        let paint = geometry.firstMaterial?.copy() as? SCNMaterial
      {
        paint.diffuse.contents = MotoPalette.carColors[car.paint % MotoPalette.carColors.count]
        geometry.firstMaterial = paint
        shell.geometry = geometry
      }
      node.isHidden = true
      rootNode.addChildNode(node)
      carNodes[i] = node
    }
  }

  func load(simulation: MotoSimulation) {
    load(
      course: simulation.frame.course, track: simulation.geometry, count: simulation.ais.count + 1)
    sync(simulation: simulation, controls: MotoControls())
  }

  func loadReplay(stage: MotoReplayStage) {
    replay = true
    load(course: stage.course, track: stage.geometry, count: stage.seats.count)
    syncReplay(stage: stage, time: 0, focusIndex: 0)
  }

  func syncReplay(stage: MotoReplayStage, time: Double, focusIndex: Int) {
    let riders = stage.seats.indices.map { stage.bikeState(seatIndex: $0, at: time) }
    update(riders, focus: focusIndex, track: stage.geometry, course: stage.course, time: time) {
      i in
      let flags = stage.flags(seatIndex: i, at: time)
      return (flags & 8 != 0, flags & 2 != 0)
    }
  }

  func sync(simulation: MotoSimulation, controls: MotoControls) {
    update(
      [simulation.me] + simulation.ais, focus: 0, track: simulation.geometry,
      course: simulation.frame.course, time: simulation.time
    ) { i in
      (
        i == 0 && controls.brake,
        i == 0 && controls.boost && !controls.brake && simulation.me.nitro >= 0.5
      )
    }
  }

  private func update(
    _ riders: [MotoBikeState], focus: Int, track: MotoTrackGeometry, course: MotoCourse,
    time: Double, controls: (Int) -> (Bool, Bool)
  ) {
    guard riders.indices.contains(focus) else { return }
    let hero = riders[focus]
    let s = hero.s
    let x = hero.x
    road?.follow(s, reverse: mode == .front)
    let point = track.sample(at: s)
    let anchor = point.pos + point.right * Float(x)
    sunNode.simdPosition = anchor + sunDirection * 113
    sunNode.simdLook(at: anchor)
    var lift: Float = 0
    let lag = MotoTrafficMath.clamp(-hero.vx * 0.14, -0.68, 0.68)
    let boom = x * 0.94 + lag * 0.33
    for (i, bike) in bikes.enumerated() where riders.indices.contains(i) {
      let rider = riders[i]
      let d = s - rider.s
      bike.root.isHidden = mode == .front ? d > 230 || d < -10 : d > 40 || d < -235
      if bike.root.isHidden { continue }
      let (brake, boost) = controls(i)
      bike.update(rider, track: track, time: time, braking: brake, boosting: boost)
      if d > 0.65 && d < 8.6 {
        let across = x + (boom - x) * min(1, d / 4.7)
        let center = 1 - simd_smoothstep(0.3, 1.55, Float(abs(rider.x - across)))
        lift = max(
          lift,
          center * simd_smoothstep(0.65, 2.8, Float(d)) * (1 - simd_smoothstep(5.3, 8.6, Float(d))))
      }
    }
    for (i, car) in course.traffic.enumerated() {
      guard let node = carNodes[i] else { continue }
      let z = MotoTrafficMath.carDistance(car, at: time)
      let lane = MotoTrafficMath.carLane(car, at: time)
      let hidden =
        mode == .front
        ? z < s - 245 || z > s + 20
        : z < s - 35 || z > s + 260
          || (mode == .chase && z < s && z > s - 7 && abs(x - lane) < 1.27)
      if node.isHidden != hidden { node.isHidden = hidden }
      if hidden { continue }
      let p = track.sample(at: z)
      node.simdPosition = p.pos + p.right * Float(lane)
      let reverse = car.asset.hasPrefix("car") ? car.v > 0 : car.v < 0
      node.eulerAngles = SCNVector3(
        reverse ? -p.pitch : p.pitch, -p.heading + (reverse ? .pi : 0), 0)
    }
    lastCamera = (hero, track, lift)
    positionCamera(hero, track: track, lift: lift)
    weather?.update(eye: cameraNode.simdPosition, time: time, reduced: reducedMotion)
    if course.world.isNight {
      headlamp.simdPosition = track.worldPosition(s: s + 1.2, laneX: x, yOffset: 0.94)
      headlamp.simdLook(at: track.worldPosition(s: s + 8.2, laneX: x))
    }
  }

  private func positionCamera(_ hero: MotoBikeState, track: MotoTrackGeometry, lift: Float) {
    let s = hero.s
    let x = hero.x
    let boom = x * 0.94 + MotoTrafficMath.clamp(-hero.vx * 0.14, -0.68, 0.68) * 0.33
    let point = track.sample(at: s)
    // scene.js chase camera. Derive the transform from the race clock so a
    // seek or rider change never eases through the intervening kilometres.
    let narrow = viewport.width < viewport.height * 0.93
    let distance =
      (narrow ? 4.34 : viewport.height < 500 ? 5.22 : 4.58) + min(1, hero.v / 70) * 0.26
    var fov: Double = narrow ? 67 : 52
    let aim: SIMD3<Float>
    switch mode {
    case .chase:
      cameraNode.simdPosition = track.worldPosition(
        s: s - distance, laneX: boom, yOffset: 1.73 + 1.42 * lift)
      aim = track.worldPosition(
        s: s + 9, laneX: x * 0.82, yOffset: (narrow ? 0.56 : replay ? -0.47 : 0.93) - (narrow ? 2.42 : 1.28) * lift)
      fov += max(0, hero.v - 42) * 0.155
    case .pack:
      cameraNode.simdPosition = track.worldPosition(s: s - 9, laneX: x * 0.53, yOffset: 5.16)
      aim = track.worldPosition(s: s + 8, laneX: x * 0.28, yOffset: 0.35)
    case .front:
      cameraNode.simdPosition = track.worldPosition(s: s + 4.65, laneX: x - 0.61, yOffset: 1.27)
      aim = track.worldPosition(s: s - 0.8, laneX: x, yOffset: 0.89)
      fov += 3
    case .aerial:
      cameraNode.simdPosition = track.worldPosition(s: s - 16, laneX: x * 0.36, yOffset: 22)
      aim = track.worldPosition(s: s + 6, laneX: x * 0.2)
    }
    cameraNode.simdLook(at: aim, up: SIMD3(0, 1, 0), localFront: SIMD3(0, 0, -1))
    if !reducedMotion && mode == .chase {
      cameraNode.simdLocalRotate(
        by: simd_quatf(angle: point.curvature * 3.75, axis: SIMD3(0, 0, 1)))
    }
    cameraNode.camera?.fieldOfView = fov
  }
}

final class MotoViewport: SCNView {
  weak var controller: MotoSceneController?
  override func layoutSubviews() {
    super.layoutSubviews()
    if !bounds.isEmpty { controller?.viewport = bounds.size }
  }
}

struct MotoSceneView: UIViewRepresentable {
  let controller: MotoSceneController

  func makeUIView(context: Context) -> SCNView {
    let view = MotoViewport()
    view.controller = controller
    view.scene = controller.scene
    view.pointOfView = controller.cameraNode
    view.backgroundColor = .black
    view.antialiasingMode = .multisampling4X
    view.preferredFramesPerSecond = 60
    view.rendersContinuously = true
    view.isPlaying = true
    view.isUserInteractionEnabled = false
    return view
  }

  func updateUIView(_ uiView: SCNView, context: Context) {
    controller.reducedMotion = context.environment.accessibilityReduceMotion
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
      ctx.stroke(
        path, with: .color(.white.opacity(0.35)),
        style: StrokeStyle(lineWidth: 2.4, lineCap: .round, lineJoin: .round))

      for (idx, s) in aiS.enumerated() {
        let pt = geometry.minimapPosition(s: s)
        let p = CGPoint(x: pad + CGFloat(pt.x) * w, y: pad + CGFloat(pt.y) * h)
        let color = Color(MotoPalette.bikeColors[(idx + 1) % MotoPalette.bikeColors.count])
        ctx.fill(
          Path(ellipseIn: CGRect(x: p.x - 3, y: p.y - 3, width: 6, height: 6)), with: .color(color))
      }

      let myPt = geometry.minimapPosition(s: playerS)
      let mp = CGPoint(x: pad + CGFloat(myPt.x) * w, y: pad + CGFloat(myPt.y) * h)
      ctx.fill(
        Path(ellipseIn: CGRect(x: mp.x - 4.2, y: mp.y - 4.2, width: 8.4, height: 8.4)),
        with: .color(.white))
      ctx.fill(
        Path(ellipseIn: CGRect(x: mp.x - 2.8, y: mp.y - 2.8, width: 5.6, height: 5.6)),
        with: .color(.red))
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
        MotoTrafficCar(
          s: 140, x: -3.4, v: 22, half: 2.35, kind: "sedan", change: nil, brake: nil, swerve: 0,
          handling: false, waits: [], impulses: [], kicks: [], tip: nil, origin: -3.4, passing: nil,
          spill: nil, veer: 0),
        MotoTrafficCar(
          s: 260, x: 3.6, v: -20, half: 2.35, kind: "sedan", change: nil, brake: nil, swerve: 0,
          handling: false, waits: [], impulses: [], kicks: [], tip: nil, origin: 3.6, passing: nil,
          spill: nil, veer: 0),
        MotoTrafficCar(
          s: 390, x: 1.8, v: 24, half: 2.35, kind: "sedan", change: nil, brake: nil, swerve: 0,
          handling: false, waits: [], impulses: [], kicks: [], tip: nil, origin: 1.8, passing: nil,
          spill: nil, veer: 0),
        MotoTrafficCar(
          s: 520, x: -3.8, v: -21, half: 2.35, kind: "sedan", change: nil, brake: nil, swerve: 0,
          handling: false, waits: [], impulses: [], kicks: [], tip: nil, origin: -3.8, passing: nil,
          spill: nil, veer: 0),
        MotoTrafficCar(
          s: 670, x: 3.2, v: 21, half: 2.35, kind: "sedan", change: nil, brake: nil, swerve: 0,
          handling: false, waits: [], impulses: [], kicks: [], tip: nil, origin: 3.2, passing: nil,
          spill: nil, veer: 0),
        MotoTrafficCar(
          s: 830, x: -2.6, v: -23, half: 2.35, kind: "sedan", change: nil, brake: nil, swerve: 0,
          handling: false, waits: [], impulses: [], kicks: [], tip: nil, origin: -2.6, passing: nil,
          spill: nil, veer: 0),
        MotoTrafficCar(
          s: 980, x: 2.8, v: 20, half: 2.35, kind: "sedan", change: nil, brake: nil, swerve: 0,
          handling: false, waits: [], impulses: [], kicks: [], tip: nil, origin: 2.8, passing: nil,
          spill: nil, veer: 0),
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
