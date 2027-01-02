import XCTest

@testable import AIArena

@MainActor final class FlagTests: XCTestCase {
  func testDeploymentExplainsEitherDirectionWithoutChangingPieces() throws {
    var ranks = Array(repeating: "工兵", count: FlagMap.slots.count)
    ranks[try XCTUnwrap(FlagMap.slots.firstIndex(of: 26))] = "旗"
    ranks[try XCTUnwrap(FlagMap.slots.firstIndex(of: 5))] = "炸弹"
    let original = ranks
    XCTAssertEqual(FlagMap.swap(&ranks, from: 26, to: 0), .flag)
    XCTAssertEqual(FlagMap.swap(&ranks, from: 0, to: 26), .flag)
    XCTAssertEqual(FlagMap.swap(&ranks, from: 0, to: 5), .bomb)
    XCTAssertEqual(FlagMap.swap(&ranks, from: 5, to: 0), .bomb)
    XCTAssertEqual(ranks, original)
    XCTAssertNil(FlagMap.swap(&ranks, from: 26, to: 28))
    XCTAssertEqual(ranks[try XCTUnwrap(FlagMap.slots.firstIndex(of: 28))], "旗")
  }

  func testPortraitGridKeepsSeatsRoutesAndTouchTargetsAligned() throws {
    let large = FlagGrid(width: 434, height: 604, portrait: true)
    XCTAssertGreaterThan(large.cell(0).width, 35)
    XCTAssertGreaterThan(large.cell(0).height, 32)
    XCTAssertGreaterThan(large.cell(30).height, 32)
    for grid in [large, large.enlarged(1.8), FlagGrid(CGSize(width: 369, height: 413)),
                 FlagGrid(CGSize(width: 320, height: 320))] {
      let k = FlagArt.scale(grid.size.width)
      for seat in ["A", "B", "C", "D"] {
        let orientation = FlagOrientation(seat)
        let cells = FlagMap.points.indices.map { grid.cell($0, orientation) }
        for (i, cell) in cells.enumerated() {
          XCTAssertTrue(CGRect(origin: .zero, size: grid.size).contains(cell))
          let p = grid.routePoint(FlagMap.points[i], orientation)
          XCTAssertEqual(cell.midX, grid.size.width / 2 + p.x * k, accuracy: 0.001)
          XCTAssertEqual(cell.midY, grid.size.height * 0.493 + p.y * k, accuracy: 0.001)
          XCTAssertFalse(cells.prefix(i).contains { cell.insetBy(dx: 0.01, dy: 0.01).intersects($0) })
        }
        for pair in FlagRoute.bends {
          let route = try XCTUnwrap(FlagRoute(pair))
          let a = grid.routePoint(route.point(0), orientation)
          let b = grid.routePoint(route.point(1), orientation)
          let mid = grid.routePoint(route.point(0.5), orientation)
          let control = grid.routePoint(try XCTUnwrap(FlagRoute.control(pair[0], pair[1])), orientation)
          XCTAssertEqual(mid.x, (a.x + 2 * control.x + b.x) / 4, accuracy: 0.01)
          XCTAssertEqual(mid.y, (a.y + 2 * control.y + b.y) / 4, accuracy: 0.01)
        }
      }
    }
  }

  func testPickupPlaysBeforeTravelWithoutRepeatingLocalSelection() throws {
    let local = move("A司令", "D师长", "攻克", "A司令")
    XCTAssertEqual(local.advance(0.02, pickedBy: "A"), [])
    XCTAssertEqual(local.advance(0.20, pickedBy: "A"), ["slide"])
    let other = move("A司令", "D师长", "攻克", "A司令")
    XCTAssertEqual(other.advance(0.02, pickedBy: "D"), ["pick"])
    XCTAssertEqual(other.advance(0.02, pickedBy: "D"), [])
    XCTAssertEqual(other.advance(0.2, pickedBy: "D"), ["slide"])
    let spectator = Spectator(StageRoute(game: .junqi, practice: true), Library())
    let wasEnabled = spectator.library.sound
    defer { spectator.audio.stop(); spectator.library.sound = wasEnabled }
    spectator.library.sound = true
    spectator.effect("pick", cell: 4)
    XCTAssertFalse(spectator.audio.unavailable)
    XCTAssertTrue(spectator.audio.playing)
    spectator.audio.pause()
    spectator.effect("pick", cell: 90)
    XCTAssertTrue(spectator.audio.playing)
    spectator.mute()
    spectator.effect("pick", cell: 4)
    XCTAssertFalse(spectator.audio.playing)
  }

