import XCTest

final class ReplayTests: XCTestCase {
  @MainActor func testGameSelectionRemovesIncompatibleGenre() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments += ["-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
    app.launch()
    let tab = app.tabBars.buttons["回放"]
    XCTAssertTrue(tab.waitForExistence(timeout: 12))
    tab.tap()
    let filters = app.buttons["filters"]
    XCTAssertTrue(filters.waitForExistence(timeout: 10))
    filters.tap()
    let genre = app.buttons["filter-genre"]
    XCTAssertTrue(genre.waitForExistence(timeout: 8))
    genre.tap()
    app.buttons["推理"].tap()
    app.buttons["filter-game"].tap()
    app.buttons["俄罗斯方块"].tap()
    genre.tap()
    XCTAssertTrue(app.buttons["休闲"].waitForExistence(timeout: 4))
    XCTAssertFalse(app.buttons["推理"].exists)
    capture("TetrisChoices")
    app.buttons["休闲"].tap()
    app.buttons["filter-game"].tap()
    app.buttons["四国军棋"].tap()
    app.buttons["apply-filters"].tap()
    XCTAssertTrue(app.buttons["重置"].waitForExistence(timeout: 4))
    XCTAssertFalse(app.buttons["四国军棋 · 休闲"].exists)
    capture("JunqiFilter")
  }

  @MainActor func testResults() throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launchArguments += ["-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
    app.launch()
    let tab = app.tabBars.buttons["回放"]
    XCTAssertTrue(tab.waitForExistence(timeout: 12))
    tab.tap()
    let menu = app.buttons["results-mode"]
    XCTAssertTrue(menu.waitForExistence(timeout: 8))
    menu.tap()
    app.buttons["全部显示"].tap()
    let winners = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'replay-' AND label CONTAINS '获胜'"))
    XCTAssertTrue(winners.firstMatch.waitForExistence(timeout: 35))
    capture("Results")
    menu.tap()
    app.buttons["全部隐藏"].tap()
    XCTAssertFalse(winners.firstMatch.exists)
    capture("Hidden")
    menu.tap()
    app.buttons["仅已看完"].tap()
  }

