import XCTest
@testable import AIArena

@MainActor final class CouncilTextTests: XCTestCase {
  func testLobbyHasNoNightOrAliveCountAndSeparatesDuplicates() {
    let seats: [String: Any] = [
      "A": ["name": "Ada", "human": true], "B": ["name": "ada", "human": true],
      "C": ["name": "待选形象", "avatar": "unassigned"], "D": ["name": "待选形象", "avatar": "unassigned"],
      "E": ["reserved": true], "F": ["reserved": true],
    ]
    let room = Field(["phase": "lobby", "seats": seats] as [String: Any])
    let scene = CouncilScene(room: room, director: CouncilDirector(), faces: RoomFaces(room["seats"]))
    XCTAssertTrue(scene.waiting)
    XCTAssertEqual(scene.heading, tr("房间准备", "Lobby"))
    XCTAssertEqual(scene.composition, tr("6 个席位", "6 seats"))
    XCTAssertFalse(scene.beat.transition)
    XCTAssertFalse(scene.beat.night)
    XCTAssertEqual(Set(scene.people.map(\.name)).count, 6)
    XCTAssertTrue(scene.people.allSatisfy { $0.role.isEmpty })
  }

  func testPromptTargetsUseSeatKeysAndLeavePlayerNamesAlone() {
    let seats = Field([
      "A": ["name": "弃票", "human": true],
      "B": ["name": "南星2", "avatar": "nanxing"],
    ] as [String: Any])
    XCTAssertEqual(CouncilText.prompt("弃票", seats: seats, option: "A"), "弃票")
    XCTAssertEqual(CouncilText.prompt("弃票", seats: seats, option: "abstain"), tr("弃票", "Abstain"))
    XCTAssertEqual(CouncilText.prompt("毒 南星2", seats: seats, option: "B"), tr("毒 南星 2", "Poison Nanxing 2"))
    XCTAssertEqual(CouncilText.prompt("今晚 南星2被刀", seats: seats, saveTarget: "B"),
      tr("今晚 南星 2被刀", "Nanxing 2 was attacked tonight"))
    XCTAssertEqual(CouncilText.prompt("狼队密议 · 第 3 轮", seats: seats), tr("狼队密议 · 第 3 轮", "Wolf chat · Round 3"))
  }

  func testPublicAliasesStayDistinctInEveryLanguage() {
    let aliases = ["蓝色大肥鱼", "蓝色小肥鱼", "智谱", "小米", "混元四"]
    let names = CouncilText.distinctNames(aliases.map(CouncilText.publicName))
    XCTAssertEqual(Set(names).count, aliases.count)
    if ArenaLanguage.isEnglish {
      XCTAssertEqual(names, ["#1 DeepSeek", "#2 DeepSeek", "GLM", "MiMo", "HY4"])
    } else {
      XCTAssertEqual(names, aliases.map { tr($0, $0) })
    }
  }

  func testOnlyStructuredLogFieldsAreLocalized() {
    for kind in ["speech", "whisper", "farewell"] {
      let row = Field(["type": kind, "text": "狼队密议"])
      XCTAssertEqual(CouncilText.log(row, name: { $0 }), "狼队密议")
    }
    let row = Field(["type": "wolf_chat", "text": "提议刀 A：狼队密议", "target": "A", "seat": "B"])
    XCTAssertEqual(CouncilText.log(row, name: { _ in "Ada" }), tr("提议刀 Ada：", "Proposed attacking Ada · ") + "狼队密议")
    XCTAssertEqual(CouncilText.note("决定刀 A：再听（不急）今晚再看"), "再听（不急）今晚再看")
    let seer = Field(["type": "seer", "text": "查验 A → 好人（狼人）", "target": "A"])
    XCTAssertEqual(CouncilText.log(seer, name: { _ in "Ada" }, includeNote: false), tr("查验 Ada → 好人", "Checked Ada → Village"))
    let vote = Field(["type": "vote", "target": "B", "weight": 1.5] as [String: Any])
    XCTAssertEqual(CouncilText.log(vote, name: { _ in "Ada" }), tr("投给 Ada · 1.5 票", "Voted for Ada · 1.5 votes"))
    XCTAssertEqual(CouncilText.votes(1), tr("1 票", "1 vote"))
  }
}
