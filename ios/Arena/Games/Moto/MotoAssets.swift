import SceneKit
import UIKit

enum MotoPalette {
  static let bikeColors = [
    0xff321a, 0x01baff, 0xffbf00, 0xb44bff, 0x38e381, 0xff2e87, 0xe6f1ff, 0x1760ff,
  ].map(rgb)
  static let carColors = [
    0xede9dd, 0x21405a, 0xae2516, 0xa1adb8, 0xd2e1e5, 0x242730, 0xae7443, 0x09629a,
  ].map(rgb)

  static func rgb(_ hex: Int) -> UIColor {
    UIColor(
      red: CGFloat((hex >> 16) & 255) / 255, green: CGFloat((hex >> 8) & 255) / 255,
      blue: CGFloat(hex & 255) / 255, alpha: 1)
  }

  static func image(_ id: String) -> UIImage? {
    UIImage(named: "moto-\(id).webp")
  }
}

// pack_moto.cjs stores interleaved float32 position/normal/UV/linear colour
// followed by UInt32 triangles. Geometry is shared across all eight liveries.
struct MotoMesh: Decodable {
  let part: String
  let map: String
  let rough: CGFloat
  let metal: CGFloat
  let coat: CGFloat
  let glow: Int
  let unlit: Bool
  let cutout: Bool
  let count: Int
  let indices: Int

  func material(rider: Int = 0) -> SCNMaterial {
    let m = SCNMaterial()
    m.lightingModel = unlit ? .constant : .physicallyBased
    m.roughness.contents = rough
    m.metalness.contents = metal
    m.clearCoat.contents = coat
    m.clearCoatRoughness.contents = 0.14
    m.isDoubleSided = cutout || map == "baja" || map == "treeline"
    if map == "finish" {
      MotoFinish.shared?.apply(m, rider: rider)
      return m
    }
    if !map.isEmpty {
      let name = ["suit", "helmet", "plate"].contains(map) ? "\(map)-\(rider)" : map
      let image = MotoPalette.image(name)
      m.diffuse.contents = image
      m.diffuse.wrapS = .repeat
      m.diffuse.wrapT = .repeat
      m.diffuse.mipFilter = .linear
      m.diffuse.maxAnisotropy = 8
      if glow != 0 {
        m.emission.contents = image
        m.emission.intensity = 0.58
      }
      if map == "suit" || map == "cliff" {
        m.normal.contents = MotoPalette.image(map == "suit" ? "leather-normal" : "cliff-normal")
        m.normal.wrapS = .repeat
        m.normal.wrapT = .repeat
        m.normal.intensity = map == "suit" ? 0.29 : 0.67
      }
      if map == "helmet" {
        m.metalness.contents = 0.26
        m.roughness.contents = 0.27
        m.clearCoat.contents = 1
      }
      if cutout {
        m.transparencyMode = .aOne
        m.shaderModifiers = [
          .fragment: """
          #pragma opaque
          #pragma body
          if (_output.color.a < 0.42) discard_fragment();
          _output.color.a = 1.0;
          """
        ]
      }
    } else if glow != 0 {
      m.emission.contents = MotoPalette.rgb(glow)
    }
    return m
  }
}

private struct MotoFinish: Decodable {
  let colors: [UInt8]
  let surface: [UInt8]
  let lights: [UInt8]
  static let shared: Self? = {
    guard let url = Bundle.main.url(forResource: "moto-finishes", withExtension: "json"),
      let data = try? Data(contentsOf: url)
    else { return nil }
    guard let atlas = try? JSONDecoder().decode(Self.self, from: data),
      atlas.colors.count == 64, atlas.surface.count == 64, atlas.lights.count == 64
    else { return nil }
    return atlas
  }()

