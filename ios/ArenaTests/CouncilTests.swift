import XCTest

@testable import AIArena

@MainActor final class CouncilTests: XCTestCase {
  private func stage(
    _ rows: [[String: Any]], phase: String = "night", index: Int = 1, playing: Bool = true,
    reveal: Bool = true, sheriff: String = "", events: [[String: Any]] = []
  ) -> Spectator {
    let seats = ["A", "B", "C", "D", "E", "F", "G", "H"]
    let people = Dictionary(
      uniqueKeysWithValues: seats.map { key in
        (
          key,
          [
            "alive": true, "role_name": key == "A" ? "狼人" : "村民",
            "team": key == "A" ? "wolf" : "good",
          ] as [String: Any]
        )
      })
    let before = Field([
      "seats": seats, "players": people, "day": 1, "turn": 0, "phase": phase, "sheriff": sheriff,
    ])
    let after = Field(["events": events, "state": ["day": 1, "phase": "day_speech"]])
    let s = Spectator(
      StageRoute(game: .mafia), Library(defaults: UserDefaults(suiteName: UUID().uuidString)!))
    s.frame = before
    s.reveal = reveal
    s.position = index
    s.journal = rows.map { Field($0.merging(["turn": 1]) { v, _ in v }) }
    s.nodes = CouncilNode.timeline(s.journal, 1, reveal: reveal)
    s.director.load(
      log: s.journal, nodes: s.nodes, index: index, before: before, after: after, reveal: reveal,
      playing: playing)
    return s
  }

