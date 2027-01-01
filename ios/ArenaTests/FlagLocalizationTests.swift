import XCTest

@testable import AIArena

@MainActor final class FlagLocalizationTests: XCTestCase {
  func testGeneralOnlyLabelsRecordedPolicyMoves() {
    XCTAssertEqual(FlagText.general, tr("军长 1.5", "General 1.5"))
    for version in ["1.0", "1.2", "1.3", "1.4", "1.5"] {
      let label = tr("军长 " + version, "General " + version)
      XCTAssertEqual(FlagText.policyLabel("军长" + version), label)
      let reason = "北军军长" + version + " 暂不可用，棋局已保留"
      XCTAssertEqual(FlagText.pause(reason), tr(reason, "North · " + label + " is unavailable. Your game was saved."))
    }
    for effort in ["", "local", "medium", "forced"] {
      XCTAssertNil(FlagText.policyLabel(effort))
    }
  }

  func testTileSymbolsAreUniqueAndConsistentWithPrivateNotes() {
    XCTAssertEqual(Set(FlagText.symbols.keys), Set(FlagNote.options))
    XCTAssertEqual(Set(FlagText.symbols.values).count, FlagNote.options.count)
    for rank in FlagNote.options {
      XCTAssertEqual(FlagText.tile(rank), FlagNote.symbol([rank]))
      XCTAssertEqual(FlagVision.piece("D" + rank, Field(), "A"), "D?")
    }
    XCTAssertEqual(FlagVision.name("A司令"), tr("南军司令", "South Commander"))
    XCTAssertEqual(FlagVision.location(26), tr("南本部", "South HQ"))
    XCTAssertEqual(FlagVision.location(124), tr("中央", "Center"))
    XCTAssertEqual(FlagText.result("南北联军胜 · 西军投降"), tr("南北联军胜 · 西军投降", "North & South win · West surrendered"))
    XCTAssertEqual(FlagText.outcome("攻克"), tr("攻克", "Capture"))
    let reason = "北军布阵失败，请重试布阵；西军模型已停用，请重新启用"
    XCTAssertEqual(FlagText.pause(reason), tr(reason, "North · Deployment failed. Retry deployment. / West · Model disabled"))
  }

  func testExitWarningOnlyForActivePractice() throws {
    let suite = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let library = Library(defaults: defaults)
    let s = Spectator(StageRoute(game: .junqi, practice: true), library)
    XCTAssertFalse(s.activeFlagPractice)
    s.setup = true
    s.frame = Field(["turn": 0])
    XCTAssertFalse(s.activeFlagPractice)
    s.setup = false
    XCTAssertTrue(s.activeFlagPractice)
    s.frame = Field(["turn": 1, "result": "南北联军胜"])
    XCTAssertFalse(s.activeFlagPractice)
    let replay = Spectator(StageRoute(game: .junqi), library)
    replay.frame = Field(["turn": 1])
    XCTAssertFalse(replay.activeFlagPractice)
  }
}
