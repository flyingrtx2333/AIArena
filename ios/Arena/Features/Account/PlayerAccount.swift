import Foundation
import Observation
import Security

struct MemberError: LocalizedError {
  let message: String
  var errorDescription: String? { message }
  let retryAfter: TimeInterval
  let statusCode: Int?
  let code: String
  let nicknameIssue: Bool
  init(_ message: String, retryAfter: TimeInterval = 0, statusCode: Int? = nil, code: String = "") {
    self.message = memberMessage(message)
    self.nicknameIssue = message.contains("昵称")
    self.retryAfter = retryAfter
    self.statusCode = statusCode
    self.code = code
  }
}

// Older installations stored the member cookie alone. The prefix only selects
// the refresh endpoint. The server must confirm the role before we use it.
struct ArenaSession: Equatable {
  let cookie: String
  let owner: Bool
  init(_ stored: String) {
    owner = stored.hasPrefix("owner:")
    cookie = owner ? String(stored.dropFirst("owner:".count)) : stored
  }
}

private enum SessionKey {
  static let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "com.flyingrtx.AIArena.session",
    kSecAttrAccount as String: "player",
  ]
  static func read() throws -> String {
    var request = query
    request[kSecReturnData as String] = true
    var result: CFTypeRef?
    let status = SecItemCopyMatching(request as CFDictionary, &result)
    if status == errSecItemNotFound { return "" }
    guard status == errSecSuccess, let data = result as? Data else {
      throw MemberError(tr("请解锁设备后重试", "Unlock your device and retry"))
    }
    return String(decoding: data, as: UTF8.self)
  }
  static func write(_ cookie: String) throws {
    var status: OSStatus
    if cookie.isEmpty {
      status = SecItemDelete(query as CFDictionary)
      if status == errSecItemNotFound { return }
    } else {
      let update: [String: Any] = [
        kSecValueData as String: Data(cookie.utf8),
        kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
      ]
      status = SecItemUpdate(query as CFDictionary, update as CFDictionary)
      if status == errSecItemNotFound {
        status = SecItemAdd(query.merging(update) { _, new in new } as CFDictionary, nil)
      }
    }
    if status != errSecSuccess {
      throw MemberError(tr("无法更新钥匙串", "Could not update Keychain"))
    }
  }
}

private final class NoRedirects: NSObject, URLSessionTaskDelegate {
  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }
}

@MainActor @Observable final class PlayerAccount {
  let emailCooldown = EmailCodeCooldown()
  private let origin = "https://arena.flyingrtx.com"
  private let session: URLSession = {
    let c = URLSessionConfiguration.ephemeral
    c.httpShouldSetCookies = false
    c.httpCookieStorage = nil
    c.urlCache = nil
    c.timeoutIntervalForRequest = 20
    return URLSession(configuration: c, delegate: NoRedirects(), delegateQueue: nil)
  }()
  private var credential: ArenaSession?
  private(set) var profile = Field()
  private(set) var ref = ""
  private(set) var apple = false
  var signedIn: Bool { !ref.isEmpty }
  var isOwner: Bool { ref == "owner" }
  private static weak var activeOwner: PlayerAccount?

  // Game readers normally run without credentials. Use the verified owner's
  // redirect-blocking session only for first-party game and catalog requests.
  static func gameData(for request: URLRequest, using session: URLSession) async throws -> (Data, URLResponse) {
    guard let owner = activeOwner, owner.isOwner, let credential = owner.credential, credential.owner,
      let url = request.url, url.scheme == Hub.origin.scheme, url.host == Hub.origin.host,
      url.port == Hub.origin.port, url.user == nil, url.password == nil,
      url.path.hasPrefix("/api/games/") || ["/api/hub/summary", "/api/hub/history"].contains(url.path)
    else { return try await session.data(for: request) }
    var signed = request
    signed.setValue(credential.cookie, forHTTPHeaderField: "Cookie")
    let response = try await owner.session.data(for: signed)
    guard owner.isOwner, owner.credential == credential else { throw CancellationError() }
    return response
  }
  var usesCloud: Bool { signedIn && !isOwner }
  var needsFirstPassword: Bool {
    usesCloud && !profile["email"].text.isEmpty && profile["hasPassword"].exists && !profile["hasPassword"].flag
  }
  var status = ""
  var syncing = false
  var loaded = false

