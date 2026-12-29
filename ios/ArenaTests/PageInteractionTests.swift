import JavaScriptCore
import XCTest

@testable import AIArena

final class PageInteractionTests: XCTestCase {
  func testMysteryFilesAreSeatBoundAndSolutionRequiresFinalState() {
    let players = ["A": ["name": "云"], "B": ["name": "风"]]
    var state: [String: Any] = [
      "phase": "inspect", "script": "rail", "players": players,
      "mine": ["secret": "我的线索", "hand": ["行李": "车票"]] as [String: Any],
      "roles": ["B": ["secret": "他人信息"]], "solution": ["culprit": "B"],
      "log": (1...27).reversed().map { ["text": String($0)] },
    ]
    func game(_ seat: String, finished: Bool = false) -> MysteryCase {
      MysteryCase(room: Field(["me": seat, "seats": ["A": ["human": true], "B": ["human": false]],
                               "phase": finished ? "finished" : "playing", "state": state] as [String: Any]))
    }
    XCTAssertEqual(game("A").mine["hand"]["行李"].text, "车票")
    XCTAssertFalse(game("").mine.exists)
    XCTAssertFalse(game("B").mine.exists)
    XCTAssertEqual(game("A").book, .rail)
    XCTAssertFalse(game("A").solution.exists)
    XCTAssertEqual(game("A").log.count, 27)
    XCTAssertEqual(game("A").log.last?["text"].text, "1")
    state.removeValue(forKey: "mine")
    state["phase"] = "done"
    state["result"] = "真凶落网"
    XCTAssertFalse(game("A").solution.exists)
    XCTAssertFalse(game("A", finished: true).mine.exists)
    XCTAssertEqual(game("A", finished: true).solution["culprit"].text, "B")
  }

  func testBayMapIncludesBothRingsAndAllBridgeLandings() {
    let points = BayMap.points
    XCTAssertEqual(points.count, 44)
    XCTAssertTrue(points.allSatisfy { (0...1).contains($0.x) && (0...1).contains($0.y) })
    for (start, end) in [(4, 30), (18, 38), (34, 11), (42, 25)] {
      let event = Field(["seat": "A", "pos": end, "path": [start, end]] as [String: Any])
      let movement = BayJourney(event: event, previous: Field(), size: points.count, time: 1)
      XCTAssertEqual(movement.path, [start, end])
      XCTAssertEqual(movement.position { points[$0] }.x, points[end].x, accuracy: 0.00001)
      XCTAssertEqual(movement.position { points[$0] }.y, points[end].y, accuracy: 0.00001)
    }
  }

  func testRoutesGroupByPathWithoutDroppingActions() {
    let routes = ["A": ["path": [4, 5]], "B": ["path": [4, 5]], "E": ["path": [4, 30]]]
    let prompt = Field(["routes": routes, "choices": ["A": "路过", "B": "购买", "E": "过桥"]] as [String: Any])
    let groups = BayRoute.groups(prompt)
    XCTAssertEqual(groups.map { $0.actions }, [["A", "B"], ["E"]])
    XCTAssertEqual(groups.last?.path, [4, 30])
  }

  func testRoomCodeRequiresExactlySixAsciiDigits() {
    XCTAssertTrue(RoomCodeRequest.valid("001234"))
    for invalid in ["", "12345", "1234567", "12a3456", "123 456", "１２３４５６"] {
      XCTAssertFalse(RoomCodeRequest.valid(invalid))
    }
  }

  func testSpeechLimitPreservesTheFullDraftAndCountsServerCodePoints() {
    let original = String(repeating: "字", count: 299) + "👍🏽尾"
    let long = RoomSpeech(original, limit: 300)
    XCTAssertEqual(long.line, original)
    XCTAssertEqual(long.excess, 2)
    XCTAssertFalse(long.canSend(required: false))
    let exact = RoomSpeech(String(repeating: "字", count: 298) + "👍🏽", limit: 300)
    XCTAssertTrue(exact.canSend(required: true))
    XCTAssertEqual(exact.excess, 0)
    XCTAssertEqual(RoomSpeech("甲\r\n乙\t丙", limit: 5).line, "甲 乙 丙")
    XCTAssertFalse(RoomSpeech(" \n ", limit: 6).canSend(required: true))
    XCTAssertTrue(RoomSpeech("", limit: 6).canSend(required: false))
  }

