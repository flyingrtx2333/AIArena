import Foundation

actor MatchService {
  static let shared = MatchService()
  struct ResponseError: Error { let status: Int }

  static func failureTitle(_ error: Error) -> String {
    if let response = error as? ResponseError {
      switch response.status {
      case 429: return tr("请求频繁，请稍后重试", "Too many requests. Try later.")
      case 404: return tr("找不到这场对局", "Match not found")
      case 500...599: return tr("服务暂不可用", "Service unavailable")
      default: return tr("请求失败", "Request failed") + " (\(response.status))"
      }
    }
    if let network = error as? URLError {
      switch network.code {
      case .timedOut: return tr("连接超时", "Connection timed out")
      case .notConnectedToInternet: return tr("网络未连接", "You’re offline")
      case .secureConnectionFailed: return tr("安全连接失败", "Secure connection failed")
      default: return tr("无法连接对局服务", "Server unreachable")
      }
    }
    return tr("对局加载失败", "Unable to load match")
  }
  private let session: URLSession

  init(configuration config: URLSessionConfiguration = .ephemeral) {
    config.httpShouldSetCookies = false
    config.urlCache = nil
    config.timeoutIntervalForRequest = 12
    config.timeoutIntervalForResource = 24
    session = URLSession(configuration: config)
  }

  // Cache only the two public engine identifiers, never a status response.
  private var engines = FlagEngines()
  private var checked: ContinuousClock.Instant?
  private var lookup: Task<Void, Never>?

  func junqiEngines(now: ContinuousClock.Instant = .now) async -> FlagEngines {
    if let lookup {
      await lookup.value
    } else if checked.map({ $0.duration(to: now) >= .seconds(60) }) ?? true {
      let task = Task {
        _ = try? await read(.junqi, "status")
      }
      lookup = task
      await task.value
      lookup = nil
      checked = now
    }
    return engines
  }

  private var cache: [String: Field] = [:]
  private var order: [String] = []

  func read(_ game: Game, _ path: String, post: [String: Any]? = nil, cacheKey: String? = nil)
    async throws -> Field
  {
    if let key = cacheKey, let hit = cache[key] { return hit }
    let engineStatus = game == .junqi && path == "status" && post == nil
    let path = game.apiPath(path)
    guard let url = URL(string: path, relativeTo: Hub.origin)?.absoluteURL else {
      throw ArenaError.invalid
    }
    var request = URLRequest(url: url)
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    if let post {
      request.httpMethod = "POST"
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.setValue(Hub.origin.absoluteString, forHTTPHeaderField: "Origin")
      request.httpBody = try JSONSerialization.data(withJSONObject: post)
    }
    let (data, response) = try await send(request)
    guard let http = response as? HTTPURLResponse, response.url?.host == Hub.origin.host,
      data.count < 16_000_000
    else { throw ArenaError.invalid }
    guard http.statusCode == 200 else { throw ResponseError(status: http.statusCode) }
    let value = Field(try JSONSerialization.jsonObject(with: data))
    if engineStatus {
      engines = FlagEngines(value)
      checked = .now
    }
    if let key = cacheKey, value["state"].exists {
      if cache[key] == nil { order.append(key) }
      cache[key] = value
      if order.count > 96 { cache[order.removeFirst()] = nil }
    }
    return value
  }
  private func send(_ request: URLRequest) async throws -> (Data, URLResponse) {
    var retries = request.httpMethod == "GET" ? 2 : 0
    while true {
      do {
        try Task.checkCancellation()
        let result = try await PlayerAccount.gameData(for: request, using: session)
        if retries > 0, let response = result.1 as? HTTPURLResponse,
          [502, 503, 504].contains(response.statusCode)
        {
          retries -= 1
          try await Task.sleep(for: .milliseconds(500))
          continue
        }
        return result
      } catch let failure as URLError
        where retries > 0
        && [
          .networkConnectionLost, .cannotConnectToHost, .secureConnectionFailed, .timedOut,
          .dnsLookupFailed,
        ].contains(failure.code)
      {
        // A new handshake may succeed. Keep system certificate validation
        // and never replay a move, session creation or other POST.
        try await Task.sleep(for: .milliseconds(retries == 2 ? 300 : 900))
        retries -= 1
      }
    }
  }
}