  static func passwordLogin(_ identifier: String, password: String) -> (path: String, body: [String: String]) {
    let user = identifier.trimmingCharacters(in: .whitespacesAndNewlines)
    if user.contains("@") { return ("member/login", ["email": user, "password": password]) }
    return ("login", ["username": user, "password": password])
  }

  func post(_ path: String, _ body: [String: Any] = [:], login: Bool = false) async throws -> Field {
    try await request(path, body: body, login: login)
  }

  func roomHistory(_ game: Game) async throws -> [RoomReplay] {
    let member = ref
    guard signedIn, RoomReplay.games.contains(game) else { throw ArenaError.invalid }
    let data = try await request("games/\(game.id)/status")
    guard ref == member, data["matches"].exists else { throw ArenaError.invalid }
    return RoomReplay.entries(game, status: data)
  }

  func roomFrame(_ replay: RoomReplay, turn: Int, member: String) async throws -> Field {
    guard signedIn, ref == member, let path = replay.framePath(turn) else { throw ArenaError.invalid }
    let frame = try await request(path)
    guard ref == member, replay.accepts(frame, at: turn) else { throw ArenaError.invalid }
    return frame
  }

  func ownerStatus(_ game: Game) async throws -> Field {
    let denied = MemberError(tr("请重新登录站长账号", "Sign in again as owner"))
    guard isOwner, credential?.owner == true else { throw denied }
    let data = try await request("games/\(game.id)/status")
    guard isOwner, data["spectator"].exists, !data["spectator"].flag,
      data["id"].int > 0, data["running"].exists, data["busy"].exists, data["models"].exists
    else { throw denied }
    return data
  }

  func controlMatch(_ game: Game, body: [String: Any]) async throws {
    guard isOwner, credential?.owner == true else { throw CancellationError() }
    let result = try await post("games/\(game.id)/control", body)
    guard result["ok"].flag else { throw MemberError(tr("请刷新对局状态", "Refresh match status")) }
  }

  private func request(_ path: String, body: [String: Any]? = nil, login: Bool = false) async throws -> Field {
    if credential == nil { credential = ArenaSession(try SessionKey.read()) }
    let current = credential
    var request = URLRequest(url: URL(string: origin + "/api/" + path)!)
    request.setValue(origin, forHTTPHeaderField: "Origin")
    request.setValue(ArenaLanguage.code, forHTTPHeaderField: "Accept-Language")
    if let body {
      request.httpMethod = "POST"
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      // The game engines validate seat order (A, B, C...) in the models object.
      request.httpBody = try JSONSerialization.data(withJSONObject: body, options: .sortedKeys)
    }
    if let cookie = current?.cookie, !cookie.isEmpty { request.setValue(cookie, forHTTPHeaderField: "Cookie") }
    let (data, response) = try await session.data(for: request)
    guard current == credential else { throw CancellationError() }
    guard let http = response as? HTTPURLResponse,
      let value = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    else { throw MemberError(tr("服务暂时不可用", "Service unavailable")) }
    let result = Field(value)
    guard http.statusCode == 200 else {
      if path == "login" && http.statusCode == 401 {
        throw MemberError(tr("账号或密码不正确", "Incorrect username or password"))
      }
      if login && path != "member/password" && http.statusCode == 429 {
        throw MemberError(tr("登录尝试过于频繁，请稍后再试", "Too many attempts. Try again later."))
      }
      throw MemberError(
        result["error"].text.isEmpty ? tr("操作失败，请重试", "Please try again") : result["error"].text,
        retryAfter: result["retry"].double, statusCode: http.statusCode, code: result["code"].text)
    }
    if login {
      if path == "login" && result["setup"].flag {
        throw MemberError(tr("请先在网页完成站主账号设置", "Finish owner setup on the website first"))
      }
      guard let header = http.value(forHTTPHeaderField: "Set-Cookie"),
        let pair = header.split(separator: ";").first,
        pair.hasPrefix("__Host-arena="), pair.count > 30
      else { throw MemberError(tr("没有收到登录凭证", "Missing session")) }
      let stored = (path == "login" ? "owner:" : "") + String(pair)
      try SessionKey.write(stored)
      credential = ArenaSession(stored)
      loaded = false
    }
    return result
  }