  func testSeatUsesItsOwnRoomAndOffer() {
    let lookup = RoomCodeRequest(code: "123456")
    let request = RoomCodeRequest(code: "123456", offer: Field(["seat": "H", "offer": "first"]))
    XCTAssertEqual(lookup.payload, ["action": "lookup", "code": "123456"])
    XCTAssertNotEqual(lookup.id, RoomCodeRequest(code: lookup.code).id)
    XCTAssertEqual(request.payload, ["action": "join", "code": "123456", "seat": "H", "offer": "first"])
  }

  func testNoReplayActionsOnlyOfferSupportedModes() {
    XCTAssertEqual(Game.allCases.filter { LobbyFallback($0) == .practice }, [.junqi, .bubble, .tycoon, .sanguo])
    XCTAssertEqual(Game.allCases.filter { LobbyFallback($0) == .demo }, [.tiandao, .mystery])
    XCTAssertEqual(Game.allCases.filter { LobbyFallback($0) == .history }, [.mafia, .tank, .starorbit, .tetris])
  }

  func testEmailCodeAndCooldownAreBoundToTheAddress() {
    let now = Date(timeIntervalSince1970: 1_000)
    var draft = LoginDraft()
    draft.identifier = " Alice@example.org "
    draft.sent(to: draft.email, retry: 60, now: now)
    draft.code = "123456"
    draft.identifier = "alice@EXAMPLE.org"
    XCTAssertTrue(draft.canSignIn)
    XCTAssertEqual(draft.resend, now.addingTimeInterval(60))
    draft.identifier = "bob@example.org"
    XCTAssertEqual(draft.code, "")
    XCTAssertLessThan(draft.resend, now)
    draft.code = "654321"
    draft.sent(to: "alice@example.org", retry: 45, now: now)
    XCTAssertTrue(draft.canSignIn)
    XCTAssertLessThan(draft.resend, now)
    draft.cooldown(for: draft.email, retry: 23, now: now)
    XCTAssertEqual(draft.resend, now.addingTimeInterval(23))
    XCTAssertTrue(draft.canSignIn)
    draft.sent(to: draft.email, retry: 0, now: now)
    XCTAssertEqual(draft.code, "")
    XCTAssertEqual(draft.resend, now.addingTimeInterval(60))
    draft.identifier = "alice@example.org"
    XCTAssertEqual(draft.resend, now.addingTimeInterval(45))
    draft.code = "abcdef"
    XCTAssertFalse(draft.canSignIn)
    draft.identifier = "owner"
    draft.code = "123456"
    XCTAssertFalse(draft.canSignIn)
  }

  func testSearchUsesTheGameAliasAndMatchNumberTogether() {
    let tank = Replay(game: "tank", id: 76, created: 1, turns: 2, players: ["gemini"])
    let other = Replay(game: "mafia", id: 76, created: 1, turns: 2, players: ["gemini"])
    for query in ["坦克大战 76", "坦克 #76", "钢铁防线 76", "Tank 76", "#76 坦克大战"] {
      XCTAssertTrue(tank.contains(query))
      XCTAssertTrue(HistoryEntry(tank).matches(query))
      XCTAssertFalse(other.contains(query))
    }
    XCTAssertFalse(tank.contains("坦克大战 77"))
    XCTAssertFalse(tank.contains("坦克大战 8"))
  }

  func testOnlyResumeTheOriginalPausedMatch() {
    var status: [String: Any] = ["id": 6, "running": false, "busy": false, "spectator": false,
      "matches": [["id": 6, "result": ""]]]
    XCTAssertNil(OwnerMatch.restore(5, status: Field(status)))
    let body = OwnerMatch.restore(6, status: Field(status))
    XCTAssertEqual(body?["action"] as? String, "play")
    XCTAssertEqual(body?["id"] as? Int, 6)
    for key in ["running", "busy", "spectator"] {
      status[key] = true
      XCTAssertNil(OwnerMatch.restore(6, status: Field(status)))
      status[key] = false
    }
    status["matches"] = [["id": 6, "result": "done"]]
    XCTAssertNil(OwnerMatch.restore(6, status: Field(status)))
  }