  func testCameraLeavesAllFourCommanderCornersClear() {
    let arm = FlagArt.scale(1) * 250
    for point in FlagMap.points {
      XCTAssertEqual(FlagFraming(target: point, progress: 0).zoom, 1)
      let shot = FlagFraming(target: point, progress: 1)
      XCTAssertGreaterThan(shot.zoom, 1)
      for (center, anchor) in [(0.5, shot.anchor.x), (0.493, shot.anchor.y)] {
        let projected = anchor + (center - anchor) * shot.zoom
        XCTAssertGreaterThanOrEqual(projected - arm * shot.zoom, 0.32 - 0.0001)
        XCTAssertLessThanOrEqual(projected + arm * shot.zoom, 0.68 + 0.0001)
      }
    }
  }

  func testCombatReactionBelongsToTheCorrectCommander() throws {
    let blast = try XCTUnwrap(move("A司令", "D炸弹", "同归于尽", "").move)
    XCTAssertEqual(blast.reaction(for: "A"), .hit)
    XCTAssertEqual(blast.reaction(for: "D"), .hit)
    XCTAssertNil(blast.reaction(for: "C"))
    let defeat = try XCTUnwrap(move("A排长", "D师长", "失利", "D师长").move)
    XCTAssertEqual(defeat.reaction(for: "A"), .hit)
    XCTAssertEqual(defeat.reaction(for: "D"), .block)
  }

  func testImpactAtVariableRefreshRates() throws {
    for hz in [30, 60, 120] {
      let stage = move("A司令", "D师长", "攻克", "A司令")
      let hit = try XCTUnwrap(stage.move?.hit)
      var cues = [String]()
      for i in 0..<(hz * 8) where !stage.complete {
        let interval = i.isMultiple(of: 21) ? 2.0 : 1.0
        cues += stage.advance(interval / Double(hz))
        XCTAssertEqual(stage.landed, stage.elapsed >= hit)
      }
      XCTAssertTrue(stage.complete)
      XCTAssertEqual(cues, ["pick", "slide", "capture"])
    }
  }

  func testPrivateNoteFollowsOnlyItsHiddenPiece() throws {
    let first = Field(["board": ["B?", "A排长", "B?"], "markHints": [:],
                       "marks": ["0": ["ranks": ["地雷", "炸弹"]]]])
    let note = try XCTUnwrap(FlagNote(first, at: 0))
    XCTAssertEqual(note.id, "B0")
    XCTAssertEqual(note.ranks, ["地雷", "炸弹"])
    XCTAssertNil(FlagNote(first, at: 1))
    let moved = Field(["board": ["B?", "B?", ""], "markHints": ["0": ["origin": 2], "1": ["origin": 0]]])
    XCTAssertEqual(note.cell(in: moved), 1)
    let revealed = Field(["board": ["B?", "B旗"], "markHints": ["0": ["origin": 2]]])
    XCTAssertNil(note.cell(in: revealed))
    XCTAssertNil(FlagNote(Field(["board": ["B?"]]), at: 0))
  }

