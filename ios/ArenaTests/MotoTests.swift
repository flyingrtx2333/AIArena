import XCTest

@testable import AIArena

final class MotoTests: XCTestCase {
  func testInviteLinkRoundTrip() throws {
    let url = MotoAPI.inviteURL(world: .city, seed: 338507)
    let link = try XCTUnwrap(GameLink(url))
    XCTAssertEqual(link.game, .moto)
    XCTAssertTrue(link.practice)
    XCTAssertEqual(link.motoWorld, "city")
    XCTAssertEqual(link.motoSeed, 338507)
    XCTAssertNil(link.match)
  }

  func testSimulationManualThrottleAndSmoothLean() throws {
    let course = MotoCourse(
      world: .coast,
      length: 600,
      timeLimit: 60,
      weather: "",
      phase: 0,
      bends: [MotoBend(start: 100, end: 260, angle: 0.45, safe: 42)],
      hills: [MotoHill(start: 200, end: 320, height: 6)],
      traffic: []
    )
    let aiTrack = (0..<120).map { i in
      MotoAISample(s: Double(i) * 8.0, x: 1.8, v: 40, flags: 0, kick: 0, vx: 0)
    }
    let frame = MotoDuelFrame(
      course: course,
      seats: ["A", "B"],
      dt: 0.2,
      ais: [aiTrack],
      gridX: [-1.6, 1.6]
    )
    let sim = MotoSimulation(frame: frame)
    sim.countdown = 0

    // Pure manual: releasing throttle coasts down (no auto-throttle)
    let startV = sim.me.v
    var coast = MotoControls()
    for _ in 0..<60 { sim.advance(dt: 1.0 / 60.0, controls: &coast) }
    XCTAssertLessThan(sim.me.v, startV)
    XCTAssertEqual(sim.me.lean, 0, accuracy: 0.001)

    // Holding throttle accelerates and steering builds lean smoothly without snapping
    let coastV = sim.me.v
    var drive = MotoControls(steer: 1.0, throttle: true)
    sim.advance(dt: 1.0 / 60.0, controls: &drive)
    XCTAssertGreaterThan(sim.me.lean, 0)
    XCTAssertLessThan(sim.me.lean, 0.15) // Smooth ramp, never snaps to 1.0 in one frame
    for _ in 0..<45 { sim.advance(dt: 1.0 / 60.0, controls: &drive) }
    XCTAssertGreaterThan(sim.me.v, coastV + 3.0)
    XCTAssertGreaterThan(sim.me.lean, 0.9)

    // Minimap normalized coordinates stay in [0, 1]
    for pt in sim.geometry.minimapPoints {
      XCTAssertGreaterThanOrEqual(pt.x, -0.001)
      XCTAssertLessThanOrEqual(pt.x, 1.001)
      XCTAssertGreaterThanOrEqual(pt.y, -0.001)
      XCTAssertLessThanOrEqual(pt.y, 1.001)
    }
  }
}
