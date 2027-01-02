import UIKit
import XCTest

@testable import AIArena

final class PublicCastTests: XCTestCase {
  @MainActor func testOnlySiteOwnerCanPickLocalEngine() {
    var room: [String: Any] = [
      "owner": true,
      "options": ["local": "本地策略", "private|route": "Private", "xiaoyu": "小雨", "xiaobai": "小白"],
      "offers": ["xiaoyu": ["brand": "xiaoyu"], "xiaobai": ["brand": "other"]],
    ]
    XCTAssertEqual(roomModelOptions(Field(room)).keys, ["xiaoyu"])
    room["offers"] = [:] as [String: Any]
    XCTAssertTrue(roomModelOptions(Field(room)).keys.isEmpty)
    room["canManageModels"] = true
    XCTAssertTrue(roomModelOptions(Field(room))["local"].exists)
  }

  func testPresentationArtworkKeepsIdentitiesSeparate() {
    XCTAssertEqual(Set(Cast.lineup), Set(Cast.publicNames.keys))
    let players = ["openai|gpt-6", "openai", "local", "yuelan", "xiaoyu", "unknown",
                   "minimax", "mimo", "nvidia", "deepseek", "qwen", "doubao"]
    let art = Cast.artwork(for: players)
    XCTAssertEqual(art, Cast.artwork(for: players))
    XCTAssertEqual(Set(art), Set(Cast.lineup))
    XCTAssertEqual(art[3], "yuelan")
    XCTAssertEqual(art[4], "xiaoyu")
    XCTAssertEqual(Cast.artwork("openai|gpt-6"), Cast.artwork("openai"))
    XCTAssertEqual(Cast.brand("openai|gpt-6"), "openai")
    XCTAssertEqual(Cast.artwork(for: ["custom-photo", "unassigned"]), ["custom-photo", "unassigned"])
    for film in Hub.initial.films {
      XCTAssertNotNil(Cast.publicNames[film.coverActors.left])
      XCTAssertNotNil(Cast.publicNames[film.coverActors.right])
      XCTAssertNotEqual(film.coverActors.left, film.coverActors.right)
    }
  }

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
      "B": ["model": "", "avatar": "unassigned"],
    ] as [String: Any])
    XCTAssertEqual(RoomFaces(seats).portraits, ["A": "xiaoyu", "B": "unassigned"])
    XCTAssertNotNil(Cast.portrait("unassigned", 0))
  }
}
