import XCTest

@MainActor final class RoomTests: XCTestCase {
  private func openRoom(_ mode: String? = "-offlineArmyRoom", extra: [String] = []) -> XCUIApplication {
    continueAfterFailure = false
    XCUIDevice.shared.orientation = .portrait
    let app = XCUIApplication()
    app.launchArguments = [mode].compactMap { $0 } + ["-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN"] + extra
    app.launchEnvironment["ARENA_NOTICE_FIXTURE"] = #"{"items":[],"now":1}"#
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

  private func swipe(_ app: XCUIApplication, from: CGFloat, to: CGFloat, y: CGFloat = 0.52) {
    let start = app.coordinate(withNormalizedOffset: CGVector(dx: from, dy: y))
    let end = app.coordinate(withNormalizedOffset: CGVector(dx: to, dy: y))
    start.press(forDuration: 0.05, thenDragTo: end)
  }

  func testThinkingFollowsSeatsAndEdgesUnwindOneLevel() {
    let app = openRoom("-offlineCouncilRoom", extra: ["-thinkingSeats"])
    for (i, key) in ["H", "B", "F"].enumerated() {
      if i > 0 { app.buttons["音效"].tap() }
      let badge = app.descendants(matching: .any)["council-thinking-" + key]
      let seat = app.buttons["seat-" + key]
      XCTAssertTrue(seat.waitForExistence(timeout: 10))
      capture("CouncilThinking" + key)
      XCTAssertTrue(badge.waitForExistence(timeout: 4))
      XCTAssertLessThan(hypot(badge.frame.midX - seat.frame.midX, badge.frame.midY - seat.frame.midY), 100)
      XCTAssertEqual(app.descendants(matching: .any)
        .matching(NSPredicate(format: "identifier BEGINSWITH 'council-thinking-'")).count, 1)
    }
    let seat = app.buttons["seat-F"]
    swipe(app, from: 0.73, to: 0.23)
    XCTAssertTrue(seat.isHittable)
    seat.tap()
    let detail = app.buttons["council-details"]
    XCTAssertTrue(detail.waitForExistence(timeout: 5))
    XCTAssertTrue(app.descendants(matching: .any)["focus-thinking-F"].waitForExistence(timeout: 4))
    capture("CouncilThinkingFocus")
    detail.tap()
    XCTAssertTrue(app.buttons["dialog-close"].waitForExistence(timeout: 4))
    swipe(app, from: 0.98, to: 0.42)
    XCTAssertTrue(detail.wait(for: \.isHittable, toEqual: true, timeout: 4))
    swipe(app, from: 0.02, to: 0.6)
    XCTAssertTrue(seat.waitForExistence(timeout: 5))
    swipe(app, from: 0.98, to: 0.45)
    XCTAssertTrue(app.staticTexts["fixture-hall"].waitForExistence(timeout: 6))
  }

  func testArmyEdgeReturnsToHall() {
    let app = openRoom()
    let input = app.textFields["room-input"]
    let hide = app.buttons["room-keyboard-hide"]
    XCTAssertTrue(input.waitForExistence(timeout: 10))
    input.tap()
    input.typeText("draft")
    XCTAssertTrue(hide.waitForExistence(timeout: 4))
    swipe(app, from: 0.98, to: 0.46, y: 0.32)
    XCTAssertTrue(hide.wait(for: \.exists, toEqual: false, timeout: 4))
    XCTAssertEqual(input.value as? String, "draft")
    swipe(app, from: 0.02, to: 0.52, y: 0.65)
    XCTAssertTrue(app.staticTexts["fixture-hall"].waitForExistence(timeout: 6))
  }

  private func waitForLayout(_ app: XCUIApplication, landscape: Bool) {
    let layout = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
      let frame = app.windows.firstMatch.frame
      return !frame.isEmpty && (landscape ? frame.width > frame.height : frame.height > frame.width)
    }, object: app)
    wait(for: [layout], timeout: 6)
  }

  func testCancelAfterPauseCanRestoreOriginalMatch() {
    let app = openRoom("-offlineOwnerMatch", extra: ["-runningMatch"])
    let pause = app.buttons["暂停当前对局"]
    XCTAssertTrue(pause.waitForExistence(timeout: 8))
    pause.tap()
    app.alerts.buttons["确认"].tap()
    XCTAssertTrue(app.buttons["owner-restore"].waitForExistence(timeout: 5))
    app.buttons["owner-cancel"].tap()
    app.buttons["恢复原局并退出"].tap()
    XCTAssertTrue(app.staticTexts["offline-restored"].waitForExistence(timeout: 5))
  }

  func testOfflineOwnerNewMatch() {
    let app = openRoom("-offlineOwnerMatch")
    let start = app.buttons["owner-start"]
    XCTAssertTrue(start.wait(for: \.isEnabled, toEqual: true, timeout: 8))
    app.buttons["owner-seat-A"].tap()
    app.buttons["GPT"].firstMatch.tap()
    capture("LobbyOwnerMatch")
    start.tap()
    XCTAssertTrue(app.alerts.firstMatch.waitForExistence(timeout: 4))
    XCTAssertTrue(app.alerts.staticTexts["开局后将调用云端模型，可能产生费用。"].exists)
    app.alerts.buttons["确认"].tap()
    XCTAssertTrue(app.staticTexts["offline-created"].waitForExistence(timeout: 5))
  }

  func testTankReturnsPortraitTwice() throws {
    let app = openRoom(nil, extra: ["-selectedGame", "tank"])
    let url = try XCTUnwrap(URL(string: "https://arena.flyingrtx.com/games/tank?match=13&replay&turn=2&paused=1"))
    for _ in 0..<2 {
      app.open(url)
      XCTAssertTrue(app.buttons["close"].waitForExistence(timeout: 15))
      waitForLayout(app, landscape: true)
      app.buttons["close"].tap()
      XCTAssertTrue(app.buttons["featured"].waitForExistence(timeout: 9))
      waitForLayout(app, landscape: false)
    }
  }

  func testLandscapeTankEdgeCollapsesBeforeReturning() throws {
    let app = openRoom(nil, extra: ["-selectedGame", "tank"])
    defer { XCUIDevice.shared.orientation = .portrait }
    try app.open(XCTUnwrap(URL(string: "https://arena.flyingrtx.com/games/tank?match=13&replay&turn=2&paused=1")))
    let expand = app.buttons["expand"]
    XCTAssertTrue(expand.waitForExistence(timeout: 15))
    XCUIDevice.shared.orientation = .landscapeLeft
    expand.tap()
    XCTAssertTrue(app.buttons["shrink"].waitForExistence(timeout: 6))
    swipe(app, from: 0.98, to: 0.56)
    XCTAssertTrue(expand.waitForExistence(timeout: 6))
    // Avoid starting on the Dynamic Island in landscape.
    swipe(app, from: 0.02, to: 0.53, y: 0.72)
    XCTAssertTrue(app.buttons["featured"].waitForExistence(timeout: 9))
    capture("TankReturn", delay: 1)
    XCTAssertTrue(app.buttons["close"].waitForNonExistence(timeout: 4))
    waitForLayout(app, landscape: false)
  }

  func testTabHistoryAndDirectorySwipeBack() {
    let app = openRoom(nil)
    let all = app.buttons["all-games"]
    XCTAssertTrue(all.waitForExistence(timeout: 15))
    all.tap()
    XCTAssertTrue(app.buttons["dialog-close"].waitForExistence(timeout: 5))
    swipe(app, from: 0.98, to: 0.45)
    XCTAssertTrue(all.wait(for: \.isHittable, toEqual: true, timeout: 5))
    app.tabBars.buttons["大厅"].tap()
    XCTAssertTrue(app.buttons["room-join"].waitForExistence(timeout: 5))
    app.tabBars.buttons["回放"].tap()
    let filters = app.buttons["filters"]
    XCTAssertTrue(filters.waitForExistence(timeout: 8))
    filters.tap()
    XCTAssertTrue(app.buttons["apply-filters"].waitForExistence(timeout: 5))
    swipe(app, from: 0.98, to: 0.51, y: 0.7)
    XCTAssertTrue(filters.wait(for: \.isHittable, toEqual: true, timeout: 5))
    XCTAssertTrue(app.buttons["apply-filters"].waitForNonExistence(timeout: 5))
    swipe(app, from: 0.02, to: 0.48, y: 0.14)
    XCTAssertTrue(app.buttons["room-join"].waitForExistence(timeout: 5))
    swipe(app, from: 0.98, to: 0.45)
    XCTAssertTrue(all.wait(for: \.isHittable, toEqual: true, timeout: 5))
  }

  func testHallAndTheaterSwipeBack() {
    let app = openRoom(nil, extra: ["-selectedGame", "junqi"])
    let rooms = app.tabBars.buttons["大厅"]
    XCTAssertTrue(rooms.waitForExistence(timeout: 15))
    rooms.tap()
    XCTAssertTrue(app.buttons["room-join"].waitForExistence(timeout: 6))
    swipe(app, from: 0.98, to: 0.48)
    let practice = app.buttons["practice-junqi"]
    XCTAssertTrue(practice.waitForExistence(timeout: 8))
    practice.tap()
    XCTAssertTrue(app.buttons["stage-close"].waitForExistence(timeout: 12))
    swipe(app, from: 0.02, to: 0.51)
    XCTAssertTrue(practice.wait(for: \.isHittable, toEqual: true, timeout: 6))
  }

  func testDeploymentWarningKeepsSelectedFlag() {
    let app = openRoom(extra: ["-deployArmy"])
    checkSwapWarning(app, ready: "room-deploy", prefix: "room-cell-", screenshot: "RoomSwapAlert")
  }

  func testPracticeSwapWarning() {
    let app = openRoom("-offlineFlagPractice")
    checkSwapWarning(app, ready: "flags-start", prefix: "station-", screenshot: "PracticeSwapAlert")
  }

  private func checkSwapWarning(_ app: XCUIApplication, ready: String, prefix: String, screenshot: String) {
    XCTAssertTrue(app.buttons[ready].waitForExistence(timeout: 15))
    let flag = app.buttons[prefix + "28"]
    let otherBase = app.buttons[prefix + "26"]
    XCTAssertTrue(flag.label.contains("军旗"))
    flag.tap()
    app.buttons[prefix + "0"].tap()
    let alert = app.alerts["无法交换棋子"]
    XCTAssertTrue(alert.waitForExistence(timeout: 6))
    XCTAssertTrue(alert.staticTexts["军旗只能放在大本营"].exists)
    capture(screenshot)
    alert.buttons["知道了"].tap()
    XCTAssertTrue(flag.label.contains("军旗"))
    otherBase.tap()
    XCTAssertTrue(otherBase.label.contains("军旗"))
  }

  func testChatWithoutScrolling() {
    let app = openRoom()
    let input = app.textFields["room-input"]
    let send = app.buttons["room-send"]
    let latest = app.descendants(matching: .any)["room-message-t40"]
    XCTAssertTrue(input.waitForExistence(timeout: 10))
    capture("ArmyPortrait")
    XCTAssertTrue(input.isHittable)
    XCTAssertTrue(latest.isHittable, "Latest \(latest.frame), input \(input.frame)")
    XCTAssertTrue(app.buttons["room-source-4"].isHittable)
    app.buttons["room-log"].tap()
    XCTAssertTrue(input.isHittable)
    app.buttons["room-chat"].tap()
    input.tap()
    input.typeText("@")
    let target = app.buttons["room-to-B"]
    XCTAssertTrue(target.waitForExistence(timeout: 4))
    capture("ArmyMention")
    XCTAssertTrue(app.buttons["room-source-4"].isHittable)
    target.tap()
    input.typeText("Hi")
    XCTAssertTrue(send.isHittable && send.isEnabled)
    if app.keyboards.firstMatch.exists {
      XCTAssertLessThanOrEqual(send.frame.maxY, app.keyboards.firstMatch.frame.minY + 1)
    }
    capture("ArmyKeyboard")
    XCTAssertTrue(app.buttons["room-source-4"].isHittable)
    XCTAssertTrue(latest.isHittable)
    send.tap()
    let sent = app.descendants(matching: .any)["room-message-t41"]
    XCTAssertTrue(sent.waitForExistence(timeout: 5))
    XCTAssertTrue(sent.label.contains("DeepSeek") && sent.label.contains("Hi"), sent.label)
    if app.buttons["room-keyboard-hide"].exists { app.buttons["room-keyboard-hide"].tap() }
    app.buttons["room-emojis"].tap()
    app.buttons["room-expression-laugh"].tap()
    let expression = app.descendants(matching: .any)["room-message-t42"]
    XCTAssertFalse(expression.exists)
    XCTAssertTrue(send.isEnabled)
    send.tap()
    XCTAssertTrue(expression.waitForExistence(timeout: 5))
    XCUIDevice.shared.orientation = .landscapeLeft
    defer { XCUIDevice.shared.orientation = .portrait }
    capture("ArmyLandscape", delay: 0.65)
    XCTAssertTrue(input.isHittable)
    input.tap()
    input.typeText("ok")
    app.buttons["room-emojis"].tap()
    app.buttons["room-expression-laugh"].tap()
    XCTAssertEqual(input.value as? String, "ok")
    XCTAssertFalse(app.descendants(matching: .any)["room-message-t43"].exists)
    XCTAssertTrue(expression.isHittable)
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

  func testLiveCouncilSpeechCutaway() {
    let app = openRoom("-offlineCouncilRoom", extra: ["-speechCutaway", "-council.automaticCamera", "YES"])
    XCTAssertTrue(app.buttons["不上警"].waitForExistence(timeout: 12))
    app.buttons["不上警"].tap()
    let close = app.buttons["council-focus-close"]
    let quote = app.staticTexts["council-narration"]
    let field = app.descendants(matching: .any)["room-speech"]
    let send = app.buttons["说完了"]
    XCTAssertTrue(close.waitForExistence(timeout: 8))
    XCTAssertTrue(quote.label.contains("平安夜"))
    XCTAssertTrue(field.isHittable && send.isHittable)
    XCTAssertTrue(app.buttons["自爆"].isHittable)
    XCTAssertLessThanOrEqual(field.frame.maxX, send.frame.minX)
    capture("CouncilSpeaking")
    // Let the automatic shot finish before opening the same seat manually.
    XCTAssertTrue(app.buttons["seat-H"].waitForExistence(timeout: 15))
    XCTAssertEqual(app.staticTexts["council-name-A"].label, "测试玩家")
    XCTAssertEqual(app.staticTexts["council-name-H"].label, "Gemini")
    capture("CouncilReturn")
    app.buttons["seat-H"].tap()
    XCTAssertTrue(close.waitForExistence(timeout: 4))
    XCTAssertTrue(quote.label.contains("平安夜"))
    capture("CouncilPinnedA", delay: 0.8)
    capture("CouncilPinnedB", delay: 0.55)
    app.buttons["council-next-seat"].tap()
    XCTAssertTrue(app.staticTexts["council-action"].wait(for: \.label, toEqual: "测试玩家", timeout: 5))
    capture("CouncilPlayer")
    close.tap()
    field.tap()
    field.typeText("hello")
    XCTAssertTrue(app.staticTexts["5 / 300"].exists)
    XCTAssertTrue(send.isHittable)
    let prior = app.descendants(matching: .any)["council-previous-speaker"]
    XCTAssertTrue(prior.waitForExistence(timeout: 4))
    XCTAssertTrue(prior.label.contains("Gemini"))
    capture("CouncilKeyboard")
    send.tap()
    XCTAssertFalse(field.exists)
    app.buttons["自爆"].tap()
    XCTAssertTrue(app.buttons["确认自爆"].waitForExistence(timeout: 4))
  }

  func testCouncilCanReadPastFortyEntries() {
    let app = openRoom("-offlineCouncilRoom", extra: ["-longJournal"])
    XCTAssertTrue(app.buttons["实录"].waitForExistence(timeout: 10))
    let first = app.staticTexts["Journal-1"]
    let bottom = app.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.91))
    let top = app.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.54))
    for _ in 0..<10 {
      if first.exists && first.isHittable { break }
      bottom.press(forDuration: 0.02, thenDragTo: top, withVelocity: .fast, thenHoldForDuration: 0)
    }
    XCTAssertTrue(first.waitForExistence(timeout: 4))
    XCTAssertTrue(first.isHittable)
    capture("CouncilOldest")
  }

  func testNightSpeechIsPrivateUntilInserted() {
    let app = openRoom("-offlineCouncilRoom")
    let draft = app.descendants(matching: .any)["night-draft"]
    XCTAssertTrue(draft.waitForExistence(timeout: 12))
    XCTAssertTrue(app.staticTexts["等待狼人行动"].exists)
    capture("CouncilNight")
    draft.tap()
    draft.typeText("hello")
    let seats = app.descendants(matching: .any)["council-compact-seats"]
    XCTAssertTrue(seats.waitForExistence(timeout: 4))
    XCTAssertFalse(app.descendants(matching: .any)["council-previous-speaker"].exists)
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
    XCTAssertTrue(seats.waitForExistence(timeout: 4))
    XCTAssertEqual(app.staticTexts["compact-name-A"].label, "测试玩家")
    let last = app.staticTexts["compact-name-H"]
    XCTAssertEqual(last.label, "Gemini")
    XCTAssertLessThanOrEqual(last.frame.maxX, app.frame.maxX)
    capture("CouncilSpeech")
  }
}
