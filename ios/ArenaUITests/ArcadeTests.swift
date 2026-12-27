import XCTest

final class ArcadeTests: XCTestCase {
  @MainActor private func openApp(_ game: String) -> XCUIApplication {
    continueAfterFailure = false
    XCUIDevice.shared.orientation = .portrait
    let app = XCUIApplication()
    app.launchArguments = [
      "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN", "-selectedGame", game,
    ]
    app.launch()
    XCTAssertTrue(app.buttons["featured"].waitForExistence(timeout: 15))
    return app
  }

  @MainActor private func capture(_ title: String) {
    let item = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
    item.name = title
    item.lifetime = .keepAlways
    add(item)
  }

  @MainActor func testCatalogAndSearch() {
    let app = openApp("mafia")
    capture("CouncilHome")
    app.buttons["game-junqi"].tap()
    XCTAssertTrue(app.buttons["featured"].label.contains("四国军棋"))
    XCTAssertTrue(app.buttons["practice-junqi"].waitForExistence(timeout: 5))
    capture("FlagsHome")
    app.buttons["all-games"].tap()
    XCTAssertTrue(app.buttons["choose-tiandao"].waitForExistence(timeout: 6))
    capture("Directory")
    app.buttons["choose-tiandao"].tap()
    XCTAssertTrue(app.buttons["featured"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons["featured"].label.contains("天道争锋"))
    app.buttons["搜索"].tap()
    let field = app.textFields["search"]
    XCTAssertTrue(field.waitForExistence(timeout: 8))
    field.tap()
    field.typeText("mafia")
    XCTAssertTrue(app.buttons["replay-mafia-6"].waitForExistence(timeout: 6))
    XCTAssertFalse(app.buttons["replay-junqi-2"].exists)
    if app.buttons["Continue"].exists { app.buttons["Continue"].tap() }
    if app.keyboards.firstMatch.exists { field.typeText("\n") }
    capture("Search")
  }

  @MainActor private func exercise(_ game: String, _ button: String = "featured") {
    let app = openApp(game)
    let trigger = app.buttons[button]
    XCTAssertTrue(trigger.waitForExistence(timeout: 8))
    trigger.tap()
    XCTAssertTrue(app.buttons["stage-close"].waitForExistence(timeout: 10))
    XCTAssertFalse(app.webViews.firstMatch.exists)
    if button.hasPrefix("film") {
      let chapter = app.buttons["film-chapter-1"]
      XCTAssertTrue(chapter.waitForExistence(timeout: 12))
      XCTAssertTrue(chapter.wait(for: \.isEnabled, toEqual: true, timeout: 28))
      chapter.tap()
      let active = app.buttons.matching(
        NSPredicate(format: "identifier == 'film-chapter-1' AND value == 'playing'")
      ).firstMatch
      XCTAssertTrue(active.waitForExistence(timeout: 18))
      capture(game + "-" + button)
    } else if button == "practice-bubble" {
      let drop = app.buttons["splash-drop"]
      XCTAssertTrue(drop.waitForExistence(timeout: 8))
      capture(game + "-" + button)
      drop.tap()
      XCTAssertTrue(app.staticTexts["splash-round"].label.contains("1 / 80"))
      app.buttons["splash-R"].tap()
      XCTAssertTrue(app.staticTexts["splash-round"].label.contains("2 / 80"))
      capture("SplashPlaying")
    } else if button == "practice-junqi" {
      let start = app.buttons["flags-start"]
      XCTAssertTrue(start.waitForExistence(timeout: 22))
      capture(game + "-" + button)
      app.buttons["station-0"].tap()
      app.buttons["station-1"].tap()
      start.tap()
      let source = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'source-'"))
        .firstMatch
      XCTAssertTrue(source.waitForExistence(timeout: 22))
      XCTAssertTrue(source.wait(for: \.isHittable, toEqual: true, timeout: 10))
      source.tap()
      let target = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'destination-'"))
        .firstMatch
      XCTAssertTrue(target.waitForExistence(timeout: 6))
      capture("FlagsPlaying")
      target.tap()
      XCTAssertTrue(
        app.staticTexts.matching(NSPredicate(format: "label MATCHES '第 [4-9] / .* 步'")).firstMatch
          .waitForExistence(timeout: 20))
      capture("FlagsAfterMove")
      let review = app.buttons["flags-round"]
      XCTAssertTrue(review.waitForExistence(timeout: 12))
      let last = app.staticTexts["flags-action"].label
      review.tap()
      XCTAssertTrue(app.staticTexts["本轮回看"].waitForExistence(timeout: 5))
      XCTAssertTrue(review.waitForExistence(timeout: 26))
      XCTAssertEqual(app.staticTexts["flags-action"].label, last)
    } else if game == "tycoon" {
      let roll = app.buttons["bay-roll"]
      XCTAssertTrue(roll.waitForExistence(timeout: 22))
      capture(game + "-" + button)
      roll.tap()
      let choice = app.buttons["bay-choice-A"]
      XCTAssertTrue(choice.waitForExistence(timeout: 4))
      capture("BayChoices")
      choice.tap()
      XCTAssertTrue(app.staticTexts["第 2 / 20 轮"].waitForExistence(timeout: 19))
      capture("BayTurn")
    } else {
      let play = app.buttons["stage-play"]
      XCTAssertTrue(play.waitForExistence(timeout: 24))
      if play.label == "暂停" { play.tap() }
      if game != "tiandao" { XCTAssertTrue(app.buttons["stage-bookmark"].exists) }
      let counter = app.staticTexts["stage-position"]
      if ["mafia", "junqi"].contains(game) {
        app.buttons["stage-start"].tap()
        let start = app.staticTexts.matching(
          NSPredicate(format: "identifier == 'stage-position' AND label BEGINSWITH '0 /'")
        ).firstMatch
        XCTAssertTrue(start.waitForExistence(timeout: 12))
      }
      let before = counter.label
      capture(game + "-" + button)
      app.buttons["stage-next"].tap()
      XCTAssertTrue(
        app.staticTexts.matching(
          NSPredicate(format: "identifier == 'stage-position' AND label != %@", before)
        ).firstMatch.waitForExistence(timeout: 15))
      capture(game + "-next")
      if game == "mafia" {
        app.buttons["council-reveal"].tap()
        XCTAssertTrue(app.staticTexts["公开视角"].waitForExistence(timeout: 4))
        capture("CouncilHidden")
        app.buttons["council-reveal"].tap()
      }
      if game == "starorbit" {
        app.buttons["orbit-tab-1"].tap()
        capture("OrbitRanks")
      }
    }
    XCTAssertFalse(app.webViews.firstMatch.exists)
    app.buttons["stage-close"].tap()
    XCTAssertTrue(app.buttons["featured"].waitForExistence(timeout: 8))
  }

  @MainActor func testCouncil() { exercise("mafia") }

  @MainActor private func openCouncil(_ id: Int) -> XCUIApplication {
    let app = openApp("mafia")
    app.buttons["搜索"].tap()
    let field = app.textFields["search"]
    field.tap()
    field.typeText("mafia")
    let match = app.buttons["replay-mafia-\(id)"]
    XCTAssertTrue(match.waitForExistence(timeout: 8))
    match.tap()
    let play = app.buttons["stage-play"]
    XCTAssertTrue(play.waitForExistence(timeout: 24))
    let camera = app.buttons["council-camera"]
    if camera.label == "开启自动运镜" { camera.tap() }
    app.buttons["stage-start"].tap()
    XCTAssertTrue(play.wait(for: \.label, toEqual: "播放", timeout: 5))
    return app
  }

  @MainActor func testDirectedReplay() {
    let app = openCouncil(6)
    let camera = app.buttons["council-camera"]
    let play = app.buttons["stage-play"]
    capture("TableReady")
    Thread.sleep(forTimeInterval: 1.6)
    play.tap()
    func waitFor(_ id: String, _ phrase: String, _ seconds: Double) {
      let item = app.staticTexts.matching(
        NSPredicate(format: "identifier == %@ AND label CONTAINS %@", id, phrase)
      ).firstMatch
      XCTAssertTrue(item.waitForExistence(timeout: seconds))
    }
    waitFor("council-action", "袭击", 18)
    waitFor("council-narration", "查验结果", 20)
    waitFor("council-phase", "昨夜出局", 20)
    waitFor("council-narration", "我是预言家", 16)
    Thread.sleep(forTimeInterval: 6)
    play.tap()
    let pos = app.staticTexts["stage-position"].label
    camera.tap()
    XCTAssertEqual(camera.label, "开启自动运镜")
    capture("WholeTable")
    app.buttons["council-replay"].tap()
    XCTAssertEqual(play.label, "暂停")
    XCTAssertEqual(app.staticTexts["stage-position"].label, pos)
    camera.tap()
    XCTAssertFalse(app.webViews.firstMatch.exists)
  }

  @MainActor func testCouncilTally() {
    let app = openCouncil(6)
    let position = app.staticTexts["stage-position"]
    app.sliders.firstMatch.adjust(toNormalizedSliderPosition: 16.0 / 57)
    let moved = app.staticTexts.matching(
      NSPredicate(format: "identifier == 'stage-position' AND label != '0 / 57'")
    ).firstMatch
    XCTAssertTrue(moved.waitForExistence(timeout: 15))
    // Native sliders round the drag differently across phone widths.
    for _ in 0..<8 {
      let value = Int(position.label.prefix(while: { $0.isNumber })) ?? 0
      if value == 19 { break }
      let next = value < 19 ? value + 1 : value - 1
      app.buttons[value < 19 ? "stage-next" : "上一步"].tap()
      XCTAssertTrue(
        position.wait(for: \.label, toEqual: "\(next) / 57", timeout: 8),
        "After node \(value), expected \(next), saw \(position.label)")
    }
    XCTAssertEqual(position.label, "19 / 57")
    let vote = app.staticTexts.matching(
      NSPredicate(format: "identifier == 'council-action' AND label CONTAINS '投给'")
    ).firstMatch
    XCTAssertTrue(vote.waitForExistence(timeout: 15))
    app.buttons["council-tab-2"].tap()
    capture("Votes")
    app.buttons["stage-play"].tap()
    let tally = app.staticTexts.matching(
      NSPredicate(format: "identifier == 'council-action' AND label CONTAINS '6 票'")
    ).firstMatch
    XCTAssertTrue(tally.waitForExistence(timeout: 18))
    capture("Tally")
    let farewell = app.staticTexts.matching(
      NSPredicate(format: "identifier == 'council-phase' AND label CONTAINS '遗言'")
    ).firstMatch
    XCTAssertTrue(farewell.waitForExistence(timeout: 12))
    XCTAssertEqual(position.label, "21 / 57")
  }

  @MainActor func testCouncilPotions() {
    let app = openCouncil(5)
    let stage = app.staticTexts["stage-position"]
    for i in 1...4 {
      app.buttons["stage-next"].tap()
      XCTAssertTrue(stage.wait(for: \.label, toEqual: "\(i) / 24", timeout: 9))
    }
    XCTAssertTrue(app.staticTexts["council-action"].label.contains("救助"))
    capture("Remedy")
    app.buttons["最新"].tap()
    XCTAssertTrue(stage.wait(for: \.label, toEqual: "24 / 24", timeout: 9))
    app.buttons["上一步"].tap()
    XCTAssertTrue(stage.wait(for: \.label, toEqual: "23 / 24", timeout: 9))
    XCTAssertTrue(app.staticTexts["council-action"].label.contains("下毒"))
    capture("Poison")
    XCUIDevice.shared.orientation = .landscapeLeft
    defer { XCUIDevice.shared.orientation = .portrait }
    XCTAssertTrue(app.buttons["council-replay"].waitForExistence(timeout: 6))
    capture("PotionLandscape")
  }
  @MainActor private func openFlags() -> XCUIApplication {
    let app = openApp("junqi")
    app.buttons["搜索"].tap()
    let field = app.textFields["search"]
    field.tap()
    field.typeText("junqi")
    let game = app.buttons["replay-junqi-2"]
    XCTAssertTrue(game.waitForExistence(timeout: 10))
    game.tap()
    let play = app.buttons["stage-play"]
    XCTAssertTrue(play.waitForExistence(timeout: 30))
    app.buttons["stage-start"].tap()
    XCTAssertTrue(
      app.staticTexts["stage-position"].wait(for: \.label, toEqual: "0 / 89", timeout: 15))
    XCTAssertFalse(app.webViews.firstMatch.exists)
    return app
  }

  @MainActor func testRailAndBlast() {
    let app = openFlags()
    let play = app.buttons["stage-play"]
    let action = app.staticTexts["flags-action"]
    let detail = app.staticTexts["flags-detail"]
    let pos = app.staticTexts["stage-position"]
    app.buttons["布阵解读"].tap()
    XCTAssertTrue(action.wait(for: \.label, toEqual: "雷区与军旗", timeout: 6))
    capture("FlagsMines")
    app.buttons["看主力"].tap()
    XCTAssertTrue(action.wait(for: \.label, toEqual: "主力分布", timeout: 6))
    capture("FlagsForce")
    app.buttons["flags-skip"].tap()
    play.tap()
    func waitFor(_ turn: Int, _ phrase: String) {
      XCTAssertTrue(pos.wait(for: \.label, toEqual: "\(turn) / 89", timeout: 23))
      XCTAssertTrue(
        app.staticTexts.matching(
          NSPredicate(format: "identifier == 'flags-detail' AND label CONTAINS %@", phrase)
        ).firstMatch.waitForExistence(timeout: 9))
    }
    waitFor(3, "攻克")
    capture("FlagsCapture")
    waitFor(8, "西军亮旗")
    capture("FlagsBlast")
    XCTAssertTrue(pos.wait(for: \.label, toEqual: "10 / 89", timeout: 18))
    play.tap()
    XCTAssertEqual(play.label, "播放")
    let step = pos.label
    app.buttons["flags-replay"].tap()
    XCTAssertTrue(play.wait(for: \.label, toEqual: "播放", timeout: 10))
    XCTAssertEqual(step, pos.label)
    XCTAssertTrue(detail.label.contains("失利"))
    app.buttons["flags-army-A"].tap()
    XCTAssertTrue(app.staticTexts["南军视角"].waitForExistence(timeout: 8))
    XCTAssertTrue(action.label.contains("暗子"))
    capture("FlagsConcealed")
    app.buttons["flags-army-A"].tap()
    app.buttons["行军记录"].tap()
    XCTAssertTrue(app.buttons["flags-log-10"].waitForExistence(timeout: 6))
    XCUIDevice.shared.orientation = .landscapeLeft
    XCTAssertTrue(app.buttons["flags-zoom"].waitForExistence(timeout: 6))
    capture("FlagsLandscape")
    XCUIDevice.shared.orientation = .portrait
  }

  @MainActor func testDefuseAndVictory() {
    let app = openFlags()
    let pos = app.staticTexts["stage-position"]
    app.buttons["最新"].tap()
    XCTAssertTrue(pos.wait(for: \.label, toEqual: "89 / 89", timeout: 18))
    let action = app.staticTexts["flags-action"]
    XCTAssertEqual(action.label, "南北联军胜")
    app.buttons["上一步"].tap()
    XCTAssertTrue(pos.wait(for: \.label, toEqual: "88 / 89", timeout: 16))
    XCTAssertTrue(app.staticTexts["flags-detail"].label.contains("排雷"))
    app.buttons["flags-replay"].tap()
    XCTAssertTrue(app.buttons["stage-play"].wait(for: \.label, toEqual: "播放", timeout: 10))
    capture("FlagsDefuse")
    app.buttons["stage-next"].tap()
    XCTAssertTrue(pos.wait(for: \.label, toEqual: "89 / 89", timeout: 12))
    XCTAssertTrue(action.wait(for: \.label, toEqual: "南北联军胜", timeout: 9))
    capture("FlagsVictory")
    XCTAssertTrue(app.buttons["stage-play"].wait(for: \.label, toEqual: "播放", timeout: 10))
    XCTAssertEqual(pos.label, "89 / 89")
  }

  @MainActor func testFlags() { exercise("junqi") }
  @MainActor func testDeploy() { exercise("junqi", "practice-junqi") }
  @MainActor func testFilm() { exercise("mafia", "film-tank-01-03") }
  @MainActor func testBubble() { exercise("bubble", "practice-bubble") }
  @MainActor func testIsland() { exercise("bubble") }
  @MainActor func testOrbit() { exercise("starorbit") }
  @MainActor func testTycoon() { exercise("tycoon") }
  @MainActor func testAscension() { exercise("tiandao") }
  @MainActor func testBlocks() { exercise("tetris") }
}
