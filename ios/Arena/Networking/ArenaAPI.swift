import Foundation

enum ArenaError: Error { case invalid, missing }

actor ArenaAPI {
  static let shared = ArenaAPI()
  private let session: URLSession
  private var bundled: [String: [Frame]] = [:]
  private var cached: [String: Frame] = [:]
  private var order: [String] = []
  private var pending: [String: Task<[Frame], Error>] = [:]

  init(session: URLSession? = nil) {
    let c = URLSessionConfiguration.ephemeral
    c.httpShouldSetCookies = false
    c.urlCache = nil
    c.timeoutIntervalForRequest = 8
    c.timeoutIntervalForResource = 16
    self.session = session ?? URLSession(configuration: c)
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

  func cups() async throws -> [TankCup] {
    struct Archive: Decodable { let cups: [TankCup] }
    return try await get("cups", as: Archive.self).cups
  }

  func hub() async throws -> Hub {
    let url = Hub.origin.appendingPathComponent("api/hub/summary")
    let (data, response) = try await PlayerAccount.gameData(for: URLRequest(url: url), using: session)
    guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw ArenaError.invalid }
    return try JSONDecoder().decode(Hub.self, from: data)
  }

  func frame(_ match: Match, _ turn: Int, buffer: Bool = false) async throws -> Frame {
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
    if let task = pending[key] {
      if let frame = try await task.value.first(where: { $0.turn == turn }) { return frame }
      // A range request fell back to just its first turn.
      return try await frame(match, turn)
    }

    // Only completed public matches support ranges. Stop at the first cached
    // or in-flight turn, including the final frame used for the highlights.
    var keys = [key]
    if buffer && match.done && match.id > 0 {
      // Eight-seat firefights can exceed the replay service's size cap
      // even at four turns. Two turns fit through the busiest part of #78.
      let limit = match.seats.count == 8 ? 2 : 8
      while keys.count < limit && keys.count <= match.latest - turn {
        let next = "\(match.key)/\(turn + keys.count)"
        guard cached[next] == nil, pending[next] == nil else { break }
        keys.append(next)
      }
    }
    let task = Task {
      defer { for id in keys { pending[id] = nil } }
      let rows = try await fetch(match.id, start: turn, count: keys.count)
      for (id, row) in zip(keys, rows) {
        cached[id] = row
        order.append(id)
        if order.count > 96 { cached[order.removeFirst()] = nil }
      }
      return rows
    }
    for id in keys { pending[id] = task }
    return try await task.value[0]
  }

  func bufferSquad(_ match: Match, from: Int) async -> [Int] {
    // Reserve missing pairs in parallel, skipping any work already started
    // by a seek, the previous window or the final-turn marker.
    let end = min(from + 5, match.latest)
    guard from <= end, match.done, match.seats.count == 8 else { return [] }
    var starts = [Int]()
    var turn = from
    while turn <= end {
      let key = "\(match.key)/\(turn)"
      if cached[key] != nil || pending[key] != nil {
        turn += 1
      } else {
        starts.append(turn)
        turn += 2
      }
    }
    await withTaskGroup(of: Void.self) { group in
      for start in starts {
        group.addTask {
          guard !Task.isCancelled else { return }
          _ = try? await self.frame(match, start, buffer: true)
        }
      }
    }
    return (from...end).filter { cached["\(match.key)/\($0)"]?.kills.isEmpty == false }
  }

  private func fetch(_ id: Int, start: Int, count: Int) async throws -> [Frame] {
    let query = "id=\(id)&turn=\(start)"
    if count > 1 {
      do {
        let rows = try await get("frames?\(query)&count=\(count)", as: [Frame].self)
        if rows.count == count && rows.enumerated().allSatisfy({ $0.element.turn == start + $0.offset }) {
          return rows
        }
      } catch ArenaError.missing {
        // A server can reject a range (e.g. over the size cap) but serve one turn.
      } catch is DecodingError {
        // Do not block a valid turn on malformed data in a later turn.
      }
    }
    let row = try await get("frame?\(query)", as: Frame.self)
    guard row.turn == start else { throw ArenaError.invalid }
    return [row]
  }
}