  func testBundledMatchAcrossAllViewsAndRates() throws {
    let match = try XCTUnwrap(Hub.initial.recent.first { $0.game == "junqi" && $0.id == 2 })
    let frames = FlagSample.frames(match)
    XCTAssertEqual(frames.count, 90)
    let reused = Replay(
      game: "junqi", id: 2, created: match.created + 1, turns: match.turns, players: match.players)
    XCTAssertTrue(FlagSample.frames(reused).isEmpty)
    for viewer in ["", "A", "B", "C", "D"] {
      let stage = FlagDirector()
      stage.watch(as: viewer)
      for i in 1..<frames.count {
        let before = frames[i - 1]["state"]
        let after = frames[i]["state"]
        for speed in ReplaySpeedButton.rates {
          stage.load(before, after, animate: true)
          let move = try XCTUnwrap(stage.move)
          if !viewer.isEmpty {
            for p in [move.attacker, move.defender] + Array(move.withdrawn.values)
            where !p.isEmpty && !p.hasPrefix(viewer) {
              let exposed =
                p.hasSuffix("旗") && before["players"][String(p.prefix(1))]["revealed"].flag
              XCTAssertTrue(p.hasSuffix("?") || exposed)
            }
          }
          var hits = 0
          var synchronized = true
          while !stage.complete {
            if stage.advance(speed / 60).contains(move.impact.rawValue) { hits += 1 }
            synchronized = synchronized && stage.landed == (stage.elapsed >= move.hit)
          }
          XCTAssertTrue(synchronized)
          XCTAssertEqual(hits, 1)
          XCTAssertEqual(stage.state["turn"].int, i)
          XCTAssertEqual(stage.state["board"].strings, after["board"].strings)
        }
      }
      XCTAssertEqual(stage.state["result"].text, "南北联军胜")
    }
  }
  private func move(
    _ a: String, _ d: String, _ result: String, _ survivor: String, viewer: String = "",
    reveal: [String] = [], end: Bool = false
  ) -> FlagDirector {
    var board = Array(repeating: "", count: 129)
    board[4] = a
    board[90] = d
    let first = Field(["turn": 2, "board": board, "log": [], "players": ["D": ["revealed": false]]])
    board[4] = ""
    board[90] = survivor
    let e: [String: Any] = [
      "path": [4, 90], "turn": 3, "seat": "A", "outcome": result, "enemy": String(d.prefix(1)),
      "reveal": reveal,
    ]
    let last = Field([
      "turn": 3, "board": board, "log": [e], "result": end ? "南北联军胜" : "",
      "winner": end ? "A,C" : "",
    ])
    let stage = FlagDirector()
    stage.watch(as: viewer)
    stage.load(first, last, animate: true)
    return stage
  }

  func testArcAndLongRail() throws {
    for edge in FlagRoute.bends {
      let r = try XCTUnwrap(FlagRoute(edge))
      let backwards = try XCTUnwrap(FlagRoute(edge.reversed()))
      XCTAssertEqual(abs(r.point(0.5).x), 2.75, accuracy: 0.0001)
      XCTAssertEqual(abs(r.point(0.5).y), 2.75, accuracy: 0.0001)
      XCTAssertEqual(r.point(0.3).x, backwards.point(0.7).x, accuracy: 0.0001)
    }
    let railway = try XCTUnwrap(FlagRoute([127, 128, 125, 122, 121, 120, 64, 69, 74, 79, 84]))
    XCTAssertEqual(railway.point(0), FlagMap.points[127])
    XCTAssertEqual(railway.point(1), FlagMap.points[84])
    for j in railway.points.indices {
      XCTAssertEqual(
        railway.point(railway.distances[j] / railway.length).x, railway.points[j].x,
        accuracy: 0.0001)
    }
    for bad in [[], [1], [1, 1], [0, 129], [-1, 5]] { XCTAssertNil(FlagRoute(bad)) }
  }

  func testImpactIsAtomicAndCuePlaysOnce() throws {
    let s = move("A司令", "D师长", "攻克", "A司令")
    let m = try XCTUnwrap(s.move)
    XCTAssertEqual(s.advance(m.hit - 0.01), ["pick", "slide"])
    XCTAssertEqual(s.state["board"][4].text, "A司令")
    XCTAssertEqual(s.state["board"][90].text, "D师长")
    XCTAssertFalse(s.state["log"][0].exists)
    XCTAssertEqual(s.advance(0.02), ["capture"])
    XCTAssertTrue(s.landed)
    XCTAssertEqual(s.state["board"][4].text, "")
    XCTAssertEqual(s.state["board"][90].text, "A司令")
    XCTAssertEqual(s.state["log"][0]["outcome"].text, "攻克")
    XCTAssertEqual(s.advance(10), [])
    XCTAssertTrue(s.complete)
    s.load(s.before, s.after, animate: false)
    XCTAssertTrue(s.landed && s.complete)
    XCTAssertEqual(s.advance(1), [])
  }

