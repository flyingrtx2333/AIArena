import Foundation

// Each entry has an iPhone presentation. Never navigate to a server-supplied URL.
enum Game: String, Codable, CaseIterable, Identifiable {
  case mafia, junqi, tank, moto, starorbit, bubble, tycoon, tetris, mystery
  var id: String { rawValue }
  var title: String {
    switch self {
    case .mafia: tr("狼人杀", "Werewolf")
    case .junqi: tr("四国军棋", "Four Flags")
    case .tank: tr("钢铁防线", "Tank Arena")
    case .moto: tr("暴力摩托", "Road Rash")
    case .starorbit: tr("星海博弈", "Star Orbit")
    case .bubble: tr("泡岛突围", "Splash Blitz")
    case .tycoon: tr("海湾大富翁", "Tycoon Bay")
    case .mystery: tr("剧本杀", "Murder Mystery")
    case .tetris: tr("俄罗斯方块", "Tetris Arena")
    }
  }
  var searchNames: String {
    switch self {
    case .mafia: "狼人杀 狼人 Werewolf Mafia"
    case .junqi: "四国军棋 军棋 四暗军棋 Four Flags Junqi"
    case .tank: "坦克大战 钢铁防线 坦克 Tank Arena"
    case .moto: "暴力摩托 摩托 公路竞速 Road Rash Moto"
    case .starorbit: "星海博弈 Star Orbit"
    case .bubble: "泡岛突围 Splash Blitz"
    case .tycoon: "海湾大富翁 Tycoon Bay"
    case .mystery: "剧本杀 Murder Mystery"
    case .tetris: "俄罗斯方块 Tetris Arena"
    }
  }
  var info: String {
    switch self {
    case .mafia: tr("狼人杀 · 6 / 8 / 12 人", "Werewolf · 6 / 8 / 12 players")
    case .junqi: tr("四暗对弈 · 4 人", "Alliances · 4 players")
    case .tank: tr("战术炮火 · 2 / 4 / 8 人", "Tactical battle · 2 / 4 / 8 players")
    case .moto: tr("街头狂飙 · 1–8 人", "Highway race · 1–8 riders")
    case .starorbit: tr("银河战略 · 2–8 国", "4X · 2–8 empires")
    case .bubble: tr("水泡爆破 · 2 / 4 人", "Bubble battle · 2 / 4 players")
    case .tycoon: tr("海岛经营 · 2–4 人", "Island trading · 2–4 players")
    case .mystery: tr("搜证还原 · 六人推理", "Evidence · 6 players")
    case .tetris: tr("同步竞速 · 2–4 人", "Race · 2–4 players")
    }
  }
  var unit: String {
    self == .mafia ? tr("阶段", "phases")
      : self == .junqi ? tr("步", "moves")
      : self == .moto ? tr("赛段", "stages")
      : tr("回合", "rounds")
  }
  var isPlayerGame: Bool { self == .junqi || self == .mafia || self == .tank || self == .moto || self == .tetris }
  var practice: Bool { self == .junqi || self == .moto || self == .bubble || self == .tycoon || self == .mystery }
  func apiPath(_ endpoint: String) -> String { "/api/games/\(id)/" + endpoint }
  var path: String { tr("", "/en") + "/games/" + id }
  func url(number: Int? = nil, turn: Int = 0, practice: Bool = false) -> URL {
    var c = URLComponents(url: Hub.origin, resolvingAgainstBaseURL: false)!
    c.path = path
    if let number {
      var parts = [
        URLQueryItem(name: "match", value: String(number)),
        URLQueryItem(name: "replay", value: nil),
      ]
      // Council's timeline is indexed by individual lines, not server phases.
      if turn > 0 {
        if self == .mafia {
          parts.append(.init(name: "node", value: String(turn)))
          parts.append(.init(name: "paused", value: "1"))
        } else {
          parts.append(.init(name: "turn", value: String(turn)))
        }
      }
      c.queryItems = parts
    } else if practice && self.practice {
      c.query = self == .mystery ? "demo=1" : self == .moto ? "duel=1" : "play"
    }
    return c.url!
  }

  static func from(_ url: URL) -> Game? {
    guard url.scheme == "https", url.host == Hub.origin.host, url.port == nil,
      url.user == nil, url.password == nil
    else { return nil }
    let parts = url.pathComponents.filter { $0 != "/" }
    let route = parts.first == "en" ? Array(parts.dropFirst()) : parts
    guard route.count == 2, route[0] == "games" else { return nil }
    return Game(rawValue: route[1])
  }
}

