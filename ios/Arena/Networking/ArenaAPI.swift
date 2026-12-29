import Foundation

enum ArenaError: Error { case invalid, missing }

actor ArenaAPI {
  static let shared = ArenaAPI()
  private let session: URLSession
  private var bundled: [String: [Frame]] = [:]
  private var cached: [String: Frame] = [:]
  private var order: [String] = []
  private var pending: [String: Task<Frame, Error>] = [:]

  init() {
    let c = URLSessionConfiguration.ephemeral
    c.httpShouldSetCookies = false
    c.urlCache = nil
    c.timeoutIntervalForRequest = 8
    c.timeoutIntervalForResource = 16
    session = URLSession(configuration: c)
  }

  static func resource<T: Decodable>(_ file: String, as type: T.Type) throws -> T {
    guard let url = Bundle.main.url(forResource: file, withExtension: "json") else {
      throw ArenaError.missing
    }
    return try JSONDecoder().decode(type, from: Data(contentsOf: url))
  }

  static let samples = (try? resource("featured", as: [Match].self)) ?? []
  static func isLocal(_ m: Match) -> Bool {
    samples.contains { $0.key == m.key && $0.latest == m.latest && $0.config == m.config && m.done }
  }

  private func get<T: Decodable>(_ path: String, as type: T.Type) async throws -> T {
    let url = URL(string: Game.tank.apiPath(path), relativeTo: Hub.origin)!.absoluteURL
    let (data, response) = try await PlayerAccount.gameData(for: URLRequest(url: url), using: session)
    guard let status = (response as? HTTPURLResponse)?.statusCode else { throw ArenaError.invalid }
    if status == 404 { throw ArenaError.missing }
    guard status == 200 else { throw ArenaError.invalid }
    return try JSONDecoder().decode(type, from: data)
  }

  func status() async throws -> Snapshot { try await get("status", as: Snapshot.self) }

  func hub() async throws -> Hub {
    let url = Hub.origin.appendingPathComponent("api/hub/summary")
    let (data, response) = try await PlayerAccount.gameData(for: URLRequest(url: url), using: session)
    guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw ArenaError.invalid }
    return try JSONDecoder().decode(Hub.self, from: data)
  }

  func frame(_ match: Match, _ turn: Int) async throws -> Frame {
    guard (0...match.latest).contains(turn) else { throw ArenaError.missing }
    if Self.isLocal(match) {
      if bundled[match.key] == nil {
        bundled[match.key] = try Self.resource("battle-\(match.id)", as: [Frame].self)
      }
      guard let rows = bundled[match.key], rows.indices.contains(turn), rows[turn].turn == turn
      else {
        throw ArenaError.invalid
      }
      return rows[turn]
    }
    let key = "\(match.key)/\(turn)"
    if let frame = cached[key] { return frame }
    if let task = pending[key] { return try await task.value }
    let task = Task {
      let f = try await get("frame?id=\(match.id)&turn=\(turn)", as: Frame.self)
      guard f.turn == turn else { throw ArenaError.invalid }
      return f
    }
    pending[key] = task
    defer { pending[key] = nil }
    let result = try await task.value
    cached[key] = result
    order.append(key)
    if order.count > 96 { cached[order.removeFirst()] = nil }
    return result
  }
}
