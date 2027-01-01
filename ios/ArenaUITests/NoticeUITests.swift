import XCTest

final class NoticeUITests: XCTestCase {
  @MainActor private func start(_ style: String, action: String = "play") throws -> XCUIApplication {
    continueAfterFailure = false
    let app = XCUIApplication()
    let item: [String: Any] = ["id": UUID().uuidString, "revision": 1, "style": style,
      "title": "公测期间，免费畅玩", "body": "登录后可在「我的」免费领取积分。",
      "image": style == "card" ? "beta" : "star", "frequency": "once", "action": action, "game": "junqi"]
    let data = try JSONSerialization.data(withJSONObject: ["now": 1800000000, "items": [item]])
    app.launchEnvironment["ARENA_NOTICE_FIXTURE"] = String(decoding: data, as: UTF8.self)
    app.launchArguments = ["-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN", "-selectedGame", "mafia"]
    app.launch()
    XCTAssertTrue(app.buttons["notice-close"].waitForExistence(timeout: 10))
    return app
  }

  @MainActor func testCardDismissRelaunchAndReview() throws {
    let app = try start("card")
    app.buttons["notice-action"].tap()
    XCTAssertTrue(app.buttons["notice-close"].waitForNonExistence(timeout: 3))
    app.terminate()
    app.launch()
    XCTAssertTrue(app.buttons["featured"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["notice-close"].waitForExistence(timeout: 1.5))
    app.tabBars.buttons["我的"].tap()
    app.buttons["notices"].tap()
    let row = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'notice-'")).firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 5))
    row.tap()
    app.buttons["开始体验"].tap()
    XCTAssertTrue(app.buttons["featured"].waitForExistence(timeout: 5))
  }

  @MainActor func testBannerExpandAndSelectGame() throws {
    let app = try start("banner", action: "game")
    app.buttons["notice-expand"].tap()
    app.buttons["notice-action"].tap()
    XCTAssertTrue(app.buttons["game-junqi"].wait(for: \.isSelected, toEqual: true, timeout: 5))
  }

  @MainActor func testSheetCloseAndResume() throws {
    let app = try start("sheet")
    app.buttons["notice-close"].tap()
    XCTAssertTrue(app.buttons["notice-close"].waitForNonExistence(timeout: 3))
    XCUIDevice.shared.press(.home)
    app.activate()
    XCTAssertFalse(app.buttons["notice-close"].waitForExistence(timeout: 1))
  }

  @MainActor func testBannerTimeoutRestoresHeader() throws {
    let app = try start("banner")
    XCTAssertTrue(app.buttons["notice-close"].waitForNonExistence(timeout: 10))
    XCTAssertTrue(app.buttons["all-games"].isHittable)
  }

  @MainActor func testCreditsActionOpensAccountForGuest() throws {
    let app = try start("sheet", action: "credits")
    app.buttons["notice-action"].tap()
    XCTAssertTrue(app.buttons["login-password"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons["关闭"].waitForExistence(timeout: 4))
  }
}
