import Foundation
import Observation
import Security

struct MemberError: LocalizedError {
  let message: String
  var errorDescription: String? { message }
  init(_ message: String) { self.message = message }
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
  private let origin = "https://arena.flyingrtx.com"
  private let session: URLSession = {
    let c = URLSessionConfiguration.ephemeral
    c.httpShouldSetCookies = false
    c.httpCookieStorage = nil
    c.urlCache = nil
    c.timeoutIntervalForRequest = 20
    return URLSession(configuration: c, delegate: NoRedirects(), delegateQueue: nil)
  }()
  private var cookie: String?
  private(set) var profile = Field()
  private(set) var ref = ""
  private(set) var apple = false
  var signedIn: Bool { !ref.isEmpty }
  var status = ""
  var syncing = false
  var loaded = false

  func post(_ path: String, _ body: [String: Any] = [:], login: Bool = false) async throws -> Field
  {
    if cookie == nil { cookie = try SessionKey.read() }
    let current = cookie ?? ""
    var request = URLRequest(url: URL(string: origin + "/api/" + path)!)
    request.httpMethod = "POST"
    request.setValue(origin, forHTTPHeaderField: "Origin")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    if !current.isEmpty { request.setValue(current, forHTTPHeaderField: "Cookie") }
    request.httpBody = try JSONSerialization.data(withJSONObject: body)
    let (data, response) = try await session.data(for: request)
    guard current == cookie else { throw CancellationError() }
    guard let http = response as? HTTPURLResponse,
      let value = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    else { throw MemberError(tr("服务暂时不可用", "Service unavailable")) }
    let result = Field(value)
    guard http.statusCode == 200 else {
      throw MemberError(
        result["error"].text.isEmpty ? tr("操作失败，请重试", "Please try again") : result["error"].text)
    }
    if login {
      guard let header = http.value(forHTTPHeaderField: "Set-Cookie"),
        let pair = header.split(separator: ";").first,
        pair.hasPrefix("__Host-arena="), pair.count > 30
      else { throw MemberError(tr("没有收到登录凭证", "Missing session")) }
      try SessionKey.write(String(pair))
      cookie = String(pair)
    }
    return result
  }

  func refresh(_ library: Library) async throws {
    if cookie == nil { cookie = try SessionKey.read() }
    if cookie?.isEmpty == true {
      loaded = true
      return
    }
    let user = try await post("member/me")
    guard user["profile"].exists, !user["ref"].text.isEmpty else {
      try forget(library)
      status = tr("登录已过期", "Session expired")
      return
    }
    let next = user["ref"].text
    if ref != next {
      ref = next
      library.switchLibrary(to: ref)
    }
    profile = user["profile"]
    apple = user["apple"].flag
    loaded = true
    await library.sync()
  }

  func forget(_ library: Library) throws {
    try SessionKey.write("")
    cookie = ""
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
  var at: Int
}

struct CloudQueue: Codable {
  var changes: [CloudEdit] = []
  var clear = 0
  var empty: Bool { changes.isEmpty && clear == 0 }

  mutating func add(_ replay: Replay, saved: Bool? = nil, position: Int? = nil, at: Int) {
    // Preserve independent clocks. A seek must not overwrite a star from another device.
    changes.removeAll { $0.replay.key == replay.key && ($0.saved != nil) == (saved != nil) }
    changes.append(CloudEdit(replay: replay, saved: saved, position: position, at: at))
  }
  mutating func reset(at: Int) {
    changes.removeAll { $0.position != nil }
    clear = at
  }
  mutating func acknowledge(_ batch: [CloudEdit], cleared: Int) {
    changes.removeAll { batch.contains($0) }
    if clear == cleared { clear = 0 }
  }
}