struct Replay: Codable, Identifiable, Hashable {
  let game: String
  let id, created, turns: Int
  let players: [String]
  var kind: Game? { Game(rawValue: game) }
  // Build 1 used unprefixed keys for Tank Arena.
  var key: String { (kind == .tank ? "" : game + "-") + "\(id)-\(created)" }
  var timelineKey: String { "\(key)-\(turns)" }
  init(game: String, id: Int, created: Int, turns: Int, players: [String]) {
    self.game = game
    self.id = id
    self.created = created
    self.turns = turns
    self.players = players
  }
  init(_ match: Match) {
    game = Game.tank.id
    id = match.id
    created = match.created
    turns = match.latest
    players = match.seats.map { Hub.shortName(match.model($0)) }
  }
  func contains(_ query: String) -> Bool {
    if query.isEmpty { return true }
    let names = players + players.map(Hub.label) + [game, kind?.searchNames ?? "", kind?.info ?? ""]
    let text = ArenaLanguage.searchKey(names.joined(separator: " "))
    return ArenaLanguage.searchKey(query).split(whereSeparator: \.isWhitespace).allSatisfy {
      if $0.hasPrefix("#") || Int($0) != nil { return $0 == "#\(id)" || $0 == String(id) }
      return $0 == "vs" || text.contains($0)
    }
  }
}

struct Highlight: Decodable, Identifiable {
  let id, game, episode, title: String
  struct Chapter: Decodable {
    let start: Double
    let title: String
    let opponent: String?
    init(from decoder: Decoder) throws {
      var c = try decoder.unkeyedContainer()
      start = try c.decode(Double.self)
      title = try c.decode(String.self)
      opponent = c.isAtEnd ? nil : try c.decodeIfPresent(String.self)
    }
  }
  let chapters: [Chapter]?
  let duration: Int
  let mobile: Bool?
  func mediaURL(original: Bool) -> URL? {
    guard supported else { return nil }
    let suffix = mobile == true && !original ? ".mobile.mp4" : ".mp4"
    return Hub.origin.appendingPathComponent("media/" + id + suffix)
  }
  var supported: Bool {
    duration > 0 && id.range(of: #"^[a-z0-9-]{1,80}$"#, options: .regularExpression) != nil
  }
  // Stable across launches, language changes, and catalog reordering.
  var coverActors: (left: String, right: String) {
    let pairs = [("tangli", "xiaobai"), ("nanxing", "yuelan"), ("mingchuan", "wutong"),
                 ("xiaoyu", "shian"), ("qingshan", "aliya"), ("moli", "zhixia")]
    return pairs[id.utf8.reduce(0) { ($0 * 31 + Int($1)) % pairs.count }]
  }
}

struct Standing: Decodable, Identifiable {
  let model_key: String
  let wins, matches: Int
  let games_breakdown, matches_breakdown: [String: Int]
  var id: String { model_key }
  func record(_ game: Game?) -> (wins: Int, played: Int) {
    guard let game else { return (wins, matches) }
    return (games_breakdown[game.id] ?? 0, matches_breakdown[game.id] ?? 0)
  }
}

struct Hub: Decodable {
  struct Live: Decodable {
    let running, busy: Bool?
    let matches: Int?
    var active: Bool { running == true || busy == true }
  }
  struct Entry: Decodable { let id, status: String }
  let catalog: [Entry]?
  let recent: [Replay]
  var cups: [TankCup]? = nil
  let live: [String: Live]?
  let leaderboard: [Standing]?
  let films: [Highlight]
  static let origin = URL(string: "https://arena.flyingrtx.com")!
  static let initial =
    (try? ArenaAPI.resource("showcase", as: Hub.self))
    ?? Hub(catalog: nil, recent: [], live: nil, leaderboard: nil, films: [])

  var directory: [Game] {
    Game.allCases.filter { game in catalog?.contains { $0.id == game.id } ?? true }
  }

