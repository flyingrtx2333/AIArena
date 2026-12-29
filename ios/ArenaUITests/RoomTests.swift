import XCTest

@MainActor final class RoomTests: XCTestCase {
  private func openRoom(_ mode: String = "-offlineArmyRoom") -> XCUIApplication {
    continueAfterFailure = false
    XCUIDevice.shared.orientation = .portrait
    let app = XCUIApplication()
    app.launchArguments = [mode, "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
    app.launch()
    return app
  }

  private func capture(_ name: String, delay: Double = 0.3) {
    Thread.sleep(forTimeInterval: delay)
    let image = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    image.name = name
    image.lifetime = .keepAlways
    add(image)
  }

  func testChatWithoutScrolling() {
    let app = openRoom()
    let input = app.textFields["room-input"]
    let send = app.buttons["room-send"]
    let latest = app.descendants(matching: .any)["room-message-t40"]
    XCTAssertTrue(input.waitForExistence(timeout: 10))
    capture("ArmyPortrait")
    XCTAssertTrue(input.isHittable)
    XCTAssertTrue(latest.isHittable)
    XCTAssertTrue(app.buttons["room-source-4"].isHittable)
    app.buttons["room-log"].tap()
    XCTAssertTrue(input.isHittable)
    app.buttons["room-chat"].tap()
    input.tap()
    input.typeText("@")
    let target = app.buttons["room-to-B"]
    XCTAssertTrue(target.waitForExistence(timeout: 4))
    capture("ArmyMention")
    target.tap()
    input.typeText("Hi")
    XCTAssertTrue(send.isHittable && send.isEnabled)
    if app.keyboards.firstMatch.exists {
      XCTAssertLessThanOrEqual(send.frame.maxY, app.keyboards.firstMatch.frame.minY + 1)
    }
    capture("ArmyKeyboard")
    send.tap()
    let sent = app.descendants(matching: .any)["room-message-t41"]
    XCTAssertTrue(sent.waitForExistence(timeout: 5))
    XCTAssertTrue(sent.label.contains("DeepSeek") && sent.label.contains("Hi"), sent.label)
    if app.buttons["room-keyboard-hide"].exists { app.buttons["room-keyboard-hide"].tap() }
    app.buttons["room-emojis"].tap()
    app.buttons["room-expression-laugh"].tap()
    XCTAssertTrue(app.descendants(matching: .any)["room-message-t42"].waitForExistence(timeout: 5))
    XCUIDevice.shared.orientation = .landscapeLeft
    defer { XCUIDevice.shared.orientation = .portrait }
    capture("ArmyLandscape", delay: 0.65)
    XCTAssertTrue(input.isHittable)
    input.tap()
    input.typeText("ok")
    capture("ArmyLandscapeKeyboard")
    XCTAssertTrue(send.isHittable && send.isEnabled)
    send.tap()
    XCTAssertTrue(app.descendants(matching: .any)["room-message-t43"].waitForExistence(timeout: 5))
  }

  func testNoteAndPublicReferenceAreSeparate() {
    let app = openRoom()
    let hidden = app.buttons["room-cell-90"]
    XCTAssertTrue(hidden.waitForExistence(timeout: 10))
    hidden.tap()
    for rank in ["司令", "军长", "炸弹"] { app.buttons["flag-note-" + rank].tap() }
    XCTAssertFalse(app.buttons["flag-note-地雷"].isEnabled)
    capture("ArmyNote")
    app.buttons["flag-note-save"].tap()
    XCTAssertTrue(hidden.wait(for: \.isHittable, toEqual: true, timeout: 4))
    XCTAssertTrue(hidden.label.contains("疑似 司令"))
    capture("ArmyMarked")
    hidden.tap()
    app.buttons["flag-note-link"].tap()
    let input = app.textFields["room-input"]
    input.tap()
    input.typeText("Hi")
    app.buttons["room-send"].tap()
    let sent = app.descendants(matching: .any)["room-message-t41"]
    XCTAssertTrue(sent.waitForExistence(timeout: 5))
    XCTAssertTrue(sent.label.contains("◇") && !sent.label.contains("司令"), sent.label)
  }

  func testRoomBattle() {
    let app = openRoom()
    let source = app.buttons["room-source-4"]
    XCTAssertTrue(source.waitForExistence(timeout: 10))
    source.tap()
    capture("ArmySelection")
    app.buttons["room-destination-90"].tap()
    capture("ArmyFlight", delay: 0.04)
    capture("ArmyImpact", delay: 0.22)
    let action = app.staticTexts["room-army-action"]
    XCTAssertTrue(action.wait(for: \.label, toEqual: "西军行军", timeout: 5))
    XCTAssertTrue(app.textFields["room-input"].isHittable)
    XCTAssertFalse(source.exists)
    capture("ArmyLanded")
  }

  func testNightSpeechIsPrivateUntilInserted() {
    let app = openRoom("-offlineCouncilRoom")
    let draft = app.descendants(matching: .any)["night-draft"]
    XCTAssertTrue(draft.waitForExistence(timeout: 12))
    XCTAssertTrue(app.staticTexts["等待狼人行动"].exists)
    capture("CouncilNight")
    draft.tap()
    draft.typeText("hello")
    app.buttons["fixture-dawn"].tap()
    let insert = app.buttons["insert-night-draft"]
    XCTAssertFalse(insert.exists)
    app.buttons["不上警"].tap()
    XCTAssertTrue(insert.waitForExistence(timeout: 5))
    let speech = app.descendants(matching: .any)["room-speech"]
    XCTAssertNotEqual(speech.value as? String, "hello")
    insert.tap()
    XCTAssertEqual(speech.value as? String, "hello")
    XCTAssertFalse(insert.exists)
    capture("CouncilSpeech")
  }
}
