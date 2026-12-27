import XCTest

final class ReplayTests: XCTestCase {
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
    capture("Four")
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
    for y in 28..<132 {
      for x in 24..<296 {
        let i = (320 * y + x) * 4
        if pixels[i] > 178 && pixels[i + 1] < 150 { red += 1 }
        if pixels[i + 2] > 175 && pixels[i] < 122 { cyan += 1 }
      }
    }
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
