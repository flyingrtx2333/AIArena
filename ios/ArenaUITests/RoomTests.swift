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

  func testFormationDialog() {
    let app = openRoom("-offlineFlagPractice")
    XCTAssertTrue(app.buttons["flags-start"].waitForExistence(timeout: 15))
    let save = app.buttons["保存"]
    let load = app.buttons["载入"]
    let name = "F" + String(UUID().uuidString.prefix(6))
    XCTAssertTrue(load.isHittable)
    load.tap()
    XCTAssertTrue(app.navigationBars["载入阵型"].waitForExistence(timeout: 4))
    app.navigationBars.buttons["取消"].firstMatch.tap()
    XCTAssertTrue(save.wait(for: \.isHittable, toEqual: true, timeout: 4))
    save.tap()
    let field = app.textFields["formation-name"]
    XCTAssertTrue(field.waitForExistence(timeout: 4))
    field.tap()
    field.typeText(name)
    app.buttons["formation-confirm"].tap()
    XCTAssertTrue(save.wait(for: \.isHittable, toEqual: true, timeout: 4))
    let flag = app.buttons["station-28"]
    flag.tap()
    app.buttons["station-26"].tap()
    XCTAssertFalse(flag.label.contains("军旗"))
    save.tap()
    XCTAssertTrue(app.buttons[name].waitForExistence(timeout: 4))
    app.buttons[name].tap()
    XCTAssertTrue(app.alerts["覆盖阵型"].waitForExistence(timeout: 4))
    app.alerts.buttons["取消"].tap()
    app.navigationBars.buttons["取消"].firstMatch.tap()
    XCTAssertTrue(load.wait(for: \.isHittable, toEqual: true, timeout: 4))
    load.tap()
    XCTAssertTrue(app.buttons[name].waitForExistence(timeout: 4))
    app.buttons[name].tap()
    XCTAssertTrue(flag.wait(for: \.isHittable, toEqual: true, timeout: 4))
    XCTAssertTrue(flag.label.contains("军旗"))
  }

  func testRoomFormationMenu() {
    let app = openRoom(extra: ["-deployArmy"])
    XCTAssertTrue(app.buttons["room-deploy"].waitForExistence(timeout: 15))
    app.buttons["换阵"].tap()
    app.buttons["载入阵型"].tap()
    XCTAssertTrue(app.navigationBars["载入阵型"].waitForExistence(timeout: 4))
  }

  func testPracticeArmyNamesMatchPortraits() {
    let app = openRoom("-offlineFlagPractice")
    for (seat, name) in [("A", "你"), ("B", "南星"), ("C", "月岚"), ("D", "知夏")] {
      let army = app.buttons["flags-army-" + seat]
      XCTAssertTrue(army.waitForExistence(timeout: 10))
      XCTAssertTrue(army.label.contains(" · " + name + " · "), army.label)
    }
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
    XCTAssertTrue(flag.isHittable && app.buttons[ready].isHittable)
    flag.tap()
    capture(prefix == "room-cell-" ? "RoomDeploy" : "PracticeDeploy")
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
    XCTAssertTrue(sent.label.contains("青山") && sent.label.contains("Hi"), sent.label)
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

  func testDeploymentZoomAndRankSelection() {
    let app = openRoom(extra: ["-deployArmy"])
    let flag = app.buttons["room-cell-28"]
    let rank = app.buttons["flag-rank-旗"]
    XCTAssertTrue(flag.waitForExistence(timeout: 10))
    XCTAssertTrue(rank.isHittable)
    let original = flag.frame
    let zoom = app.buttons["room-zoom"]
    zoom.tap()
    XCTAssertTrue(flag.wait(for: \.isHittable, toEqual: true, timeout: 4))
    XCTAssertGreaterThan(flag.frame.width, original.width * 1.65)
    XCTAssertTrue(app.buttons["room-cell-0"].isHittable)
    rank.tap()
    XCTAssertTrue(rank.isSelected)
    capture("ArmyZoom")
    flag.tap()
    XCTAssertFalse(rank.isSelected)
    zoom.tap()
    XCTAssertTrue(flag.wait(for: \.isHittable, toEqual: true, timeout: 4))
    XCTAssertEqual(flag.frame.width, original.width, accuracy: 1)
  }

  func testArmyRematchNextToResult() {
    let app = openRoom(extra: ["-finishedArmy"])
    let button = app.buttons["room-again"]
    XCTAssertTrue(button.waitForExistence(timeout: 10))
    let title = app.staticTexts["room-army-action"]
    XCTAssertEqual(title.label, "南北联军胜")
    XCTAssertEqual(title.frame.midY, button.frame.midY, accuracy: 3)
    XCTAssertTrue(button.isHittable)
    capture("ArmyResult")
    button.tap()
    XCTAssertTrue(app.buttons["确认再战"].waitForExistence(timeout: 4))
  }

  private func openArmyReplay(mine: Bool) -> XCUIApplication {
    let app = openRoom(extra: [mine ? "-archiveArmy" : "-publicArmy"])
    if mine {
      let entry = app.buttons["room-replay-junqi:-2"]
      XCTAssertTrue(entry.waitForExistence(timeout: 10))
      entry.tap()
    }
    XCTAssertTrue(app.buttons["stage-play"].waitForExistence(timeout: 10))
    for key in ["stage-speed", "stage-camera", "stage-sound", "flags-view", "flags-zoom", "flags-army-A"] {
      XCTAssertTrue(app.buttons[key].isHittable, key)
    }
    XCTAssertEqual(app.buttons["stage-history"].exists, !mine)
    XCTAssertEqual(app.buttons["stage-bookmark"].exists, !mine)
    XCTAssertEqual(app.buttons["replay-usage"].exists, mine)
    return app
  }

  func testPublicArmyTheaterControls() {
    let app = openArmyReplay(mine: false)
    XCTAssertEqual(app.staticTexts["stage-position"].label, "2 / 89")
    capture("PublicArmy")
    app.buttons["stage-start"].tap()
    XCTAssertTrue(app.staticTexts["stage-position"].wait(for: \.label, toEqual: "0 / 89", timeout: 4))
  }

  func testArmyArchivePlaysThroughAndSeeks() {
    let app = openArmyReplay(mine: true)
    let position = app.staticTexts["stage-position"]
    XCTAssertEqual(position.label, "2 / 7")
    XCTAssertEqual(app.staticTexts["flags-action"].label, "东军 → 北军 · 失利")
    XCTAssertTrue(app.buttons["flags-army-A"].label.contains("南风"))
    XCTAssertFalse(app.buttons["stage-previous"].isEnabled)
    capture("MyArmy")
    app.buttons["stage-play"].tap()
    XCTAssertTrue(position.wait(for: \.label, toEqual: "4 / 7", timeout: 7))
    capture("MyArmyPlaying", delay: 0.05)
    XCTAssertTrue(position.wait(for: \.label, toEqual: "7 / 7", timeout: 9))
    app.buttons["stage-previous"].tap()
    XCTAssertTrue(position.wait(for: \.label, toEqual: "6 / 7", timeout: 4))
    app.buttons["stage-next"].tap()
    XCTAssertTrue(position.wait(for: \.label, toEqual: "7 / 7", timeout: 4))
    app.buttons["stage-start"].tap()
    XCTAssertTrue(position.wait(for: \.label, toEqual: "2 / 7", timeout: 4))
    app.buttons["stage-close"].tap()
    XCTAssertTrue(app.buttons["room-replay-junqi:-2"].waitForExistence(timeout: 5))
  }

  func testArmyArchiveChatPerspectiveAndUsage() {
    let app = openArmyReplay(mine: true)
    app.buttons["flags-tab-3"].tap()
    let message = app.descendants(matching: .any)["room-message-archive-message"]
    XCTAssertTrue(message.waitForExistence(timeout: 4))
    capture("MyArmyChat")
    app.buttons["flags-view"].tap()
    app.buttons["南军视角"].tap()
    XCTAssertEqual(app.buttons["flags-view"].label, "南军视角")
    XCTAssertFalse(message.exists)
    XCTAssertFalse(app.buttons["flags-tab-3"].exists)
    app.buttons["replay-usage"].tap()
    XCTAssertTrue(app.staticTexts["暂无 AI 调用记录"].waitForExistence(timeout: 5))
    app.buttons["完成"].tap()
    app.buttons["stage-speed"].tap()
    app.buttons["stage-rate-2.0"].tap()
    XCTAssertEqual(app.buttons["stage-speed"].label, "2×")
    XCUIDevice.shared.orientation = .landscapeLeft
    defer { XCUIDevice.shared.orientation = .portrait }
    XCTAssertTrue(app.buttons["stage-play"].isHittable)
    XCTAssertTrue(app.buttons["flags-zoom"].isHittable)
    capture("MyArmyWide", delay: 0.55)
  }

  func testArmyThinkingUsesCharacterName() {
    let app = openRoom()
    let source = app.buttons["room-source-4"]
    XCTAssertTrue(source.waitForExistence(timeout: 10))
    let thinking = app.staticTexts["青山正在思考"]
    XCTAssertFalse(thinking.exists)
    source.tap()
    app.buttons["room-destination-90"].tap()
    XCTAssertTrue(thinking.waitForExistence(timeout: 5))
  }

  func testLaggedArmyRoundAndReview() {
    let app = openRoom(extra: ["-laggedArmy"])
    let source = app.buttons["room-source-4"]
    XCTAssertTrue(source.waitForExistence(timeout: 10))
    source.tap()
    app.buttons["room-destination-90"].tap()
    let next = app.buttons["room-source-90"]
    let action = app.staticTexts["room-army-action"]
    XCTAssertFalse(next.exists)
    XCTAssertTrue(action.wait(for: \.label, toEqual: "西军行军中", timeout: 5))
    capture("ArmyCatchUp", delay: 0.07)
    let review = app.buttons["room-army-review"]
    XCTAssertTrue(review.waitForExistence(timeout: 10))
    XCTAssertTrue(next.isHittable)
    XCTAssertEqual(action.label, "轮到你行军")
    capture("ArmyReady")
    review.tap()
    let live = app.buttons["room-army-live"]
    XCTAssertTrue(live.waitForExistence(timeout: 2))
    XCTAssertFalse(next.exists)
    capture("ArmyReview", delay: 0.05)
    live.tap()
    XCTAssertTrue(next.waitForExistence(timeout: 2))
    next.tap()
    app.buttons["room-destination-96"].tap()
    XCTAssertTrue(action.wait(for: \.label, toEqual: "西军行军", timeout: 5))
  }

  func testRoomBattle() {
    let app = openRoom()
    let source = app.buttons["room-source-4"]
    XCTAssertTrue(source.waitForExistence(timeout: 10))
    XCTAssertGreaterThan(source.frame.width, app.windows.firstMatch.frame.width * 0.065)
    XCTAssertTrue(source.isHittable)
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