  var games: [Game] {
    Game.allCases.filter { game in
      catalog?.contains { $0.id == game.id && $0.status == "live" } ?? true
    }
  }
  static func shortName(_ model: String) -> String {
    let parts = model.components(separatedBy: CharacterSet(charactersIn: "|/:"))
    let last = parts.last ?? model
    if model.hasSuffix(":" + last), ["free", "floor", "nitro", "exacto", "online", "tee", "batch"].contains(last.lowercased()) {
      return parts.dropLast().last ?? last
    }
    return last
  }
  static func isMiMo(_ name: String) -> Bool {
    let key = name.lowercased()
    if key == "小米" || key == "xiaomi" { return true }
    guard key.contains("mimo") else { return false }
    return key.range(
      of: #"^(?:(?:xiaomi|小米)[-_ ]?)?mimo(?=$|[^a-z0-9]|v?[0-9])"#,
      options: .regularExpression) != nil
  }
  static func label(_ model: String) -> String {
    if let name = Cast.publicNames[model] { return name }
    let name = shortName(model)
    if isMiMo(name) {
      guard let end = name.range(of: "mimo", options: .caseInsensitive)?.upperBound else {
        return "MiMo"
      }
      return "MiMo" + name[end...]
    }
    let brand = name.split(separator: "-").first.map(String.init) ?? name
    let brands = [
      "openai": "OpenAI", "minimax": "MiniMax",
      "gpt": "GPT", "glm": "GLM", "hy4": "HY4", "kimi": "Kimi", "qwen4": "Qwen4",
      "gemini": "Gemini", "deepseek": "DeepSeek", "doubao": tr("豆包", "Doubao"),
      "local": tr("本地引擎", "Local"),
    ]
    return (brands[brand] ?? brand.capitalized) + name.dropFirst(brand.count)
  }
  func rankings(_ game: Game?) -> [Standing] {
    (leaderboard ?? []).filter { $0.record(game).played > 0 }.sorted {
      let a = $0.record(game)
      let b = $1.record(game)
      let aRate = Double(a.wins) / Double(a.played)
      let bRate = Double(b.wins) / Double(b.played)
      if aRate != bRate { return aRate > bRate }
      if a.played != b.played { return a.played > b.played }
      return $0.id < $1.id
    }
  }
}

enum ReplayPerspective: Equatable {
  case all, publicCouncil, army(String)
}

struct StageRoute: Identifiable {
  let id = UUID()
  var book: MysteryBook?
  var motoWorld: String?
  var motoSeed: Int?
  let game: Game?
  let replay: Replay?
  let movie: Highlight?
  let practice: Bool
  let start: Int
  let demo: Bool
  let paused: Bool
  let followLive: Bool
  let perspective: ReplayPerspective
  init(
    game: Game, replay: Replay? = nil, practice: Bool = false, demo: Bool = false, start: Int = 0,
    paused: Bool = false, followLive: Bool = false, perspective: ReplayPerspective = .all
  ) {
    self.game = game
    self.replay = replay
    self.practice = practice
    self.start = start
    movie = nil
    self.demo = demo
    self.paused = paused
    self.followLive = followLive
    self.perspective = perspective
  }
  init(movie: Highlight) {
    self.movie = movie
    game = nil
    replay = nil
    practice = false
    start = 0
    demo = false
    paused = false
    followLive = false
    perspective = .all
  }
}

private enum GameLabels {
  static let english = (try? ArenaAPI.resource("game-en", as: [String: String].self)) ?? [:]
}
func gameText(_ value: String) -> String {
  guard ArenaLanguage.isEnglish else { return tr(value, value) }
  return GameLabels.english[value] ?? CouncilText.english(value) ?? value
}

struct GameLink {
  let game: Game
  let book: MysteryBook?
  let motoWorld: String?
  let motoSeed: Int?
  let match: Int?
  let position: Int
  let practice, paused: Bool
  init?(_ url: URL) {
    guard let g = Game.from(url), g != .tank,
      let parts = URLComponents(url: url, resolvingAgainstBaseURL: false)
    else { return nil }
    let items = parts.queryItems ?? []
    var params = [String: String]()
    let key = g == .mafia ? "node" : "turn"
    for item in items {
      guard ["match", key, "paused", "replay", "play"].contains(item.name)
          || g == .mystery && ["script", "practice", "demo"].contains(item.name)
          || g == .moto && ["duel", "world", "seed"].contains(item.name),
        params[item.name] == nil
      else { return nil }
      params[item.name] = item.value ?? ""
    }
    game = g
    book = params["script"].flatMap(MysteryBook.init(rawValue:))
    if g == .moto && params["duel"] == "1" {
      motoWorld = params["world"]
      motoSeed = params["seed"].flatMap(Int.init).flatMap { (0..<2_147_483_648).contains($0) ? $0 : nil }
      practice = true
      match = nil
      position = 0
      paused = false
      return
    }
    motoWorld = nil
    motoSeed = nil
    guard params["duel"] == nil, params["world"] == nil, params["seed"] == nil else { return nil }
    if g == .mystery && !params.isEmpty && params["match"] == nil {
      guard Set(params.keys).isSubset(of: ["script", "demo", "play", "practice"]),
        params["script"] == nil || book != nil, params.count - (book == nil ? 0 : 1) <= 1 else { return nil }
      practice = true
      match = nil
      position = 0
      paused = false
      return
    }
    guard params["script"] == nil, params["practice"] == nil, params["demo"] == nil else { return nil }
    practice = params["play"] != nil
    guard !practice || g.practice && items.count == 1 else { return nil }
    if let id = params["match"] {
      guard let n = Int(id), n > 0, let pos = Int(params[key] ?? "0"), pos >= 0 else { return nil }
      match = n
      position = pos
      paused = pos > 0 || params["paused"] == "1"
    } else {
      guard items.isEmpty || practice else { return nil }
      match = nil
      position = 0
      paused = false
    }
  }
}
