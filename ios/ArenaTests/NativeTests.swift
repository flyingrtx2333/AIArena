import XCTest

@testable import AIArena

final class NativeTests: XCTestCase {
  func testMatchFailureTitles() {
    XCTAssertEqual(MatchService.failureTitle(URLError(.timedOut)), tr("连接超时", "Connection timed out"))
    XCTAssertEqual(MatchService.failureTitle(URLError(.notConnectedToInternet)), tr("网络未连接", "You’re offline"))
    XCTAssertEqual(MatchService.failureTitle(MatchService.ResponseError(status: 503)),
                   tr("服务暂不可用", "Service unavailable"))
    XCTAssertTrue(MatchService.failureTitle(MatchService.ResponseError(status: 409)).contains("409"))
  }

  func testSplashParity() {
    var st = SplashEngine(seed: 274201)
    let actions =
      "R R D D U! U L R L R! D D D D R! R D S D D U S! L L U U D S! U R R R R R R L R D U! U D L L D D L L U! U R S S L D U U D L R D U D U D D R L! U U R L D D S R L R R U S"
      .split(separator: " ")
    for a in actions {
      XCTAssertEqual(st.bot("A"), String(a), "turn \(st.turn)")
      st.step(String(a))
    }
    XCTAssertEqual(st.turn, 80)
    XCTAssertEqual(st.result, "A 积分获胜")
    XCTAssertEqual(st.seats.map { st.players[$0]!.score }, [28, 11, 16, 14])
    XCTAssertEqual(st.seats.map { st.players[$0]!.pos }, [71, 85, 57, 60])
    XCTAssertEqual(st.live, ["A", "C", "D"])
  }
  func testCouncilPrivacyAndIndexing() {
    let entries = [
      Field(["turn": 1, "type": "seer", "secret": true]), Field(["turn": 2, "type": "speech"]),
      Field(["turn": 3, "type": "vote"]),
    ]
    let full = CouncilNode.timeline(entries, 3, reveal: true)
    let hidden = CouncilNode.timeline(entries, 3, reveal: false)
    XCTAssertEqual(full.map(\.turn), [0, 1, 1, 2, 2, 3, 3])
    XCTAssertEqual(hidden.compactMap(\.line), [1, 2])
    XCTAssertEqual(hidden.last?.label, "阶段结算")
  }
  func testBoardAndArt() {
    XCTAssertEqual(FlagMap.points.count, 129)
    XCTAssertEqual(FlagMap.slots.count, 25)
    XCTAssertFalse(FlagMap.valid("旗", 25))
    XCTAssertFalse(FlagMap.valid("地雷", 17))
    XCTAssertFalse(FlagMap.valid("炸弹", 3))
    XCTAssertTrue(FlagMap.valid("旗", 28))
    for sheet in Chibi.sprites.keys {
      XCTAssertNotNil(Chibi.image(sheet, 0), sheet)
    }
    XCTAssertEqual(Hub.initial.films.first?.chapters?.count, 4)
  }

  func testBubblePracticeEmitsEventsFromResolvedMoves() {
    var game = SplashEngine(seed: 274201)
    var types = Set<String>()
    for _ in 0..<80 {
      let action = game.bot("A")
      let rows = game.step(action).map { Field($0) }
      let bursts = rows.filter { $0["type"].text == "burst" }
      XCTAssertEqual(bursts.count, game.bursts.count)
      for row in bursts {
        XCTAssertEqual(row["cells"].numbers, game.bursts[row["pos"].int])
      }
      types.formUnion(rows.map { $0["type"].text })
    }
    XCTAssertTrue(types.isSuperset(of: ["plant", "burst", "break", "pickup", "ko", "tide"]), "\(types)")
  }

  @MainActor func testPracticeRoundPayloads() {
    let clock = RoundPlayback()
    let log = [["card": "杀", "seat": "A", "target": "B"]]
    clock.load(.sanguo, previous: Field(), frame: Field(["turn": 1, "log": log]),
               film: false, animate: true)
    XCTAssertEqual(clock.events.first?["target"].text, "B")
    XCTAssertEqual(clock.advance(3).map(\.clip), ["paper", "clash"])
    clock.load(.tycoon, previous: Field(),
               frame: Field(["state": ["turn": 1], "events": [["steps": 3, "fee": 5]]]),
               film: false, animate: true)
    XCTAssertEqual(clock.advance(4).map(\.clip), ["bay-roll", "bay-fee"])
    XCTAssertTrue(clock.advance(4).isEmpty)
  }
}