  @MainActor func testHistoryFilters() throws {
    continueAfterFailure = false
    XCUIDevice.shared.orientation = .portrait
    let app = XCUIApplication()
    app.launchArguments += ["-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
    app.launch()
    let tab = app.tabBars.buttons["回放"]
    XCTAssertTrue(tab.waitForExistence(timeout: 12), app.debugDescription)
    tab.tap()
    let filters = app.buttons["filters"]
    XCTAssertTrue(filters.waitForExistence(timeout: 10))
    capture("History")
    filters.tap()
    let status = app.buttons["filter-status"]
    XCTAssertTrue(status.waitForExistence(timeout: 12), app.debugDescription)
    XCTAssertTrue(app.buttons["filter-time"].exists)
    status.tap()
    XCTAssertTrue(app.buttons["已完赛"].waitForExistence(timeout: 5))
    app.buttons["已完赛"].tap()

    app.buttons["filter-time"].tap()
    XCTAssertTrue(app.buttons["近 7 天"].waitForExistence(timeout: 5))
    app.buttons["近 7 天"].tap()
    capture("Filters")
    app.buttons["apply-filters"].tap()
    let reset = app.buttons["重置"]
    XCTAssertTrue(reset.waitForExistence(timeout: 4))
    XCTAssertTrue(app.buttons["已完赛 · 近 7 天"].waitForExistence(timeout: 4))
    capture("Filtered")
    reset.tap()
    XCTAssertFalse(reset.exists)
  }

  @MainActor func testReplaySpeedMenu() throws {
    continueAfterFailure = false
    XCUIDevice.shared.orientation = .portrait
    let app = XCUIApplication()
    app.launch()
    app.open(try XCTUnwrap(
      URL(string: "https://arena.flyingrtx.com/games/tank?match=13&replay&turn=2&paused=1")))
    let speed = app.buttons["stage-speed"]
    XCTAssertTrue(speed.waitForExistence(timeout: 10))
    for label in ["1.75×", "8×", "0.25×"] {
      speed.tap()
      let choice = app.buttons[label]
      XCTAssertTrue(choice.waitForExistence(timeout: 4))
      if label == "8×" {
        XCTAssertTrue(app.buttons["stage-rate-1.75"].isSelected)
        capture("Replay speed")
      }
      choice.tap()
      XCTAssertTrue(speed.wait(for: \.label, toEqual: label, timeout: 4))
    }
    XCTAssertTrue(app.staticTexts["round"].label.contains("2 / 19"))
  }

  @MainActor func testFourPlayersAndRotation() throws {
    continueAfterFailure = false
    XCUIDevice.shared.orientation = .portrait
    let app = XCUIApplication()
    app.launch()
    app.open(
      try XCTUnwrap(
        URL(string: "https://arena.flyingrtx.com/games/tank?match=13&replay&turn=2&paused=1")))
    XCTAssertTrue(app.buttons["play"].waitForExistence(timeout: 6))
    XCTAssertTrue(app.buttons["kill-4"].waitForExistence(timeout: 6))
    let deadline = Date().addingTimeInterval(6)
    while app.frame.width < app.frame.height && Date() < deadline {
      Thread.sleep(forTimeInterval: 0.1)
    }
    XCTAssertGreaterThan(app.frame.width, app.frame.height)
    for seat in ["A", "B", "C", "D"] {
      XCTAssertTrue(app.buttons["tank-focus-" + seat].isHittable)
      XCTAssertTrue(app.buttons["tank-log-" + seat].isHittable)
    }
    capture("Four")
    try verifyBoardRendered()
    defer { XCUIDevice.shared.orientation = .portrait }
    XCUIDevice.shared.orientation = .landscapeLeft
    XCTAssertTrue(app.buttons["expand"].waitForExistence(timeout: 5))
    capture("Landscape")
    try verifyBoardRendered()
    app.buttons["expand"].tap()
    XCTAssertTrue(app.buttons["shrink"].waitForExistence(timeout: 5))
    try verifyBoardRendered()
    app.buttons["shrink"].tap()
    app.buttons["next"].tap()
    XCUIDevice.shared.orientation = .portrait
    XCTAssertTrue(app.staticTexts["round"].waitForExistence(timeout: 6))
    XCTAssertTrue(app.staticTexts["round"].label.contains("3 / 19"))
  }

  @MainActor private func verifyBoardRendered() throws {
    let screenshot = XCUIScreen.main.screenshot().image
    XCTAssertGreaterThan(screenshot.size.width, screenshot.size.height)
    // Apply UIImage orientation before reading the underlying pixel buffer.
    let image = try XCTUnwrap(
      UIGraphicsImageRenderer(size: screenshot.size).image { _ in
        screenshot.draw(at: .zero)
      }.cgImage)
    let buffer = try XCTUnwrap(
      CGContext(
        data: nil, width: 320, height: 160, bitsPerComponent: 8,
        bytesPerRow: 1280, space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
    buffer.draw(image, in: CGRect(x: 0, y: 0, width: 320, height: 160))
    let pixels = try XCTUnwrap(buffer.data).assumingMemoryBound(to: UInt8.self)
    var red = 0
    var cyan = 0
    var board = 0
    var walls = 0
    for y in 28..<132 {
      for x in 24..<296 {
        let i = (320 * y + x) * 4
        // A colored pilot on either side can satisfy the red/blue checks even
        // when SpriteKit has detached. Inspect the center of the map as well.
        if (120..<200).contains(x) {
          if pixels[i] > 220 && pixels[i + 1] > 220 && pixels[i + 2] > 220 { board += 1 }
          if pixels[i] < 125 && pixels[i + 1] < 125 && pixels[i + 2] < 155 { walls += 1 }
        }
        if pixels[i] > 178 && pixels[i + 1] < 150 { red += 1 }
        if pixels[i + 2] > 175 && pixels[i] < 122 { cyan += 1 }
      }
    }
    XCTAssertGreaterThan(board, 3000)
    XCTAssertGreaterThan(walls, 40)
    XCTAssertGreaterThan(red, 3)
    XCTAssertGreaterThan(cyan, 3)
  }

  @MainActor func testFinalHitAndRecovery() throws {
    continueAfterFailure = false
    XCUIDevice.shared.orientation = .portrait
    let app = XCUIApplication()
    app.launch()
    let spring = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    func acceptPrompt() {
      for title in ["打开", "Open"] where spring.buttons[title].exists {
        spring.buttons[title].tap()
        return
      }
    }
    acceptPrompt()
    let link = try XCTUnwrap(
      URL(string: "https://arena.flyingrtx.com/games/tank?match=19&replay&turn=55&paused=1"))
    app.open(link)
    acceptPrompt()
    let play = app.buttons["play"]
    XCTAssertTrue(play.waitForExistence(timeout: 8), app.debugDescription)
    let label = app.staticTexts["round"]
    XCTAssertTrue(label.label.contains("55"))
    XCTAssertTrue(app.buttons["share"].exists)
    capture("Round 55")
    app.buttons["previous"].tap()
    XCTAssertTrue(label.label.contains("54"))
    app.buttons["next"].tap()
    XCTAssertTrue(label.label.contains("55"))
    play.tap()
    let outcome = app.staticTexts["outcome"]
    XCTAssertTrue(outcome.waitForExistence(timeout: 8), app.debugDescription)
    XCTAssertTrue(outcome.label.contains("GPT"))
    capture("Victory")
    app.buttons["previous"].tap()
    XCTAssertTrue(label.label.contains("55"))
    app.buttons["save-19"].tap()
    app.buttons["close"].tap()
    let hero = app.buttons["featured"]
    XCTAssertTrue(hero.waitForExistence(timeout: 5))
    capture("Home")
    app.terminate()
    app.launch()
    XCTAssertTrue(hero.waitForExistence(timeout: 8))
    XCTAssertTrue(hero.label.contains("55"), hero.label)
    hero.tap()
    XCTAssertTrue(play.waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons["kill-56"].waitForExistence(timeout: 5))
    app.buttons["kill-56"].tap()
    XCTAssertTrue(outcome.waitForExistence(timeout: 8))
  }
  @MainActor private func capture(_ name: String) {
    let item = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    item.name = name
    item.lifetime = .keepAlways
    add(item)
  }
}
