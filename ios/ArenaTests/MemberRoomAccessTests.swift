import XCTest
@testable import AIArena

final class MemberRoomAccessTests: XCTestCase {
  func testFirstPasswordRequiresMatchingInputAndCurrentEmailCode() {
    var form = FirstPasswordDraft()
    var proof = LoginDraft()
    proof.identifier = "member@example.test"
    proof.code = "123456"
    form.value = String(repeating: "a", count: 14)
    form.confirmation = form.value
    XCTAssertNil(form.submission(proof))
    form.value = "a sample passphrase"
    XCTAssertNil(form.submission(proof))
    form.confirmation = form.value
    XCTAssertEqual(form.submission(proof), ["new_password": form.value, "code": "123456"])
    proof.identifier = "different@example.test"
    XCTAssertNil(form.submission(proof))
    proof.code = "１２３４５６"
    XCTAssertNil(form.submission(proof))
    form.value = String(repeating: "a", count: 129)
    XCTAssertFalse(form.lengthOK)
  }

  func testAliasOnlyAppliesToOneSeatOffer() {
    let seat = Field(["seat": "C", "offer": "held"])
    let request = RoomCodeRequest(code: "000178", offer: seat, nickname: "  小舟  ")
    XCTAssertEqual(request.payload, ["action": "join", "seat": "C", "offer": "held",
                                     "code": "000178", "name": "小舟"])
    XCTAssertNil(RoomCodeRequest(code: "000178", nickname: "小舟").payload["name"])
    XCTAssertTrue(RoomCodeRequest.validNickname(" 小舟-B.2 "))
    for invalid in ["", " ", "姓名!", "超过规定长度的十三字房间昵称", "A\nB"] {
      XCTAssertFalse(RoomCodeRequest.validNickname(invalid))
    }
  }

  func testTemporaryFailureAndDeniedActionDoNotEvictPlayer() {
    for code in ["seat_required", "room_unavailable", "session_required"] {
      XCTAssertTrue(MemberError("gone", statusCode: 403, code: code).lostRoomAccess)
    }
    for code in ["forbidden", "invite_invalid", ""] {
      XCTAssertFalse(MemberError("refused", statusCode: 403, code: code).lostRoomAccess)
    }
    XCTAssertFalse(MemberError("busy", statusCode: 503).lostRoomAccess)
  }

  private func room(_ game: Game, ticket: String = "t1", name: String = "小舟") -> Field {
    let seats: [String: Any] = [
      "A": ["human": true, "host": true], "B": ["human": true, "name": name] as [String: Any],
      "C": ["human": true, "reserved": true], "D": ["human": false]
    ]
    return Field(["id": "table", "phase": "lobby", "code": "123456", "game": game.id, "me": "A",
                  "ticket": ticket, "owner": true, "seats": seats] as [String: Any])
  }

  func testStationOnlyGamesDoNotOfferPlayerInvites() {
    for game in [Game.tycoon, .sanguo, .mystery] {
      let rules = RoomGovernance(room: room(game))
      XCTAssertFalse(rules.canInviteByCode)
      XCTAssertNil(rules.action(for: "D"))
    }
    for game in [Game.mafia, .junqi] {
      XCTAssertTrue(RoomGovernance(room: room(game)).canInviteByCode)
      XCTAssertFalse(RoomGovernance(room: room(game).adding(["owner": Field(false)])).canInviteByCode)
    }
  }

  func testRemovalBindsCurrentRoomPlayerAndRevision() throws {
    for game in [Game.junqi, .mafia, .tycoon] {
      let live = room(game)
      let target = try XCTUnwrap(RoomRemoval(room: live, seat: "B"))
      for invalid in ["A", "C", "D", "Z"] { XCTAssertNil(RoomRemoval(room: live, seat: invalid)) }
      XCTAssertEqual(target.confirmed(in: live)?["ticket"] as? String, "t1")
      XCTAssertEqual(target.confirmed(in: live)?["seat"] as? String, "B")
      XCTAssertNil(target.confirmed(in: room(game, ticket: "t2")))
      XCTAssertNil(target.confirmed(in: room(game, name: "新玩家")))
      XCTAssertNil(target.confirmed(in: live.adding(["phase": Field("playing")])))
      XCTAssertNil(target.confirmed(in: live.adding(["owner": Field(false)])))
      XCTAssertNil(target.confirmed(in: live.adding(["id": Field("other")])))
    }
  }
}
