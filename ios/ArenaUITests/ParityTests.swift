import XCTest

final class ParityTests: XCTestCase {
  @MainActor private func capture(_ name: String, delay: Double = 0.32) {
    Thread.sleep(forTimeInterval: delay)
    let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    shot.name = name
    shot.lifetime = .keepAlways
    add(shot)
  }
  @MainActor private func enter(_ game: String, _ id: Int, _ turn: Int) throws -> XCUIApplication {
    continueAfterFailure = false
    XCUIDevice.shared.orientation = .portrait
    let app = XCUIApplication()
    app.launchArguments = [
      "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN", "-selectedGame", game,
    ]
    app.launch()
    XCTAssertTrue(app.buttons["featured"].waitForExistence(timeout: 25))
    let path = "https://arena.flyingrtx.com/games/\(game)?match=\(id)&replay&turn=\(turn)&paused=1"
    app.open(try XCTUnwrap(URL(string: path)))
    let label = app.staticTexts[game == "tank" ? "round" : "stage-position"]
    XCTAssertTrue(label.waitForExistence(timeout: 28))
    XCTAssertTrue(label.label.contains("\(turn) /"))
    return app
  }
  @MainActor func testBlockMatchNumber() throws {
    let app = try enter("tetris", 26, 119)
    XCTAssertEqual(app.staticTexts["stage-match-id"].label, "#26")
    capture("TetrisNumber")
  }
  @MainActor func testTankMatchNumber() throws {
    let app = try enter("tank", 19, 55)
    XCTAssertEqual(app.staticTexts["stage-match-id"].label, "#19")
    capture("TankNumber", delay: 1)
  }
  @MainActor func testTankScrubAndShareRound() throws {
    let app = try enter("tank", 19, 55)
    let slider = app.sliders["回合进度"]
    XCTAssertTrue(slider.waitForExistence(timeout: 5))
    slider.adjust(toNormalizedSliderPosition: 0.5)
    let label = app.staticTexts["round"]
    XCTAssertTrue(label.wait(for: \.label, toEqual: "28 / 56", timeout: 5), label.label)
    app.buttons["next"].tap()
    XCTAssertTrue(label.wait(for: \.label, toEqual: "29 / 56", timeout: 5), label.label)
    capture("TankScrub", delay: 1)
    app.buttons["share"].tap()
    capture("TankShare", delay: 4)
  }
  @MainActor func testBlockFocusReturnsToOverview() throws {
    let app = try enter("tetris", 26, 119)
    let board = app.buttons["blocks-board-A"]
    let overview = app.buttons["blocks-overview"]
    XCTAssertTrue(board.waitForExistence(timeout: 5))
    let before = board.frame.width
    board.tap()
    XCTAssertTrue(overview.waitForExistence(timeout: 3))
    capture("BlocksFocused")
    XCTAssertGreaterThan(board.frame.width, before)
    overview.tap()
    XCTAssertTrue(app.buttons["blocks-board-B"].waitForExistence(timeout: 3))
    board.tap()
    XCTAssertTrue(overview.waitForExistence(timeout: 3))
    let left = app.coordinate(withNormalizedOffset: CGVector(dx: 0.005, dy: 0.46))
    left.press(forDuration: 0.08, thenDragTo: left.withOffset(CGVector(dx: 180, dy: 0)))
    XCTAssertTrue(app.buttons["blocks-board-B"].waitForExistence(timeout: 3))
    XCTAssertTrue(app.staticTexts["stage-position"].exists)
    board.tap()
    app.buttons["stage-close"].tap()
    XCTAssertTrue(app.buttons["blocks-board-B"].waitForExistence(timeout: 3))
    let slider = app.sliders["stage-slider"]
    slider.adjust(toNormalizedSliderPosition: 0.5)
    let position = app.staticTexts["stage-position"]
    // XCUITest drags to an approximate location. Check the actual slider value.
    let changed = NSPredicate(format: "label != %@", "119 / 120")
    let moved = XCTNSPredicateExpectation(predicate: changed, object: position)
    XCTAssertEqual(XCTWaiter.wait(for: [moved], timeout: 5), .completed)
    let turn = try XCTUnwrap(Int(position.label.components(separatedBy: " / ")[0]))
    XCTAssertTrue((54...66).contains(turn), position.label)
    XCTAssertEqual(slider.value as? String, String(turn))
  }

