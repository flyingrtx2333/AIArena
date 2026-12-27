import AVFoundation
import XCTest

@testable import AIArena

@MainActor final class RoundPlaybackTests: XCTestCase {
  func testFourSeatsShareTimingWithoutDuplicateSound() {
    let clock = RoundPlayback()
    let events: [[String: Any]] = [
      ["type": "place", "seat": "A"], ["type": "place", "seat": "B"],
      ["type": "clear", "seat": "B", "lines": 2, "combo": 2, "garbage": 1, "target": "A"],
      ["type": "clear", "seat": "C", "lines": 4], ["type": "garbage_in", "seat": "A", "count": 1],
    ]
    let frame = Field(["state": ["turn": 23], "events": events] as [String: Any])
    clock.load(.tetris, previous: Field(), frame: frame, film: false, animate: true)
    XCTAssertEqual(clock.advance(0), [])
    XCTAssertEqual(clock.advance(0.5 * clock.duration).map(\.clip), ["blocks-drop"])
    let halfway = clock.progress
    _ = clock.advance(0)
    XCTAssertEqual(clock.progress, halfway)
    XCTAssertEqual(
      clock.advance(10).map(\.clip),
      ["blocks-lock", "blocks-clear4", "blocks-send", "blocks-combo", "blocks-hit"])
    XCTAssertTrue(clock.advance(1).isEmpty)
    clock.load(.tetris, previous: Field(), frame: frame, film: false, animate: false)
    XCTAssertTrue(clock.complete)
    XCTAssertTrue(clock.advance(2).isEmpty)
  }
  func testSharedPieceQueueAndFinalBeat() {
    let queue = ["S", "I", "J", "L", "T", "Z", "O"]
    let state = { (turn: Int) in
      Field(["queue": queue, "turn": turn, "max_turns": 5] as [String: Any])
    }
    XCTAssertEqual(BlockDrop.upcoming(state(0)), ["I", "J", "L"])
    XCTAssertEqual(BlockDrop.upcoming(state(3)), ["T"])
    XCTAssertTrue(BlockDrop.upcoming(state(4)).isEmpty)
    XCTAssertTrue(BlockDrop.upcoming(state(5)).isEmpty)
    XCTAssertEqual(
      BlockDrop.canceled(Field(["garbage_pending": 3]), Field(["lines": 2, "combo": 2])), 2)
    XCTAssertEqual(
      BlockDrop.canceled(Field(["garbage_pending": 2]), Field(["lines": 4, "combo": 1])), 2)
    let clock = RoundPlayback()
    clock.load(
      .tetris, previous: Field(),
      frame: Field(["state": ["turn": 120, "result": "B"] as [String: Any]]), film: false,
      animate: true)
    XCTAssertEqual(clock.duration, 0.64)
    XCTAssertEqual(clock.advance(0.63), [])
    XCTAssertEqual(clock.advance(0.02).map(\.clip), ["blocks-finish"])
    XCTAssertTrue(clock.advance(1).isEmpty)
  }

