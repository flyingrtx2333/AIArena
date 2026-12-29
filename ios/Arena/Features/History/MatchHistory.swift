import Foundation

enum ResultMode: String, CaseIterable {
  case automatic, all, hidden
  var title: String {
    switch self {
    case .automatic: tr("仅已看完", "Watched only")
    case .all: tr("全部显示", "Show all")
    case .hidden: tr("全部隐藏", "Hide all")
    }
  }

  @MainActor func allows(_ replay: Replay, in library: Library, protectedKey: String? = nil) -> Bool {
    guard replay.key != protectedKey else { return false }
    return self == .all || (self == .automatic && library.completed(replay))
  }
}

struct HistoryMetadata {
  let game: String
  let id, created: Int
  let status: String?
  let finished: Bool?
  let ended: Int?
  let estimated: Bool?
  var key: String { (game == "tank" ? "" : game + "-") + "\(id)-\(created)" }
  var state: String { status ?? (finished == true ? "finished" : "paused") }
}

struct HistoryIndex {
  let metadata: [String: HistoryMetadata]
  let games: [Game: [HistoryEntry]]

  init(data: Data) throws {
    // Decode once off the main actor. Only parsed entries reach the UI.
    guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
      let matches = root["matches"] as? [[String: Any]]
    else { throw ArenaError.invalid }
    var times = [String: HistoryMetadata]()
    for row in matches {
      guard let game = row["game"] as? String, let id = row["id"] as? Int,
        let created = row["created"] as? Int else { continue }
      let item = HistoryMetadata(
        game: game, id: id, created: created, status: row["status"] as? String,
        finished: row["finished"] as? Bool, ended: row["ended"] as? Int, estimated: row["estimated"] as? Bool)
      times[item.key] = item
    }
    metadata = times
    var parsed = [Game: [HistoryEntry]]()
    for (key, value) in root["games"] as? [String: Any] ?? [:] {
      guard let game = Game(rawValue: key), let status = value as? [String: Any],
        status["matches"] is [Any] else { continue }
      parsed[game] = try HistoryEntry.entries(game, status: Field(status))
    }
    games = parsed
  }

  static func load(_ filter: Game?) async throws -> Self {
    var query = [URLQueryItem(name: "details", value: "1")]
    if let filter { query.append(URLQueryItem(name: "game", value: filter.id)) }
    let url = Hub.origin.appending(path: "/api/hub/history").appending(queryItems: query)
    var request = URLRequest(url: url, timeoutInterval: 12)
    request.httpShouldHandleCookies = false
    let (data, response) = try await PlayerAccount.gameData(for: request, using: .shared)
    guard (response as? HTTPURLResponse)?.statusCode == 200,
      response.url?.host == Hub.origin.host, data.count < 16_000_000 else { throw ArenaError.invalid }
    return try Self(data: data)
  }
}

enum ReplayGenre: String, CaseIterable {
  case strategy, action, casual, deduction
  static func choices(for games: [Game], selected: Game?) -> [Self] {
    allCases.filter { genre in
      if let selected { return genre.contains(selected) }
      return games.contains { genre.contains($0) }
    }
  }
  var title: String {
    switch self {
    case .strategy: tr("策略", "Strategy")
    case .action: tr("动作", "Action")
    case .casual: tr("休闲", "Casual")
    case .deduction: tr("推理", "Deduction")
    }
  }
  func contains(_ game: Game?) -> Bool {
    guard let game else { return false }
    switch self {
    case .strategy: return [.starorbit, .junqi, .tiandao, .sanguo].contains(game)
    case .action: return [.tank, .bubble].contains(game)
    case .casual: return [.tetris, .bubble, .tycoon].contains(game)
    case .deduction: return [.mafia, .mystery, .sanguo].contains(game)
    }
  }
}

