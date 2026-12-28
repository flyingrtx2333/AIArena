import SwiftUI

func tr(_ chinese: String, _ english: String) -> String {
  Locale.preferredLanguages.first?.hasPrefix("zh") == true ? chinese : english
}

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

struct Tank: Decodable {
  let x, y, angle: Double
  let alive: Bool
  let kills: Int
  let plan, radio: String?
  let fired: Bool?
}

struct Event: Decodable {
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
    let url = URL(string: "https://arena.flyingrtx.com/api/games/tank/" + path)!
    let (data, response) = try await session.data(from: url)
    guard let status = (response as? HTTPURLResponse)?.statusCode else { throw ArenaError.invalid }
    if status == 404 { throw ArenaError.missing }
    guard status == 200 else { throw ArenaError.invalid }
    return try JSONDecoder().decode(type, from: data)
  }

  func status() async throws -> Snapshot { try await get("status", as: Snapshot.self) }

  func hub() async throws -> Hub {
    let url = Hub.origin.appendingPathComponent("api/hub/summary")
    let (data, response) = try await session.data(from: url)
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

@MainActor @Observable final class Library {
  private let defaults: UserDefaults
  private var ends: [String: Int]
  func rememberEnd(_ replay: Replay, end: Int) {
    let key = replay.key + "-\(replay.turns)"
    guard replay.kind == .mafia, end > 0, ends[key] != end else { return }
    ends[key] = end
    defaults.set(ends, forKey: "councilEnds")
  }
  // Existing installs and progress received from another device may only know
  // the saved node. Resolve the end once from the same public journal as playback.
  func resolveEnd(_ replay: Replay?) async {
    guard let replay, replay.kind == .mafia, !isLive(.mafia),
      (progress[replay.key] ?? 0) > 0, (1...5000).contains(replay.turns),
      ends[replay.key + "-\(replay.turns)"] == nil
    else { return }
    guard
      let frame = try? await MatchService.shared.read(
        .mafia,
        "frame?id=\(replay.id)&turn=\(replay.turns)", cacheKey: "\(replay.key)-\(replay.turns)"),
      !Task.isCancelled, frame["state"]["turn"].int == replay.turns, frame["state"]["log"].exists
    else { return }
    let timeline = CouncilNode.timeline(frame["state"]["log"].rows, replay.turns, reveal: true)
    rememberEnd(replay, end: timeline.count - 1)
  }
  func completed(_ replay: Replay) -> Bool {
    (progress[replay.key] ?? 0) > 0 && resume(replay) == 0
  }
  func resume(_ replay: Replay) -> Int {
    let pos = progress[replay.key] ?? 0
    let end =
      replay.kind == .mafia ? ends[replay.key + "-\(replay.turns)"] ?? Int.max : replay.turns
    return pos > 0 && pos < end ? pos : 0
  }
  let account = PlayerAccount()
  private var queue = CloudQueue()
  private var flush: Task<Void, Never>?
  private var lastChange = 0
  var matches: [Match] = ArenaAPI.samples
  var liveID: Int?
  var offline = false
  var route: Route?
  var stage: StageRoute?
  var hub = Hub.initial
  var hubOffline = false
  var selection: Game = .mafia
  private var savedReplays: [String: Replay]
  var message: String?
  var bookmarks: Set<String>
  var history: [String]
  var progress: [String: Int]
  var sound: Bool { didSet { defaults.set(sound, forKey: "fx") } }
  var screen = 0

  init(defaults: UserDefaults = .standard) {
    self.defaults = defaults
    ends = defaults.dictionary(forKey: "councilEnds") as? [String: Int] ?? [:]
    bookmarks = Set(defaults.stringArray(forKey: "stars") ?? [])
    progress = defaults.dictionary(forKey: "turns") as? [String: Int] ?? [:]
    history = defaults.stringArray(forKey: "played") ?? []
    savedReplays =
      (try? JSONDecoder().decode(
        [String: Replay].self, from: defaults.data(forKey: "savedReplays") ?? Data())) ?? [:]
    if let last = defaults.string(forKey: "selectedGame").flatMap(Game.init) {
      selection = last
    }
    sound = defaults.object(forKey: "fx") as? Bool ?? true
  }
  func toggle(_ m: Match) {
    toggle(Replay(m))
  }
  func toggle(_ r: Replay) {
    if !bookmarks.insert(r.key).inserted { bookmarks.remove(r.key) }
    if account.signedIn {
      savedReplays[r.key] = r
      queue.add(r, saved: bookmarks.contains(r.key), at: timestamp())
      scheduleSync()
      return
    }
    defaults.set(Array(bookmarks), forKey: "stars")
    remember(r)
  }
  func save(_ m: Match, turn: Int) {
    save(Replay(m), turn: turn)
  }
  func save(_ r: Replay, turn: Int) {
    if history.first == r.key && progress[r.key] == turn { return }
    history.removeAll { $0 == r.key }
    history.insert(r.key, at: 0)
    progress[r.key] = turn
    if account.signedIn {
      savedReplays[r.key] = r
      queue.add(r, position: max(0, turn), at: timestamp())
      scheduleSync()
      return
    }
    defaults.set(history, forKey: "played")
    defaults.set(progress, forKey: "turns")
    remember(r)
  }
  private func remember(_ r: Replay) {
    guard r.kind != .tank else { return }
    let keep = bookmarks.contains(r.key) || history.contains(r.key)
    if keep && savedReplays[r.key] == r { return }
    savedReplays[r.key] = keep ? r : nil
    defaults.set(try? JSONEncoder().encode(savedReplays), forKey: "savedReplays")
  }
  func clearHistory() {
    history = []
    progress = [:]
    if account.signedIn {
      queue.reset(at: timestamp())
      savedReplays = savedReplays.filter { bookmarks.contains($0.key) }
      scheduleSync()
      return
    }
    defaults.removeObject(forKey: "played")
    defaults.removeObject(forKey: "turns")
    savedReplays = savedReplays.filter { bookmarks.contains($0.key) }
    defaults.set(try? JSONEncoder().encode(savedReplays), forKey: "savedReplays")
  }
  private func timestamp() -> Int {
    lastChange = max(lastChange + 1, Int(Date().timeIntervalSince1970 * 1000))
    return lastChange
  }
  private var queueKey: String { "pending." + account.ref }
  func switchLibrary(to ref: String) {
    flush?.cancel()
    flush = nil
    if ref.isEmpty {
      let local = Library(defaults: defaults)
      bookmarks = local.bookmarks
      history = local.history
      progress = local.progress
      savedReplays = local.savedReplays
      queue = CloudQueue()
      return
    }
    queue =
      (try? JSONDecoder().decode(
        CloudQueue.self, from: defaults.data(forKey: "pending." + ref) ?? Data())) ?? CloudQueue()
    bookmarks = []
    history = []
    progress = [:]
    savedReplays = [:]
    for change in queue.changes {
      let key = change.replay.key
      savedReplays[key] = change.replay
      if change.saved == true { bookmarks.insert(key) }
      if let n = change.position {
        history.insert(key, at: 0)
        progress[key] = n
      }
    }
  }
  private func persistQueue() {
    if queue.empty {
      defaults.removeObject(forKey: queueKey)
    } else {
      defaults.set(try? JSONEncoder().encode(queue), forKey: queueKey)
    }
  }
  private func scheduleSync() {
    persistQueue()
    guard flush == nil else { return }
    flush = Task { [weak self] in
      do { try await Task.sleep(for: .seconds(2)) } catch { return }
      self?.flush = nil
      await self?.sync()
    }
  }
  func sync() async {
    let user = account.ref
    guard !user.isEmpty, !account.syncing else { return }
    account.syncing = true
    defer { account.syncing = false }
    do {
      repeat {
        let batch = Array(queue.changes.prefix(4))
        let clear = queue.clear
        let changes = try JSONSerialization.jsonObject(with: JSONEncoder().encode(batch))
        let result = try await account.post(
          "member/sync", ["ref": user, "changes": changes, "clear": clear])
        guard account.ref == user, result["ref"].text == user else { return }
        queue.acknowledge(batch, cleared: clear)
        persistQueue()
        if queue.empty { applyCloud(result["rows"].rows) }
      } while !queue.empty && !Task.isCancelled
      account.status = ""
    } catch {
      if !Task.isCancelled && user == account.ref { account.status = error.localizedDescription }
    }
  }
  func applyCloud(_ rows: [Field]) {
    var stars = Set<String>()
    var turns: [String: Int] = [:]
    var recent: [String] = []
    var replays: [String: Replay] = [:]
    for row in rows {
      let m = row["replay"]
      let r = Replay(
        game: m["game"].text, id: m["id"].int, created: m["created"].int,
        turns: m["turns"].int, players: m["players"].strings)
      guard r.kind != nil, r.id > 0 else { continue }
      replays[r.key] = r
      if row["saved"].flag { stars.insert(r.key) }
      if row["position"].exists {
        recent.append(r.key)
        turns[r.key] = row["position"].int
      }
    }
    savedReplays = replays
    history = recent
    bookmarks = stars
    progress = turns
  }
  func apply(_ snapshot: Snapshot) {
    matches = snapshot.matches.filter { $0.latest > 0 || $0.id == snapshot.live }.sorted {
      $0.id > $1.id
    }
    liveID = snapshot.live
    offline = false
  }
  func refresh() async {
    async let update: Void = refreshHub()
    await refreshTank()
    await update
  }
  func refreshHub() async {
    do {
      let fresh = try await ArenaAPI.shared.hub()
      guard !Task.isCancelled else { return }
      hub = fresh
      hubOffline = false
      if !hub.games.contains(selection) { select(.tank) }
    } catch {
      if !Task.isCancelled { hubOffline = true }
    }
  }
  func refreshTank() async {
    do {
      let status = try await ArenaAPI.shared.status()
      if !Task.isCancelled { apply(status) }
    } catch {
      if !Task.isCancelled {
        offline = true
        liveID = nil
      }
    }
  }
  private var archives: [Game: [Replay]] = [:]
  var historyEntries: [String: HistoryEntry] = [:]
  var historyMetadata: [String: HistoryMetadata] = [:]
  private var indexTask = UUID()
  var loadingHistory = false
  var incompleteHistory = false

  var replayIndex: [Replay] {
    var seen = Set<String>()
    let rows = hub.games.flatMap { archives[$0] ?? [] } + allReplays
    return rows.filter { seen.insert($0.key).inserted }.sorted { $0.created > $1.created }
  }
  func loadHistory(_ filter: Game?) async {
    let token = UUID()
    indexTask = token
    loadingHistory = true
    incompleteHistory = false
    let games = hub.games.filter { filter == nil || filter == $0 }
    if let metadata = try? await HistoryMetadata.load(), token == indexTask { historyMetadata = metadata }
    defer { if indexTask == token { loadingHistory = false } }
    for start in stride(from: 0, to: games.count, by: 3) {
      guard !Task.isCancelled, token == indexTask else { return }
      await withTaskGroup(of: (Game, [HistoryEntry]?).self) { group in
        for game in games.dropFirst(start).prefix(3) {
          group.addTask {
            let result = try? await HistoryEntry.entries(game, status: MatchService.shared.read(game, "status"))
            return (game, result)
          }
        }
        for await (game, rows) in group {
          guard !Task.isCancelled, token == indexTask else { return }
          if let rows {
            historyEntries = historyEntries.filter { $0.value.replay.kind != game }
            for row in rows { historyEntries[row.id] = row }
            archives[game] = rows.filter { $0.replay.turns > 0 || $0.live }.map(\.replay)
          } else { incompleteHistory = true }
        }
      }
    }
  }
  var allReplays: [Replay] {
    let available = Set(hub.games)
    let current = hub.recent.filter {
      $0.kind != .tank && $0.turns > 0 && $0.kind.map(available.contains) == true
    }
    return (current + matches.map(Replay.init)).sorted { $0.created > $1.created }
  }
  func saved(_ bookmarksOnly: Bool) -> [Replay] {
    var lookup = savedReplays
    for row in allReplays { lookup[row.key] = row }
    if bookmarksOnly {
      return bookmarks.compactMap { lookup[$0] }.sorted { $0.created > $1.created }
    }
    return history.compactMap { lookup[$0] }
  }
  func select(_ game: Game) {
    selection = game
    defaults.set(game.rawValue, forKey: "selectedGame")
  }
  func isLive(_ game: Game) -> Bool {
    game == .tank ? liveID != nil : !hubOffline && hub.live?[game.id]?.active == true
  }
  func feature(_ game: Game) -> Replay? {
    let rows = allReplays.filter { $0.kind == game }
    if isLive(game) { return game == .tank ? rows.first { $0.id == liveID } : nil }
    for key in history {
      if let r = rows.first(where: { $0.key == key }) ?? savedReplays[key],
        r.kind == game, game != .tank || rows.contains(r), resume(r) > 0
      {
        return r
      }
    }
    return rows.first
  }
  func launch(_ game: Game, replay: Replay? = nil, practice: Bool = false) {
    guard hub.games.contains(game), replay == nil || replay?.kind == game else {
      message = tr("该游戏暂未开放", "Game unavailable")
      return
    }
    select(game)
    if game == .tank {
      guard let item = replay ?? feature(.tank),
        let m = matches.first(where: { $0.key == item.key })
      else {
        message = tr("回放不可用", "Replay unavailable")
        return
      }
      open(m)
      return
    }
    let start = replay.map(resume) ?? 0
    stage = StageRoute(
      game: game, replay: replay, practice: practice, demo: replay == nil && !isLive(game),
      start: start)
  }
  func open(_ m: Match, turn: Int? = nil, paused: Bool = false) {
    select(.tank)
    let live = liveID == m.id && turn == nil
    let saved = progress[m.key] ?? 0
    let start = turn ?? (live ? m.latest : (saved < m.latest ? saved : 0))
    route = Route(match: m, turn: max(0, min(m.latest, start)), live: live, paused: paused)
  }
  private var lastLink = UUID()
  func handle(_ url: URL) async {
    let token = UUID()
    lastLink = token
    if let link = GameLink(url) {
      if !hub.games.contains(link.game) { await refreshHub() }
      guard token == lastLink, hub.games.contains(link.game) else { return }
      if let id = link.match {
        var row = replayIndex.first { $0.kind == link.game && $0.id == id }
        if row == nil {
          // The history panel also offers completed turns of unfinished matches.
          // Use the same public projection (no rooms), without adding them to the finished list.
          if let status = try? await MatchService.shared.read(link.game, "status"),
            let entries = try? HistoryEntry.entries(link.game, status: status)
          {
            row = entries.first { $0.replay.id == id && $0.replay.turns > 0 }?.replay
          }
        }
        guard token == lastLink, !Task.isCancelled else { return }
        guard let row else {
          message = tr("回放不可用，请检查网络或局号", "Check your connection or match number.")
          return
        }
        route = nil
        select(link.game)
        stage = StageRoute(game: link.game, replay: row, start: link.position, paused: link.paused)
      } else {
        route = nil
        stage = nil
        screen = 0
        select(link.game)
        if link.practice || link.demo { launch(link.game, practice: link.practice) }
      }
      return
    }
    if Game.from(url) == .tank || url.scheme == "aiarena" && url.host == "tank" {
      stage = nil
      select(.tank)
    }
    if url.host == "arena.flyingrtx.com", url.scheme == "https",
      ["/games/tank", "/en/games/tank"].contains(url.path), url.query == nil
    {
      route = nil
      screen = 0
      return
    }
    guard let target = DeepLink(url) else {
      message = tr("暂不支持此对局链接", "Unsupported match link")
      return
    }
    if !matches.contains(where: { $0.id == target.id }) { await refreshTank() }
    guard token == lastLink else { return }
    guard let m = matches.first(where: { $0.id == target.id }) else {
      route = nil
      message = tr("回放不可用，请检查网络或局号", "Replay unavailable. Check your connection or match number.")
      return
    }
    open(m, turn: target.turn, paused: target.paused)
  }
}

@main struct ArenaApp: App {
  @State private var library = Library()
  @Environment(\.scenePhase) private var phase
  var body: some Scene {
    WindowGroup {
      Lobby(library: library)
        .preferredColorScheme(.dark)
        .tint(.ice)
        .task(id: phase) {
          guard phase == .active else { return }
          while !Task.isCancelled {
            if library.route == nil && library.stage == nil { await library.refresh() }
            try? await Task.sleep(for: .seconds(30))
          }
        }
        .task(id: phase) {
          if phase == .background { await library.sync() }
          guard phase == .active else { return }
          while !Task.isCancelled {
            do { try await library.account.refresh(library) } catch {
              if !Task.isCancelled { library.account.status = error.localizedDescription }
            }
            try? await Task.sleep(for: .seconds(30))
          }
        }
        .onOpenURL { url in Task { await library.handle(url) } }
        .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
          if let url = activity.webpageURL { Task { await library.handle(url) } }
        }
    }
  }
}