  func testNightSequenceAndRedaction() {
    let rows: [[String: Any]] = [
      ["type": "wolf_chat", "seat": "A", "target": "C", "text": "提议刀 C"],
      ["type": "wolf_chat", "seat": "H", "target": "D", "text": "决定刀 D"],
      ["type": "seer", "seat": "B", "target": "A", "text": "查验 A → 狼人"],
      ["type": "witch", "seat": "F", "target": "", "text": "未使用药水"],
      ["type": "death", "target": "D"],
    ]
    XCTAssertEqual(stage(rows).director.beat.kind, .proposal)
    XCTAssertEqual(stage(rows, index: 2).director.beat.kind, .wolf)
    XCTAssertEqual(stage(rows, index: 4).director.beat.kind, .hold)
    let s = stage(rows, index: 3)
    let d = s.director
    XCTAssertEqual(d.beat.kind, .seer)
    XCTAssertEqual(d.cutoff, 2)
    XCTAssertEqual(CouncilScene(s).result, "")
    XCTAssertEqual(CouncilScene(s).narration, "")
    XCTAssertNil(d.advance(seconds: d.beat.cueTime - 0.01))
    XCTAssertEqual(d.advance(seconds: 0.02), "bell")
    XCTAssertEqual(CouncilScene(s).result, "狼人")
    XCTAssertEqual(s.lines.count, 3)
    XCTAssertNil(d.advance(seconds: 0.1))
    d.replay()
    XCTAssertEqual(CouncilScene(s).result, "")
    XCTAssertEqual(d.cutoff, 2)
    let hidden = stage(rows, reveal: false)
    XCTAssertEqual(hidden.nodes.count, 2)
    XCTAssertEqual(hidden.director.beat.kind, .dawn)
    XCTAssertTrue(CouncilScene(hidden).people.allSatisfy { $0.role.isEmpty && $0.alive })
    XCTAssertEqual(hidden.director.advance(seconds: 2), "knell")
    XCTAssertEqual(hidden.lines.count, 1)
    XCTAssertFalse(hidden.councilAlive("D"))
    XCTAssertTrue(hidden.councilAlive("C"))
  }
  func testLegacyNightResolvesOnlyRecordedVictim() {
    let rows = [
      ["type": "wolf_chat", "seat": "A", "target": "E", "text": "提议刀 E"],
      ["type": "wolf_chat", "seat": "B", "target": "C", "text": "提议刀 C"],
    ]
    let s = stage(rows, index: 2, events: [["type": "death", "cause": "狼刀", "seat": "E"]])
    let d = s.director
    XCTAssertEqual(d.beat.kind, .proposal)
    XCTAssertEqual(d.beat.target, "C")
    XCTAssertEqual(d.advance(seconds: 1.3), "pulse")
    XCTAssertNil(d.advance(seconds: 1.3))
    XCTAssertEqual(d.beat.kind, .wolf)
    XCTAssertEqual(d.beat.source, "A")
    XCTAssertEqual(d.beat.target, "E")
    XCTAssertTrue(s.councilAlive("E"))
    XCTAssertEqual(stage(rows, index: 2, playing: false).director.beat.kind, .proposal)
  }
  func testTallyComesBeforeLastWords() {
    let s = stage(
      [
        ["type": "vote", "seat": "A", "target": "D", "weight": 1.5],
        ["type": "vote", "seat": "B", "target": "D"],
        ["type": "death", "target": "D"],
        ["type": "farewell", "seat": "D", "text": "这是遗言"],
      ], phase: "day_vote", index: 3, sheriff: "A")
    let d = s.director
    XCTAssertEqual(d.beat.kind, .tally)
    XCTAssertTrue(s.councilAlive("D"))
    XCTAssertEqual(CouncilScene(s).total("D"), 2.5)
    XCTAssertEqual(d.advance(seconds: 1.5), "gavel")
    XCTAssertFalse(s.councilAlive("D"))
    XCTAssertEqual(d.cutoff, 3)
    XCTAssertNil(d.advance(seconds: 2))
    XCTAssertEqual(d.beat.kind, .farewell)
    XCTAssertEqual(CouncilScene(s).narration, "")
    XCTAssertEqual(d.advance(seconds: 1), "knell")
    XCTAssertEqual(CouncilScene(s).narration, "这是遗言")
  }
  func testPotionAndHunterTargets() {
    for (action, kind) in [("witch_save", CouncilBeat.Kind.heal), ("witch_poison", .poison)] {
      let s = stage(
        [["type": "witch", "seat": "A", "target": "H"]],
        events: [["type": action, "seat": "A", "target": "H"]])
      XCTAssertEqual(s.director.beat.kind, kind)
      XCTAssertEqual(s.director.beat.target, "H")
    }
    let s = stage([
      ["type": "death", "target": "A,D"], ["type": "hunter", "seat": "D", "target": "G"],
    ])
    let d = s.director
    XCTAssertEqual(d.beat.kind, .dawn)
    XCTAssertEqual(d.advance(seconds: 2), "knell")
    XCTAssertEqual(CouncilScene(s).people.filter(\.alive).count, 6)
    XCTAssertNil(d.advance(seconds: 2))
    XCTAssertEqual(d.beat.kind, .hunter)
    XCTAssertTrue(s.councilAlive("G"))
    XCTAssertEqual(d.advance(seconds: 2), "rifle")
    XCTAssertFalse(s.councilAlive("G"))
  }
  func testCameraContinuityAndWideMode() {
    let s = stage(
      [["type": "wolf_chat", "seat": "F", "target": "D", "text": "决定刀 D"]], playing: false)
    let scene = CouncilScene(s)
    XCTAssertTrue(scene.landed)
    s.director.resume()
    XCTAssertFalse(s.director.landed)
    XCTAssertEqual(s.director.progress, 0)
    XCTAssertNil(s.director.advance(seconds: 0.8))
    let paused = s.director.progress
    s.director.resume()
    XCTAssertEqual(s.director.progress, paused)
    for step in 0...100 {
      let progress = Double(step) / 100
      let shot = CouncilShot(scene: scene, progress: progress, auto: true, reduce: false)
      let at = shot.screen(shot.origin!)
      XCTAssertTrue((0...1000).contains(at.x) && (0...1000).contains(at.y))
      if progress < scene.beat.hit || step == 100 {
        XCTAssertEqual(shot.focus, 0, accuracy: 0.0001)
      }
      if step == 74 { XCTAssertGreaterThan(shot.focus, 0.95) }
      XCTAssertEqual(
        CouncilShot(scene: scene, progress: progress, auto: false, reduce: false).scale, 1)
      XCTAssertEqual(
        CouncilShot(scene: scene, progress: progress, auto: true, reduce: true).scale, 1)
    }
    for type in ["vote", "election_vote", "wolf_chat"] {
      let cue = stage([["type": type, "seat": "B", "target": "C", "text": "提议刀 C"]]).director.beat
      XCTAssertFalse(cue.focus)
    }
    XCTAssertNotNil(UIImage(named: "council-sigils.webp"))
  }

