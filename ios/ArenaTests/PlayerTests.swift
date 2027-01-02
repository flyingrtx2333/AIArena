import XCTest

@testable import AIArena

final class PlayerTests: XCTestCase {
  func testProfileRefreshMergesUntouchedFieldsAndClearsEditsOnAccountSwitch() {
    var draft = ProfileDraft()
    draft.merge(Field(["name": "云", "avatar": "gemini"]), ref: "first")
    draft.name = "月"
    draft.merge(Field(["name": "星", "avatar": "kimi"]), ref: "first")
    XCTAssertEqual(draft.payload, ["name": "月", "avatar": "kimi"])
    draft.avatar = "deepseek"
    draft.merge(Field(["name": "星", "avatar": "claude"]), ref: "first")
    XCTAssertEqual(draft.payload, ["name": "月", "avatar": "deepseek"])
    draft.merge(Field(["name": "晨", "avatar": "gemini"]), ref: "second")
    XCTAssertEqual(draft.name, "晨")
    XCTAssertEqual(draft.avatar, "gemini")
    XCTAssertFalse(draft.changed)
  }

  @MainActor func testCustomPictureBackupAndRestorationPayloads() {
    var draft = ProfileDraft()
    let photo = "custom-" + String(repeating: "1", count: 32)
    draft.merge(Field(["name": "云", "avatar": photo]), ref: "owner")
    draft.name = " 晨 "
    XCTAssertEqual(draft.payload, ["name": "晨", "avatar": photo])
    draft.avatar = "gemini"
    XCTAssertEqual(draft.payload, ["name": "晨", "avatar": "preset", "preset": "gemini", "previousAvatar": photo])
    let owner = ["username": "test", "name": "晨", "avatar": "gemini", "canRestoreAvatar": true] as [String: Any]
    let profile = PlayerAccount.ownerIdentity(Field(["account": owner, "spectator": false] as [String: Any]))["profile"]
    XCTAssertTrue(profile["canRestoreAvatar"].flag)
    draft.merge(profile, ref: "owner", reset: true)
    XCTAssertFalse(draft.canSave)
    draft.avatar = "restore"
    XCTAssertEqual(draft.payload, ["name": "晨", "avatar": "restore", "previousAvatar": "gemini"])
    draft.merge(Field(["name": "晨", "avatar": photo]), ref: "owner")
    XCTAssertEqual(draft.avatar, photo)
  }

  func testEmailAndNicknameConstraintsMatchMemberService() {
    var draft = LoginDraft()
    for value in ["a@.example.org", "a@foo..org", "a..b@example.org", "x@-first.org", "x@test.c",
                  "x@" + String(repeating: "a", count: 64) + ".org",
                  String(repeating: "a", count: 65) + "@example.org"] {
      draft.identifier = value
      XCTAssertFalse(draft.validEmail, value)
      XCTAssertFalse(draft.validIdentifier, value)
    }
    draft.identifier = "  First.Last+trial@Ex-Ample.org "
    XCTAssertTrue(draft.validEmail)
    draft.identifier = "flyingrtx"
    XCTAssertTrue(draft.validIdentifier)
    XCTAssertFalse(draft.validEmail)
    var edits = ProfileDraft()
    edits.merge(Field(["name": "初始", "avatar": "gemini"]), ref: "member")
    for value in ["   ", "_.-·", "1234567890123", "a!", "a\nb", "admin", "管理员", "待加入", "👩‍💻"] {
      edits.name = value
      XCTAssertFalse(edits.canSave, value)
    }
    for value in ["夜风", "  夜·航  ", "A 2.-_B", "123456789012"] {
      edits.name = value
      XCTAssertTrue(edits.canSave, value)
    }
  }

  @MainActor func testPasswordLoginRoutesByIdentifier() {
    let owner = PlayerAccount.passwordLogin(" flyingrtx\n", password: " test ")
    XCTAssertEqual(owner.path, "login")
    XCTAssertEqual(owner.body, ["username": "flyingrtx", "password": " test "])
    let member = PlayerAccount.passwordLogin(" user@example.test ", password: "test")
    XCTAssertEqual(member.path, "member/login")
    XCTAssertEqual(member.body, ["email": "user@example.test", "password": "test"])
  }

  @MainActor func testOwnerSessionRequiresServerConfirmation() {
    let pair = "__Host-arena=test"
    XCTAssertFalse(ArenaSession(pair).owner)
    XCTAssertTrue(ArenaSession("owner:" + pair).owner)
    XCTAssertEqual(ArenaSession("owner:" + pair).cookie, pair)
    let owner = ["username": "flyingrtx", "name": "夜航员", "avatar": "gemini"]
    let valid = PlayerAccount.ownerIdentity(Field(["account": owner, "spectator": false] as [String: Any]))
    XCTAssertEqual(valid["ref"].text, "owner")
    XCTAssertEqual(valid["profile"]["name"].text, "夜航员")
    XCTAssertEqual(valid["profile"]["avatar"].text, "gemini")
    XCTAssertFalse(PlayerAccount.ownerIdentity(Field(["spectator": true]))["ref"].exists)
    XCTAssertFalse(PlayerAccount.ownerIdentity(
      Field(["account": owner, "spectator": true] as [String: Any]))["ref"].exists)
  }

