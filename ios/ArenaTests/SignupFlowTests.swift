import XCTest
@testable import AIArena

final class SignupFlowTests: XCTestCase {
  func testRegistrationAndPasswordShareOnlyTheAddressTimer() {
    let now = Date(timeIntervalSince1970: 1_000)
    let cooldowns = EmailCodeCooldown()
    var signup = LoginDraft(cooldowns: cooldowns)
    signup.identifier = " NewPlayer@Example.test "
    signup.sent(to: signup.email, retry: 60, now: now)
    signup.code = "004321"

    var password = LoginDraft(cooldowns: cooldowns)
    password.identifier = "newplayer@example.test"
    XCTAssertEqual(password.resend, now.addingTimeInterval(60))
    XCTAssertEqual(password.code, "")
    XCTAssertFalse(password.canSignIn)
    password.cooldown(for: password.email, retry: 8, now: now.addingTimeInterval(55))
    XCTAssertEqual(signup.resend, now.addingTimeInterval(63))
    XCTAssertEqual(signup.code, "004321")
    password.identifier = "someoneelse@example.test"
    XCTAssertLessThan(password.resend, now)
  }

  func testResumeOnlyTheActionThatRequestedSignIn() {
    var signIn = RoomSignIn()
    for action in [RoomLoginIntent.join, .create(game: "mafia", size: 6), .create(game: "junqi", size: 4)] {
      signIn.begin(action)
      XCTAssertNil(signIn.resume())
      signIn.accountChanged(from: "", to: "player")
      XCTAssertFalse(signIn.presented)
      XCTAssertEqual(signIn.resume(), action)
      XCTAssertNil(signIn.resume())
    }
    signIn.begin(.join)
    signIn.presented = false
    signIn.accountChanged(from: "", to: "player")
    XCTAssertNil(signIn.resume())
    signIn.begin()
    signIn.accountChanged(from: "", to: "player")
    XCTAssertNil(signIn.resume())
    signIn.begin(.create(game: "mafia", size: 6))
    signIn.accountChanged(from: "player", to: "other")
    XCTAssertNil(signIn.resume())
  }

  func testTranslatedErrorsRetainFieldAndRetryInformation() {
    let invalid = MemberError("验证码错误或已过期", retryAfter: 18, statusCode: 400)
    XCTAssertEqual(invalid.message, tr("验证码错误或已过期", "The code is incorrect or expired. Request a new one."))
    XCTAssertEqual(invalid.retryAfter, 18)
    XCTAssertFalse(invalid.nicknameIssue)
    let name = MemberError("昵称已经有人用了")
    XCTAssertTrue(name.nicknameIssue)
    XCTAssertEqual(name.message, tr("昵称已经有人用了", "That nickname is taken. Choose another."))
  }

  func testFreeCreditsTrialAndNoChargeStartsAreDistinct() {
    let credit: [String: Any] = ["metered": true, "points": 1, "gift": 100]
    let free = Field(["credit": credit])
    XCTAssertEqual(ArenaCredits.start("Start", free), "Start" + tr(" · 使用免费积分", " · Uses free credits"))
    let pro = Field(["credit": credit, "models": ["A": "premium"], "offers": ["premium": ["pro": true]]] as [String: Any])
    XCTAssertEqual(ArenaCredits.start("Start", pro), "Start" + tr(" · 使用 Pro 试用积分", " · Uses Pro trial credits"))
    let noCharge = Field(["metered": true, "points": 1, "noCharge": true] as [String: Any])
    XCTAssertEqual(ArenaCredits.startRequirement(noCharge), tr("开局至少需要 1 积分", "1 credit minimum to start"))
    let claim = Field(["reward": 150, "error": "余额满 1 积分可开局"] as [String: Any])
    XCTAssertEqual(ArenaCredits.startRequirement(claim),
                   tr("开局至少需要 1 积分，请先领取免费积分。", "Claim free credits to start. You need at least 1 credit."))
    XCTAssertEqual(ArenaCredits.offerLabel(Field(["rate": 200])), "2×" + tr(" 积分消耗", " credit rate"))
  }
}
