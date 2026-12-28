import Foundation

actor MatchService {
  static let shared = MatchService()
  private let session: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.httpShouldSetCookies = false
    config.urlCache = nil
    config.timeoutIntervalForRequest = 12
    config.timeoutIntervalForResource = 24
    return URLSession(configuration: config)
  }()
  private var cache: [String: Field] = [:]
  private var order: [String] = []

  func read(_ game: Game, _ path: String, post: [String: Any]? = nil, cacheKey: String? = nil)
    async throws -> Field
  {
    if let key = cacheKey, let hit = cache[key] { return hit }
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
    guard (response as? HTTPURLResponse)?.statusCode == 200, response.url?.host == Hub.origin.host,
      data.count < 16_000_000
    else { throw ArenaError.missing }
    let value = Field(try JSONSerialization.jsonObject(with: data))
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
        let result = try await session.data(for: request)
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
