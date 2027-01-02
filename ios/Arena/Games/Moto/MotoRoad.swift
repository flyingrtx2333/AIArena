import SceneKit
import UIKit

// The exported verge is in road coordinates. Only a few 96 m sectors are
// resident even on endurance tracks. A seek rebuilds the new window directly.
final class MotoRoad {
  let root = SCNNode()
  private let course: MotoCourse
  private let track: MotoTrackGeometry
  private var sectors: [Int: [MotoPart]] = [:]
  private var visible: [Int: SCNNode] = [:]
  private var previous: ClosedRange<Int>?
  private var signs: [Int: SCNMaterial] = [:]
  private let pavement = SCNMaterial()
  private let steel = SCNMaterial()
  private let reflector = SCNMaterial()

  init(course: MotoCourse, track: MotoTrackGeometry) {
    self.course = course
    self.track = track
    let world = course.world
    let terrain = world == .pass ? "forest" : world.rawValue
    if let pack = MotoPack(terrain) {
      sectors = Dictionary(grouping: pack.parts) { Int($0.mesh.part) ?? 0 }
    }
    let type = world == .snow ? "snow" : world.isNight ? "wet" : "dry"
    pavement.lightingModel = .physicallyBased
    pavement.diffuse.contents = MotoPalette.image("road-" + type)
    pavement.normal.contents = MotoPalette.image("asphalt-normal")
    pavement.normal.contentsTransform = SCNMatrix4MakeScale(3.5, 13, 1)
    pavement.normal.intensity = world.isNight ? 0.36 : 0.62
    for channel in [pavement.normal, pavement.diffuse] {
      channel.wrapS = .repeat
      channel.wrapT = .repeat
      channel.mipFilter = .linear
      channel.maxAnisotropy = 12
    }
    pavement.roughness.contents = world.isNight ? 0.24 : 0.76
    pavement.metalness.contents = world.isNight ? 0.16 : 0.025
    steel.lightingModel = .physicallyBased
    steel.isDoubleSided = true
    steel.diffuse.contents = MotoPalette.rgb(0xacaeb1)
    steel.metalness.contents = 0.69
    steel.roughness.contents = 0.39
    reflector.lightingModel = .constant
    reflector.diffuse.contents = MotoPalette.rgb(0xff9c32)
    if let gate = MotoPack("finish")?.model() {
      let point = track.sample(at: course.length)
      gate.simdPosition = point.pos
      gate.eulerAngles.y = -point.heading
      root.addChildNode(gate)
    }
    if world == .coast {
      // A fixed surface keeps the water normals in world space at sector changes.
      let span = CGFloat(course.length) + 1500
      let water = SCNPlane(width: span, height: span)
      let sea = SCNMaterial()
      sea.lightingModel = .physicallyBased
      sea.diffuse.contents = MotoPalette.rgb(0x12707f)
      sea.roughness.contents = 0.23
      sea.normal.contents = MotoPalette.image("asphalt-normal")
      sea.normal.intensity = 0.12
      sea.normal.wrapS = .repeat
      sea.normal.wrapT = .repeat
      let repeats = Float(span) / 36
      sea.normal.contentsTransform = SCNMatrix4MakeScale(repeats, repeats, 1)
      water.firstMaterial = sea
      let seaNode = SCNNode(geometry: water)
      let center = track.sample(at: course.length / 2).pos
      seaNode.simdPosition = SIMD3(center.x, -6, center.z)
      seaNode.eulerAngles.x = -.pi / 2
      seaNode.castsShadow = false
      root.addChildNode(seaNode)
    }
  }