  func testTeamLayoutAndHistory() throws {
    let seats = "ABCDEFGH".map(String.init)
    let layout = TankLayout(seats: seats, teamMode: true)
    let archived = TankLayout(seats: seats, teamMode: false, teams: layout.teams.mapValues(\.rawValue))
    XCTAssertEqual(archived.portraitOrder, layout.portraitOrder)
    XCTAssertEqual(layout.wing(0), [0, 1, 2, 3])
    XCTAssertEqual(layout.wing(1), [4, 5, 6, 7])
    XCTAssertEqual(layout.portraitOrder, "AEBFCGDH".map(String.init))
    XCTAssertEqual(layout.size, CGSize(width: 1900, height: 1300))
    XCTAssertEqual(seats.map(layout.paintKey), "AAAABBBB".map(String.init))
    XCTAssertEqual(layout.winningSide(Array(seats.prefix(4))), .blue)
    XCTAssertEqual(layout.winningSide(Array(seats.suffix(4))), .red)
    XCTAssertNil(layout.winningSide([]))
    let solo = TankLayout(seats: seats, teamMode: false)
    XCTAssertEqual(Set(seats.map(solo.paintKey)).count, 8)
    XCTAssertNil(solo.winningSide(["A"]))
    let small = TankLayout(seats: Array(seats.prefix(4)), teamMode: true)
    XCTAssertEqual(small.size, CGSize(width: 1300, height: 900))
    XCTAssertEqual(small.wing(1), [1, 3])
    let config: [String: Any] = ["models": [:], "seats": seats, "team_mode": true]
    let data: [String: Any] = ["config": config, "id": 76, "created": 1, "latest": 4,
      "result": "红队胜出", "winner": "E,F,G,H"]
    let match = try JSONDecoder().decode(Match.self, from: JSONSerialization.data(withJSONObject: data))
    XCTAssertEqual(match.config.team_mode, true)
    let entry = HistoryEntry(Replay(match), row: Field(data))
    XCTAssertEqual(entry.outcome, tr("红队胜出", "Red team wins"))
    XCTAssertEqual(entry.players.filter(\.won).count, 4)
    XCTAssertEqual(entry.tank.config.team_mode, true)
    XCTAssertEqual(entry.tank.winner, "E,F,G,H")
  }

  @MainActor func testEightPlayerBattlefieldFitsEveryCorner() throws {
    let seats = "ABCDEFGH".map(String.init)
    let scene = Battlefield()
    scene.configure(TankLayout(seats: seats, teamMode: true))
    var tanks: [String: Any] = [:]
    for (i, seat) in seats.enumerated() {
      tanks[seat] = ["x": i < 4 ? 1.5 : 16.5, "y": 1.5 + 3 * Double(i % 4),
        "angle": 0, "kills": 0, "alive": true] as [String: Any]
    }
    let state: [String: Any] = ["walls": [[0, 0, 18, 0], [0, 12, 18, 12], [0, 0, 0, 12], [18, 0, 18, 12]],
      "tanks": tanks]
    let data = try JSONSerialization.data(withJSONObject: ["turn": 1, "state": state, "events": []] as [String: Any])
    let frame = try JSONDecoder().decode(Frame.self, from: data)
    scene.show(frame, animate: false, rate: 1, sound: false, reduce: true)
    let actors = scene.children.compactMap { $0 as? BattleTank }
    XCTAssertEqual(actors.count, 8)
    XCTAssertTrue(actors.allSatisfy { scene.frame.contains($0.calculateAccumulatedFrame()) })
    XCTAssertEqual(scene.camera?.position, CGPoint(x: 950, y: 650))
  }

  @MainActor func testTankTeamReactions() throws {
    let rig = try XCTUnwrap(TankRig.bundled)
    let context = try XCTUnwrap(JSContext())
    context.evaluateScript(rig.script)
    let result = context.evaluateScript("""
      (() => {
        const seats = [...'AEBFCGDH']
        const tanks = Object.fromEntries(seats.map(s => [s, {alive:true, x:1, y:2}]))
        const state = {turn:1, seats, tanks, events:[], winner:'A,B,C,D'}
        return seats.map(s => tankCue(state, s, 0, null, {}).outcome).join(',')
      })()
      """)
    XCTAssertEqual(result?.toString(), "win,loss,win,loss,win,loss,win,loss")
  }
}