  func testDecisiveShellAndDirectorClock() throws {
    let frames = try ArenaAPI.resource("battle-19", as: [Frame].self)
    let final = try XCTUnwrap(frames.last)
    let kill = try XCTUnwrap(final.kills.first)
    XCTAssertEqual(kill.shell_id, 74)
    XCTAssertEqual(kill.owner, "A")
    let samples = try XCTUnwrap(final.state.motion)
    XCTAssertTrue(samples.contains { $0.shots.contains { $0.id == kill.shell_id } })
    let hull = HullPose.track(final.state)
    XCTAssertEqual(hull.count, samples.count)
    XCTAssertNotEqual(hull.first?["A"]?.wheel, hull.last?["A"]?.wheel)
    let hit = try XCTUnwrap(kill.tick)
    let stop = hit / (try XCTUnwrap(samples.last?.tick))
    var clock = TankClock(stop: stop)
    XCTAssertEqual(clock.zoom, 1)
    for _ in 0..<200 where clock.age == nil { clock.advance(0.02, rate: 1) }
    XCTAssertEqual(clock.fraction, stop)
    XCTAssertEqual(clock.zoom, 2.1)
    clock.advance(0.55, rate: 1)
    XCTAssertEqual(clock.fraction, stop)
    XCTAssertFalse(clock.done)
    for _ in 0..<100 { clock.advance(0.02, rate: 1) }
    XCTAssertTrue(clock.done)
    XCTAssertEqual(clock.zoom, 1)
    var plain = TankClock()
    plain.advance(0.68, rate: 1)
    XCTAssertTrue(plain.done)
    XCTAssertEqual(plain.zoom, 1)
  }
  func testRotationAndLineLanding() throws {
    var board = Array(repeating: Array(repeating: 0, count: 10), count: 20)
    for i in 0..<6 { board[19][i] = 2 }
    let drop = try XCTUnwrap(
      BlockDrop(board, Field(["piece": "I", "rot": 0, "x": 6] as [String: Any])))
    XCTAssertEqual(drop.landing, 18)
    XCTAssertEqual(drop.cleared, [19])
    XCTAssertNil(BlockDrop(board, Field(["piece": "I", "rot": 0, "x": 8] as [String: Any])))
    XCTAssertEqual(
      BlockDrop(board, Field(["piece": "I", "rot": 1, "x": 7] as [String: Any]))?.landing, 16)
    XCTAssertEqual(
      BlockDrop(board, Field(["piece": "I", "rot": 1, "x": -2] as [String: Any]))?.landing, 15)
  }
  func testLegacyAndBridgeRoutes() {
    let prior = Field(["players": ["A": ["pos": 26]]])
    let classic = Field(["seat": "A", "pos": 2, "steps": 4] as [String: Any])
    XCTAssertEqual(
      BayJourney(event: classic, previous: prior, size: 28, time: 0.3).path, [26, 27, 0, 1, 2])
    let bridge = Field(
      ["seat": "A", "pos": 31, "steps": 3, "path": [3, 4, 30, 31]] as [String: Any])
    let trip = BayJourney(event: bridge, previous: Field(), size: 44, time: 1)
    XCTAssertEqual(trip.path, [3, 4, 30, 31])
    XCTAssertEqual(trip.position { CGPoint(x: $0, y: 0) }.x, 31)
    XCTAssertTrue(BayJourney(event: bridge, previous: prior, size: 28, time: 1).path.isEmpty)
  }
  func testSecretMailNotAReplayAction() {
    let events: [[String: Any]] = [
      ["kind": "battle", "at": 2, "private": "C"], ["kind": "claim", "at": 3, "private": ""],
    ]
    let s: [String: Any] = ["turn": 5, "events": events]
    let clock = RoundPlayback()
    clock.load(
      .starorbit, previous: Field(), frame: Field(["state": s]), film: false, animate: true)
    XCTAssertEqual(clock.events.count, 1)
    XCTAssertEqual(clock.cues.map(\.clip), ["bell"])
  }
  func testSummitCastMustMatch() {
    let events: [[String: Any]] = [
      ["type": "betray", "seat": "B", "target": "C"],
      ["type": "fight", "seat": "A", "target": "C", "success": true, "group": ["A", "B", "D"]],
      ["type": "interrupt", "seat": "C"],
    ]
    let state: [String: Any] = [
      "players": ["C": ["location": "天门"]], "seats": ["A", "B", "C", "D"],
    ]
    let scene = Field(["state": state, "events": events] as [String: Any])
    XCTAssertTrue(SummitFilm.matches(scene, models: ["deepseek", "claude", "gpt", "gemini"]))
    XCTAssertFalse(SummitFilm.matches(scene, models: ["claude", "deepseek", "gpt", "gemini"]))
    XCTAssertFalse(SummitFilm.matches(scene, models: ["deepseek", "claude", "gpt", "mimo"]))
    XCTAssertTrue(
      FileManager.default.fileExists(
        atPath: Bundle.main.path(forResource: "betrayal", ofType: "mp4") ?? ""))
  }
  func testPublicDemoBoundaries() {
    for game in ["mystery", "sanguo"] {
      let frames = Field.load(game + "-demo").rows
      XCTAssertGreaterThan(frames.count, 10)
      for (turn, frame) in frames.enumerated() {
        let state = frame["state"]
        XCTAssertEqual(state["turn"].int, turn)
        XCTAssertFalse(state["private"].exists || state["mine"].exists || state["roles"].exists)
        XCTAssertEqual(state["result"].text.isEmpty, turn < frames.count - 1)
        if turn < frames.count - 1 { XCTAssertFalse(state["solution"].exists) }
      }
    }
  }
  func testReboundFromLegacyTrack() throws {
    let data = Data(#"[[0,{},[[3,"A",1,2]]],[1,{},[[3,"A",2,2]]],[2,{},[[3,"A",1.5,2]]]]"#.utf8)
    let events = Ricochet.infer(try JSONDecoder().decode([Pose].self, from: data))
    XCTAssertEqual(events.count, 1)
    XCTAssertEqual(events.first?.tick, 1)
    XCTAssertEqual(events.first?.x, 2)
  }
  func testOfflineAudioAndMute() async throws {
    let sounds = [
      "blocks-drop", "blocks-lock", "blocks-hit", "blocks-send", "blocks-combo", "blocks-ko",
      "blocks-finish", "blocks-clear1", "blocks-clear2", "blocks-clear3", "blocks-clear4",
      "splash-plant", "splash-guard", "splash-burst", "splash-tide", "splash-pickup", "splash-ko",
      "bay-roll", "bay-buy", "bay-pass", "bay-fee", "bay-end", "flags-council", "flags-strategy",
      "flags-siege", "wall", "destroy", "win", "swipe", "bell", "gavel", "pulse", "fire", "paper",
      "rebuff", "knell", "clash", "blast",
    ]
    for clip in sounds {
      let url = try XCTUnwrap(
        Bundle.main.url(forResource: clip, withExtension: "wav")
          ?? Bundle.main.url(forResource: clip, withExtension: "mp3"), clip)
      XCTAssertGreaterThan(try AVAudioPlayer(contentsOf: url).duration, 0.02)
    }
    let mix = ReplayAudio()
    defer { mix.stop() }
    mix.score("flags-strategy")
    mix.play(.init(0, "blocks-finish"))
    try await Task.sleep(for: .milliseconds(120))
    XCTAssertTrue(mix.playing)
    mix.pause()
    XCTAssertFalse(mix.playing)
    mix.score("flags-siege")
    XCTAssertTrue(mix.playing)
    XCTAssertFalse(mix.unavailable)
  }
}