  func follow(_ distance: Double, reverse: Bool) {
    let current = Int(floor(min(track.length, max(0, distance)) / 96))
    let first = max(-1, current - (reverse ? 3 : 1))
    let range = first...(current + (reverse ? 1 : 3))
    guard range != previous else { return }
    previous = range
    for (index, node) in visible where !range.contains(index) {
      node.removeFromParentNode()
      visible[index] = nil
    }
    for index in range where visible[index] == nil {
      let section = SCNNode()
      let start = index * 96
      let tile = (index + 6) % 6
      let offset = start - tile * 96
      for part in sectors[tile] ?? [] {
        let geo = part.geometry(bend(part.vertices, offset: offset))
        geo.firstMaterial = part.mesh.material()
        let node = SCNNode(geometry: geo)
        node.castsShadow = !part.mesh.unlit && !part.mesh.cutout
        section.addChildNode(node)
      }
      ribbon(section, start: start)
      rails(section, start: start)
      if course.world == .coast && tile == 0 { cables(section, at: Double(start + 95)) }
      visible[index] = section
      root.addChildNode(section)
    }
  }

  private func bend(_ vertices: Data, offset: Int) -> Data {
    var buffer = vertices
    let points = track.samples
    buffer.withUnsafeMutableBytes { bytes in
      let v = bytes.bindMemory(to: Float.self)
      for j in stride(from: 0, to: v.count, by: 11) {
        let s = min(Float(points.count - 1), max(0, Float(offset + 100) - v[j + 2]))
        let i = min(Int(s), points.count - 2)
        let a = points[i]
        let b = points[i + 1]
        let f = s - Float(i)
        let right = a.right + (b.right - a.right) * f
        let p = a.pos + (b.pos - a.pos) * f + right * v[j]
        let nx = v[j + 3]
        let nz = v[j + 5]
        v[j] = p.x
        v[j + 1] += p.y
        v[j + 2] = p.z
        v[j + 3] = nx * right.x - nz * right.z
        v[j + 5] = nz * right.x + nx * right.z
      }
    }
    return buffer
  }

  private func ribbon(_ section: SCNNode, start: Int) {
    var vertices: [SCNVector3] = []
    var normals: [SCNVector3] = []
    var uv: [CGPoint] = []
    var indices: [UInt16] = []
    for s in stride(from: start, through: start + 96, by: 2) {
      let point = track.sample(at: Double(s))
      let up = simd_cross(point.right, point.forward)
      let i = UInt16(vertices.count)
      for side: Float in [-1, 1] {
        vertices.append(SCNVector3(point.pos + point.right * side * 7))
        normals.append(SCNVector3(up))
        uv.append(CGPoint(x: side < 0 ? 0 : 1, y: 1 - CGFloat(s) / 52))
      }
      if i >= 2 { indices += [i - 2, i - 1, i, i, i - 1, i + 1] }
    }
    let geo = SCNGeometry(
      sources: [.init(vertices: vertices), .init(normals: normals), .init(textureCoordinates: uv)],
      elements: [SCNGeometryElement(indices: indices, primitiveType: .triangles)])
    geo.firstMaterial = pavement
    let node = SCNNode(geometry: geo)
    node.castsShadow = false
    section.addChildNode(node)
  }

  private func cables(_ section: SCNNode, at s: Double) {
    var vertices: [SCNVector3] = []
    for x in [-9.22, 9.22] {
      for gap in stride(from: 10.0, through: 60, by: 7) {
        for side in [-1.0, 1] {
          vertices.append(
            SCNVector3(track.worldPosition(s: s, laneX: x, yOffset: Float(21 + gap * 0.27))))
          vertices.append(
            SCNVector3(track.worldPosition(s: s + gap * side, laneX: x, yOffset: 1.2)))
        }
      }
    }
    let geo = SCNGeometry(
      sources: [.init(vertices: vertices)],
      elements: [
        SCNGeometryElement(indices: Array(0..<UInt16(vertices.count)), primitiveType: .line)
      ])
    let cable = SCNMaterial()
    cable.lightingModel = .constant
    cable.diffuse.contents = MotoPalette.rgb(0xdadfe5)
    geo.firstMaterial = cable
    section.addChildNode(SCNNode(geometry: geo))
  }