  func testFirstWhisperAndSpeechGetCloseUpsWithoutLeakingSecrets() {
    let rows: [[String: Any]] = [
      ["type": "whisper", "seat": "A", "text": "先听大家说", "secret": true],
      ["type": "whisper", "seat": "B", "text": "好", "secret": true],
    ]
    let scene = CouncilScene(stage(rows))
    XCTAssertTrue(scene.beat.focus)
    XCTAssertGreaterThan(
      CouncilShot(scene: scene, progress: 0.66, auto: true, reduce: false).focus, 0.9)
    XCTAssertFalse(stage(rows, index: 2).director.beat.focus)
    let hidden = stage(rows, reveal: false)
    XCTAssertFalse(hidden.director.beat.focus)
    XCTAssertFalse(hidden.director.beat.kind == .proposal)
    XCTAssertTrue(hidden.lines.isEmpty)
    let speech = stage([["type": "speech", "seat": "D", "text": "先听发言"]], phase: "day_speech")
    XCTAssertTrue(speech.director.beat.focus)
  }

  func testDayAndNightTransitions() {
    let opening = stage([], index: 0).director
    XCTAssertTrue(opening.beat.transition)
    XCTAssertEqual(opening.beat.kind, .opening)
    let day = stage([["type": "system", "text": "昨晚是平安夜。"]])
    XCTAssertEqual(day.director.beat.kind, .dawn)
    XCTAssertTrue(day.director.beat.transition)
    XCTAssertFalse(CouncilScene(day).isDay)
    XCTAssertFalse(CouncilScene(day).path.contains("平安夜"))
    _ = day.director.advance(seconds: 2)
    XCTAssertTrue(CouncilScene(day).isDay)
    XCTAssertEqual(CouncilScene(day).result, "平安夜")
    let report = stage([["type": "death", "target": "D"]], phase: "dawn")
    XCTAssertFalse(report.director.beat.transition)
    XCTAssertTrue(CouncilScene(report).isDay)
    let dusk = stage([["type": "system", "text": "第 2 夜降临，请闭眼。", "day": 2]], phase: "day_vote")
    dusk.director.load(
      log: dusk.journal, nodes: dusk.nodes, index: 1, before: dusk.state,
      after: Field(["state": ["day": 2, "phase": "night"]]), reveal: false, playing: true)
    XCTAssertEqual(dusk.director.beat.kind, .dusk)
    XCTAssertTrue(dusk.director.beat.transition)
    XCTAssertEqual(dusk.director.beat.day, 2)
    XCTAssertNotEqual(day.director.beat.callout, dusk.director.beat.callout)
    let prior = dusk.director.shotID
    dusk.director.resume()
    XCTAssertEqual(prior, dusk.director.shotID)
    dusk.director.replay()
    XCTAssertNotEqual(prior, dusk.director.shotID)
  }

  func testMixerPlaysBothCallsAndPausesWithTable() async throws {
    let mixer = CouncilAudio(announcements: true)
    defer { mixer.stop() }
    let s = stage([["type": "system", "text": "昨晚是平安夜。"]], index: 0)
    let d = s.director
    for i in 0...1 {
      if i == 1 {
        d.load(
          log: s.journal, nodes: s.nodes, index: 1, before: s.state,
          after: Field(["state": ["phase": "day_speech"]]), reveal: false, playing: true)
      }
      mixer.update(d, speed: 1)
      XCTAssertFalse(mixer.unavailable)
      XCTAssertEqual(mixer.tracks, i == 0 ? ["moon", "wind"] : ["debate", "hearth"])
      let voice = try XCTUnwrap(mixer.voice)
      XCTAssertEqual(voice.url?.lastPathComponent, i == 0 ? "council-night.wav" : "council-day.wav")
      voice.isMeteringEnabled = true
      try await Task.sleep(for: .milliseconds(420))
      voice.updateMeters()
      print("Council audio", i, voice.currentTime, voice.peakPower(forChannel: 0))
      XCTAssertGreaterThan(voice.currentTime, 0.05)
      XCTAssertGreaterThan(voice.peakPower(forChannel: 0), -60)
      mixer.pause()
      XCTAssertTrue(mixer.tracks.isEmpty)
      XCTAssertFalse(mixer.speaking)
      mixer.update(d, speed: 1)
      XCTAssertTrue(mixer.voice === voice)
      mixer.impact("bell", on: d.beat)
      XCTAssertTrue(mixer.playingEffects)
    }
    mixer.stop()
    XCTAssertTrue(mixer.tracks.isEmpty)
    XCTAssertFalse(mixer.speaking || mixer.playingEffects)
  }
}