// Public status contains the full index. Hub.recent is only a short list of
// finished games. Do not fetch private calls or entire replay frames here.
struct HistoryEntry: Identifiable {
  struct Player: Identifiable {
    let id: String
    let model: String
    let nickname: String
    let won: Bool
    let score: Int?
    let metrics: String
    let usage: TokenCount?
    let eliminated: Bool
    var label: String { nickname.isEmpty ? Hub.label(model) : nickname }
    func matches(_ query: String) -> Bool {
      [model, label, Hub.label(model)].contains { $0.localizedCaseInsensitiveContains(query) }
    }
  }

  let replay: Replay
  var tank: Match {
    Match(
      id: replay.id, latest: replay.turns, created: replay.created,
      config: .init(
        models: Dictionary(uniqueKeysWithValues: players.map { ($0.id, $0.model) }),
        seats: players.map(\.id), team_mode: teamMode),
      result: result, winner: players.filter(\.won).map(\.id).joined(separator: ","))
  }
  let seed: String
  let players: [Player]
  let result: String
  let live: Bool
  let progress: String
  let tokens: Int?
  let failed, missing: Int
  var id: String { replay.key }
  var finished: Bool { !result.isEmpty && result != "null" }
  var canFollowLive: Bool { live && !finished && replay.kind != .tank }
  private let teamMode: Bool?
  private let winningTeam: TankSide?
  var outcome: String {
    if let kind = replay.kind, [Game.mafia, .sanguo, .junqi, .mystery].contains(kind) { return gameText(result) }
    if replay.kind == .tank, let winningTeam {
      return winningTeam.title + tr("胜出", " wins")
    }
    let names = players.filter(\.won).map(\.label).joined(separator: " / ")
    return names.isEmpty ? gameText(result) : tr("\(names) 获胜", "\(names) won")
  }

  func matches(_ query: String) -> Bool {
    if query.hasPrefix("#") && !query.contains(where: \.isWhitespace) {
      return query == "#\(replay.id)" || query == "#"
    }
    if replay.contains(query) && Int(query) == nil { return true }
    return query.isEmpty || "#\(replay.id)".contains(query) || seed.contains(query)
      || players.contains { $0.matches(query) }
  }

  static func visible(
    _ rows: [Self], current: String?, finished: Bool?, term: String, model: String? = nil
  ) -> [Self] {
    var filtered = rows.filter { row in
      guard finished == nil || row.finished == finished else { return false }
      // A standings row identifies one exact model, even if two providers share a display name.
      if let model { return row.players.contains { $0.model == model } }
      return row.matches(term)
    }
    if let current, let index = filtered.firstIndex(where: { $0.id == current }), index > 0 {
      let active = filtered.remove(at: index)
      filtered.insert(active, at: 0)
    }
    return filtered
  }

