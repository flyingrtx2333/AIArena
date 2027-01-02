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

  func testThinkingIsOnlyForTheCurrentPublicAI() {
    let state: [String: Any] = [
      "phase": "day_speech", "speaker": "B", "players": ["B": ["alive": true]],
    ]
    var room: [String: Any] = [
      "phase": "playing", "state": state, "seats": ["B": ["name": "Gemini"]], "thinking": "B",
    ]
    XCTAssertEqual(CouncilScene.publicThinker(in: Field(room)), "B")
    for override: [String: Any] in [
      ["phase": "night"], ["phase": "day_vote"], ["speaker": "A"],
      ["players": ["B": ["alive": false]]], ["result": "好人获胜"],
    ] {
      room["state"] = state.merging(override) { _, new in new }
      XCTAssertNil(CouncilScene.publicThinker(in: Field(room)))
    }
    room["state"] = state
    room["paused"] = true
    XCTAssertNil(CouncilScene.publicThinker(in: Field(room)))
    room["paused"] = false
    room["seats"] = ["B": ["human": true]]
    XCTAssertNil(CouncilScene.publicThinker(in: Field(room)))
  }

  func testThinkingAnchorStaysNextToTheActiveSeat() throws {
    for count in [6, 8, 12] {
      let keys = (0..<count).map(String.init)
      let seats = Dictionary(uniqueKeysWithValues: keys.map { ($0, ["name": $0]) })
      let players = Dictionary(uniqueKeysWithValues: keys.map { ($0, ["alive": true]) })
      for key in keys {
        let room = Field([
          "phase": "playing", "seats": seats, "thinking": key,
          "state": ["phase": "day_speech", "speaker": key, "players": players],
        ] as [String: Any])
        let scene = CouncilScene(room: room, director: CouncilDirector(), faces: RoomFaces(room["seats"]))
        let shot = CouncilShot(scene: scene, progress: 1, auto: false, reduce: false)
        XCTAssertEqual(scene.people.filter { shot.appearance($0).active }.map(\.id), [key])
        XCTAssertEqual(shot.appearance(try XCTUnwrap(scene.person(key))).cue.name, "thinking")
        for view in [CGSize(width: 375, height: 255), CGSize(width: 440, height: 360),
                     CGSize(width: 412, height: 301)] {
          let badge = try XCTUnwrap(shot.thinkingAnchor(in: view))
          let seat = try XCTUnwrap(scene.positions[key])
          let unit = min(view.width, view.height) / 1000
          let x = view.width / 2 + (seat.x - 500) * unit
          let y = view.height / 2 + (seat.y - 500) * unit
          XCTAssertLessThan(hypot(badge.x - x, badge.y - y), 95)
          let pill = CGRect(x: badge.x - 46, y: badge.y - 9, width: 92, height: 18)
          for (id, neighbor) in scene.positions where id != key {
            let point = CGPoint(x: view.width / 2 + (neighbor.x - 500) * unit,
              y: view.height / 2 + (neighbor.y - 500) * unit)
            let side = shot.size * unit
            XCTAssertFalse(pill.insetBy(dx: -side * 0.44, dy: -side * 0.67).contains(point),
              "\(count) seats in \(view), \(key) badge \(badge) covers \(id) at \(point)")
          }
          XCTAssertTrue(CGRect(origin: .zero, size: view).insetBy(dx: 48, dy: 14).contains(badge))
        }
      }
    }
  }

  func testEdgeSwipeNeedsInwardHorizontalIntent() {
    func commits(_ start: CGFloat, _ dx: CGFloat, _ dy: CGFloat = 0) -> Bool {
      let drag = CGSize(width: dx, height: dy)
      return ArenaBackSwipe(width: 400, start: start, drag: drag, predicted: drag)?.committed == true
    }
    XCTAssertTrue(commits(4, 130))
    XCTAssertTrue(commits(393, -110))
    XCTAssertFalse(commits(10, -125))
    XCTAssertFalse(commits(200, 195))
    XCTAssertFalse(commits(392, -25))
    XCTAssertFalse(commits(5, 105, 110))
  }

  func testRoomIdentityUsesOnlyOwnProfileAndPreservesAlias() throws {
    let photo = "custom-" + String(repeating: "b", count: 32)
    let profile = Field(["avatar": photo, "name": "登录玩家"])
    let seats: [String: Any] = [
      "A": ["human": true, "name": "房间昵称", "avatar": "qwen"],
      "B": ["human": true, "name": "来宾"], "C": ["avatar": "gemini"],
    ]
    let source = Field(["seats": seats, "me": "A"] as [String: Any])
    let room = CouncilScene.roomIdentities(source, profile: profile)
    let scene = CouncilScene(room: room, director: CouncilDirector(), faces: RoomFaces(room["seats"]))
    XCTAssertEqual(scene.person("A")?.actor, photo)
    XCTAssertEqual(scene.person("A")?.name, "房间昵称")
    XCTAssertEqual(scene.person("B")?.actor, "")
    XCTAssertEqual(scene.person("C")?.name, "Gemini")
    let watcher = CouncilScene.roomIdentities(source.adding(["me": Field("")]), profile: profile)
    XCTAssertEqual(watcher["seats"]["A"]["avatar"].text, "qwen")
    let own = CouncilScene.roomIdentities(source.adding(["me": Field("B")]), profile: profile)
    XCTAssertEqual(own["seats"]["B"]["avatar"].text, photo)
  }

  func testRoomKeepsPersonalPhotosSeparateFromModelActors() throws {
    let avatar = "custom-" + String(repeating: "a", count: 32)
    let seats: [String: Any] = [
      "A": ["human": true, "avatar": avatar, "name": "玩家"],
      "B": ["avatar": "gemini"], "C": ["reserved": true],
    ]
    let room = Field(["phase": "playing", "seats": seats])
    let scene = CouncilScene(room: room, director: CouncilDirector(), faces: RoomFaces(room["seats"]))
    let player = try XCTUnwrap(scene.person("A"))
    XCTAssertTrue(player.human)
    XCTAssertEqual(player.actor, avatar)
    XCTAssertNotNil(PlayerFace.photoURL(player.actor))
    XCTAssertEqual(scene.person("B")?.human, false)
    XCTAssertEqual(scene.person("B")?.actor, "gemini")
    XCTAssertEqual(scene.person("C")?.reserved, true)
  }

  func testRoomOnlyOpensPublicNonemptySpeech() throws {
    for (text, secret) in [("   ", false), ("仅本人可见", true)] {
      let row: [String: Any] = ["type": "speech", "seat": "B", "text": text, "secret": secret]
      let room = Field([
        "phase": "playing", "seats": ["A": ["human": true], "B": ["avatar": "gemini"]],
        "state": ["log": [row]],
      ])
      let director = CouncilDirector()
      let beat = try XCTUnwrap(CouncilBeat.live(from: Field(row), day: 1, seats: ["A", "B"], cutoff: 1))
      director.playLive([beat])
      _ = director.advance(seconds: beat.cueTime + 0.3)
      let scene = CouncilScene(room: room, director: director, faces: RoomFaces(room["seats"]))
      XCTAssertFalse(scene.hasPublicSpeech)
      let table = CouncilShot(scene: scene, progress: director.progress, auto: false, reduce: false)
      XCTAssertTrue(scene.people.allSatisfy { table.appearance($0).cue.line.isEmpty })
    }
  }

  func testRoomSpeechUsesItsOwnVisibleRowAndSettlesAfterTheShot() throws {
    let seats = ["A": ["avatar": "gemini"], "B": ["avatar": "qwen"]]
    let log: [[String: Any]] = [
      ["type": "speech", "seat": "A", "text": "我先发言。"],
      ["type": "speech", "seat": "A", "text": "下一条。"],
    ]
    let room = Field(["phase": "playing", "seats": seats, "state": ["log": log]])
    let director = CouncilDirector()
    func scene() -> CouncilScene {
      CouncilScene(room: room, director: director, faces: RoomFaces(room["seats"]))
    }
    let beats = try room["state"]["log"].rows.enumerated().map { i, row in
      try XCTUnwrap(CouncilBeat.live(from: row, day: 1, seats: ["A", "B"], cutoff: i + 1))
    }
    director.playLive(beats)
    for beat in beats {
      XCTAssertFalse(scene().hasPublicSpeech)
      _ = director.advance(seconds: beat.cueTime + 0.26)
      let live = scene()
      XCTAssertTrue(live.hasPublicSpeech)
      let speaker = try XCTUnwrap(live.person("A"))
      let card = CouncilDecision(live, speaker, index: live.lines.indices.last, automatic: true)
      XCTAssertEqual(card.reason, beat.text)
      _ = director.advance(seconds: beat.duration)
    }
    XCTAssertTrue(director.complete)
    let settled = scene()
    let speaker = try XCTUnwrap(settled.person("A"))
    let table = CouncilShot(scene: settled, progress: director.progress, auto: false, reduce: false)
    XCTAssertEqual(table.appearance(speaker).cue.name, "idle")
    XCTAssertTrue(table.appearance(speaker).cue.line.isEmpty)
    XCTAssertTrue(CouncilDecision(settled, speaker, index: settled.lines.indices.last).speaking)
    director.playLive(beats, still: true)
    XCTAssertFalse(scene().hasPublicSpeech)
  }

  func testOnlyTheVisibleSpeakerGetsTheLandedLine() throws {
    let message = "我先说说昨天的投票。"
    let s = stage([["type": "speech", "seat": "D", "text": message]], phase: "day_speech")
    func lines(_ player: Spectator) -> [String: String] {
      let scene = CouncilScene(player)
      let shot = CouncilShot(scene: scene, progress: player.director.progress, auto: true, reduce: false)
      return Dictionary(uniqueKeysWithValues: scene.people.compactMap { person in
        let cue = shot.appearance(person).cue
        return cue.line.isEmpty ? nil : (person.id, cue.line)
      })
    }
    XCTAssertTrue(lines(s).isEmpty)
    _ = s.director.advance(seconds: s.director.beat.cueTime + 0.01)
    XCTAssertEqual(lines(s), ["D": message])
    let hidden = stage([
      ["type": "whisper", "seat": "A", "secret": true, "text": message]
    ], playing: false, reveal: false)
    XCTAssertTrue(lines(hidden).isEmpty)
  }

  func testPublicReplyDrivesOnlyTheCurrentExchange() throws {
    let line = "你怎么解释上一轮的票？"
    let s = stage([
      ["type": "speech", "seat": "D", "target": "F", "reply_to": "B", "text": line],
      ["type": "speech", "seat": "C", "target": "A", "text": "后面的发言"]
    ], phase: "day_speech", reveal: false)
    let before = CouncilScene(s)
    XCTAssertTrue(before.people.allSatisfy { before.exchange(for: $0, closeUp: false) == nil })
    _ = s.director.advance(seconds: s.director.beat.cueTime + 0.01)
    let scene = CouncilScene(s)
    let shot = CouncilShot(scene: scene, progress: s.director.progress, auto: false, reduce: false)
    for member in scene.people {
      let cue = shot.appearance(member).cue
      let exchange = try XCTUnwrap(cue.exchange)
      XCTAssertEqual(cue.line, member.id == "D" ? line : "")
      XCTAssertEqual(exchange.heard, member.id == "D" ? "" : line)
      XCTAssertEqual(exchange.addressed, member.id == "B")
      XCTAssertEqual(cue.flipped, try XCTUnwrap(scene.positions[member.id]).x > 500)
    }
    let listener = try XCTUnwrap(scene.person("B"))
    XCTAssertEqual(scene.exchange(for: listener, closeUp: true)?.heard, line)
    let whisper = stage([["type": "whisper", "secret": true, "seat": "A", "text": line]],
      playing: false, reveal: true)
    let night = CouncilScene(whisper)
    XCTAssertTrue(night.people.allSatisfy { night.exchange(for: $0, closeUp: false) == nil })
  }

  func testReactionTimingAcrossShotsAndReplay() {
    let director = CouncilDirector()
    let first = CouncilBeat(.wolf, "袭击", source: "A", targets: ["B"], cutoff: 1)
    let second = CouncilBeat(.speech, "发言", source: "C", cutoff: 2)
    director.playLive([first, second])
    XCTAssertFalse(director.reactionReady)
    XCTAssertFalse(director.complete)
    var cues = [String]()
    for _ in 0..<Int(first.duration * 120) {
      if let cue = director.advance(seconds: 1.0 / 120) { cues.append(cue) }
      if director.beat.kind == .wolf {
        XCTAssertEqual(director.reactionReady, director.elapsed >= first.cueTime + 0.25)
        XCTAssertFalse(director.complete)
      }
    }
    if director.beat.kind == .wolf { _ = director.advance(seconds: 0.01) }
    XCTAssertEqual(cues.count, 1)
    XCTAssertEqual(director.beat.kind, .speech)
    XCTAssertFalse(director.reactionReady)
    _ = director.advance(seconds: second.cueTime + 0.26)
    XCTAssertTrue(director.reactionReady)
    _ = director.advance(seconds: second.duration)
    XCTAssertTrue(director.complete)
    director.replay()
    XCTAssertFalse(director.reactionReady || director.complete)
    director.playLive([first], still: true)
    XCTAssertTrue(director.reactionReady)
    director.resume()
    XCTAssertFalse(director.reactionReady || director.complete)
  }

  func testSeatKeepsActorAndNameAfterReplacement() throws {
    let s = stage([])
    s.match = Replay(game: "mafia", id: 1, created: 123, turns: 2, players: ["gemini", "gemini"])
    s.frame = Field([
      "state": ["seats": ["A", "B"]], "names": ["A": "GPT", "B": "Gemini"],
      "actors": ["A": "openai", "B": "gemini"],
    ] as [String: Any])
    let first = try XCTUnwrap(CouncilScene(s).people.first)
    XCTAssertEqual(first.name, "GPT")
    XCTAssertEqual(first.actor, "openai")
    XCTAssertEqual(first.illustration, Cast.artwork("openai"))
    XCTAssertNotEqual(first.illustration, CouncilScene(s).people.last?.illustration)
    XCTAssertEqual(first.model, "gemini")
    let seats = Field(["A": ["model": "gemini", "avatar": "openai"]])
    XCTAssertEqual(RoomFaces(seats).portraits["A"], "openai")
  }

  func testStructuredNightChoicesOverrideProse() {
    let rows: [[String: Any]] = [
      ["type": "wolf_chat", "seat": "A", "target": "C", "text": "决定刀 C", "final": false],
      ["type": "wolf_chat", "seat": "H", "target": "D", "text": "提议刀 D", "final": true],
      ["type": "witch", "seat": "F", "target": "C", "text": "救人", "potion": "毒药"],
    ]
    XCTAssertEqual(stage(rows).director.beat.kind, .proposal)
    XCTAssertEqual(stage(rows, index: 2).director.beat.kind, .wolf)
    XCTAssertEqual(stage(rows, index: 3).director.beat.kind, .poison)
    XCTAssertTrue(CouncilNode.usedPoison(Field(rows[2])))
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
    XCTAssertEqual(CouncilScene(s).result, tr("狼人", "Werewolf"))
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
    let shot = CouncilScene(s)
    let summary = CouncilDecision(shot, shot.person("D")!, index: nil, automatic: true)
    XCTAssertEqual(summary.headline, tr("被放逐", "Banished"))
    XCTAssertTrue(summary.fact.contains(tr("2.5 票", "2.5 votes")))
    XCTAssertFalse(summary.reason.contains("这是遗言"))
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

  func testDawnAfterCampaignExplosion() {
    let table = stage([
      ["type": "system", "phase": "dawn", "text": "昨夜没有其他玩家出局。", "dawn": "no_others"]
    ], phase: "dawn", reveal: false)
    XCTAssertEqual(table.director.beat.kind, .dawn)
    _ = table.director.advance(seconds: 3)
    let scene = CouncilScene(table)
    XCTAssertEqual(scene.result, tr("昨夜没有其他玩家出局", "No other deaths last night"))
    XCTAssertEqual(CouncilRound.history(scene, table.nodes).first?.headline, scene.result)
  }

  func testDayAndNightTransitions() {
    let opening = stage([], index: 0).director
    XCTAssertTrue(opening.beat.transition)
    XCTAssertEqual(opening.beat.kind, .opening)
    let day = stage([["type": "system", "text": "昨晚是平安夜。"]])
    XCTAssertEqual(day.director.beat.kind, .dawn)
    XCTAssertTrue(day.director.beat.transition)
    XCTAssertFalse(CouncilScene(day).isDay)
    XCTAssertFalse(CouncilScene(day).path.contains(tr("平安夜", "Quiet night")))
    _ = day.director.advance(seconds: 2)
    XCTAssertTrue(CouncilScene(day).isDay)
    XCTAssertEqual(CouncilScene(day).result, tr("平安夜", "Quiet night"))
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

  func testFinalFindingsUsePublicVotesAndReferToTheOriginalNode() {
    let names = ["A": "GPT", "B": "Kimi", "C": "智谱"]
    let players: [String: Any] = [
      "A": ["team": "wolf", "alive": true] as [String: Any],
      "B": ["team": "good"], "C": ["team": "good"],
    ]
    let rows =
      (1...2).flatMap { day in
        ["A", "B"].map { voter in
          Field(
            ["type": "vote", "day": day, "turn": day * 2, "seat": voter, "target": "C"]
              as [String: Any])
        }
      } + [
        Field(
          ["type": "speech", "day": 1, "turn": 1, "seat": "B", "target": "A", "secret": true]
            as [String: Any])
      ]
    let open = Field(["players": players, "seats": ["A", "B", "C"]] as [String: Any])
    XCTAssertTrue(CouncilFinding.read(open, rows, names: names).isEmpty)
    let end = Field(
      ["players": players, "seats": ["A", "B", "C"], "result": "狼人阵营胜"] as [String: Any])
    let findings = CouncilFinding.read(end, rows, names: names)
    XCTAssertEqual(findings.map(\.label), ["同票误投", "零票潜伏"])
    XCTAssertEqual(findings.map(\.key), ["4/vote/B", "4/vote/A"])
  }

  func testOpeningOddsMatchWebCalculator() async throws {
    let seats = ["A", "B", "C", "D", "E", "F", "G", "H"]
    let roles = ["witch", "seer", "villager", "hunter", "wolf", "wolf", "villager", "villager"]
    var players = [String: Any]()
    for (seat, role) in zip(seats, roles) {
      players[seat] = ["role": role, "alive": true] as [String: Any]
    }
    let state = Field([
      "seats": seats, "players": players, "turn": 0, "day": 1, "phase": "night",
      "win_rule": "edge", "max_days": 8, "witch_potions": ["heal": true, "poison": true],
    ])
    let data = try XCTUnwrap(CouncilOdds.Position(state, []))
    let odds = await CouncilOdds.shared.estimate(data)
    XCTAssertEqual(odds, CouncilOdds.Result(good: 63, wolf: 37, draw: 0))
  }

  func testCloseUpNeverShowsHiddenOrLaterEvidence() throws {
    let rows = [
      ["type": "seer", "seat": "B", "target": "C", "text": "查验 C → 好人（首夜）"],
      ["type": "speech", "seat": "B", "target": "A", "text": "发言原话"],
      ["type": "vote", "seat": "A", "target": "B", "text": "投给 B"],
      ["type": "seer", "seat": "B", "target": "A", "text": "查验 A → 狼人（次夜）"],
    ]
    for show in [true, false] {
      let scene = CouncilScene(stage(rows, index: show ? 2 : 1, playing: false, reveal: show))
      let speaker = try XCTUnwrap(scene.person("B"))
      let shot = CouncilDecision(scene, speaker, index: scene.lines.indices.last)
      XCTAssertEqual(shot.reason, "发言原话")
      XCTAssertEqual(shot.opponent?.id, "A")
      XCTAssertEqual(shot.fact.contains(tr("查验 ", "Checked ") + scene.name("C")), show)
      XCTAssertFalse(shot.fact.contains(tr("投票", "vote")) || shot.fact.contains(tr("狼人", "Werewolf")))
      XCTAssertEqual(speaker.role.isEmpty, !show)
    }
  }

  func testReviewUsesWeightsAndGroupsRunoff() throws {
    let rows: [[String: Any]] = [
      ["turn": 1, "day": 1, "type": "vote", "seat": "A", "target": "C"],
      ["turn": 1, "day": 1, "type": "vote", "seat": "B", "target": "D"],
      ["turn": 1, "day": 1, "type": "system", "text": "平票加赛"],
      ["turn": 2, "day": 1, "type": "vote", "seat": "A", "target": "C", "weight": 1.5],
      ["turn": 2, "day": 1, "type": "vote", "seat": "B", "target": "C"],
      ["turn": 2, "day": 1, "type": "death", "target": "C"],
    ]
    let s = stage([], index: 0, playing: false)
    s.journal = rows.map { Field($0) }
    s.nodes = CouncilNode.timeline(s.journal, 2, reveal: true)
    s.position = s.nodes.count - 1
    s.director.load(
      log: s.journal, nodes: s.nodes, index: s.position, before: s.state,
      after: Field(["state": ["result": "狼人阵营胜"]]), reveal: true, playing: false)
    let rounds = CouncilRound.history(CouncilScene(s), s.nodes)
    XCTAssertEqual(rounds.map(\.when), [tr("第 1 天", "Day 1"), tr("第 1 天复投", "Day 1 runoff")])
    XCTAssertTrue(rounds.first?.headline.contains(tr("加赛", "Runoff")) == true)
    XCTAssertTrue(rounds.last?.headline.contains(tr("2.5 票", "2.5 votes")) == true)
    XCTAssertEqual(rounds.last?.votes.count, 1)
  }
}
