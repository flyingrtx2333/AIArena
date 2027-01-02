import XCTest

final class ArcadeTests: XCTestCase {
  @MainActor private func openApp(_ game: String, results: String? = nil) -> XCUIApplication {
    continueAfterFailure = false
    XCUIDevice.shared.orientation = .portrait
    let app = XCUIApplication()
    app.launchArguments = [
      "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN", "-selectedGame", game,
    ]
    if let results { app.launchArguments += ["-historyResults", results] }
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

  @MainActor func testLobbyMotionAndSelection() throws {
    try XCTSkipIf(UIAccessibility.isReduceMotionEnabled, "The lobby intentionally shows stills")
    let app = openApp("mafia")

    // Sample the illustrations only. A changing live label or status bar
    // must not let a frozen preview pass.
    func pair(_ name: String, cards: [String] = []) throws {
      func shot(_ suffix: String) -> UIImage {
        let frame = XCUIScreen.main.screenshot()
        let item = XCTAttachment(screenshot: frame)
        item.name = "Lobby" + name + suffix
        item.lifetime = .keepAlways
        add(item)
        return frame.image
      }
      Thread.sleep(forTimeInterval: 0.9)
      let areas: [CGRect]
      if cards.isEmpty {
        let y = app.buttons["game-mafia"].frame.maxY + 12
        areas = [CGRect(x: 0, y: y, width: app.frame.width, height: app.frame.width * 0.4)]
      } else {
        areas = cards.map {
          let cell = app.buttons["choose-" + $0].frame
          return CGRect(x: cell.minX + 4, y: cell.minY + 10, width: cell.width - 8, height: cell.width * 0.42)
        }
      }
      let first = shot("A")
      Thread.sleep(forTimeInterval: 0.8)
      let second = shot("B")
      let scale = CGFloat(try XCTUnwrap(first.cgImage).width) / app.frame.width
      for (index, area) in areas.enumerated() {
        let crop = area.applying(.init(scaleX: scale, y: scale))
        let a = try XCTUnwrap(first.cgImage?.cropping(to: crop))
        let b = try XCTUnwrap(second.cgImage?.cropping(to: crop))
        XCTAssertNotEqual(UIImage(cgImage: a).pngData(), UIImage(cgImage: b).pngData(),
          cards.isEmpty ? name : cards[index])
      }
    }
    try pair("Mafia")
    XCTAssertGreaterThanOrEqual(app.buttons["game-mafia"].frame.minY, app.buttons["搜索"].frame.maxY)
    let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.73, dy: 0.32))
    start.press(forDuration: 0.05, thenDragTo:
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.2, dy: 0.32)))
    XCTAssertTrue(app.buttons["game-junqi"].wait(for: \.isSelected, toEqual: true, timeout: 5))
    try pair("Junqi")
    app.buttons["game-tank"].tap()
    try pair("Tank")
    app.buttons["all-games"].tap()
    XCTAssertTrue(app.buttons["choose-tetris"].waitForExistence(timeout: 5))
    try pair("Directory", cards: ["mafia", "junqi", "tank", "tetris"])
    app.buttons["choose-tank"].swipeUp()
    try pair("More", cards: ["starorbit", "bubble", "tycoon", "mystery"])
    app.buttons["choose-tetris"].tap()
    XCTAssertTrue(app.buttons["game-tetris"].wait(for: \.isSelected, toEqual: true, timeout: 5))
    try pair("Tetris")
    app.swipeUp()
    app.swipeDown()
    XCTAssertTrue(app.buttons["featured"].wait(for: \.isHittable, toEqual: true, timeout: 5))
    try pair("Returned")
    XCTAssertFalse(app.webViews.firstMatch.exists)
  }

  @MainActor func testLocalizedAppName() {
    continueAfterFailure = false
    XCUIDevice.shared.orientation = .portrait
    let app = XCUIApplication()
    for (language, locale, name) in [
      ("zh-Hans", "zh_CN", "AI游戏厅"), ("zh-Hant", "zh_TW", "AI遊戲廳"),
      ("en", "en_US", "AI Game Night"), ("ja", "ja_JP", "AIゲーム広場"),
      ("ko", "ko_KR", "AI 오락실"),
    ] {
      app.launchArguments = ["-AppleLanguages", "(\(language))", "-AppleLocale", locale]
      app.launch()
      XCTAssertTrue(app.staticTexts[name].firstMatch.waitForExistence(timeout: 12), locale)
      XCTAssertTrue(app.buttons["all-games"].isHittable, locale)
      capture("Lobby-\(locale)")
      app.terminate()
    }
  }

  @MainActor func testMemberAndRoomEntry() {
    let app = openApp("mafia")
    XCTAssertFalse(app.buttons["rooms"].exists)
    XCTAssertFalse(app.tabBars.buttons["排行"].exists)
    app.tabBars.buttons["大厅"].tap()
    XCTAssertTrue(app.buttons["rooms-login"].waitForExistence(timeout: 8))
    XCTAssertTrue(app.buttons["room-join"].isHittable)
    XCTAssertTrue(app.buttons["room-watch"].isHittable)
    capture("Rooms")
    app.buttons["rooms-login"].tap()
    XCTAssertTrue(app.textFields["邮箱或站主账号"].waitForExistence(timeout: 8))
    XCTAssertTrue(app.staticTexts["AI游戏厅"].firstMatch.exists)
    capture("Login")
    let back = app.buttons["room-login-back"]
    XCTAssertTrue(back.wait(for: \.isHittable, toEqual: true, timeout: 5))
    back.tap()
    XCTAssertTrue(app.buttons["rooms-login"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.tabBars.buttons["大厅"].isSelected)
    app.tabBars.buttons["我的"].tap()
    XCTAssertTrue(app.buttons["member-card"].waitForExistence(timeout: 5))
    capture("Profile")
    app.buttons["member-card"].tap()
    XCTAssertTrue(app.secureTextFields["密码"].waitForExistence(timeout: 8))
    app.buttons["login-code"].tap()
    XCTAssertTrue(app.textFields["邮箱验证码"].waitForExistence(timeout: 4))
    XCTAssertFalse(app.buttons["发送验证码"].isEnabled)
    capture("LoginCode")
    app.buttons["login-password"].tap()
    XCTAssertTrue(app.secureTextFields["密码"].waitForExistence(timeout: 4))
  }

  @MainActor func testLoginPasswordVisibilityAndMethodSwitch() {
    let app = openApp("mafia")
    app.tabBars.buttons["我的"].tap()
    app.buttons["member-card"].tap()
    let address = app.textFields["邮箱或站主账号"]
    let secure = app.secureTextFields["密码"]
    let reveal = app.buttons["toggle-password"]
    let submit = app.buttons["member-submit"]
    XCTAssertTrue(address.waitForExistence(timeout: 8))
    XCTAssertFalse(submit.isEnabled)
    capture("LoginProfile")
    address.tap()
    address.typeText("player@example.org")
    secure.tap()
    secure.typeText("sample")
    XCTAssertTrue(submit.isEnabled)
    capture("LoginKeyboard")
    reveal.tap()
    XCTAssertTrue(app.textFields["密码"].waitForExistence(timeout: 3))
    XCTAssertEqual(app.textFields["密码"].value as? String, "sample")
    reveal.tap()
    XCTAssertTrue(secure.waitForExistence(timeout: 3))
    XCTAssertTrue(submit.isEnabled)
    app.buttons["login-code"].tap()
    XCTAssertTrue(app.textFields["邮箱验证码"].waitForExistence(timeout: 3))
    XCTAssertTrue(app.buttons["发送验证码"].isEnabled)
    XCTAssertFalse(submit.isEnabled)
    app.buttons["login-password"].tap()
    XCTAssertTrue(secure.waitForExistence(timeout: 3))
    XCTAssertFalse(submit.isEnabled)
    XCTAssertEqual(address.value as? String, "player@example.org")
  }

  @MainActor func testMalformedEmailCannotRequestCode() {
    let app = openApp("mafia")
    app.tabBars.buttons["我的"].tap()
    app.buttons["member-card"].tap()
    let toggle = app.buttons["login-code"]
    XCTAssertTrue(toggle.waitForExistence(timeout: 8))
    toggle.tap()
    let address = app.textFields.element(boundBy: 0)
    address.tap()
    address.typeText("test@.example.org")
    XCTAssertFalse(app.buttons["发送验证码"].isEnabled)
    let warning = app.staticTexts["请输入有效的邮箱地址"].firstMatch
    XCTAssertTrue(warning.waitForExistence(timeout: 3))
    if app.keyboards.firstMatch.exists {
      let keyboard = app.keyboards.firstMatch.frame
      XCTAssertLessThanOrEqual(warning.frame.maxY, keyboard.minY)
      let submit = app.buttons["member-submit"]
      XCTAssertLessThanOrEqual(submit.frame.maxY, warning.frame.minY)
      XCTAssertGreaterThanOrEqual(submit.frame.height, 44)
      XCTAssertLessThanOrEqual(app.textFields["邮箱验证码"].frame.maxY, submit.frame.minY)
    }
    capture("BadEmail")
  }

  @MainActor func testEmailChangeClearsThePreviousCode() {
    let app = openApp("mafia")
    app.tabBars.buttons["我的"].tap()
    app.buttons["member-card"].tap()
    let toggle = app.buttons["login-code"]
    XCTAssertTrue(toggle.waitForExistence(timeout: 8))
    XCTAssertTrue(toggle.isEnabled)
    toggle.tap()
    let address = app.textFields.element(boundBy: 0)
    let code = app.textFields.element(boundBy: 1)
    XCTAssertTrue(code.waitForExistence(timeout: 4))
    address.tap()
    address.typeText("a@example.org")
    XCTAssertTrue(app.buttons["发送验证码"].isEnabled)
    code.tap()
    code.typeText("123456")
    XCTAssertEqual(code.value as? String, "123456")
    address.tap()
    address.typeText("b")
    XCTAssertEqual(code.value as? String, code.placeholderValue)
    capture("ChangedEmail")
  }

  @MainActor func testLibraryProgress() throws {
    continueAfterFailure = false
    let app = XCUIApplication()
    // The packaged Tank Arena matches use their original unprefixed keys.
    app.launchArguments = [
      "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN",
      "-stars", "()", "-played", "(14-1798264514,13-1798263763)",
    ]
    app.launch()
    let tab = app.tabBars.buttons["我的"]
    XCTAssertTrue(tab.waitForExistence(timeout: 15))
    app.open(try XCTUnwrap(URL(string:
      "https://arena.flyingrtx.com/games/tank?match=19&replay&turn=24&paused=1")))
    XCTAssertTrue(app.buttons["save-19"].waitForExistence(timeout: 12))
    app.buttons["save-19"].tap()
    app.buttons["close"].tap()
    tab.tap()
    let row = app.buttons["replay-tank-19"].firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 8))
    XCTAssertTrue(row.label.contains("24 / 56"), row.label)
    app.buttons["观看记录"].firstMatch.tap()
    XCTAssertTrue(app.buttons["replay-tank-14"].exists)
    capture("Progress")
    app.buttons["清空观看记录"].tap()
    app.buttons["取消"].firstMatch.tap()
    row.tap()
    XCTAssertTrue(app.staticTexts["round"].waitForExistence(timeout: 8))
  }

  @MainActor func testReplayListShowsResumePointWithoutRevealingResult() throws {
    continueAfterFailure = false
    XCUIDevice.shared.orientation = .portrait
    let app = XCUIApplication()
    app.launchArguments = [
      "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN", "-historyResults", "hidden",
    ]
    app.launch()
    let tab = app.tabBars.buttons["回放"]
    XCTAssertTrue(tab.waitForExistence(timeout: 12))
    app.open(try XCTUnwrap(URL(string:
      "https://arena.flyingrtx.com/games/tank?match=19&replay&turn=24&paused=1")))
    XCTAssertTrue(app.buttons["close"].waitForExistence(timeout: 12))
    app.buttons["close"].tap()
    // The tab already exists behind the cover while its window is still landscape.
    let portrait = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in
      let frame = app.windows.firstMatch.frame
      return frame.height > frame.width && tab.isHittable && tab.frame.minY > frame.midY
    }, object: app)
    wait(for: [portrait], timeout: 8)
    tab.tap()
    XCTAssertTrue(tab.wait(for: \.isSelected, toEqual: true, timeout: 5))
    let field = app.textFields["search"]
    XCTAssertTrue(field.waitForExistence(timeout: 8))
    field.tap()
    field.typeText("tank #19\n")
    let row = app.buttons["replay-tank-19"].firstMatch
    XCTAssertTrue(row.waitForExistence(timeout: 15))
    XCTAssertTrue(row.label.contains("24 / 56"), row.label)
    XCTAssertFalse(row.label.contains("获胜"))
    capture("Resume")
  }

  @MainActor func testLibraryControls() {
    let app = XCUIApplication()
    app.launchArguments = [
      "-AppleLanguages", "(en)", "-AppleLocale", "en_US",
      "-stars", "()", "-played", "()", "-fx", "YES",
    ]
    app.launch()
    let tab = app.tabBars.buttons["Library"]
    XCTAssertTrue(tab.waitForExistence(timeout: 15))
    tab.tap()
    let sound = app.switches["library-sound"].firstMatch
    XCTAssertTrue(sound.waitForExistence(timeout: 5))
    XCTAssertEqual(sound.value as? String, "1")
    sound.tap()
    XCTAssertEqual(sound.value as? String, "0")
    sound.tap()
    XCTAssertEqual(sound.value as? String, "1")
    let history = app.buttons["History"].firstMatch
    history.tap()
    XCTAssertTrue(app.staticTexts["No history"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["Clear history"].exists)
    capture("LibraryEnglish")
    for label in ["Privacy", "Support"] {
      let link = app.descendants(matching: .any)[label].firstMatch
      XCTAssertTrue(link.isHittable, label)
      XCTAssertLessThanOrEqual(link.frame.maxY, app.tabBars.firstMatch.frame.minY)
    }
    app.buttons["library-browse"].tap()
    XCTAssertTrue(app.textFields["search"].waitForExistence(timeout: 5))
  }

  @MainActor func testTankTeamDrawLineupWithHiddenResult() {
    let app = openApp("tank", results: "hidden")
    app.tabBars.buttons["回放"].tap()
    let search = app.textFields["search"]
    XCTAssertTrue(search.waitForExistence(timeout: 8))
    search.tap()
    search.typeText("tank #78\n")
    let draw = app.buttons["replay-tank-78"]
    XCTAssertTrue(draw.waitForExistence(timeout: 20))
    let teams = NSPredicate(format: "label CONTAINS %@ AND label CONTAINS %@", "蓝队 A", "红队 E")
    let loaded = XCTNSPredicateExpectation(predicate: teams, object: draw)
    XCTAssertEqual(XCTWaiter.wait(for: [loaded], timeout: 10), .completed, draw.label)
    XCTAssertFalse(draw.label.contains("平局"))
    capture("TeamDraw")
  }

  @MainActor func testStandingsOpensReplayAtTop() {
    let app = openApp("mafia")
    app.swipeUp()
    XCTAssertTrue(app.buttons["搜索"].isHittable)
    capture("LobbyScrolled")
    app.tabBars.buttons["回放"].tap()
    let field = app.textFields["search"]
    XCTAssertTrue(field.waitForExistence(timeout: 8))
    let matches = app.buttons.matching(NSPredicate(format: "identifier MATCHES 'replay-.+-[0-9]+'"))
    XCTAssertTrue(matches.firstMatch.waitForExistence(timeout: 15))
    capture("Lineups")
    app.swipeUp()
    XCTAssertFalse(field.isHittable)
    capture("ReplaysScrolled")

    app.tabBars.buttons["竞技场"].tap()
    app.buttons["总排行榜"].tap()
    let first = app.buttons["standing-1"]
    XCTAssertTrue(first.waitForExistence(timeout: 15))
    capture("Standings")
    first.tap()
    XCTAssertTrue(field.wait(for: \.isHittable, toEqual: true, timeout: 6))
    XCTAssertTrue(app.buttons["清空"].firstMatch.isHittable)
    capture("FromStandings")
  }

  @MainActor func testCatalogAndSearch() {
    let app = openApp("mafia")
    capture("CouncilHome")
    app.buttons["game-junqi"].tap()
    XCTAssertTrue(app.buttons["featured"].label.contains("四国军棋"))
    XCTAssertTrue(app.buttons["practice-junqi"].waitForExistence(timeout: 5))
    capture("FlagsHome")
    app.buttons["all-games"].tap()
    XCTAssertTrue(app.buttons["choose-bubble"].waitForExistence(timeout: 6))
    XCTAssertFalse(app.buttons["choose-bubble"].isEnabled)
    XCTAssertFalse(app.buttons["choose-sanguo"].exists)
    XCTAssertFalse(app.buttons["choose-tiandao"].exists)
    for game in ["mafia", "junqi", "tank", "tetris"] {
      let card = app.buttons["choose-" + game]
      XCTAssertTrue(card.exists && card.isEnabled, game)
    }
    capture("Directory")
    XCTAssertLessThan(app.buttons["choose-tetris"].frame.minY, app.buttons["choose-bubble"].frame.minY)
    app.buttons["choose-tetris"].tap()
    XCTAssertTrue(app.buttons["featured"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.buttons["featured"].label.contains("俄罗斯方块"))
    app.buttons["搜索"].tap()
    let field = app.textFields["search"]
    XCTAssertTrue(field.waitForExistence(timeout: 8))
    field.tap()
    field.typeText("mafia")
    // ReplayList only renders nearby rows. New matches push older games off screen.
    let matches = app.buttons.matching(NSPredicate(format: "identifier MATCHES 'replay-.+-[0-9]+'"))
    XCTAssertTrue(matches.matching(
      NSPredicate(format: "identifier BEGINSWITH 'replay-mafia-'")
    ).firstMatch.waitForExistence(timeout: 8))
    XCTAssertTrue(matches.allElementsBoundByIndex.allSatisfy { $0.identifier.hasPrefix("replay-mafia-") })
    field.typeText(" #6")
    XCTAssertTrue(app.buttons["replay-mafia-6"].waitForExistence(timeout: 8))
    if app.buttons["Continue"].exists { app.buttons["Continue"].tap() }
    if app.keyboards.firstMatch.exists { field.typeText("\n") }
    capture("Search")
  }

  @MainActor private func exercise(_ game: String, _ button: String = "featured") {
    let app = openApp(game)
    if button.hasPrefix("film") {
      app.tabBars.buttons["回放"].tap()
      app.buttons["replay-highlights"].tap()
    }
    // Without a replay, the main lobby button itself launches practice.
    let useMainButton = button.hasPrefix("practice-") && !app.buttons[button].exists
    let trigger = app.buttons[useMainButton ? "featured" : button]
    if button.hasPrefix("film") {
      for _ in 0..<5 where !trigger.isHittable { app.swipeUp() }
    }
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
      app.buttons["splash-actor"].tap()
      XCTAssertTrue(app.buttons["Kimi"].waitForExistence(timeout: 5))
      capture("ActorChoice")
      app.buttons["Kimi"].tap()
      XCTAssertTrue(drop.waitForExistence(timeout: 5))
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
      let hidden = app.buttons.matching(
        NSPredicate(format: "identifier BEGINSWITH 'station-' AND label CONTAINS '暗子'")
      ).firstMatch
      XCTAssertTrue(hidden.wait(for: \.isHittable, toEqual: true, timeout: 5))
      hidden.tap()
      app.buttons["flag-note-军长"].tap()
      app.buttons["flag-note-save"].tap()
      let marked = app.buttons.matching(NSPredicate(format: "label CONTAINS '疑似 军长'")).firstMatch
      XCTAssertTrue(marked.waitForExistence(timeout: 12))
      capture("PracticeMark")
      marked.tap()
      app.buttons["flag-note-clear"].tap()
      XCTAssertTrue(marked.waitForNonExistence(timeout: 12))
      XCTAssertTrue(review.wait(for: \.isHittable, toEqual: true, timeout: 6))
      let last = app.staticTexts["flags-action"].label
      review.tap()
      XCTAssertTrue(app.staticTexts["本轮回看"].waitForExistence(timeout: 5))
      XCTAssertTrue(review.waitForExistence(timeout: 26))
      XCTAssertTrue(review.wait(for: \.isHittable, toEqual: true, timeout: 8))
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
      XCTAssertTrue(app.buttons["stage-bookmark"].exists)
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
    let close = app.buttons["stage-close"]
    XCTAssertTrue(close.wait(for: \.isHittable, toEqual: true, timeout: 8))
    close.tap()
    if button == "practice-junqi" {
      let keepPlaying = app.alerts.buttons["flags-cancel-exit"].firstMatch
      XCTAssertTrue(keepPlaying.waitForExistence(timeout: 10))
      capture("FlagsConfirmExit")
      keepPlaying.tap()
      XCTAssertTrue(app.alerts.firstMatch.waitForNonExistence(timeout: 8))
      XCTAssertTrue(app.buttons["flags-round"].wait(for: \.isHittable, toEqual: true, timeout: 5))
      close.tap()
      let leave = app.alerts.buttons["flags-confirm-exit"].firstMatch
      XCTAssertTrue(leave.waitForExistence(timeout: 10))
      leave.tap()
      XCTAssertTrue(close.waitForNonExistence(timeout: 8))
    }
    XCTAssertTrue(
      app.buttons[button.hasPrefix("film") ? button : "featured"].waitForExistence(timeout: 8))
  }

  @MainActor func testCouncil() { exercise("mafia") }

  @MainActor private func openCouncil(_ id: Int, results: String? = nil) -> XCUIApplication {
    let app = openApp("mafia", results: results)
    let search = app.buttons["搜索"]
    XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 6))
    search.tap()
    let field = app.textFields["search"]
    XCTAssertTrue(field.waitForExistence(timeout: 6))
    field.tap()
    field.typeText("mafia #\(id)\n")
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
    waitFor("council-callout", "天黑请闭眼", 4)
    capture("NightCall")
    waitFor("council-action", "袭击", 18)
    waitFor("council-narration", "查验结果", 20)
    waitFor("council-callout", "白天请睁眼", 20)
    capture("DayCall")
    waitFor("council-phase", "昨夜出局", 10)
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
    field.typeText("junqi #2\n")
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
  @MainActor func testLatestHighlightsAndReplaySections() {
    let app = openApp("mafia")
    let latest = app.buttons["film-mafia-02"]
    XCTAssertTrue(
      latest.waitForExistence(timeout: 20), "New online film must appear without bundled artwork")
    app.buttons["all-highlights"].tap()
    XCTAssertTrue(app.buttons["replay-history"].waitForExistence(timeout: 8))
    XCTAssertTrue(latest.waitForExistence(timeout: 8))
    XCTAssertTrue(app.buttons["film-tetris-22-26"].exists)
    XCTAssertTrue(app.buttons["film-junqi-01"].exists)
    capture("OnlineHighlights")
    app.buttons["replay-history"].tap()
    XCTAssertTrue(app.textFields["search"].waitForExistence(timeout: 8))
    XCTAssertFalse(latest.exists)
    capture("ReplayHistory")
    app.buttons["replay-highlights"].tap()
    XCTAssertTrue(latest.waitForExistence(timeout: 8))
    latest.tap()
    XCTAssertTrue(app.buttons["stage-close"].waitForExistence(timeout: 10))
    let chapter = app.buttons["film-chapter-1"]
    XCTAssertTrue(chapter.waitForExistence(timeout: 12))
    XCTAssertTrue(chapter.wait(for: \.isEnabled, toEqual: true, timeout: 28))
    XCTAssertFalse(app.webViews.firstMatch.exists)
    app.buttons["stage-close"].tap()
    XCTAssertTrue(latest.waitForExistence(timeout: 10))
  }

  @MainActor func testFilm() { exercise("mafia", "film-tank-01-03") }
  @MainActor func testBubble() { exercise("bubble", "practice-bubble") }
  @MainActor func testIsland() { exercise("bubble") }
  @MainActor func testOrbit() { exercise("starorbit") }
  @MainActor func testTycoon() { exercise("tycoon", "practice-tycoon") }
  @MainActor func testBlocks() { exercise("tetris") }

  @MainActor func testHistoryDialog() {
    let app = openCouncil(6, results: "all")
    let history = app.buttons["stage-history"]
    let play = app.buttons["stage-play"]
    let position = app.staticTexts["stage-position"]
    XCTAssertTrue(position.wait(for: \.label, toEqual: "0 / 57", timeout: 12))
    history.tap()
    let next = app.buttons["history-play-5"]
    let current = app.buttons["history-play-6"]
    XCTAssertTrue(current.waitForExistence(timeout: 20))
    XCTAssertTrue(current.isHittable)
    XCTAssertFalse(app.menus.firstMatch.exists)
    XCTAssertFalse(play.exists && play.isHittable)
    capture("CouncilHistory")
    app.buttons["history-details-6"].tap()
    XCTAssertTrue(app.staticTexts["种子 837619"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["history-result-6"].waitForExistence(timeout: 5))
    capture("CouncilDetails")
    app.buttons["history-ranks"].tap()
    XCTAssertTrue(app.staticTexts["胜率"].waitForExistence(timeout: 6))
    capture("CouncilRanks")
    let leader = app.buttons["history-standing-1"]
    XCTAssertTrue(leader.isHittable)
    leader.tap()
    XCTAssertTrue(app.buttons["history-done"].wait(for: \.isSelected, toEqual: true, timeout: 5))
    let clear = app.buttons["清空搜索"]
    XCTAssertTrue(clear.isHittable)
    capture("CouncilModel")
    clear.tap()
    app.buttons["history-unfinished"].tap()
    XCTAssertFalse(current.exists)
    app.buttons["history-all"].tap()
    let search = app.textFields["history-query"]
    search.tap()
    search.typeText("#5")
    XCTAssertTrue(next.waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["history-play-6"].exists)
    capture("CouncilSearch")
    next.tap()
    XCTAssertTrue(position.wait(for: \.label, toEqual: "0 / 24", timeout: 24))
    app.buttons["stage-start"].tap()
    history.tap()
    XCTAssertTrue(next.waitForExistence(timeout: 18))
    app.buttons["dialog-close"].tap()
    XCTAssertTrue(play.wait(for: \.label, toEqual: "播放", timeout: 6))
    XCTAssertEqual(position.label, "0 / 24")
    app.buttons["stage-speed"].tap()
    app.buttons["2×"].tap()
    XCTAssertEqual(app.buttons["stage-speed"].label, "2×")
  }

  @MainActor func testModalResumeAndPrivacy() {
    let app = openCouncil(6, results: "all")
    let play = app.buttons["stage-play"]
    app.buttons["council-reveal"].tap()
    XCTAssertTrue(app.staticTexts["公开视角"].waitForExistence(timeout: 6))
    app.buttons["seat-A"].tap()
    app.buttons["council-details"].tap()
    XCTAssertTrue(app.buttons["dialog-close"].waitForExistence(timeout: 5))
    XCTAssertTrue(app.staticTexts["身份未知"].waitForExistence(timeout: 5))
    capture("PublicSeat")
    app.buttons["dialog-close"].tap()
    play.tap()
    XCTAssertTrue(play.wait(for: \.label, toEqual: "暂停", timeout: 8))
    app.buttons["stage-history"].tap()
    let details = app.buttons["history-details-6"]
    XCTAssertTrue(details.waitForExistence(timeout: 18))
    details.tap()
    XCTAssertTrue(app.staticTexts["种子 837619"].waitForExistence(timeout: 6))
    XCTAssertFalse(app.staticTexts["history-result-6"].exists)
    XCTAssertFalse(app.staticTexts["狼人阵营胜"].exists)
    capture("PublicHistory")
    app.buttons["dialog-close"].tap()
    XCTAssertTrue(play.wait(for: \.label, toEqual: "暂停", timeout: 5))
    play.tap()
  }

  @MainActor func testKeepCouncilPublicWhenSwitchingMatches() {
    let app = openCouncil(6, results: "all")
    app.buttons["council-reveal"].tap()
    XCTAssertTrue(app.staticTexts["公开视角"].waitForExistence(timeout: 6))
    app.buttons["stage-history"].tap()
    let search = app.textFields["history-query"]
    XCTAssertTrue(search.waitForExistence(timeout: 6))
    search.tap()
    search.typeText("#5\n")
    let next = app.buttons["history-play-5"]
    XCTAssertTrue(next.waitForExistence(timeout: 18))
    next.tap()
    XCTAssertTrue(app.staticTexts["stage-match-id"].wait(for: \.label, toEqual: "#5", timeout: 20))
    XCTAssertTrue(app.staticTexts["公开视角"].waitForExistence(timeout: 8))
    XCTAssertFalse(app.staticTexts["含密语"].exists)
    capture("PublicAfterSwitch")
  }

  @MainActor func testKeepArmyWhenSwitchingMatches() throws {
    let app = openFlags()
    app.buttons["flags-view"].tap()
    app.buttons["南军视角"].tap()
    app.buttons["stage-history"].tap()
    XCTAssertTrue(app.buttons["history-play-2"].waitForExistence(timeout: 20))
    let next = app.buttons.matching(NSPredicate(
      format: "identifier BEGINSWITH 'history-play-' AND identifier != 'history-play-2'"
    )).firstMatch
    try XCTSkipUnless(next.waitForExistence(timeout: 5), "No second public army replay")
    let number = String(next.identifier.dropFirst("history-play-".count))
    next.tap()
    XCTAssertTrue(app.staticTexts["#\(number)"].waitForExistence(timeout: 20))
    XCTAssertTrue(app.buttons["flags-view"].wait(for: \.label, toEqual: "南军视角", timeout: 8))
    capture("ArmyAfterSwitch")
  }

  @MainActor func testFlagsDialogs() {
    let app = openFlags()
    app.buttons["flags-view"].tap()
    XCTAssertTrue(app.buttons["南军视角"].waitForExistence(timeout: 6))
    capture("ArmyChoice")
    app.buttons["南军视角"].tap()
    XCTAssertEqual(app.buttons["flags-view"].label, "南军视角")
    app.buttons["stage-history"].tap()
    XCTAssertTrue(app.buttons["history-play-2"].waitForExistence(timeout: 20))
    capture("FlagsHistory")
    XCUIDevice.shared.orientation = .landscapeLeft
    defer { XCUIDevice.shared.orientation = .portrait }
    XCTAssertTrue(app.buttons["dialog-close"].waitForExistence(timeout: 8))
    capture("FlagsLandscapeHistory")
    app.buttons["dialog-close"].tap()
    XCTAssertEqual(app.buttons["stage-play"].label, "播放")
  }

  @MainActor func testTankCupLists() {
    let app = openApp("tank")
    let cups = app.buttons["recent-cups"]
    XCTAssertTrue(cups.waitForExistence(timeout: 20))
    app.buttons["game-history"].tap()
    let field = app.textFields["history-query"]
    XCTAssertTrue(field.waitForExistence(timeout: 6))
    field.tap()
    field.typeText("#2\n")
    let cup = app.buttons["tank-cup-2"]
    XCTAssertTrue(cup.waitForExistence(timeout: 15))
    XCTAssertTrue(app.buttons["history-details-2"].waitForExistence(timeout: 15))
    capture("CupAndReplay")
    app.buttons["dialog-close"].tap()
    app.swipeUp()
    capture("RecentCups")
    cups.tap()
    XCTAssertTrue(cup.waitForExistence(timeout: 10))
    XCTAssertFalse(app.buttons["replay-tank-2"].exists)
    capture("CupArchive")
    cup.tap()
    XCTAssertTrue(app.otherElements["cup-browser"].waitForExistence(timeout: 8))
    let title = app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS '锦标赛'"))
    _ = title.firstMatch.waitForExistence(timeout: 12)
    capture("CupPage")
  }

  @MainActor func testLobbyHistory() {
    let app = openApp("tetris", results: "hidden")
    app.buttons["game-history"].tap()
    let field = app.textFields["history-query"]
    XCTAssertTrue(field.waitForExistence(timeout: 6))
    field.tap()
    field.typeText("#1\n")
    // The oldest public match has zero turns. It has details but no playable frame.
    let oldest = app.buttons["history-details-1"]
    XCTAssertTrue(oldest.waitForExistence(timeout: 22))
    XCTAssertFalse(app.buttons["history-play-1"].exists)
    XCTAssertFalse(app.buttons["history-details-10"].exists)
    capture("TetrisHistory")
    app.buttons["dialog-close"].tap()
    app.buttons["all-games"].tap()
    app.buttons["choose-tank"].tap()
    let selected = app.buttons.matching(
      NSPredicate(format: "identifier == 'featured' AND label CONTAINS '钢铁防线'")
    ).firstMatch
    XCTAssertTrue(selected.waitForExistence(timeout: 6))
    capture("TankLobby")
    let history = app.buttons["game-history"]
    XCTAssertTrue(history.isHittable)
    history.tap()
    XCTAssertTrue(field.waitForExistence(timeout: 5), app.debugDescription)
    // The bundled match no longer appears on the first page of the live catalog.
    XCTAssertTrue(app.buttons["history-all"].isSelected)
    field.tap()
    field.typeText("#19\n")
    let match = app.buttons["history-play-19"]
    XCTAssertTrue(match.waitForExistence(timeout: 22))
    let spoilers = app.staticTexts.matching(NSPredicate(format: "label CONTAINS '胜出' OR label CONTAINS '得分 '"))
    XCTAssertFalse(spoilers.firstMatch.exists)
    match.tap()
    XCTAssertTrue(app.buttons["play"].waitForExistence(timeout: 10))
    XCTAssertEqual(app.staticTexts["stage-match-id"].label, "#19")
    app.buttons["stage-history"].tap()
    XCTAssertTrue(match.waitForExistence(timeout: 22))
    XCTAssertFalse(spoilers.firstMatch.exists)
    capture("TankHistory")
    app.buttons["history-ranks"].tap()
    XCTAssertTrue(app.staticTexts["战绩已隐藏"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.staticTexts["胜率"].exists)
    app.buttons["dialog-close"].tap()
    app.buttons["stage-speed"].tap()
    app.buttons["1.5×"].tap()
    XCTAssertEqual(app.buttons["stage-speed"].label, "1.5×")
  }

  @MainActor func testArchiveOutsideRecentMatches() {
    let app = openApp("tetris")
    app.buttons["搜索"].firstMatch.tap()
    let field = app.textFields["search"]
    XCTAssertTrue(field.waitForExistence(timeout: 8))
    field.tap()
    field.typeText("tetris #13\n")
    let replay = app.buttons["replay-tetris-13"]
    XCTAssertTrue(replay.waitForExistence(timeout: 25))
    XCTAssertFalse(app.buttons["replay-tetris-1"].exists)
    capture("ArchiveSearch")
    replay.tap()
    let stage = app.staticTexts["stage-position"]
    XCTAssertTrue(stage.waitForExistence(timeout: 25))
    XCTAssertTrue(stage.label.hasSuffix("/ 120"))
  }
  @MainActor func testEnglishPracticeAndSettings() {
    continueAfterFailure = false
    XCUIDevice.shared.orientation = .portrait
    let app = XCUIApplication()
    app.launchArguments = [
      "-AppleLanguages", "(en)", "-AppleLocale", "en_US", "-selectedGame", "junqi",
    ]
    app.launch()
    XCTAssertTrue(app.buttons["featured"].waitForExistence(timeout: 15))
    let practice = app.buttons["practice-junqi"]
    (practice.exists ? practice : app.buttons["featured"]).tap()
    XCTAssertTrue(app.buttons["flags-start"].waitForExistence(timeout: 25))
    XCTAssertEqual(app.buttons["flags-start"].label, "Deploy")
    let tile = app.buttons["station-0"]
    XCTAssertTrue(tile.label.hasPrefix("South "))
    tile.tap()
    let selection = app.staticTexts.matching(
      NSPredicate(format: "identifier == 'flags-detail' AND label CONTAINS 'selected'"))
    XCTAssertTrue(selection.firstMatch.waitForExistence(timeout: 4))
    capture("EnglishPractice")
    app.buttons["More actions"].tap()
    app.buttons["Rules"].tap()
    XCTAssertTrue(app.staticTexts["Teams and victory"].waitForExistence(timeout: 5))
    app.navigationBars.buttons["Close"].firstMatch.tap()
    XCTAssertTrue(app.buttons["stage-close"].wait(for: \.isHittable, toEqual: true, timeout: 5))
    app.buttons["stage-close"].tap()
    // Until deployment, leaving does not discard a running game.
    XCTAssertTrue(app.tabBars.buttons["Library"].waitForExistence(timeout: 6))
    app.tabBars.buttons["Library"].tap()
    XCTAssertTrue(app.switches["Game sounds"].firstMatch.waitForExistence(timeout: 8))
    capture("EnglishLibrary")
  }

  @MainActor func testPublicMatchLinksAndGuestClear() throws {
    let app = openApp("mafia")
    app.open(
      try XCTUnwrap(
        URL(
          string:
            "https://arena.flyingrtx.com/games/mafia?match=12&replay&node=77&paused=1")))
    let position = app.staticTexts["stage-position"]
    XCTAssertTrue(position.wait(for: \.label, toEqual: "77 / 78", timeout: 35))
    XCTAssertEqual(app.buttons["stage-play"].label, "播放")
    capture("SharedCouncil")
    app.buttons["stage-close"].tap()
    let featured = app.buttons["featured"]
    XCTAssertTrue(featured.waitForExistence(timeout: 8))
    XCTAssertTrue(featured.label.contains("继续观看"))
    featured.tap()
    XCTAssertTrue(position.wait(for: \.label, toEqual: "77 / 78", timeout: 24))
    app.buttons["stage-close"].tap()
    app.open(
      try XCTUnwrap(
        URL(
          string:
            "https://arena.flyingrtx.com/en/games/tetris?match=13&replay&turn=47")))
    XCTAssertTrue(position.wait(for: \.label, toEqual: "47 / 120", timeout: 35))
    XCTAssertEqual(app.buttons["stage-play"].label, "播放")
    capture("SharedBlocks")
    app.buttons["stage-close"].tap()
    app.tabBars.buttons["我的"].tap()
    app.buttons["观看记录"].firstMatch.tap()
    capture("LibraryHistory")
    let clear = app.buttons["清空观看记录"].firstMatch
    XCTAssertTrue(clear.waitForExistence(timeout: 10))
    clear.tap()
    XCTAssertTrue(
      app.staticTexts.matching(
        NSPredicate(format: "label CONTAINS '仅清空本机'")
      ).firstMatch.waitForExistence(timeout: 8))
    capture("GuestClear")
    app.buttons["取消"].firstMatch.tap()
    XCTAssertTrue(app.buttons["replay-tetris-13"].firstMatch.exists)
    clear.tap()
    app.buttons["清空"].firstMatch.tap()
    XCTAssertTrue(app.staticTexts["暂无观看记录"].waitForExistence(timeout: 8))
  }

  @MainActor func testMiMoPracticeAndCouncil() throws {
    let app = openApp("bubble")
    let play = app.buttons["practice-bubble"]
    XCTAssertTrue(play.waitForExistence(timeout: 15))
    play.tap()
    let actors = app.buttons["splash-actor"]
    XCTAssertTrue(actors.waitForExistence(timeout: 10))
    actors.tap()
    let mimo = app.buttons["MiMo"]
    XCTAssertTrue(mimo.waitForExistence(timeout: 8))
    if !mimo.isHittable { app.swipeUp() }
    mimo.tap()
    XCTAssertTrue(app.staticTexts["你 · MiMo"].firstMatch.waitForExistence(timeout: 6))
    capture("MiMoPractice")
    app.buttons["stage-close"].tap()
    app.open(try XCTUnwrap(URL(string:
      "https://arena.flyingrtx.com/games/mafia?match=22&replay&node=1&paused=1")))
    let seat = app.buttons.matching(
      NSPredicate(format: "identifier BEGINSWITH 'seat-' AND label BEGINSWITH 'MiMo'")
    ).firstMatch
    XCTAssertTrue(seat.waitForExistence(timeout: 35))
    capture("MiMoCouncil")
    seat.tap()
    XCTAssertTrue(app.staticTexts["席位详情"].firstMatch.waitForExistence(timeout: 8))
    XCTAssertTrue(app.staticTexts["MiMo-v2.6-pro"].firstMatch.exists)
    capture("MiMoSeat")
  }

  @MainActor func testReplayLineups() {
    let app = openApp("mafia")
    let recent = app.buttons["最近对局"].firstMatch
    for _ in 0..<6 where !recent.isHittable { app.swipeUp(velocity: .slow) }
    XCTAssertTrue(recent.isHittable)
    capture("RecentLineups")
    recent.tap()
    let search = app.textFields["search"]
    XCTAssertTrue(search.waitForExistence(timeout: 6))
    search.tap()
    search.typeText("mafia #22\n")
    let row = app.buttons["replay-mafia-22"]
    XCTAssertTrue(row.waitForExistence(timeout: 22))
    for model in ["MiMo-v2.6-pro", "DeepSeek-v4.1-flash", "GPT-6-luna", "GLM-5.3-flash"] {
      XCTAssertTrue(row.label.contains(model), row.label)
    }
    capture("ReplayLineup")
    row.tap()
    XCTAssertTrue(app.buttons["stage-play"].waitForExistence(timeout: 20))
  }

  @MainActor func testCouncilSingleStepAndMute() {
    let app = openCouncil(22)
    let sound = app.buttons["stage-sound"]
    if sound.value as? String == "关" { sound.tap() }
    XCTAssertEqual(sound.value as? String, "开")
    let play = app.buttons["stage-play"]
    app.buttons["stage-next"].tap()
    let position = app.staticTexts["stage-position"]
    XCTAssertTrue(position.wait(for: \.label, toEqual: "1 / 82", timeout: 10))
    XCTAssertEqual(play.label, "暂停")
    Thread.sleep(forTimeInterval: 1.3)
    capture("WhisperCloseUp")
    XCTAssertTrue(play.wait(for: \.label, toEqual: "播放", timeout: 8))
    XCTAssertEqual(position.label, "1 / 82")
    sound.tap()
    XCTAssertEqual(sound.value as? String, "关")
    app.buttons["stage-next"].tap()
    XCTAssertTrue(position.wait(for: \.label, toEqual: "2 / 82", timeout: 10))
    XCTAssertTrue(play.wait(for: \.label, toEqual: "播放", timeout: 6))
    sound.tap()
    XCTAssertEqual(sound.value as? String, "开")
    app.buttons["stage-close"].tap()
    let match = app.buttons["replay-mafia-22"]
    XCTAssertTrue(match.waitForExistence(timeout: 6))
    match.tap()
    XCTAssertTrue(play.waitForExistence(timeout: 15))
    XCTAssertEqual(play.label, "暂停")
    XCTAssertTrue(position.wait(for: \.label, toEqual: "3 / 82", timeout: 12))
  }
}