  init(_ replay: Replay, row: Field = Field(), live: Bool = false, paused: Bool = false) {
    self.replay = replay
    let game = replay.kind
    self.live = live
    let config = row["config"]
    let models = config["models"]
    let seats = config["seats"].strings.isEmpty ? models.keys : config["seats"].strings
    let star = row["result"]["winners"].text
    let winners =
      game == .starorbit
      ? Set(star.map(String.init)) : Set(row["winner"].text.split(separator: ",").map(String.init))
    teamMode = game == .tank && seats.count == 8 && (config["team_mode"].flag || winners.count == 4)
      ? true : nil
    winningTeam = teamMode == true ? TankLayout(seats: seats, teamMode: true).winningSide(Array(winners)) : nil
    if !row.exists {
      result = live || paused ? "" : tr("已完赛", "Finished")
    } else if game == .starorbit {
      result = row["result"]["reason"].text
    } else {
      result = row["result"].text
    }
    let seedValue = row["seed"]
    seed = seedValue.exists ? (seedValue.text.isEmpty ? String(seedValue.int) : seedValue.text) : ""
    let usage = row["usage"]
    tokens = usage["tokens"].exists ? usage["tokens"].int : nil
    failed = usage["failed"].int
    missing = usage["missing"].int
    let days = game == .mafia && row["day"].exists
    let maximum =
      days
      ? config["max_days"].int : game == .starorbit ? config["limit"].int : config["max_turns"].int
    let now = days ? row["day"].int : replay.turns
    let unit = days ? tr("天", "days") : game?.unit ?? ""
    progress = (maximum > 0 ? "\(now) / \(maximum)" : "\(now)") + " " + unit
    let ranked = game == .tetris ? seats.sorted { a, b in
      let x = row["summary"][a], y = row["summary"][b]
      if winners.contains(a) != winners.contains(b) { return winners.contains(a) }
      if x["alive"].flag != y["alive"].flag { return x["alive"].flag }
      if x["score"].int != y["score"].int { return x["score"].int > y["score"].int }
      if x["lines"].int != y["lines"].int { return x["lines"].int > y["lines"].int }
      return a < b
    } : []
    players = replay.players.enumerated().map { i, name in
      let seat = seats.indices.contains(i) ? seats[i] : String(UnicodeScalar(65 + i) ?? "?")
      let p = row["summary"][seat]
      let raw = models[seat].text
      let metrics: String
      var seatUsage: TokenCount?
      if game == .starorbit, row["seats"][seat].exists {
        let activity = row["seats"][seat]
        let counts = TokenCount([
          (tr("输入", "In"), activity["input"].exists ? activity["input"].int : nil),
          (tr("输出", "Out"), activity["output"].exists ? activity["output"].int : nil),
        ])
        seatUsage = counts
        metrics = counts.compact
      } else if !p.exists {
        metrics = ""
      } else {
        switch game {
        case .mafia:
          metrics =
            gameText(p["role_name"].text) + " · "
            + (p["alive"].flag ? tr("存活", "Alive") : tr("出局", "Out"))
        case .junqi:
          metrics = tr(
            "余子 \(p["count"].int)   夺旗 \(p["flags"].int)",
            "Pieces \(p["count"].int)   Flags \(p["flags"].int)")
        case .bubble:
          metrics = tr(
            "击倒 \(p["kills"].int)   破箱 \(p["crates"].int)",
            "KOs \(p["kills"].int)   Crates \(p["crates"].int)")
        case .tycoon:
          metrics = tr(
            "地产 \(p["plots"].int)   租金 \(p["income"].int)",
            "Plots \(p["plots"].int)   Rent \(p["income"].int)")
        case .tiandao:
          metrics = gameText(p["realm"].text) + tr("   灵石 ", "   Stones ") + String(p["stones"].int)
        case .mystery:
          let culprit = winners.count == 1 ? winners.contains(seat) : !winners.contains(seat)
          let role = culprit ? tr("真凶", "Culprit") : tr("调查者", "Investigator")
          metrics = p["name"].text + " · " + (row["result"].text.isEmpty || winners.isEmpty ? p["job"].text : role)
        case .sanguo:
          metrics =
            gameText(p["name"].text) + " · " + gameText(p["role"].text) + tr(" · 体力 ", " · HP ")
            + "\(p["hp"].int)/\(p["max_hp"].int)"
        case .tetris:
          let rank = (ranked.firstIndex(of: seat) ?? i) + 1
          metrics = tr(
            "#\(rank) · \(p["score"].int) 分 · \(p["lines"].int) 行",
            "#\(rank) · \(p["score"].int) pts · \(p["lines"].int) lines")
        case .tank:
          metrics = tr("击杀 ", "Kills ") + "\(p["kills"].int)   HP \(p["hp"].int)/\(p["max_hp"].int)"
        default: metrics = ""
        }
      }
      return Player(
        id: seat, model: raw.isEmpty ? name : raw, nickname: row["names"][seat].text,
        won: winners.contains(seat), score: p["score"].exists ? p["score"].int : nil,
        metrics: metrics, usage: seatUsage, eliminated: p["alive"].exists && !p["alive"].flag)
    }
  }