  // The web chassis addresses one texel per metal, lacquer, lens or rubber finish.
  func apply(_ m: SCNMaterial, rider: Int) {
    let n = colors.count / 4
    let palette = MotoPalette.bikeColors[rider]
    // Explicit RGBA even for scalar channels. Grayscale UIKit bitmaps can
    // otherwise select an unsupported R8_sRGB format on simulator Metal.
    func strip(_ property: SCNMaterialProperty, _ pixels: [UInt8]) {
      guard let source = CGDataProvider(data: Data(pixels) as CFData),
        let image = CGImage(
          width: n, height: 1, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: n * 4,
          space: CGColorSpaceCreateDeviceRGB(),
          bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue),
          provider: source, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
      else { return }
      property.contents = UIImage(cgImage: image)
      property.minificationFilter = .nearest
      property.magnificationFilter = .nearest
      property.mipFilter = .none
    }
    var paint = colors
    var r: CGFloat = 0
    var g: CGFloat = 0
    var b: CGFloat = 0
    palette.getRed(&r, green: &g, blue: &b, alpha: nil)
    paint.replaceSubrange(0..<3, with: [r, g, b].map { UInt8(($0 * 255).rounded()) })
    strip(m.diffuse, paint)
    strip(m.emission, lights)
    for (channel, property) in [m.clearCoat, m.roughness, m.metalness].enumerated() {
      let pixels: [UInt8] = (0..<n).flatMap { i -> [UInt8] in
        let c = surface[4 * i + channel]
        return [c, c, c, 255]
      }
      strip(property, pixels)
    }
    // Port the tail, smoked lens and exhaust details from chassis.js. Work in
    // model space so the pinstripes stay fixed during banking and suspension travel.
    m.shaderModifiers = [
      .geometry: """
      #pragma varyings
      float3 panelPos;
      #pragma body
      out.panelPos = _geometry.position.xyz;
      """,
      .surface: """
      #pragma arguments
      float braking;
      #pragma body
      float3 panel = in.panelPos;
      int finishId = int(_surface.diffuseTexcoord.x * 16.);
      if (finishId == 0) {
          float q = abs(panel.x) + .22 * (panel.z - .61);
          float edge = max(.002, fwidth(q));
          float fade = smoothstep(.48, .78, panel.z);
          float stripe = 1. - smoothstep(.011, .011 + edge, abs(q - .172));
          float pin = 1. - smoothstep(.002, .002 + edge, abs(q - .154));
          float3 color = mix(_surface.diffuse.rgb, float3(.011,.017,.025), stripe * fade);
          _surface.diffuse.rgb = mix(color, float3(.75,.71,.6), pin * fade)
              * (.67 + .33 * smoothstep(.24, .81, panel.y));
      } else if (finishId == 10) {
          float weld = smoothstep(.682, .762, panel.z);
          _surface.diffuse.rgb *= mix(float3(1.,.91,.78), float3(.49,.59,.94), weld)
              * (.78 + .22 * smoothstep(.01, .12, abs(panel.z - .735)));
      } else if (finishId == 14) {
          float x = abs(panel.x);
          float h = _surface.diffuseTexcoord.y;
          float aa = clamp(.5 * fwidth(h), .025, .52);
          float strip = 1. - smoothstep(.18-aa, .18+aa, abs(h-.4));
          float bank = 1. - smoothstep(.27-aa, .27+aa, abs(h+.27));
          float p = (x + .002*h) * 82.;
          float rib = smoothstep(.34,.49,abs(fract(p)-.5)) * (1. - smoothstep(.16,.8,fwidth(p)));
          float line = smoothstep(.007,.018,x) * (1. - smoothstep(.164,.18,x));
          float3 led = float3(2.9,.04,.008)*strip + float3(1.42,.016,.003)*bank*(1.-.84*rib);
          _surface.emission.rgb += line * led * (1. + float3(2.1,4.,3.) * braking);
      }
      """,
    ]
    m.setValue(Float(0), forKey: "braking")
  }
}

struct MotoPart {
  let mesh: MotoMesh
  let vertices: Data
  let triangles: SCNGeometryElement

  func geometry(_ buffer: Data? = nil) -> SCNGeometry {
    let data = buffer ?? vertices
    func source(_ semantic: SCNGeometrySource.Semantic, _ offset: Int, _ size: Int)
      -> SCNGeometrySource
    {
      SCNGeometrySource(
        data: data, semantic: semantic, vectorCount: mesh.count, usesFloatComponents: true,
        componentsPerVector: size, bytesPerComponent: 4, dataOffset: offset * 4, dataStride: 44)
    }
    return SCNGeometry(
      sources: [
        source(.vertex, 0, 3), source(.normal, 3, 3), source(.texcoord, 6, 2), source(.color, 8, 3),
      ], elements: [triangles])
  }
}

struct MotoPack {
  private struct Header: Decodable {
    let meshes: [MotoMesh]
    let poses: [String: [[Float]]]
  }
  let parts: [MotoPart]
  let poses: [String: [MotoJoint]]

  init?(_ file: String) {
    guard let url = Bundle.main.url(forResource: "moto-" + file, withExtension: "bin"),
      let compressed = try? NSData(contentsOf: url, options: .mappedIfSafe),
      let data = try? compressed.decompressed(using: .zlib) as Data, data.count >= 4
    else { return nil }
    var offset = 4 + Int(data.withUnsafeBytes { $0.loadUnaligned(as: UInt32.self) })
    guard offset <= data.count,
      let header = try? JSONDecoder().decode(Header.self, from: data[4..<offset]),
      header.poses.values.allSatisfy({ $0.count == 16 && $0.allSatisfy { $0.count == 10 } })
    else { return nil }
    poses = header.poses.mapValues { $0.map(MotoJoint.init) }
    var result = [MotoPart]()
    for mesh in header.meshes {
      let split = offset + mesh.count * 44
      let end = split + mesh.indices * 4
      guard mesh.count > 0, mesh.indices > 0, mesh.indices % 3 == 0, end <= data.count else {
        return nil
      }
      let triangles = SCNGeometryElement(
        data: data.subdata(in: split..<end), primitiveType: .triangles,
        primitiveCount: mesh.indices / 3, bytesPerIndex: 4)
      result.append(
        MotoPart(mesh: mesh, vertices: data.subdata(in: offset..<split), triangles: triangles))
      offset = end
    }
    guard offset == data.count else { return nil }
    parts = result
  }

  func model() -> SCNNode {
    let root = SCNNode()
    for part in parts {
      let geo = part.geometry()
      geo.firstMaterial = part.mesh.material()
      let node = SCNNode(geometry: geo)
      node.name = part.mesh.part
      root.addChildNode(node)
    }
    return root
  }
}

struct MotoJoint {
  var position: SIMD3<Float>
  var orientation: simd_quatf
  var scale: SIMD3<Float>

  init(_ f: [Float]) {
    position = SIMD3(f[0], f[1], f[2])
    orientation = simd_quatf(ix: f[3], iy: f[4], iz: f[5], r: f[6])
    scale = SIMD3(f[7], f[8], f[9])
  }

  mutating func blend(_ other: MotoJoint, _ fraction: Float) {
    position += (other.position - position) * fraction
    scale += (other.scale - scale) * fraction
    orientation = simd_slerp(orientation, other.orientation, fraction)
  }
}