  @MainActor func testOwnerHistoryStaysSeparateFromGuest() throws {
    let suite = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let library = Library(defaults: defaults)
    library.save(replay, turn: 1)
    library.switchLibrary(to: "owner")
    XCTAssertTrue(library.history.isEmpty)
    library.save(replay, turn: 5)
    library.toggle(replay)
    library.switchLibrary(to: "")
    XCTAssertTrue(library.bookmarks.isEmpty)
    XCTAssertEqual(library.progress[replay.key], 1)
    library.switchLibrary(to: "owner")
    XCTAssertTrue(library.bookmarks.contains(replay.key))
    XCTAssertEqual(library.progress[replay.key], 5)
    library.clearHistory()
    library.switchLibrary(to: "")
    XCTAssertEqual(library.progress[replay.key], 1)
  }

  @MainActor func testRoomPortraitsReservePlayersAndModels() {
    let seats = Field([
      "A": ["human": true, "avatar": "claude"],
      "B": ["model": "local"],
      "C": ["model": "mimo-v2.6-pro"],
      "D": ["model": "local"],
      "E": ["human": true, "reserved": true],
      "F": ["model": "local"],
    ] as [String: Any])
    let portraits = RoomFaces(seats).portraits
    XCTAssertEqual(portraits["A"], "claude")
    XCTAssertNotEqual(portraits["B"], Cast.artwork("claude"))
    XCTAssertNotNil(portraits["B"].flatMap { Cast.publicNames[$0] })
    XCTAssertEqual(portraits["C"], "mimo")
    XCTAssertEqual(portraits["D"], "qingshan")
    XCTAssertNil(portraits["E"])
    XCTAssertEqual(portraits["F"], "yuelan")
    XCTAssertEqual(Set(portraits.values).count, 5)
    let photo = "custom-" + String(repeating: "a", count: 32)
    XCTAssertEqual(PlayerFace.photoURL(photo)?.absoluteString, "https://arena.flyingrtx.com/api/avatars/" + photo + ".png")
    for invalid in ["custom-ab", photo + "/extra", "https://example.com/image", "mimo"] {
      XCTAssertNil(PlayerFace.photoURL(invalid))
    }
  }

  private let replay = Replay(game: "mafia", id: 6, created: 1234, turns: 9, players: ["A", "B"])
  @MainActor func testCloudJournalEndIsSpecificToRevisionAndAccount() throws {
    let suite = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    var queue = CloudQueue()
    queue.add(replay, position: 45, councilEnd: 45, at: 10)
    let bytes = try JSONEncoder().encode(queue)
    defaults.set(bytes, forKey: "pending.alice")
    let library = Library(defaults: defaults)
    library.switchLibrary(to: "alice")
    XCTAssertTrue(library.completed(replay))
    var meta = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(replay)) as? [String: Any])
    meta["councilEnd"] = 45
    library.applyCloud([Field(["replay": meta, "position": 45] as [String: Any])])
    XCTAssertTrue(library.completed(replay))
    XCTAssertEqual(library.resume(replay), 0)
    let newer = Replay(game: replay.game, id: replay.id, created: replay.created, turns: 10, players: replay.players)
    XCTAssertEqual(library.resume(newer), 45)
    library.switchLibrary(to: "bob")
    meta["councilEnd"] = nil
    library.applyCloud([Field(["replay": meta, "position": 45] as [String: Any])])
    XCTAssertEqual(library.resume(replay), 45)
    library.rememberEnd(replay, end: 45)
    XCTAssertTrue(library.completed(replay))
  }

  func testOfflineEditsPreserveIndependentClocksAndInflightSeeks() throws {
    var queue = CloudQueue()
    queue.add(replay, saved: true, at: 100)
    queue.add(replay, position: 2, at: 101)
    let sent = queue.changes
    queue.add(replay, position: 4, at: 102)
    XCTAssertEqual(queue.changes.first?.at, 100)
    queue.acknowledge(sent, cleared: 0)
    XCTAssertEqual(queue.changes.map(\.position), [4])
    queue.reset(at: 103)
    queue.acknowledge(sent, cleared: 0)
    XCTAssertFalse(queue.empty)
    let restored = try JSONDecoder().decode(CloudQueue.self, from: JSONEncoder().encode(queue))
    XCTAssertEqual(restored.clear, 103)
    XCTAssertTrue(restored.changes.isEmpty)
  }

  @MainActor func testGuestAndMemberAreIsolated() throws {
    let suite = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let library = Library(defaults: defaults)
    library.save(replay, turn: 1)
    library.toggle(replay)
    library.switchLibrary(to: "player")
    XCTAssertTrue(library.bookmarks.isEmpty)
    let meta = try JSONSerialization.jsonObject(with: JSONEncoder().encode(replay))
    library.applyCloud([Field(["replay": meta, "position": 45, "saved": false])])
    XCTAssertEqual(library.progress[replay.key], 45)
    XCTAssertTrue(library.bookmarks.isEmpty)
    library.switchLibrary(to: "")
    XCTAssertTrue(library.bookmarks.contains(replay.key))
    XCTAssertEqual(library.progress[replay.key], 1)
  }

  func testWhispersDoNotLeakIntoPublicTimeline() {
    let log = [Field(["turn": 1, "type": "whisper"]), Field(["turn": 1, "type": "wolf_chat"])]
    XCTAssertEqual(
      CouncilNode.timeline(log, 1, reveal: true).map(\.label), ["开局", "狼队密议", "狼队决策", "阶段结算"])
    XCTAssertEqual(CouncilNode.timeline(log, 1, reveal: false).count, 2)
  }
}
