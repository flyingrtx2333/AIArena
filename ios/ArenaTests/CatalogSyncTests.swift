import XCTest
@testable import AIArena

final class CatalogSyncTests: XCTestCase {
  func testServerControlsOrderStatusMetadataAndPractice() throws {
    defer { Hub.initial.installCatalog() }
    let json = """
    {"catalog":[{"id":"mafia","status":"soon","player":false},
      {"id":"unknown","status":"live"},
      {"id":"bubble","status":"live"},{"id":"tycoon","status":"live"},
      {"id":"tank","status":"live","title":"测试","en_title":"Test","player":true,
       "mobile":{"order":0,"info":"简介","infoEN":"Info","search":"keyword","genres":["strategy"],
         "practice":"play","unit":"步","unitEN":"steps"}},
      {"id":"tank","status":"live"}],"films":[],"recent":[]}
    """
    let hub = try JSONDecoder().decode(Hub.self, from: Data(json.utf8))
    hub.installCatalog()
    XCTAssertEqual(hub.directory, [.tank, .mafia])
    XCTAssertEqual(hub.games, [.tank])
    XCTAssertEqual(Game.tank.title, tr("测试", "Test"))
    XCTAssertTrue(Game.tank.practice)
    XCTAssertTrue(ReplayGenre.strategy.contains(.tank))
    XCTAssertFalse(Game.mafia.isPlayerGame)
  }

  func testRejectedEditSurvivesRestartWithoutBlockingNextBatch() throws {
    var queue = CloudQueue()
    for i in 0...5 {
      let replay = Replay(game: "moto", id: i, created: 100, turns: 20, players: ["A"])
      queue.add(replay, position: 1, at: i + 1)
    }
    let first = queue.batch(excluding: [])
    XCTAssertEqual(first.count, 4)
    queue.add(first[1].replay, position: 10, at: 12)
    let pending = try queue.acknowledge(first, cleared: 0, rejected: [0])
    let next = queue.batch(excluding: pending)
    XCTAssertEqual(next.map { $0.replay.id }, [4, 5, 1])
    XCTAssertEqual(next.last?.position, 10)
    queue.acknowledge(next, cleared: 0)
    XCTAssertTrue(queue.batch(excluding: pending).isEmpty)
    let loaded = try JSONDecoder().decode(CloudQueue.self, from: JSONEncoder().encode(queue))
    XCTAssertEqual(loaded.batch(excluding: []), [first[0]])
    XCTAssertThrowsError(try queue.acknowledge(pending, cleared: 0, rejected: [1]))
    XCTAssertEqual(queue.changes, pending)
    queue.reset(at: 15)
    XCTAssertTrue(queue.changes.isEmpty)
  }
}
