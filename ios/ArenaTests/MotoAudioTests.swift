import AVFoundation
import XCTest

@testable import AIArena

final class MotoAudioTests: XCTestCase {
  func testCuesUseContactAndWeapon() {
    let cues = MotoCue.timeline(
      [
        Field(["seat": "A", "other": "B", "kind": "kick", "t": 2, "move": "wrench"]),
        Field(["seat": "C", "kind": "rail", "contact": 0.15, "t": 0.2]),
        Field(["seat": "A", "kind": "finish", "time": 9.3, "t": 9.4]),
      ], dt: 0.2)
    XCTAssertEqual(cues.map(\.time), [0.15, 2, 9.3])
    XCTAssertEqual(cues.map(\.sound), ["rail", "clang", "fans"])
    XCTAssertEqual(cues[1].other, "B")
  }

  func testKickAndRailUsePhysicsTiming() {
    let course = MotoAPI.parseCourse(Field(["length": 900]), fallbackWorld: .coast)
    let rival = MotoAISample(s: 0, x: 1.7, v: 32, flags: 0, kick: 0, vx: 0)
    let sim = MotoSimulation(
      frame: MotoDuelFrame(
        course: course, seats: ["A", "B"], dt: 0.2, ais: [[rival]], gridX: [0, 1.7]))
    sim.countdown = 0
    var controls = MotoControls(kickRight: true)
    sim.advance(dt: 0.01, controls: &controls)
    XCTAssertEqual(sim.cues.prefix(2).map(\.sound), ["air", "kick"])
    sim.me.x = -7
    sim.me.hit = -2
    sim.advance(dt: 0.01, controls: &controls)
    XCTAssertTrue(sim.cues.contains { $0.sound == "rail" })
    XCTAssertFalse(sim.cues.contains { $0.sound == "kick" })
  }

  @MainActor func testMusicAndMotor() throws {
    let score = MotoScore()
    defer { score.stop() }
    for name in ["midnight", "breakwater", "redline", "overdrive", "podium"] {
      let url = try XCTUnwrap(Bundle.main.url(forResource: "moto-" + name, withExtension: "mp3"))
      let song = try AVAudioFile(forReading: url)
      XCTAssertGreaterThan(Double(song.length) / song.fileFormat.sampleRate, 9.9)
    }
    for world in MotoWorld.allCases {
      score.play(MotoScore.track(world), at: 2, intensity: 0.85, duck: false)
      XCTAssertEqual(score.title, MotoScore.track(world))
      XCTAssertGreaterThan(try XCTUnwrap(score.backing).duration, 59)
    }
    XCTAssertEqual(MotoAudio.revs(90, "sport").gear, 6)
    XCTAssertGreaterThan(MotoAudio.revs(43.8, "sport").rate, MotoAudio.revs(44, "sport").rate)
    XCTAssertGreaterThan(MotoAudio.revs(60, "light").rate, MotoAudio.revs(60, "power").rate)
  }

  @MainActor func testRenderStereoEngineAndContacts() throws {
    let mixer = MotoMixer()
    let required: Set<String> = [
      "sport", "power", "light", "wind", "rubber", "skid", "grit", "steel", "rain", "surf",
      "snow", "city", "fans", "birds", "horn", "spray", "boost", "air", "boot", "shift", "kick",
      "block", "land", "bat", "chain", "bump", "cough", "start", "rail", "crash", "thunder",
      "sedan", "diesel", "plenum", "scrub", "overrun", "passby", "fabric", "dent", "lift",
      "clang", "slap", "spring", "squeak", "pop", "tick", "go",
    ]
    XCTAssertEqual(required.subtracting(mixer.clips.keys), [])
    for (name, buffer) in mixer.clips {
      let samples = UnsafeBufferPointer(
        start: buffer.floatChannelData?[0], count: Int(buffer.frameLength))
      XCTAssertTrue(samples.contains { abs($0) > 0.002 }, name)
    }
    let format = try XCTUnwrap(AVAudioFormat(standardFormatWithSampleRate: 48000, channels: 2))
    let engine = mixer.engine
    try engine.enableManualRenderingMode(.offline, format: format, maximumFrameCount: 2048)
    try engine.start()
    defer { engine.stop() }
    let buffer = try XCTUnwrap(AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 2048))
    func energy() throws -> (Float, Float) {
      var left: Float = 0
      var right: Float = 0
      for _ in 0..<6 {
        guard try engine.renderOffline(2048, to: buffer) == .success,
          let channels = buffer.floatChannelData
        else { continue }
        for i in 0..<Int(buffer.frameLength) {
          left += abs(channels[0][i])
          right += abs(channels[1][i])
        }
      }
      return (left, right)
    }
    mixer.loop(.bike, "sport", 0.4, 1.6, -0.8)
    let (l, r) = try energy()
    XCTAssertGreaterThan(l, 1)
    XCTAssertGreaterThan(l, r)
    mixer.clear()
    _ = try energy()
    XCTAssertLessThan(try energy().0, 0.01)
    mixer.shot("crash", 0.7, 0.8)
    let (a, b) = try energy()
    XCTAssertGreaterThan(b, 1)
    XCTAssertGreaterThan(b, a)
  }
}
