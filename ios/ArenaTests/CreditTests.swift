import XCTest

@testable import AIArena

final class CreditTests: XCTestCase {
  func testHeldCreditsStaySeparateFromAvailableBalance() {
    XCTAssertNil(ArenaCredits.held(Field(["balance": 120, "frozen": 0])))
    XCTAssertNil(ArenaCredits.held(Field()))
    let held = ArenaCredits.held(Field(["balance": 120, "frozen": 45.5]))
    XCTAssertEqual(held, tr("冻结 ", "Held ") + ArenaCredits.number(45.5))
  }

  func testLedgerRowsBelongToExactSubmittedFilters() {
    var results = CreditResults<CreditFilter>()
    let original = CreditFilter(days: 7, game: "mafia", code: "")
    results.receive(Field(["games": 11]), for: original)
    XCTAssertEqual(results.matching(original)["games"].int, 11)
    XCTAssertFalse(results.matching(CreditFilter(days: 7, game: "junqi")).exists)
    XCTAssertFalse(results.matching(CreditFilter(days: 1, game: "mafia")).exists)
    XCTAssertFalse(results.matching(CreditFilter(days: 7, game: "mafia", code: "123456")).exists)
    results.clear()
    XCTAssertFalse(results.matching(original).exists)
  }

  func testUserActionRequiresCurrentSuccessfulSearchAndTrialState() {
    let row = ["id": "A", "credit": ["pro": false]] as [String: Any]
    let user = Field(row)
    var results = CreditResults<String>()
    results.receive(Field(["users": [row]]), for: "first")
    XCTAssertTrue(results.canUpdate(user, for: "first"))
    XCTAssertFalse(results.canUpdate(user, for: "second"))
    results.clear()
    XCTAssertFalse(results.canUpdate(user, for: "first"))
    let updated = ["id": "A", "credit": ["pro": true]] as [String: Any]
    results.receive(Field(["users": [updated]]), for: "first")
    XCTAssertFalse(results.canUpdate(user, for: "first"))
    XCTAssertTrue(results.canUpdate(Field(updated), for: "first"))
  }

  func testCreditRulesRejectInvalidUnits() {
    XCTAssertEqual(ArenaCredits.ruleValue("0", field: "welcome"), 0)
    XCTAssertEqual(ArenaCredits.ruleValue("100", field: "welcome"), 100)
    XCTAssertEqual(ArenaCredits.ruleValue("29.90", field: "packFen"), 2990)
    XCTAssertNil(ArenaCredits.ruleValue("0", field: "packFen"))
    XCTAssertNil(ArenaCredits.ruleValue("1.5", field: "weekly"))
    XCTAssertNil(ArenaCredits.ruleValue("1000000", field: "welcome"))
    XCTAssertEqual(ArenaCredits.ruleValue("1000000", field: "giftLimit"), 1000000)
  }

  func testMeteredRatesAndFractionalWallet() {
    XCTAssertEqual(ArenaCredits.ruleValue("2.35", field: "basicRate"), 235)
    XCTAssertEqual(ArenaCredits.ruleValue("100", field: "proRate"), 10000)
    XCTAssertNil(ArenaCredits.ruleValue("100.01", field: "proRate"))
    XCTAssertNil(ArenaCredits.ruleValue("0", field: "basicRate"))
    XCTAssertEqual(ArenaCredits.number(0.00001), "<0.01")
    XCTAssertEqual(ArenaCredits.offerLabel(Field(["rate": 200])), "")
    XCTAssertEqual(ArenaCredits.offerLabel(Field(["rate": 325, "pro": true] as [String: Any])), "Pro")
    let room = Field(["credit": ["metered": true, "points": 1]])
    XCTAssertFalse(ArenaCredits.start("Start", room).contains(ArenaCredits.amount(1)))
  }

  func testBudgetUsesWholeFen() {
    XCTAssertEqual(ArenaCredits.budgetFen("0"), 0)
    XCTAssertEqual(ArenaCredits.budgetFen("50"), 5000)
    XCTAssertEqual(ArenaCredits.budgetFen(" 19.9 "), 1990)
    XCTAssertEqual(ArenaCredits.budgetFen("8,01"), 801)
    for amount in ["", "0.001", "-1", "1e2", "1000000", "1."] {
      XCTAssertNil(ArenaCredits.budgetFen(amount))
    }
  }

  func testStartOnlyShowsConfirmedCloudPrice() {
    XCTAssertEqual(ArenaCredits.start("Start", Field()), "Start")
    XCTAssertEqual(ArenaCredits.start("Start", Field(["credit": ["points": 0]])), "Start")
    let premium = Field(["credit": ["points": 750, "balance": 3000]])
    XCTAssertEqual(ArenaCredits.start("Start", premium), "Start · " + ArenaCredits.amount(750))
  }

  func testPublishedUnpricedActor() {
    let room = Field([
      "options": ["tangli": "棠梨"],
      "offers": ["tangli": ["brand": "tangli", "pro": false, "rate": 0]],
      "credit": ["metered": true, "points": 1, "noCharge": true]
    ] as [String: Any])
    XCTAssertEqual(roomModelOptions(room).keys, ["tangli"])
    XCTAssertEqual(ArenaCredits.offerLabel(room["offers"]["tangli"]), tr("暂不扣积分", "No credit charge"))
    XCTAssertEqual(ArenaCredits.start("Start", room), "Start" + tr(" · 暂不扣积分", " · No credit charge"))
  }

  func testEndConfirmationMatchesServerHold() {
    let normal = Field(["phase": "playing", "heldPoints": 100])
    let failed = Field(["phase": "playing", "heldPoints": 100, "refundable": true])
    let finished = Field(["phase": "finished", "heldPoints": 100])
    let text = ArenaCredits.ending(normal, fallback: "Close")
    let refund = ArenaCredits.ending(failed, fallback: "Close")
    XCTAssertTrue(text.contains(ArenaCredits.amount(100)))
    XCTAssertTrue(refund.contains(ArenaCredits.amount(100)))
    XCTAssertNotEqual(text, refund)
    let expired = Field(["phase": "playing", "heldPoints": 380, "refundable": true, "refundPoints": 80])
    XCTAssertEqual(ArenaCredits.ending(expired, fallback: "Close"),
                   tr("结束故障对局并退回 80 积分？", "End this interrupted match and refund 80 credits?"))
    XCTAssertEqual(ArenaCredits.ending(finished, fallback: "Close"), "Close")
    XCTAssertEqual(ArenaCredits.ending(Field(), fallback: "Close"), "Close")
  }

  func testLedgerLabels() {
    let kinds = ["welcome", "weekly", "grant", "hold", "refund", "settle", "revoke", "expire"]
    XCTAssertEqual(Set(kinds.map { ArenaCredits.entry(Field(["kind": $0])) }).count, kinds.count)
    let row = Field(["kind": "refund", "game": "mafia"])
    XCTAssertEqual(ArenaCredits.entry(row), tr("狼人杀 · 故障退回", "Mafia · Refund"))
  }
}