  // Match road.js chevrons, placing them on the outside of each actual bend.
  private func chevron(_ side: Int) -> SCNMaterial {
    if let material = signs[side] { return material }
    let material = SCNMaterial()
    material.lightingModel = .constant
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    material.diffuse.contents = UIGraphicsImageRenderer(
      size: CGSize(width: 128, height: 128), format: format
    ).image { context in
      let c = context.cgContext
      c.setFillColor(MotoPalette.rgb(0xffbb00).cgColor)
      c.fill(CGRect(x: 0, y: 0, width: 128, height: 128))
      c.setStrokeColor(MotoPalette.rgb(0x171621).cgColor)
      c.stroke(CGRect(x: 4.5, y: 4.5, width: 119, height: 119), width: 5)
      c.setLineWidth(27)
      let x: CGFloat = side > 0 ? 92 : 36
      c.move(to: CGPoint(x: x, y: 20))
      c.addLine(to: CGPoint(x: 128 - x, y: 64))
      c.addLine(to: CGPoint(x: x, y: 108))
      c.strokePath()
    }
    signs[side] = material
    return material
  }

  private func rails(_ section: SCNNode, start: Int) {
    let posts = SCNNode()
    let profile: [(Float, Float)] = [
      (0, -0.178), (-0.075, -0.115), (-0.075, -0.065), (0, -0.017),
      (0, 0.017), (-0.075, 0.065), (-0.075, 0.115), (0, 0.178),
    ]
    var vertices: [SCNVector3] = []
    var normals: [SCNVector3] = []
    var indices: [UInt16] = []
    for side in [-1, 1] {
      let d = Float(side)
      for s in stride(from: Double(start + 2), to: Double(start + 96), by: 4) {
        let bend = course.bends.contains {
          s > $0.start - 15 && s < $0.end + 10 && $0.angle * Double(side) < 0
        }
        if bend && Int(s) % 32 == 2 {
          let point = track.sample(at: s)
          let post = SCNNode(
            geometry: SCNBox(width: 0.072, height: 2.14, length: 0.076, chamferRadius: 0))
          post.geometry?.firstMaterial = steel
          post.simdPosition = track.worldPosition(
            s: s + 0.08, laneX: Double(side) * 7.48, yOffset: 0.97)
          posts.addChildNode(post)
          let sign = SCNNode(geometry: SCNPlane(width: 0.93, height: 0.93))
          sign.geometry?.firstMaterial = chevron(side)
          sign.simdPosition = point.pos + point.right * (d * 7.48) + SIMD3(0, 1.53, 0)
          sign.eulerAngles.y = -point.heading - d * 0.27
          posts.addChildNode(sign)
        }
        let guarded =
          course.rails?.contains { $0.side == side && s >= $0.start && s < $0.end }
          ?? (s < 64 || s > course.length - 65 || bend)
        if !guarded { continue }
        let a = track.sample(at: s)
        let b = track.sample(at: s + 4)
        let post = SCNNode(
          geometry: SCNBox(width: 0.135, height: 0.91, length: 0.135, chamferRadius: 0))
        post.geometry?.firstMaterial = steel
        post.simdPosition = a.pos + a.right * (7.44 * d) + SIMD3(0, 0.346, 0)
        post.eulerAngles.y = -a.heading
        posts.addChildNode(post)
        let stud = SCNNode(
          geometry: SCNBox(width: 0.055, height: 0.118, length: 0.125, chamferRadius: 0))
        stud.geometry?.firstMaterial = reflector
        stud.simdPosition = a.pos + a.right * (7.267 * d) + SIMD3(0, 0.61, 0)
        posts.addChildNode(stud)
        for j in 1..<profile.count {
          let i = UInt16(vertices.count)
          let dx = profile[j].0 - profile[j - 1].0
          let dy = profile[j].1 - profile[j - 1].1
          for p in [a, b] {
            let n = simd_normalize(p.right * (-d * dy) + SIMD3(0, dx, 0))
            for (x, y) in [profile[j - 1], profile[j]] {
              vertices.append(
                SCNVector3(p.pos + p.right * (d * (7.36 + x)) + SIMD3(0, 0.589 + y, 0)))
              normals.append(SCNVector3(n))
            }
          }
          indices += [i, i + 1, i + 2, i + 1, i + 3, i + 2]
        }
      }
    }
    if !posts.childNodes.isEmpty { section.addChildNode(posts.flattenedClone()) }
    guard !indices.isEmpty else { return }
    let geo = SCNGeometry(
      sources: [.init(vertices: vertices), .init(normals: normals)],
      elements: [SCNGeometryElement(indices: indices, primitiveType: .triangles)])
    geo.firstMaterial = steel
    section.addChildNode(SCNNode(geometry: geo))
  }
}