  func testPerspectiveHidesRanksAndSound() throws {
    let s = move("A司令", "D炸弹", "同归于尽", "", reveal: ["A"])
    let hit = try XCTUnwrap(s.move?.hit)
    XCTAssertEqual(s.move?.impact, .blast)
    s.watch(as: "B")
    XCTAssertEqual(s.move?.impact, .clash)
    XCTAssertEqual(s.move?.caption, tr("南军暗子 → 东军暗子", "South Hidden → East Hidden"))
    XCTAssertEqual(s.move?.highlight, tr("南军亮旗", "South flag revealed"))
    XCTAssertEqual(s.advance(hit + 0.02), ["pick", "slide", "clash"])
    XCTAssertEqual(s.advance(1), ["warning", "flag"])
    s.watch(as: "D")
    XCTAssertEqual(s.move?.caption, tr("南军暗子 → 东军炸弹", "South Hidden → East Bomb"))
    XCTAssertEqual(s.move?.impact, .blast)
    XCTAssertEqual(FlagVision.piece("D旗", Field(["D": ["revealed": true]]), "A"), "D旗")
    XCTAssertEqual(FlagVision.piece("D旗", Field(), "A"), "D?")
    XCTAssertEqual(move("A工兵", "D?", "攻克", "A工兵", viewer: "A").move?.impact, .capture)
  }

  func testCombatCasesAndFinalPlayback() throws {
    XCTAssertEqual(move("A工兵", "D地雷", "攻克", "A工兵").move?.impact, .defuse)
    XCTAssertEqual(move("A军长", "D地雷", "失利", "D地雷").move?.impact, .mine)
    XCTAssertEqual(move("A旅长", "D司令", "失利", "D司令").move?.impact, .rebuff)
    XCTAssertEqual(move("A排长", "D排长", "同归于尽", "").move?.impact, .clash)
    XCTAssertEqual(move("A旅长", "", "行军", "A旅长").move?.impact, .place)
    let s = move("A炸弹", "D旗", "夺旗", "", end: true)
    let m = try XCTUnwrap(s.move)
    XCTAssertEqual(m.impact, .blast)
    XCTAssertTrue(m.takesFlag)
    XCTAssertEqual(s.advance(m.hit + 0.05), ["pick", "slide", "blast"])
    XCTAssertFalse(s.complete)
    XCTAssertEqual(s.advance(1.5), ["flag", "victory"])
    XCTAssertEqual(s.state["result"].text, "南北联军胜")
    XCTAssertEqual(s.advance(4), [])
    XCTAssertTrue(s.complete)
  }

  func testOpeningAndSkip() {
    let stage = FlagDirector()
    stage.load(Field(), Field(["turn": 0]), animate: true, tour: true)
    XCTAssertEqual(stage.advance(1.34), ["deploy"])
    XCTAssertEqual(stage.phase, .mines)
    XCTAssertEqual(stage.advance(4.8), [])
    XCTAssertEqual(stage.phase, .force)
    stage.skipTour()
    XCTAssertEqual(stage.advance(1.2), ["march"])
    XCTAssertTrue(stage.complete)
    var board = Array(repeating: "", count: 129)
    board[26] = "A旗"
    for i in [20, 21, 25] { board[i] = "A地雷" }
    let plan = FlagPlan(board, seat: "A", force: false)
    XCTAssertEqual(plan?.title, tr("左营 · 双雷护旗", "Left HQ · 2 mines"))
    XCTAssertEqual(plan?.marks, [20, 21, 25, 26])
    board[20] = "A?"
    XCTAssertNil(FlagPlan(board, seat: "A", force: false))
  }