  @MainActor func testBoards() throws {
    let app = try enter("tetris", 26, 119)
    XCTAssertTrue(app.staticTexts["blocks-last"].exists)
    capture("blocks119")
    app.buttons["stage-next"].tap()
    XCTAssertTrue(app.staticTexts["blocks-result"].waitForExistence(timeout: 20))
    XCTAssertTrue(app.staticTexts["blocks-result"].label.contains("Gemini"))
    capture("blocks120", delay: 1.45)
  }
  @MainActor func testBlockTransition() throws {
    let app = try enter("tetris", 26, 119)
    let speed = app.buttons["stage-speed"]
    speed.tap()
    app.buttons["0.25×"].tap()
    XCTAssertTrue(speed.wait(for: \.label, toEqual: "0.25×", timeout: 4))
    app.buttons["stage-next"].tap()
    let label = app.staticTexts["stage-position"]
    let deadline = Date().addingTimeInterval(15)
    while label.label != "120 / 120" && Date() < deadline { Thread.sleep(forTimeInterval: 0.04) }
    XCTAssertEqual(label.label, "120 / 120")
    let start = Date()
    capture("BlockFall", delay: 0.86)
    // Sample across the lock and clear. The simulator may present the first frame late.
    for i in 0..<7 {
      let offset = 1.18 + Double(i) * 0.16
      capture("BlockBeat\(i)", delay: max(0, offset - Date().timeIntervalSince(start)))
    }
    XCTAssertTrue(app.staticTexts["blocks-result"].waitForExistence(timeout: 4))
    XCTAssertTrue(app.buttons["stage-play"].wait(for: \.label, toEqual: "播放", timeout: 7))
  }
  @MainActor func testDuel() throws {
    let app = try enter("tank", 19, 55)
    for id in ["tank-camera", "tank-trails"] where app.buttons[id].value as? String == "开" {
      app.buttons[id].tap()
    }
    capture("tank55", delay: 1.55)
    app.buttons["play"].tap()
    XCTAssertTrue(app.staticTexts["outcome"].waitForExistence(timeout: 14))
    capture("tank56", delay: 1.2)
  }

  @MainActor func testBlockActions() throws {
    let app = try enter("tetris", 26, 119)
    app.buttons["blocks-rules"].tap()
    XCTAssertTrue(app.buttons["完成"].waitForExistence(timeout: 4))
    app.buttons["完成"].tap()
    app.buttons["blocks-actions"].tap()
    XCTAssertTrue(app.staticTexts["placement-A"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["placement-A"].label.contains("第 8 列"))
    XCTAssertTrue(app.staticTexts["placement-B"].label.contains("第 9 列"))
    capture("BlockActions", delay: 1.25)
    app.buttons["action-log-B"].tap()
    XCTAssertTrue(app.buttons["duel-turn-119"].waitForExistence(timeout: 14))
    app.buttons["duel-turn-118"].tap()
    XCTAssertTrue(
      app.staticTexts["stage-position"].wait(for: \.label, toEqual: "118 / 120", timeout: 5))
  }
  @MainActor func testTankTools() throws {
    let app = try enter("tank", 19, 55)
    let director = app.buttons["tank-camera"]
    let trails = app.buttons["tank-trails"]
    if director.value as? String == "开" { director.tap() }
    XCTAssertEqual(director.value as? String, "关")
    if trails.value as? String == "关" { trails.tap() }
    XCTAssertEqual(trails.value as? String, "开")
    capture("TankTrails")
    app.buttons["tank-focus-A"].tap()
    let focus = app.descendants(matching: .any)["tank-closeup"]
    capture("TankFocus", delay: 0.18)
    XCTAssertTrue(focus.exists, app.debugDescription)
    XCTAssertTrue(focus.waitForNonExistence(timeout: 4))
    trails.tap()
    app.buttons["tank-log-B"].tap()
    XCTAssertTrue(app.buttons["duel-turn-55"].waitForExistence(timeout: 12), app.debugDescription)
    capture("TankLog")
    app.buttons["duel-turn-54"].tap()
    XCTAssertTrue(app.staticTexts["round"].wait(for: \.label, toEqual: "54 / 56", timeout: 4))
    XCTAssertTrue(app.buttons["kill-56"].waitForExistence(timeout: 4))
    app.buttons["kill-56"].tap()
    XCTAssertTrue(app.descendants(matching: .any)["tank-impact"].waitForExistence(timeout: 8))
    capture("TankHighlight", delay: 0)
    XCTAssertTrue(app.staticTexts["outcome"].waitForExistence(timeout: 8))
    XCTAssertEqual(director.value as? String, "关")
    app.buttons["previous"].tap()
    director.tap()
    XCTAssertEqual(director.value as? String, "开")
    app.buttons["next"].tap()
    let impact = app.descendants(matching: .any)["tank-impact"]
    let deadline = Date().addingTimeInterval(7)
    while !impact.exists && Date() < deadline { Thread.sleep(forTimeInterval: 0.03) }
    capture("TankImpact", delay: 0)
    XCTAssertTrue(impact.exists)
    XCTAssertTrue(app.staticTexts["outcome"].waitForExistence(timeout: 8))
    director.tap()
  }
  @MainActor func testFocusWhilePlaying() throws {
    let app = try enter("tank", 19, 12)
    let play = app.buttons["play"]
    play.tap()
    app.buttons["tank-focus-A"].tap()
    capture("PlayingFocus", delay: 0.09)
    XCTAssertEqual(play.label, "播放", app.debugDescription)
    XCTAssertTrue(play.wait(for: \.label, toEqual: "暂停", timeout: 5))
    play.tap()
  }
}
