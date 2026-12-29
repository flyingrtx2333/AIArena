import Foundation

struct Match: Decodable, Identifiable, Hashable {
  struct Config: Decodable, Hashable { let models: [String: String], seats: [String] }
  let id: Int
  var latest: Int
  let created: Int
  let config: Config
  let result: String?
  let winner: String?
  var done: Bool { !(result ?? "").isEmpty }
  var seats: [String] { config.seats }
  var key: String { "\(id)-\(created)" }
  func model(_ seat: String) -> String { config.models[seat] ?? seat }
  func label(_ seat: String) -> String {
    let raw = Hub.shortName(model(seat))
    if raw == "local" { return tr("本地策略", "Local") }
    if Hub.isMiMo(raw) { return Hub.label(raw) }
    let words = raw.split(separator: "-").map(String.init)
    guard let brand = words.first else { return seat }
    let names = [
      "gpt": "GPT", "glm": "GLM", "doubao": tr("豆包", "Doubao"), "gemini": "Gemini",
      "deepseek": "DeepSeek", "hunyuan": "HY4",
    ]
    let name = names[brand] ?? brand.capitalized
    var parts = Array(words.dropFirst()).filter {
      $0 != "seed" && !($0.count >= 4 && Int($0) != nil)
    }
    if brand == "doubao", parts.count > 1 {
      let minor = parts.remove(at: 1)
      parts[0] += "." + minor
    }
    return ([name] + parts.map { $0.capitalized }).joined(separator: " ")
  }
  var title: String { seats.map(label).joined(separator: "  vs  ") }
  func link(turn: Int) -> URL {
    URL(
      string:
        "https://arena.flyingrtx.com/games/tank?match=\(id)&replay&turn=\(max(0,min(latest,turn)))")!
  }
}

struct Snapshot: Decodable {
  struct Stream: Decodable { let done: Bool? }
  var streams: [String: Stream]? = nil
  let running, busy: Bool
  let id: Int
  let matches: [Match]
  var live: Int? { running || busy ? id : nil }
}

struct Route: Identifiable {
  let id = UUID()
  let match: Match
  let turn: Int
  let live, paused: Bool
}

struct DeepLink: Equatable {
  let id, turn: Int
  let paused: Bool
  init?(_ url: URL) {
    guard let c = URLComponents(url: url, resolvingAgainstBaseURL: false),
      c.user == nil, c.password == nil, c.port == nil
    else { return nil }
    let web =
      c.scheme == "https" && c.host == "arena.flyingrtx.com"
      && ["/games/tank", "/en/games/tank"].contains(c.path)
    let app = c.scheme == "aiarena" && c.host == "tank" && c.path.isEmpty
    guard web || app else { return nil }
    func param(_ key: String) -> String? { c.queryItems?.first(where: { $0.name == key })?.value }
    guard let n = Int(param("match") ?? ""), n > 0 else { return nil }
    id = n
    turn = max(0, Int(param("turn") ?? "") ?? 0)
    paused = param("paused") == "1"
  }
}

struct Shot: Decodable {
  let id: Int
  let seat: String
  let x, y: Double
  init(from decoder: Decoder) throws {
    var row = try decoder.unkeyedContainer()
    id = try row.decode(Int.self)
    seat = try row.decode(String.self)
    x = try row.decode(Double.self)
    y = try row.decode(Double.self)
  }
}

struct Pose: Decodable {
  let tick: Double
  let positions: [String: [Double]]
  let shots: [Shot]
  init(from decoder: Decoder) throws {
    var row = try decoder.unkeyedContainer()
    tick = try row.decode(Double.self)
    positions = try row.decode([String: [Double]].self)
    shots = try row.decode([Shot].self)
    guard positions.values.allSatisfy({ $0.count == 2 }) else { throw ArenaError.invalid }
  }
}

struct Tank: Codable {
  struct Miss: Codable { let owner: String?, bounces: Int?, tick: Double? }
  struct Beat: Codable { let at: Double?, expression: String?, intensity: Double? }
  let expression: String?
  let intensity: Double?
  let near_miss: Miss?
  let beats: [Beat]?
  let x, y, angle: Double
  let alive: Bool
  let kills: Int
  let plan, radio: String?
  let fired: Bool?
}

struct Event: Codable {
  let type: String
  let seat, owner: String?
  let tick, x, y: Double?
  let bounces: Int?
  let shell_id: Int?
}

struct Ricochet: Decodable {
  let tick, x, y: Double
  let expired: Bool?
  var id: Int? = nil
  static func infer(_ samples: [Pose]) -> [Ricochet] {
    var prior = [Int: (Shot, Double, Double, Double)]()
    var hits = [Ricochet]()
    for pose in samples {
      for s in pose.shots {
        guard let (p, dx, dy, t) = prior[s.id] else {
          prior[s.id] = (s, 0, 0, pose.tick)
          continue
        }
        let vx = s.x - p.x
        let vy = s.y - p.y
        if vx * dx < -0.0001 || vy * dy < -0.0001 {
          hits.append(.init(tick: t, x: p.x, y: p.y, expired: false, id: s.id))
        }
        prior[s.id] = (s, abs(vx) > 0.001 ? vx : dx, abs(vy) > 0.001 ? vy : dy, pose.tick)
      }
    }
    return hits
  }
}

struct Frame: Decodable {
  struct Board: Decodable {
    struct Shell: Decodable {
      let owner: String?
      let bounces: Int?
      let x, y: Double?
      var payload: [String: Any]? {
        guard let x, let y else { return nil }
        return ["owner": owner ?? "", "bounces": bounces ?? 0, "x": x, "y": y]
      }
    }
    let shells: [Shell]?
    let result: String?
    let walls: [[Double]]
    let tanks: [String: Tank]
    let motion: [Pose]?
    let impacts: [Ricochet]?
    let winner: String?
  }
  let turn: Int
  let state: Board
  let events: [Event]
  var kills: [Event] { events.filter { $0.type == "kill" } }
}