// world.js precipitation field, advected by race time in the vertex stage.
// Both ends of each streak wrap together, so a seek cannot draw a line across the sky.
final class MotoWeather {
  let node = SCNNode()
  private let material = SCNMaterial()
  private let wind: SIMD3<Float>
  private let opacity: CGFloat
  private let phase: Double

  init?(course: MotoCourse) {
    let wet = course.world.isNight
    let snow = course.world == .snow
    guard wet || snow || course.world == .dunes else { return nil }
    phase = course.phase
    opacity = wet ? 0.31 : snow ? 0.86 : 0.29
    wind = SIMD3(wet ? 3 : snow ? 1 : 11, wet ? -22 : snow ? -2.4 : -0.18, 1.5)
    var seed = UInt32(truncatingIfNeeded: Int(course.sun) + 421)
    func random() -> Float {
      seed = seed &* 1_664_525 &+ 1_013_904_223
      return Float(seed) / 4_294_967_296
    }
    var vertices = [SCNVector3]()
    for _ in 0..<(wet ? 1350 : 790) {
      let p = SCNVector3(random() * 42, random() * 25, random() * 42)
      vertices.append(p)
      if wet { vertices.append(SCNVector3(p.x + 42, p.y, p.z)) }
    }
    let element = SCNGeometryElement(
      indices: Array(0..<UInt16(vertices.count)), primitiveType: wet ? .line : .point)
    if !wet {
      element.pointSize = snow ? 0.046 : 0.08
      element.minimumPointScreenSpaceRadius = 0.6
      element.maximumPointScreenSpaceRadius = snow ? 2.5 : 1.5
    }
    let geo = SCNGeometry(sources: [.init(vertices: vertices)], elements: [element])
    material.lightingModel = .constant
    material.diffuse.contents = MotoPalette.rgb(wet ? 0xadcced : snow ? 0xffffff : 0xebad67)
    material.writesToDepthBuffer = false
    material.shaderModifiers = [
      .geometry: """
      #pragma arguments
      float3 drift;
      #pragma body
      float3 box = float3(42.,25.,42.);
      float3 p = _geometry.position.xyz;
      float tip = step(42.,p.x);
      float3 local = fract((p + drift) / box) * box - float3(21.,10.,21.);
      _geometry.position.xyz = local + tip * float3(-.056,.41,-.03);
      """
    ]
    geo.firstMaterial = material
    node.geometry = geo
    node.boundingBox = (SCNVector3(-22, -11, -22), SCNVector3(22, 16, 22))
    node.castsShadow = false
  }

  func update(eye: SIMD3<Float>, time: Double, reduced: Bool) {
    node.isHidden = reduced
    guard !reduced else { return }
    node.simdPosition = eye
    let u = phase + time * 0.108
    material.transparency = opacity * (0.55 + 0.35 * sin(u) + 0.1 * cos(2 * u))
    material.setValue(NSValue(scnVector3: SCNVector3(wind * Float(time) - eye)), forKey: "drift")
  }
}