  static func publicReplays(_ game: Game) async throws -> [Replay] {
    let status = try await MatchService.shared.read(game, "status")
    return try entries(game, status: status).filter { $0.finished && $0.replay.turns > 0 }.map(
      \.replay)
  }
  static func entries(_ game: Game, status: Field) throws -> [Self] {
    guard status["matches"].exists else { throw ArenaError.invalid }
    let playing = status["running"].flag || status["busy"].flag
    var known = Set<String>()
    return status["matches"].rows.compactMap { row -> Self? in
      let config = row["config"]
      let models = config["models"]
      let seats = config["seats"].strings.isEmpty ? models.keys : config["seats"].strings
      guard row["id"].int > 0, row["created"].int > 0, !row["roomSeats"].exists,
        !seats.isEmpty, Set(seats).count == seats.count
      else { return nil }
      let replay = Replay(
        game: game.id, id: row["id"].int, created: row["created"].int,
        turns: row["latest"].int, players: seats.map { Hub.shortName(models[$0].text) })
      guard known.insert(replay.key).inserted else { return nil }
      return Self(replay, row: row, live: playing && status["id"].int == replay.id)
    }.sorted { $0.replay.id > $1.replay.id }
  }

  struct Record: Identifiable {
    let id: String
    var wins = 0
    var played = 0
    var percentage: Int { Int((100 * Double(wins) / Double(played)).rounded()) }
  }

  static func standings(_ rows: [Self]) -> [Record] {
    var stats: [String: Record] = [:]
    for row in rows where row.finished {
      // Multiple seats using one model count as a single appearance.
      for (model, players) in Dictionary(grouping: row.players, by: \.model) {
        var record = stats[model] ?? Record(id: model)
        record.played += 1
        if players.contains(where: \.won) { record.wins += 1 }
        stats[model] = record
      }
    }
    return stats.values.sorted {
      if $0.wins != $1.wins { return $0.wins > $1.wins }
      if $0.played != $1.played { return $0.played < $1.played }
      return $0.id < $1.id
    }
  }
}

extension Library {
  func historyState(_ replay: Replay) -> String {
    if replay.kind == .tank, let match = matches.first(where: { $0.key == replay.key }),
      match.latest >= replay.turns {
      if match.done { return "finished" }
      return liveID == match.id ? "live" : "paused"
    }
    // The hub only lists completed games. A matching final revision supersedes
    // a live or paused archive entry left behind by an earlier poll.
    if replay.kind != .tank, hub.recent.contains(where: { $0.key == replay.key && $0.turns >= replay.turns }) {
      return "finished"
    }
    let info = historyMetadata[replay.key]
    if let status = info?.status { return status }
    if let entry = historyEntries[replay.key] {
      if entry.finished { return "finished" }
      return entry.live ? "live" : "paused"
    }
    return info?.state ?? "finished"
  }

  func cachedHistory(_ replay: Replay, live: Bool = false) -> HistoryEntry {
    let state = live ? "live" : historyState(replay)
    if let cached = historyEntries[replay.key], cached.replay == replay,
      cached.finished == (state == "finished"), cached.live == (state == "live") {
      return cached
    }
    return HistoryEntry(replay, live: state == "live", paused: state == "paused")
  }

  func openHistory(_ row: HistoryEntry, continuing: Bool = false, perspective: ReplayPerspective = .all) {
    guard let game = row.replay.kind, row.replay.turns > 0 || row.canFollowLive else { return }
    guard canOpen(game) else { return }
    if game == .tank {
      // Preserve the original provider IDs for offline sample recognition.
      let known = matches.first { $0.key == row.id && $0.latest == row.replay.turns }
      open(known ?? row.tank, turn: continuing ? resume(row.replay) : 0)
    } else {
      select(game)
      stage = StageRoute(game: game, replay: row.replay, start: continuing ? resume(row.replay) : 0,
        followLive: row.canFollowLive, perspective: perspective)
    }
  }
}
