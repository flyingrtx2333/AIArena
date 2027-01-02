import SceneKit
import XCTest

@testable import AIArena

final class MotoRenderTests: XCTestCase {
  func testReplaySteeringUsesVelocityAndNotStamina() throws {
    for columns in [8, 10, 11] {
      let samples = (0..<7).map { i -> [[Double]] in
        var row = [Double(i) * 8, Double(i) * 0.4, 40, 100, 70, 0, 0, 98, 0, 0, 2]
        if columns == 8 { row[7] = 2 }
        return [Array(row.prefix(columns))]
      }
      let state = Field([
        "course": ["length": 1600, "handling": 1], "seats": ["A"], "dt": 0.2, "samples": samples,
      ])
      let stage = try MotoAPI.parseReplayStage(state, matchID: 1, stage: 1, players: [])
      let bike = stage.bikeState(seatIndex: 0, at: 0.53)
      XCTAssertEqual(bike.x, 1.06, accuracy: 0.0001)
      XCTAssertEqual(bike.vx, 2, accuracy: 0.0001)
      XCTAssertEqual(bike.ax, 0, accuracy: 0.0001)
    }
  }

  @MainActor func testImportedMeshesAndMaterials() throws {
    XCTAssertNotNil(MotoIgnition.dial)
    XCTAssertNotNil(MotoIgnition.background)
    let rider = try XCTUnwrap(MotoPack("racer"))
    for name in ["ride", "left", "right", "tuck", "guard", "kickL", "kickR"] {
      XCTAssertEqual(rider.poses[name]?.count, 16)
    }
    XCTAssertTrue(
      Set(rider.parts.map(\.mesh.part)).isSuperset(of: ["front", "rear", "body", "joint15"]))
    for name in [
      "racer", "car0", "car1", "car2", "bus", "truck", "tanker", "fruit", "drum", "coil",
      "coast", "city", "forest", "snow", "dunes", "finish",
    ] {
      let pack = try XCTUnwrap(MotoPack(name), name)
      XCTAssertFalse(pack.parts.isEmpty)
      for part in pack.parts {
        let map = part.mesh.map
        if map == "finish" {
          let finish = part.mesh.material()
          XCTAssertNotNil(finish.shaderModifiers?[.surface])
          XCTAssertNotNil(finish.emission.contents as? UIImage)
          continue
        }
        guard !map.isEmpty else { continue }
        if ["helmet", "suit", "plate"].contains(map) {
          for id in 0..<8 { XCTAssertNotNil(MotoPalette.image("\(map)-\(id)")) }
        } else {
          XCTAssertNotNil(MotoPalette.image(map), map)
        }
      }
    }
  }

  @MainActor func testNativeChaseAcrossWorlds() throws {
    let device = try XCTUnwrap(MTLCreateSystemDefaultDevice())
    let renderer = SCNRenderer(device: device)
    for world in MotoWorld.allCases {
      try autoreleasepool {
        let course = MotoAPI.parseCourse(
          Field([
            "length": 1600, "world": world.rawValue, "sun": 2,
            "bends": [["start": 80, "end": 220, "angle": -0.48, "safe": 50]],
            "traffic": [
              ["s": 67, "v": -20, "x": -4.84, "model": 1, "paint": 2],
              ["s": 108, "v": 20, "x": 4.84, "vehicle": "truck"],
            ],
          ]), fallbackWorld: .coast)
        XCTAssertEqual(course.traffic.map(\.asset), ["car1", "truck"])
        let frame = MotoDuelFrame(
          course: course, seats: ["A", "B"], dt: 0.2,
          ais: [[MotoAISample(s: 0, x: 2, v: 44, flags: 0, kick: 0, vx: 0)]], gridX: [-1.2, 2])
        let sim = MotoSimulation(frame: frame)
        XCTAssertEqual(sim.geometry.sample(at: -5).pos.z, -95, accuracy: 0.001)
        XCTAssertEqual(
          sim.geometry.sample(at: 0).pos.y,
          Float(2.8 * sin(2.0) * (world == .coast ? 0.13 : world == .city ? 0.25 : 1)),
          accuracy: 0.001)
        let view = MotoSceneController()
        view.viewport = CGSize(width: 852, height: 393)
        view.load(simulation: sim)
        sim.me.s = 41
        sim.ais[0].s = 44
        sim.me.v = 46
        view.sync(simulation: sim, controls: MotoControls(throttle: true))
        XCTAssertEqual(try XCTUnwrap(view.cameraNode.camera).fieldOfView, 52.62, accuracy: 0.001)
        XCTAssertEqual(view.cameraNode.position.z, -135.609, accuracy: 0.01)
        renderer.scene = view.scene
        renderer.pointOfView = view.cameraNode
        let shot = renderer.snapshot(
          atTime: 0, with: CGSize(width: 1278, height: 590), antialiasingMode: .multisampling2X)
        let attachment = XCTAttachment(image: shot)
        attachment.name = world.rawValue
        attachment.lifetime = .keepAlways
        add(attachment)
        XCTAssertNotNil(view.scene.background.contents)
        if world == .city {
          view.sync(simulation: sim, controls: MotoControls(brake: true))
          let brake = renderer.snapshot(
            atTime: 0.2, with: CGSize(width: 1278, height: 590), antialiasingMode: .multisampling2X)
          let lit = XCTAttachment(image: brake)
          lit.name = "braking"
          lit.lifetime = .keepAlways
          add(lit)
        }
        view.viewport = CGSize(width: 393, height: 852)
        sim.me.s = 1010
        sim.ais[0].s = 1007
        view.sync(simulation: sim, controls: MotoControls(boost: true))
        XCTAssertEqual(try XCTUnwrap(view.cameraNode.camera).fieldOfView, 67.62, accuracy: 0.001)
        XCTAssertTrue(view.cameraNode.simdPosition.x.isFinite)
        if world == .coast {
          for mode in MotoCamera.allCases {
            view.mode = mode
            view.sync(simulation: sim, controls: MotoControls())
            XCTAssertTrue(view.cameraNode.simdPosition.y.isFinite)
            let eye = view.cameraNode.simdPosition
            let hero = sim.geometry.worldPosition(s: sim.me.s, laneX: sim.me.x, yOffset: 0.8)
            XCTAssertGreaterThan(
              simd_dot(view.cameraNode.simdWorldFront, simd_normalize(hero - eye)), 0.8)
          }
        }
        renderer.scene = nil
      }
    }
  }
}
