import XCTest

@MainActor final class RoomEntryTests: XCTestCase {
  private func start(_ args: [String]) -> XCUIApplication {
    continueAfterFailure = false
    XCUIDevice.shared.orientation = .portrait
    let app = XCUIApplication()
    app.launchArguments = args + ["-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
    app.launch()
    return app
  }

  private func capture(_ title: String) {
    let item = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    item.name = title
    item.lifetime = .keepAlways
    add(item)
  }

  func testRoomChangeIgnoresLateResponseAndLastSeatIsReachable() {
    let app = start(["-offlineJoinRoom"])
    let code = app.textFields["join-code"]
    let find = app.buttons["join-lookup"]
    XCTAssertTrue(code.waitForExistence(timeout: 8))
    code.tap()
    code.typeText("111111")
    find.tap()
    XCTAssertTrue(find.wait(for: \.isEnabled, toEqual: false, timeout: 3))
    code.tap()
    code.typeText(XCUIKeyboardKey.delete.rawValue + "2")
    XCTAssertTrue(find.wait(for: \.isEnabled, toEqual: true, timeout: 4))
    find.tap()
    XCTAssertTrue(app.staticTexts["狼人杀 · 111112"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.staticTexts["狼人杀 · 111111"].exists)
    capture("RoomChoices")
    let seat = app.buttons["join-seat-12"]
    for _ in 0..<3 where !seat.isHittable { app.scrollViews.firstMatch.swipeUp() }
    XCTAssertTrue(seat.isHittable)
    capture("RoomLastSeat")
    seat.tap()
    XCTAssertTrue(app.staticTexts["111112-12"].waitForExistence(timeout: 5))
  }
}
