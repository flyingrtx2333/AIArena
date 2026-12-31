import XCTest
@testable import AIArena

final class NewPlayerTests: XCTestCase {
  func testChineseScriptsAndAliases() {
    for id in ["zh_TW", "zh-Hant-TW", "zh-HK"] {
      XCTAssertEqual(ArenaLanguage.code(for: id), "zh-Hant")
    }
    XCTAssertEqual(ArenaLanguage.code(for: "zh-Hans-TW"), "zh-Hans")
    XCTAssertEqual(ArenaLanguage.code(for: "en-US"), "en")
    XCTAssertEqual(ArenaLanguage.traditional("邮箱验证码登录"), "電子信箱驗證碼登入")
    for (game, names) in [("junqi", ["四國軍棋", "四国军棋", "Four Flags"]),
                          ("tetris", ["俄羅斯方塊", "俄罗斯方块", "TETRIS"]),
                          ("mafia", ["狼人殺", "狼人杀", "Werewolf"])] {
      let row = Replay(game: game, id: 2, created: 1, turns: 1, players: ["GPT", "GLM"])
      for name in names {
        XCTAssertTrue(row.contains(name + " GPT #2"), name)
        XCTAssertFalse(row.contains(name + " #23"))
      }
    }
  }

  func testDiscoverStartsWithSelectedGameAndKeepsCupsSearchable() throws {
    let cups = try JSONDecoder().decode([TankCup].self, from: Data("""
    [{"id":1,"total":12,"done":0,"created":80,"status":"pending","name":"锦标赛"},
     {"id":2,"total":12,"done":12,"created":60,"status":"finished","name":"锦标赛"}]
    """.utf8))
    let rows = ["junqi", "tetris", "mafia", "junqi"].enumerated().map { i, g in
      Replay(game: g, id: i, created: 50-i, turns: 5, players: [])
    }
    let visible = MatchFeed.discover(rows, cups: cups, selected: .mafia)
    XCTAssertEqual(visible.first?.id, rows[2].key)
    XCTAssertEqual(Set(visible.map(\.id)), Set(rows.map(\.key) + ["cup-2"]))
    XCTAssertEqual(visible.count, rows.count + 1)
    XCTAssertTrue(cups[0].matches("鋼鐵防線 錦標賽"))
  }

  func testNoStartUntilEveryMemberHasOptedIn() {
    func state(_ allowed: Bool, _ waiting: Int) -> RoomStartPermission {
      RoomStartPermission(Field(["me": "A", "aiPrivacy": [
        "providers": ["Provider"], "scope": "scope", "allowed": allowed, "waiting": waiting,
      ]] as [String: Any]))
    }
    XCTAssertEqual(state(false, 2), .review)
    XCTAssertEqual(state(true, 1), .waiting(1))
    XCTAssertEqual(state(true, 0), .ready)
    XCTAssertEqual(RoomStartPermission(Field()), .ready)
    XCTAssertEqual(RoomStartPermission(Field(["aiPrivacy": ["scope": "x"]])), .waiting(0))
    XCTAssertEqual(Cast.roomName(Field(["name": "南星2", "human": true] as [String: Any])), "南星2")
  }

  func testEditedDialogueRequiresExactPublicMatchAndText() throws {
    struct Cue: Decodable { let original, subtitle: String }
    let cues = try ArenaAPI.resource("mafia-51-en", as: [Cue].self)
    let i = try XCTUnwrap(cues.firstIndex { !$0.subtitle.isEmpty })
    let match = Replay(game: "mafia", id: 51, created: 1798397396, turns: 24, players: [])
    var log = Array(repeating: Field(), count: i + 1)
    log[i] = Field(["type": "whisper", "text": cues[i].original, "secret": true] as [String: Any])
    let translated = ReplaySubtitles.display(log, for: match, language: "en")[i]
    XCTAssertEqual(translated["text"].text, cues[i].subtitle)
    XCTAssertTrue(translated["secret"].flag)
    XCTAssertFalse(CouncilNode.visible(translated, false))
    log[i] = Field(["type": "whisper", "text": "different"])
    XCTAssertEqual(ReplaySubtitles.display(log, for: match, language: "en")[i]["text"].text, "different")
  }

  func testRangeValidation() throws {
    func accepts(_ code: Int, _ header: String) throws -> Bool {
      let response = try XCTUnwrap(HTTPURLResponse(url: Hub.origin, statusCode: code,
        httpVersion: nil, headerFields: ["Content-Range": header]))
      return FilmStream.valid(response, range: 10..<20, length: 100)
    }
    XCTAssertTrue(try accepts(206, "bytes 10-19/100"))
    XCTAssertFalse(try accepts(200, "bytes 10-19/100"))
    XCTAssertFalse(try accepts(206, "bytes 0-9/100"))
    XCTAssertFalse(try accepts(206, "bytes 10-19/99"))
  }

  func testCaptionTracks() throws {
    let films = ["tank-04", "tank-01-03", "mafia-01", "mafia-02", "mafia-03", "mafia-04",
                 "junqi-01", "tetris-16-ep04", "tetris-01-05", "tetris-17-21", "tetris-22-26"]
    for id in films {
      let rows = try ArenaAPI.resource("captions-" + id, as: [FilmCaption].self)
      XCTAssertFalse(rows.isEmpty)
      var previous = 0.0
      for row in rows {
        XCTAssertTrue(row.start >= previous && row.end > row.start && !row.text.isEmpty, id)
        previous = row.end
      }
    }
  }
}
