import XCTest
@testable import AIArena

final class NoticeTests: XCTestCase {
  private func notice(_ frequency: String, seen: Int = 0, end: Int = 0) -> ArenaNotice? {
    ArenaNotice(Field(["id": "demo", "frequency": frequency, "style": "card",
      "action": "play", "title": "title", "body": "body", "seen": seen, "end": end] as [String: Any]))
  }

  func testVisibilityAndExpiry() throws {
    let once = try XCTUnwrap(notice("once"))
    XCTAssertTrue(once.shouldShow(lastRead: 0, now: 90000))
    XCTAssertFalse(once.shouldShow(lastRead: 2, now: 90000))
    XCTAssertFalse(try XCTUnwrap(notice("once", seen: 1)).shouldShow(lastRead: 0, now: 90000))
    XCTAssertTrue(try XCTUnwrap(notice("launch")).shouldShow(lastRead: 90000, now: 90000))
    XCTAssertFalse(try XCTUnwrap(notice("launch", end: 90000)).shouldShow(lastRead: 0, now: 90000))
    XCTAssertNil(notice("unknown"))
    XCTAssertNil(ArenaNotice(Field()))
  }

  func testDayStartsAtMidnightInBeijing() throws {
    let daily = try XCTUnwrap(notice("daily", seen: 57597))
    XCTAssertFalse(daily.shouldShow(lastRead: 0, now: 57599))
    XCTAssertTrue(daily.shouldShow(lastRead: 0, now: 57600))
    XCTAssertFalse(daily.shouldShow(lastRead: 57600, now: 57602))
  }

  @MainActor func testBetaArtworkIsBundled() {
    XCTAssertNotNil(UIImage(named: "notice-beta.webp"))
  }
}
