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
    XCTAssertEqual(Hub.initial.films.first?.chapters?.count, 4)
  }
}