  func testPlayerIsAtBottomAndTrackMatchesEveryStation() {
    for (index, seat) in ["A", "B", "C", "D"].enumerated() {
      let orientation = FlagOrientation(seat)
      XCTAssertEqual(orientation.side(seat), "A")
      for i in 0..<30 {
        XCTAssertEqual(orientation.point(index * 30 + i), FlagArt.point(i))
      }
      let rotated = FlagMap.points.map(orientation.project)
      XCTAssertEqual(rotated.count, 129)
      XCTAssertTrue(FlagMap.points.allSatisfy(rotated.contains))
    }
  }

  private func masked(_ frame: Field, seat: String = "A") -> Field {
    let players = frame["players"]
    return frame.adding(["board": Field(frame["board"].strings.map { FlagVision.piece($0, players, seat) })])
  }

  func testAllLiveViewsRecoverContactsRevealsAndEliminations() throws {
    let states = Field.load("junqi-2")["frames"].rows.map { $0["state"] }
    for seat in ["A", "B", "C", "D"] {
      let frames = states.map { masked($0, seat: seat) }
      for first in stride(from: 0, to: frames.count - 1, by: 4) {
        let last = min(first + 4, frames.count - 1)
        let recovered = try XCTUnwrap(FlagRoomSteps.between(frames[first], frames[last], seat: seat),
                                      "\(seat) \(first)...\(last)")
        XCTAssertEqual(recovered.count, last - first)
        for (i, actual) in recovered.enumerated() {
          let turn = first + i + 1
          let original = frames[turn]
          XCTAssertEqual(actual["turn"].int, turn)
          XCTAssertEqual(actual["active"].text, original["active"].text)
          XCTAssertEqual(actual["board"].strings, original["board"].strings, "turn \(turn)")
          XCTAssertEqual(actual["log"][0]["turn"].int, turn)
          for side in ["A", "B", "C", "D"] {
            for field in ["flags", "count", "score", "alive", "revealed"] {
              XCTAssertEqual(actual["players"][side][field].int, original["players"][side][field].int,
                             "\(turn) \(side) \(field)")
            }
          }
        }
      }
    }
  }

  func testLaggedRoundIsSequentialEvenWithChatAndRepeatedPolls() throws {
    let frames = Field.load("junqi-2")["frames"].rows.map { masked($0["state"]) }
    let stage = FlagDirector()
    stage.receive(frames[2], seat: "A", animate: true)
    stage.receive(frames[5], seat: "A", animate: true)
    XCTAssertEqual(stage.advance(0.08, pickedBy: "A"), [])
    let latest = frames[6].adding(["chat": Field([["turn": 6, "quip": "later"] as [String: Any]])])
    stage.receive(latest, seat: "A", animate: true)
    stage.receive(frames[4], seat: "A", animate: true)
    stage.receive(latest, seat: "A", animate: true)
    XCTAssertEqual(stage.elapsed, 0.08)
    XCTAssertFalse(stage.canReviewRoom)
    for turn in 3...6 {
      let move = try XCTUnwrap(stage.move)
      XCTAssertEqual(move.event["turn"].int, turn)
      XCTAssertEqual(stage.state["turn"].int, turn - 1)
      XCTAssertFalse(stage.state["chat"][0]["quip"].text == "later")
      let cues = stage.advance(move.hit - stage.elapsed + 0.01, pickedBy: "A")
      XCTAssertEqual(cues.contains("pick"), turn != 3)
      XCTAssertEqual(stage.state["board"].strings, frames[turn]["board"].strings)
      _ = stage.advance(3)
    }
    XCTAssertEqual(stage.state["chat"][0]["quip"].text, "later")
    XCTAssertTrue(stage.canReviewRoom)
    stage.reviewRoomMoves()
    XCTAssertEqual(stage.move?.route.cells, [4, 90])
    XCTAssertEqual(stage.state["turn"].int, 2)
    stage.returnToRoom()
    XCTAssertEqual(stage.state["turn"].int, 6)
    XCTAssertTrue(stage.complete)
    stage.receive(frames[30], seat: "A", animate: true)
    XCTAssertTrue(stage.historyGap)
    XCTAssertTrue(stage.complete)
    XCTAssertFalse(stage.canReviewRoom)
    XCTAssertNil(stage.move)
    stage.receive(frames[30], seat: "B", animate: true)
    XCTAssertFalse(stage.canReviewRoom)
    XCTAssertFalse(stage.historyGap)
  }

