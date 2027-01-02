import XCTest

final class MotoUITests: XCTestCase {
  @MainActor private func capture(_ name: String) {
    let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    shot.name = name
    shot.lifetime = .keepAlways
    add(shot)
  }

  @MainActor func testNativeReplayAndPractice() throws {
    continueAfterFailure = false
    XCUIDevice.shared.orientation = .portrait
    let app = XCUIApplication()
    app.launchArguments = [
      "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN", "-selectedGame", "moto",
    ]
    app.launchEnvironment["ARENA_NOTICE_FIXTURE"] = #"{"items":[],"now":1}"#
    app.launch()
    XCTAssertTrue(app.buttons["featured"].waitForExistence(timeout: 20))
    Thread.sleep(forTimeInterval: 1)
    capture("Lobby")
    app.open(
      try XCTUnwrap(URL(string: "https://arena.flyingrtx.com/games/moto?match=7&replay&turn=1")))
    let seek = app.sliders.firstMatch
    XCTAssertTrue(seek.waitForExistence(timeout: 35))
    Thread.sleep(forTimeInterval: 2)
    XCTAssertGreaterThan(app.frame.width, app.frame.height)
    capture("Replay")
    app.buttons["播放"].firstMatch.tap()
    Thread.sleep(forTimeInterval: 1.2)
    app.buttons["暂停"].firstMatch.tap()
    app.buttons["声音设置"].firstMatch.tap()
    XCTAssertTrue(app.buttons["背景音乐"].firstMatch.waitForExistence(timeout: 4))
    app.buttons["背景音乐"].firstMatch.tap()
    app.buttons["声音设置"].firstMatch.tap()
    app.buttons["背景音乐"].firstMatch.tap()
    seek.adjust(toNormalizedSliderPosition: 0.46)
    Thread.sleep(forTimeInterval: 1)
    capture("Seek")
    for (current, next, name) in [
      ("追车", "车阵", "Pack"), ("车阵", "迎面", "Front"), ("迎面", "航拍", "Aerial"),
    ] {
      app.buttons[current].firstMatch.tap()
      app.buttons[next].firstMatch.tap()
      Thread.sleep(forTimeInterval: 0.5)
      XCTAssertTrue(app.buttons[next].firstMatch.isHittable)
      capture(name)
    }
    XCTAssertTrue(app.buttons["亲自上场"].firstMatch.isHittable)
    app.buttons["亲自上场"].firstMatch.tap()
    let button = app.buttons["开始对战"]
    XCTAssertTrue(button.waitForExistence(timeout: 20))
    let ready = NSPredicate(format: "enabled == true")
    let wait = XCTNSPredicateExpectation(predicate: ready, object: button)
    XCTAssertEqual(XCTWaiter.wait(for: [wait], timeout: 25), .completed)
    capture("Picker")
    button.tap()
    capture("Ignition")
    XCTAssertTrue(app.buttons["退出比赛"].waitForExistence(timeout: 40))
    Thread.sleep(forTimeInterval: 4)
    XCTAssertGreaterThan(app.frame.width, app.frame.height)
    capture("Race")
    XCTAssertTrue(app.staticTexts["油门"].firstMatch.isHittable)
    app.buttons["退出比赛"].tap()
    XCTAssertTrue(button.waitForExistence(timeout: 5))
    app.buttons["关闭"].firstMatch.tap()
    XCTAssertTrue(app.buttons["featured"].waitForExistence(timeout: 6))
    Thread.sleep(forTimeInterval: 1)
    XCTAssertLessThan(app.frame.width, app.frame.height)
  }
}
