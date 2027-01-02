import XCTest

@MainActor final class CouncilParityTests: XCTestCase {
  let app = XCUIApplication()
  private func capture(_ name: String, _ delay: Double = 0.26) {
    Thread.sleep(forTimeInterval: delay)
    let image = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    image.name = name
    image.lifetime = .keepAlways
    add(image)
  }
  private func start() {
    continueAfterFailure = false
    XCUIDevice.shared.orientation = .portrait
    app.launchArguments = [
      "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN", "-selectedGame", "mafia",
    ]
    app.launch()
    XCTAssertTrue(app.buttons["featured"].waitForExistence(timeout: 25))
  }
  private func open(_ node: Int) throws {
    if app.buttons["stage-close"].exists { app.buttons["stage-close"].tap() }
    let path = "https://arena.flyingrtx.com/games/mafia?match=6&replay&node=\(node)&paused=1"
    app.open(try XCTUnwrap(URL(string: path)))
    let label = app.staticTexts["stage-position"]
    for _ in 0..<2 {
      if label.waitForExistence(timeout: 5) { break }
      if app.buttons["重试"].exists && app.buttons["重试"].isHittable { app.buttons["重试"].tap() }
    }
    XCTAssertTrue(label.wait(for: \.label, toEqual: "\(node) / 57", timeout: 30))
    XCTAssertEqual(app.buttons["stage-play"].label, "播放")
    let camera = app.buttons["council-camera"]
    if camera.label == "开启自动运镜" { camera.tap() }
    XCTAssertEqual(camera.label, "切换全景")
  }
  func testCouncilMatchNumber() throws {
    start()
    try open(6)
    XCTAssertEqual(app.staticTexts["stage-match-id"].label, "#6")
    capture("CouncilNumber")
  }
  func testCouncilFrames() throws {
    start()
    try open(0)
    capture("Hall", 0.7)
    app.buttons["stage-play"].tap()
    capture("Dark", 0.72)
    app.buttons["stage-play"].tap()
    for n in [6, 3, 19, 5, 21, 57] {
      try open(n)
      capture("Council\(n)", 0.45)
      if n == 5 {
        app.buttons["council-replay"].tap()
        capture("Dawn", 0.52)
        app.buttons["stage-play"].tap()
      }
    }
  }

  func testCouncilControls() throws {
    start()
    try open(6)
    let close = app.buttons["council-focus-close"]
    XCTAssertTrue(close.waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["council-fact"].exists)
    close.tap()
    app.buttons["seat-B"].tap()
    XCTAssertTrue(app.buttons["council-previous"].waitForExistence(timeout: 4))
    capture("Manual")
    app.buttons["stage-more"].tap()
    XCTAssertTrue(app.buttons["council-mix"].waitForExistence(timeout: 4))
    app.buttons["council-mix"].tap()
    XCTAssertTrue(app.buttons["council-mix-close"].waitForExistence(timeout: 5))
    for slider in ["背景音乐", "环境声", "动作音效"] { XCTAssertTrue(app.sliders[slider].exists) }
    capture("Mixer")
    app.buttons["council-mix-close"].tap()
    app.buttons["council-previous"].tap()
    XCTAssertTrue(app.staticTexts["council-action"].label.contains("查验"))
    XCTAssertFalse(app.staticTexts["council-fact"].exists)
    app.buttons["council-next"].tap()
    XCTAssertTrue(app.staticTexts["council-action"].label.contains("质疑"))
    app.buttons["council-next-seat"].tap()
    XCTAssertTrue(app.staticTexts["council-action"].label.contains("智谱"))
    close.tap()
    app.buttons["council-reveal"].tap()
    XCTAssertTrue(app.staticTexts["公开视角"].waitForExistence(timeout: 6))
    XCTAssertFalse(app.staticTexts["council-fact"].exists)
    XCTAssertFalse(app.staticTexts["密语"].exists)
    XCTAssertFalse(app.otherElements["council-odds"].exists)
    capture("Public")
    app.buttons["council-reveal"].tap()
  }
  func testCouncilTable() throws {
    start()
    try open(22)
    app.buttons["council-replay"].tap()
    capture("Dusk", 0.88)
    app.buttons["stage-play"].tap()
    try open(3)
    let camera = app.buttons["council-camera"]
    if camera.label != "开启自动运镜" { camera.tap() }
    XCTAssertEqual(camera.label, "开启自动运镜")
    capture("Spell", 0.7)
    try open(19)
    if camera.label != "开启自动运镜" { camera.tap() }
    XCTAssertEqual(camera.label, "开启自动运镜")
    capture("Ballots", 0.7)
    camera.tap()
    try open(57)
    capture("Reveal")
    app.buttons["council-key"].tap()
    XCTAssertTrue(app.staticTexts["同票误投"].waitForExistence(timeout: 5))
    capture("Key")
    app.buttons["council-jump-3"].tap()
    XCTAssertTrue(
      app.staticTexts["stage-position"].wait(for: \.label, toEqual: "3 / 57", timeout: 12))
    XCTAssertTrue(app.staticTexts["council-narration"].label.contains("查验结果"))
  }

  func testExile() throws {
    start()
    try open(20)
    app.buttons["council-tab-2"].tap()
    app.buttons["stage-next"].tap()
    let fact = app.staticTexts.matching(
      NSPredicate(format: "identifier == 'council-fact' AND label CONTAINS '6 票'")
    ).firstMatch
    XCTAssertTrue(fact.waitForExistence(timeout: 12))
    capture("Exile", 0.13)
    XCTAssertTrue(
      app.staticTexts["stage-position"].wait(for: \.label, toEqual: "21 / 57", timeout: 5))
  }
}