  func testIncompleteOrConflictingMoveLogNeverCreatesABoard() throws {
    let frames = Field.load("junqi-2")["frames"].rows.map { masked($0["state"]) }
    let start = frames[2], latest = frames[6]
    var log = latest["log"].rows
    log.remove(at: 1)
    let gap = latest.adding(["log": .array(log)])
    XCTAssertNil(FlagRoomSteps.between(start, gap, seat: "A"))
    let conflict = latest.adding(["board": start["board"]])
    XCTAssertNil(FlagRoomSteps.between(start, conflict, seat: "A"))
    let stage = FlagDirector()
    stage.receive(start, seat: "A", animate: true)
    stage.receive(gap, seat: "A", animate: true)
    XCTAssertTrue(stage.historyGap)
    XCTAssertEqual(stage.state["board"].strings, latest["board"].strings)
    XCTAssertFalse(stage.canReviewRoom)
  }

  func testArchiveStaysWithinTheMembersWindowAndOutOfPublicHistory() async throws {
    final class Source: RoomPlaybackSource {
      var ref = "player"
      let isOwner = false
      let frames = Field.load("junqi-2")["frames"].rows
      var reads = [Int]()
      func roomFrame(_ replay: RoomReplay, turn: Int, member: String) async throws -> Field {
        reads.append(turn)
        return frames[turn].adding(["chat": Field([["turn": turn]])])
      }
      func playbackUsage(_ body: [String: Any]) async throws -> Field { throw ArenaError.invalid }
    }
    let source = Source()
    let row = Field(["id": -2, "start": 2, "latest": 7, "created": 1,
      "roomSeats": ["A": ["human": true, "name": "南风", "avatar": "xiaoyu"] as [String: Any],
                    "B": ["name": "棠梨", "avatar": "tangli"], "C": ["name": "青山"],
                    "D": ["name": "小白"]]] as [String: Any])
    let replay = try XCTUnwrap(RoomReplay(.junqi, row: row))
    let archive = FlagArchive(account: source, member: source.ref, replay: replay)
    let name = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
    defer { defaults.removePersistentDomain(forName: name) }
    let library = Library(defaults: defaults)
    let spectator = Spectator(StageRoute(game: .junqi, paused: true), library, archive: archive)
    defer { spectator.stop() }
    func settle() async throws {
      for _ in 0..<100 where spectator.busy { try await Task.sleep(for: .milliseconds(10)) }
      XCTAssertFalse(spectator.busy)
    }
    spectator.begin()
    try await settle()
    XCTAssertEqual(spectator.position, 2)
    XCTAssertFalse(spectator.flagsStage.opening.exists)
    XCTAssertNil(spectator.match)
    XCTAssertEqual(spectator.name("A"), "南风")
    XCTAssertEqual(spectator.illustration("A"), "xiaoyu")
    spectator.stepForward()
    try await settle()
    XCTAssertEqual(spectator.position, 3)
    XCTAssertEqual(spectator.flagChat[0]["turn"].int, 2)
    _ = spectator.flagsStage.advance(5)
    XCTAssertEqual(spectator.flagChat[0]["turn"].int, 3)
    spectator.seek(0)
    try await settle()
    XCTAssertEqual(spectator.position, 2)
    XCTAssertTrue(source.reads.allSatisfy { (2...7).contains($0) })
    source.ref = "another"
    spectator.seek(3)
    try await settle()
    XCTAssertTrue(spectator.error)
    XCTAssertEqual(spectator.position, 2)
    XCTAssertTrue(library.history.isEmpty)
    XCTAssertTrue(library.progress.isEmpty)
  }