  func refresh(_ library: Library) async throws {
    if credential == nil { credential = ArenaSession(try SessionKey.read()) }
    if credential?.cookie.isEmpty == true {
      loaded = true
      return
    }
    let user: Field
    if credential?.owner == true {
      let navigation = try await request("hub/navigation")
      user = Self.ownerIdentity(navigation)
    } else {
      user = try await post("member/me")
    }
    guard user["profile"].exists, !user["ref"].text.isEmpty else {
      try forget(library)
      status = tr("登录已过期", "Session expired")
      return
    }
    let next = user["ref"].text
    if ref != next {
      ref = next
      Self.activeOwner = isOwner ? self : nil
      library.switchLibrary(to: ref)
    }
    profile = user["profile"]
    apple = user["apple"].flag
    loaded = true
    if isOwner { status = "" } else { await library.sync() }
  }

  static func ownerIdentity(_ navigation: Field) -> Field {
    let account = navigation["account"]
    guard navigation["spectator"].exists, !navigation["spectator"].flag,
      !account["setup"].flag, !account["member"].flag, !account["username"].text.isEmpty
    else { return Field() }
    return Field(["ref": "owner", "profile": [
      "name": account["name"].text.isEmpty ? tr("房主", "Host") : account["name"].text,
      "username": account["username"].text,
      "avatar": account["avatar"].text.isEmpty ? "deepseek" : account["avatar"].text,
      "canRestoreAvatar": account["canRestoreAvatar"].flag,
    ] as [String: Any]] as [String: Any])
  }

  func forget(_ library: Library) throws {
    try SessionKey.write("")
    credential = ArenaSession("")
    if Self.activeOwner === self { Self.activeOwner = nil }
    ref = ""
    profile = Field()
    apple = false
    status = ""
    loaded = true
    library.switchLibrary(to: "")
  }
}

struct CloudEdit: Codable, Equatable {
  let replay: Replay
  var saved: Bool?
  var position: Int?
  var councilEnd: Int?
  var at: Int
}

struct CloudQueue: Codable {
  var changes: [CloudEdit] = []
  var clear = 0
  var empty: Bool { changes.isEmpty && clear == 0 }

  mutating func add(_ replay: Replay, saved: Bool? = nil, position: Int? = nil, councilEnd: Int? = nil, at: Int) {
    // Preserve independent clocks. A seek must not overwrite a star from another device.
    changes.removeAll { $0.replay.key == replay.key && ($0.saved != nil) == (saved != nil) }
    changes.append(CloudEdit(replay: replay, saved: saved, position: position, councilEnd: councilEnd, at: at))
  }
  mutating func reset(at: Int) {
    changes.removeAll { $0.position != nil }
    clear = at
  }
  // Keep rejected edits in the account's durable queue, but only try each
  // revision once per pass. A concurrent seek or star is a different edit.
  func batch(excluding deferred: [CloudEdit]) -> [CloudEdit] {
    Array(changes.lazy.filter {
      !deferred.contains($0) && $0.replay.kind?.entry?.sync != false
    }.prefix(4))
  }

  mutating func acknowledge(_ batch: [CloudEdit], cleared: Int, rejected: [Int]) throws -> [CloudEdit] {
    guard rejected.allSatisfy(batch.indices.contains) else { throw ArenaError.invalid }
    acknowledge(batch.indices.filter { !rejected.contains($0) }.map { batch[$0] }, cleared: cleared)
    return rejected.map { batch[$0] }
  }

  mutating func acknowledge(_ batch: [CloudEdit], cleared: Int) {
    changes.removeAll { batch.contains($0) }
    if clear == cleared { clear = 0 }
  }
}
