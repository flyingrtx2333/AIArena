import UIKit
import XCTest

@testable import AIArena

final class PublicCastTests: XCTestCase {
  @MainActor func testRoomPortraits() throws {
    XCTAssertEqual(Cast.publicNames.count, 12)
    for (id, name) in Cast.publicNames {
      XCTAssertEqual(Cast.brand(id), id)
      XCTAssertEqual(Hub.label(id), name)
      let art = try XCTUnwrap(Cast.portrait(id, 0))
      XCTAssertGreaterThan(art.size.width, 300)
      XCTAssertTrue(art === Cast.portrait(id, 0))
      let sheet = try XCTUnwrap(UIImage(named: "duel-\(id).webp")?.cgImage)
      XCTAssertEqual(sheet.width, 272 * 4)
      XCTAssertEqual(sheet.height, 369 * 4)
      for pose in 1..<6 {
        let still = try XCTUnwrap(Cast.portrait(id, pose))
        XCTAssertEqual(still.size.width, 272)
        XCTAssertEqual(still.size.height, 369)
        XCTAssertTrue(still === Cast.portrait(id, pose))
      }
    }
    XCTAssertEqual(Cast.brand("openai|gpt-6-luna"), "openai")
    let seats = Field([
      "A": ["model": "xiaoyu", "avatar": "xiaoyu"],
      "B": ["model": "local", "avatar": "unassigned"],
    ] as [String: Any])
    XCTAssertEqual(RoomFaces(seats).portraits, ["A": "xiaoyu", "B": "unassigned"])
    XCTAssertNotNil(Cast.portrait("unassigned", 0))
  }
}
