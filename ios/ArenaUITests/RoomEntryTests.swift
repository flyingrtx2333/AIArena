import XCTest

@MainActor final class RoomEntryTests: XCTestCase {
  private func start(_ args: [String]) -> XCUIApplication {
    continueAfterFailure = false
    XCUIDevice.shared.orientation = .portrait
    let app = XCUIApplication()
    app.launchArguments = args + ["-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"]
    app.launchEnvironment["ARENA_NOTICE_FIXTURE"] = #"{"items":[],"now":1}"#
    app.launch()
    return app
  }

  private func capture(_ title: String) {
    let item = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    item.name = title
    item.lifetime = .keepAlways
    add(item)
  }

  func testRoomStatementKeepsOverflowAndSubmitsOnlyAfterCorrection() {
    let app = start(["-offlineRoomSpeech"])
    let editor = app.descendants(matching: .any)["room-speech"]
    let confirm = app.buttons["只作陈述"]
    XCTAssertTrue(editor.waitForExistence(timeout: 8))
    XCTAssertFalse(confirm.isEnabled)
    editor.tap()
    editor.typeText("12345678")
    XCTAssertEqual(editor.value as? String, "12345678")
    XCTAssertFalse(confirm.isEnabled)
    XCTAssertEqual(app.staticTexts["speech-count"].label, "超出 2 字")
    capture("StatementOverflow")
    editor.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 2))
    XCTAssertTrue(confirm.isEnabled)
    confirm.tap()
    XCTAssertTrue(app.staticTexts["keep-123456"].waitForExistence(timeout: 4))
  }

  func testGuestFeedbackForm() {
    let app = start([])
    let library = app.tabBars.buttons["我的"]
    XCTAssertTrue(library.waitForExistence(timeout: 15))
    library.tap()
    app.buttons["library-feedback"].tap()
    let send = app.buttons["feedback-submit"]
    XCTAssertTrue(send.waitForExistence(timeout: 5))
    XCTAssertFalse(send.isEnabled)
    let note = app.descendants(matching: .any)["feedback-note"].firstMatch
    note.tap()
    note.typeText("   ")
    XCTAssertFalse(send.isEnabled)
    note.typeText("test")
    XCTAssertTrue(send.isEnabled)
    app.buttons["取消"].tap()
    XCTAssertTrue(send.waitForNonExistence(timeout: 5))
  }

  func testHomeAndLibraryUseTheSameLobbyTab() {
    let app = start(["-selectedGame", "mafia"])
    let play = app.buttons["play-mafia"]
    XCTAssertTrue(play.waitForExistence(timeout: 15))
    let lobby = app.tabBars.buttons["大厅"]
    XCTAssertFalse(app.buttons["rooms"].exists)
    capture("ArenaHome")
    app.buttons["game-ranks"].tap()
    let standings = app.navigationBars["战绩榜"]
    XCTAssertTrue(standings.waitForExistence(timeout: 6))
    XCTAssertTrue(app.buttons["game-mafia"].firstMatch.isSelected)
    standings.buttons["完成"].tap()
    XCTAssertTrue(play.wait(for: \.isHittable, toEqual: true, timeout: 6))
    play.tap()
    XCTAssertTrue(app.buttons["create-mafia"].waitForExistence(timeout: 6))
    XCTAssertTrue(lobby.isSelected)
    app.tabBars.buttons["我的"].tap()
    app.buttons["rooms"].tap()
    XCTAssertTrue(app.buttons["room-join"].waitForExistence(timeout: 6))
    XCTAssertTrue(lobby.isSelected)
  }

  func testRoomPreviewsMoveAndJoinOpensSignIn() throws {
    continueAfterFailure = false
    XCUIDevice.shared.orientation = .portrait
    let app = XCUIApplication()
    app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_US"]
    app.launchEnvironment["ARENA_NOTICE_FIXTURE"] = #"{"items":[],"now":1}"#
    app.launch()
    let rooms = app.tabBars.buttons["Lobby"]
    XCTAssertTrue(rooms.waitForExistence(timeout: 12))
    rooms.tap()
    let cards = ["mafia", "junqi"].map { app.buttons["create-" + $0] }
    for card in cards {
      XCTAssertTrue(card.wait(for: \.isHittable, toEqual: true, timeout: 6))
    }
    if !UIAccessibility.isReduceMotionEnabled && !UIApplication.shared.preferredContentSizeCategory.isAccessibilityCategory {
      Thread.sleep(forTimeInterval: 1)
      let first = cards.map { $0.screenshot().pngRepresentation }
      Thread.sleep(forTimeInterval: 0.85)
      for (index, card) in cards.enumerated() {
        XCTAssertNotEqual(first[index], card.screenshot().pngRepresentation, card.identifier)
      }
    }
    capture("RoomEnglish")
    app.buttons["room-join"].tap()
    XCTAssertTrue(app.secureTextFields["Password"].waitForExistence(timeout: 8))
    XCTAssertTrue(app.buttons["login-code"].isHittable)
    XCTAssertTrue(app.buttons["login-password"].isSelected)
    capture("LoginEnglish")
  }

  func testGuestCanOpenWatchAndCorrectRoomCode() {
    let app = start([])
    let rooms = app.tabBars.buttons["大厅"]
    XCTAssertTrue(rooms.waitForExistence(timeout: 12))
    rooms.tap()
    let watch = app.buttons["room-watch"]
    XCTAssertTrue(watch.wait(for: \.isHittable, toEqual: true, timeout: 6))
    XCTAssertTrue(app.buttons["room-join"].isHittable)
    XCTAssertTrue(app.buttons["create-junqi"].isHittable)
    capture("RoomHall")
    watch.tap()
    let code = app.textFields["watch-code"]
    XCTAssertTrue(code.waitForExistence(timeout: 6))
    let submit = app.buttons["watch-submit"]
    XCTAssertFalse(submit.isEnabled)
    code.tap()
    code.typeText("1234567")
    XCTAssertFalse(submit.isEnabled)
    app.buttons["清空房间号"].tap()
    code.typeText("123456")
    let name = app.textFields["watch-name"]
    name.tap()
    name.typeText("Alice")
    XCTAssertTrue(submit.isEnabled)
    capture("GuestWatch")
  }

  func testRoomCodeDoesNotSilentlyDropExtraDigits() {
    let app = start(["-offlineJoinRoom"])
    let code = app.textFields["join-code"]
    let lookup = app.buttons["join-lookup"]
    XCTAssertTrue(code.waitForExistence(timeout: 8))
    code.tap()
    code.typeText("1234567")
    XCTAssertEqual(code.value as? String, "1234567")
    XCTAssertFalse(lookup.isEnabled)
    XCTAssertTrue(app.staticTexts["房间号须为六位数字"].exists)
    capture("LongRoomCode")
    code.typeText(XCUIKeyboardKey.delete.rawValue)
    XCTAssertTrue(lookup.isEnabled)
    lookup.tap()
    XCTAssertTrue(app.staticTexts["狼人杀 · 123456"].waitForExistence(timeout: 5))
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
    XCTAssertTrue(seat.wait(for: \.isHittable, toEqual: true, timeout: 4))
    XCTAssertTrue(app.buttons["join-seat-2"].isHittable)
    XCTAssertGreaterThanOrEqual(seat.frame.height, 44)
    capture("RoomLastSeat")
    seat.tap()
    XCTAssertTrue(app.staticTexts["111112-12"].waitForExistence(timeout: 5))
  }

  func testOverflowSurvivesNightAndRequiresCorrectionBeforeSending() {
    let app = start(["-offlineCouncilRoom", "-shortSpeech"])
    let draft = app.descendants(matching: .any)["night-draft"]
    let count = app.staticTexts["speech-count"]
    XCTAssertTrue(draft.waitForExistence(timeout: 10))
    draft.tap()
    draft.typeText("12345678")
    XCTAssertTrue(count.wait(for: \.label, toEqual: "超出 2 字", timeout: 4))
    XCTAssertEqual(draft.value as? String, "12345678")
    app.buttons["fixture-dawn"].tap()
    app.buttons["不上警"].tap()
    app.buttons["insert-night-draft"].tap()
    let speech = app.descendants(matching: .any)["room-speech"]
    let send = app.buttons["说完了"]
    XCTAssertEqual(speech.value as? String, "12345678")
    XCTAssertFalse(send.isEnabled)
    capture("CouncilOverLimit")
    speech.tap()
    speech.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 2))
    XCTAssertTrue(count.wait(for: \.label, toEqual: "6 / 6", timeout: 4))
    XCTAssertTrue(send.isEnabled)
    speech.typeText("9")
    XCTAssertFalse(send.isEnabled)
    XCTAssertEqual(speech.value as? String, "1234569")
  }
}
