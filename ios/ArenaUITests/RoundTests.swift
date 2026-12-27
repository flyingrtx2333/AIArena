import XCTest

final class RoundTests: XCTestCase {
  @MainActor private func open(_ game: String) -> XCUIApplication {
    continueAfterFailure = false
    XCUIDevice.shared.orientation = .portrait
    let app = XCUIApplication()
    app.launchArguments = [
      "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN", "-selectedGame", game,
    ]
    app.launch()
    XCTAssertTrue(app.buttons["featured"].waitForExistence(timeout: 18))
    return app
  }
  @MainActor private func picture(_ name: String, _ delay: Double = 0) {
    Thread.sleep(forTimeInterval: delay)
    let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    shot.name = name
    shot.lifetime = .keepAlways
    add(shot)
  }
  @MainActor private func step(
    _ game: String, _ id: Int, _ turn: Int, _ name: String, _ wait: Double
  ) throws {
    let app = open(game)
    let path = "https://arena.flyingrtx.com/games/\(game)?match=\(id)&replay&turn=\(turn)&paused=1"
    app.open(try XCTUnwrap(URL(string: path)))
    let pos = app.staticTexts["stage-position"]
    XCTAssertTrue(pos.waitForExistence(timeout: 32))
    let play = app.buttons["stage-play"]
    XCTAssertEqual(play.label, "播放")
    let camera = app.buttons["stage-camera"]
    XCTAssertTrue(camera.exists)
    let sound = app.buttons["stage-sound"]
    XCTAssertTrue(sound.exists)
    if camera.label == "开启自动运镜" { camera.tap() }
    if sound.value as? String == "关" { sound.tap() }
    app.buttons["stage-next"].tap()
    let next = app.staticTexts.matching(
      NSPredicate(format: "identifier == 'stage-position' AND label BEGINSWITH %@", "\(turn+1) /")
    ).firstMatch
    XCTAssertTrue(next.waitForExistence(timeout: 25))
    if game == "bubble" || game == "tetris" { picture(name + "Early") }
    picture(name, wait)
    XCTAssertTrue(play.wait(for: \.label, toEqual: "播放", timeout: 10))
    XCTAssertTrue(next.exists)
    XCTAssertFalse(app.webViews.firstMatch.exists)
    if game == "tycoon" {
      camera.tap()
      XCTAssertTrue(camera.wait(for: \.label, toEqual: "开启自动运镜", timeout: 4))
      camera.tap()
      sound.tap()
      XCTAssertEqual(sound.value as? String, "关")
      sound.tap()
      XCTAssertEqual(sound.value as? String, "开")
    }
  }
  @MainActor func testBubble() throws { try step("bubble", 3, 4, "BubbleBurst", 0.42) }
  @MainActor func testBay() throws { try step("tycoon", 2, 0, "BayRoute", 1.16) }
  @MainActor func testGalaxy() throws { try step("starorbit", 6, 4, "FleetBattle", 1.54) }
  @MainActor func testTiles() throws { try step("tetris", 26, 119, "BlocksClear", 0.32) }
  @MainActor func testFlags() throws { try step("junqi", 2, 7, "FlagClash", 0.69) }
  @MainActor func testSignal() {
    let app = open("sanguo")
    let demo = app.buttons["demo-sanguo"]
    XCTAssertTrue(demo.waitForExistence(timeout: 10))
    demo.tap()
    XCTAssertTrue(app.buttons["stage-next"].waitForExistence(timeout: 12))
    picture("SignalDuel", 1.34)
    XCTAssertTrue(app.staticTexts["general-role"].waitForExistence(timeout: 6))
  }
  @MainActor func testStory() {
    let app = open("mystery")
    let game = app.buttons["game-mystery"]
    XCTAssertTrue(game.waitForExistence(timeout: 14))
    if !game.isSelected { game.tap() }
    app.buttons["featured"].tap()
    let next = app.buttons["stage-next"]
    XCTAssertTrue(next.waitForExistence(timeout: 15))
    app.buttons["stage-start"].tap()
    for _ in 0..<2 {
      XCTAssertTrue(next.wait(for: \.isEnabled, toEqual: true, timeout: 5))
      next.tap()
    }
    picture("MysteryEvidence", 2.32)
    XCTAssertTrue(
      app.staticTexts["东堤哨册"].firstMatch.exists
        || app.staticTexts.matching(NSPredicate(format: "label CONTAINS '东堤'")).firstMatch.exists)
  }
  @MainActor func testAscend() {
    let app = open("tiandao")
    app.buttons["featured"].tap()
    let summit = app.buttons["summit-duel"]
    XCTAssertTrue(summit.waitForExistence(timeout: 25))
    picture("Realm", 1.24)
    let camera = app.buttons["stage-camera"]
    if camera.label == "开启自动运镜" { camera.tap() }
    summit.tap()
    XCTAssertTrue(
      app.staticTexts.matching(
        NSPredicate(format: "identifier == 'stage-position' AND label BEGINSWITH '10 /'")
      ).firstMatch.waitForExistence(timeout: 25))
    picture("SummitFilm", 1.4)
    app.buttons["stage-play"].tap()
    camera.tap()
    XCTAssertTrue(camera.wait(for: \.label, toEqual: "开启自动运镜", timeout: 4))
    picture("SummitMap")
    camera.tap()
    XCTAssertEqual(app.buttons["stage-play"].label, "播放")
  }
  @MainActor func testArmor() throws {
    let app = open("tank")
    app.open(
      try XCTUnwrap(
        URL(string: "https://arena.flyingrtx.com/games/tank?match=19&replay&turn=55&paused=1")))
    let play = app.buttons["play"]
    XCTAssertTrue(play.waitForExistence(timeout: 16))
    XCTAssertTrue(app.buttons["tank-camera"].exists)
    play.tap()
    picture("TankAim", 0.65)
    XCTAssertTrue(app.staticTexts["outcome"].waitForExistence(timeout: 12))
    picture("TankWin")
  }
}