  func testPublicPlaybackAdvancesFromTheLastLandedPosition() async throws {
    let frames = Field.load("junqi-2")["frames"].rows
    let spectator = Spectator(StageRoute(game: .junqi, demo: true), Library(), frames: frames)
    defer { spectator.stop() }
    spectator.last = 6
    spectator.seek(2)
    for _ in 0..<100 where spectator.busy { try await Task.sleep(for: .milliseconds(10)) }
    XCTAssertTrue(spectator.ready)
    spectator.playing = true
    for turn in 3...6 {
      spectator.tick()
      for _ in 0..<100 where spectator.busy { try await Task.sleep(for: .milliseconds(10)) }
      XCTAssertFalse(spectator.busy)
      XCTAssertEqual(spectator.position, turn)
      let stage = spectator.flagsStage
      let move = try XCTUnwrap(stage.move)
      XCTAssertEqual(stage.state["turn"].int, turn - 1)
      _ = stage.advance(move.hit + 0.01)
      XCTAssertEqual(stage.state["turn"].int, turn)
      _ = stage.advance(3)
      XCTAssertTrue(stage.complete)
    }
  }

  func testFrameWindowSharesReadsAndDiscardsStaleTurns() async throws {
    let buffer = FlagFrameBuffer()
    var requests = [Int]()
    let read: @MainActor (Int) async throws -> Field = { turn in
      requests.append(turn)
      if turn == 4 { throw ArenaError.invalid }
      return Field(turn)
    }
    buffer.warm(after: 0, through: 5, read: read)
    buffer.warm(after: 0, through: 5, read: read)
    let one = try await buffer.take(1)
    XCTAssertEqual(one?.int, 1)
    buffer.warm(after: 1, through: 5, read: read)
    let failed = try await buffer.take(4)
    XCTAssertNil(failed)
    XCTAssertEqual(requests, [1, 2, 3, 4])
    let two = try await buffer.take(2)
    XCTAssertEqual(two?.int, 2)
    buffer.cancel()
    let stale = try await buffer.take(3)
    XCTAssertNil(stale)
    buffer.warm(after: 4, through: 5, read: read)
    let five = try await buffer.take(5)
    XCTAssertEqual(five?.int, 5)
    XCTAssertEqual(requests, [1, 2, 3, 4, 5])
  }

  func testRoomPollAndReconnect() throws {
    let frames = Field.load("junqi-2")["frames"].rows
    let stage = FlagDirector()
    stage.receive(frames[7]["state"], seat: "A", animate: true)
    XCTAssertTrue(stage.complete)
    stage.receive(frames[8]["state"], seat: "A", animate: true)
    let move = try XCTUnwrap(stage.move)
    XCTAssertEqual(move.impact, .clash)
    XCTAssertEqual(stage.state["turn"].int, 7)
    XCTAssertEqual(stage.advance(move.hit - 0.01), ["pick", "slide"])
    stage.receive(frames[8]["state"], seat: "A", animate: true)
    XCTAssertEqual(stage.advance(0.02), ["clash"])
    XCTAssertEqual(stage.state["turn"].int, 8)
    stage.receive(frames[12]["state"], seat: "A", animate: true)
    XCTAssertFalse(stage.complete)
    XCTAssertEqual(stage.state["turn"].int, 8)
    XCTAssertEqual(stage.advance(10), ["warning", "flag"])
    for turn in 9...12 {
      let current = try XCTUnwrap(stage.move)
      XCTAssertEqual(current.event["turn"].int, turn)
      XCTAssertEqual(stage.state["turn"].int, turn - 1)
      _ = stage.advance(current.hit + 0.01)
      XCTAssertEqual(stage.state["turn"].int, turn)
      _ = stage.advance(5)
    }
    XCTAssertTrue(stage.complete)
    XCTAssertTrue(stage.advance(1).isEmpty)
  }
}
