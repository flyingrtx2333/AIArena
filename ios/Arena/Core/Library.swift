import SwiftUI

@MainActor @Observable final class Library {
  private let defaults: UserDefaults
  let notices: LobbyNotices
  private var ends: [String: Int]
  private var syncedEnds: [String: Int] = [:]
  private func councilEnd(_ replay: Replay) -> Int? {
    guard replay.kind == .mafia else { return nil }
    return ends[replay.timelineKey] ?? syncedEnds[replay.timelineKey]
  }
  func rememberEnd(_ replay: Replay, end: Int) {
    let key = replay.timelineKey
    guard replay.kind == .mafia, end > 0, ends[key] != end else { return }
    ends[key] = end
    defaults.set(ends, forKey: "councilEnds")
  }
  // Existing installs and progress received from another device may only know
  // the saved node. Resolve the end once from the same public journal as playback.
  func resolveEnd(_ replay: Replay?) async {
    // There is at least one node per phase. A smaller position cannot be at the end.
    guard let replay, replay.kind == .mafia, historyState(replay) == "finished",
      (progress[replay.key] ?? 0) >= replay.turns, (1...5000).contains(replay.turns),
      councilEnd(replay) == nil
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
    (progress[replay.key] ?? 0) > 0 && resume(replay) == 0 && historyState(replay) == "finished"
  }
  func resume(_ replay: Replay) -> Int {
    let pos = progress[replay.key] ?? 0
    let end = replay.kind == .mafia ? councilEnd(replay) ?? Int.max : replay.turns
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
  var mysterySession: MysteryPracticeSession?
  var hub = Hub.initial
  private(set) var showingSamples = true
  var availableGames: [Game] {
    hub.games
  }
  func canOpen(_ game: Game) -> Bool {
    guard availableGames.contains(game) else {
      message = tr("敬请期待", "Coming soon")
      return false
    }
    return true
  }
  var hubOffline = false
  var selection: Game = .mafia
  private var savedReplays: [String: Replay] = [:]
  var message: String?
  var bookmarks = Set<String>()
  var history: [String] = []
  var progress: [String: Int] = [:]
  var sound: Bool { didSet { defaults.set(sound, forKey: "fx") } }
  var screen = 0

  init(defaults: UserDefaults = .standard) {
    self.defaults = defaults
    notices = LobbyNotices(defaults: defaults)
    ends = defaults.dictionary(forKey: "councilEnds") as? [String: Int] ?? [:]
    if let last = defaults.string(forKey: "selectedGame").flatMap(Game.init), Hub.initial.games.contains(last) {
      selection = last
    }
    sound = defaults.object(forKey: "fx") as? Bool ?? true
    switchLibrary(to: "")
  }
  func toggle(_ m: Match) {
    toggle(Replay(m))
  }
  func toggle(_ r: Replay) {
    if !bookmarks.insert(r.key).inserted { bookmarks.remove(r.key) }
    if account.usesCloud {
      savedReplays[r.key] = r
      queue.add(r, saved: bookmarks.contains(r.key), at: timestamp())
      scheduleSync()
      return
    }
    defaults.set(Array(bookmarks), forKey: localPrefix + "stars")
    remember(r)
  }
  func save(_ m: Match, turn: Int) {
    save(Replay(m), turn: turn)
  }
  func save(_ r: Replay, turn: Int) {
    let key = r.key
    let promote = history.first != key
    if !promote && progress[key] == turn { return }
    if promote {
      history.removeAll { $0 == key }
      history.insert(key, at: 0)
    }
    progress[key] = turn
    if account.usesCloud {
      if savedReplays[key] != r { savedReplays[key] = r }
      queue.add(r, position: max(0, turn), councilEnd: councilEnd(r), at: timestamp())
      scheduleSync()
      return
    }
    if promote { defaults.set(history, forKey: localPrefix + "played") }
    defaults.set(progress, forKey: localPrefix + "turns")
    remember(r)
  }
  private func remember(_ r: Replay) {
    let keep = bookmarks.contains(r.key) || history.contains(r.key)
    if keep && savedReplays[r.key] == r { return }
    savedReplays[r.key] = keep ? r : nil
    defaults.set(try? JSONEncoder().encode(savedReplays), forKey: localPrefix + "savedReplays")
  }
  func clearHistory() {
    history = []
    progress = [:]
    if account.usesCloud {
      queue.reset(at: timestamp())
      savedReplays = savedReplays.filter { bookmarks.contains($0.key) }
      scheduleSync()
      return
    }
    defaults.removeObject(forKey: localPrefix + "played")
    defaults.removeObject(forKey: localPrefix + "turns")
    savedReplays = savedReplays.filter { bookmarks.contains($0.key) }
    defaults.set(try? JSONEncoder().encode(savedReplays), forKey: localPrefix + "savedReplays")
  }
  private func timestamp() -> Int {
    lastChange = max(lastChange + 1, Int(Date().timeIntervalSince1970 * 1000))
    return lastChange
  }
  private var localPrefix = ""
  private var queueKey: String { "pending." + account.ref }
  func switchLibrary(to ref: String) {
    mysterySession = nil
    flush?.cancel()
    flush = nil
    syncedEnds = [:]
    if localPrefix == "owner." || ref == "owner" {
      hub = .initial
      hub.installCatalog()
      showingSamples = true
      archivedCups = []
      matches = ArenaAPI.samples
      liveID = nil
      offline = false
      indexTask = UUID()
      archives = [:]
      historyEntries = [:]
      historyMetadata = [:]
      loadingHistory = false
      if !account.isOwner {
        route = nil
        if let game = stage?.game, !game.isPlayerGame { stage = nil }
        if !selection.isPlayerGame { selection = .mafia }
      }
    }
    if ref.isEmpty || ref == "owner" {
      localPrefix = ref.isEmpty ? "" : "owner."
      bookmarks = Set(defaults.stringArray(forKey: localPrefix + "stars") ?? [])
      history = defaults.stringArray(forKey: localPrefix + "played") ?? []
      progress = defaults.dictionary(forKey: localPrefix + "turns") as? [String: Int] ?? [:]
      savedReplays = (try? JSONDecoder().decode(
        [String: Replay].self, from: defaults.data(forKey: localPrefix + "savedReplays") ?? Data())) ?? [:]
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
    overlayPending()
  }
  private func overlayPending() {
    for change in queue.changes {
      let key = change.replay.key
      savedReplays[key] = change.replay
      if let end = change.councilEnd { syncedEnds[change.replay.timelineKey] = end }
      if let saved = change.saved {
        if saved { bookmarks.insert(key) } else { bookmarks.remove(key) }
      }
      if let n = change.position {
        history.removeAll { $0 == key }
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
    guard account.usesCloud, !account.syncing else { return }
    account.syncing = true
    defer { account.syncing = false }
    do {
      var deferred: [CloudEdit] = []
      repeat {
        let batch = queue.batch(excluding: deferred)
        let clear = queue.clear
        let changes = try JSONSerialization.jsonObject(with: JSONEncoder().encode(batch))
        let result = try await account.post(
          "member/sync", ["ref": user, "changes": changes, "clear": clear, "partial": true])
        guard account.ref == user else { return }
        guard result["ref"].text == user, result["rows"].exists else { throw ArenaError.invalid }
        let rejected = result["rejected"]
        guard !rejected.exists || rejected.numbers.count == rejected.rows.count else { throw ArenaError.invalid }
        deferred += try queue.acknowledge(batch, cleared: clear, rejected: rejected.numbers)
        persistQueue()
        if queue.clear == 0 && queue.batch(excluding: deferred).isEmpty {
          applyCloud(result["rows"].rows)
          overlayPending()
          let count = Set(queue.changes.map { $0.replay.key }).count
          account.status = count == 0 ? "" : tr(
            "\(count) 场对局暂存本机，稍后可重试同步",
            "\(count) matches kept on this device. Retry sync later.")
          return
        }
      } while !Task.isCancelled
    } catch {
      if !Task.isCancelled && user == account.ref { account.status = error.localizedDescription }
    }
  }
  func applyCloud(_ rows: [Field]) {
    var stars = Set<String>()
    var turns: [String: Int] = [:]
    var recent: [String] = []
    var replays: [String: Replay] = [:]
    var timelines: [String: Int] = [:]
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
        let end = m["councilEnd"].int
        if r.kind == .mafia, end > 0, end >= r.turns, end <= 1_000_000 {
          timelines[r.timelineKey] = end
        }
      }
    }
    savedReplays = replays
    syncedEnds = timelines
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
    // Older guest and owner libraries kept only tank keys. Backfill their cards once online.
    if !account.usesCloud, !bookmarks.isEmpty || !history.isEmpty {
      let keep = bookmarks.union(history)
      var changed = false
      for match in matches where keep.contains(match.key) {
        let row = Replay(match)
        if savedReplays[row.key] != row {
          savedReplays[row.key] = row
          changed = true
        }
      }
      if changed {
        defaults.set(try? JSONEncoder().encode(savedReplays), forKey: localPrefix + "savedReplays")
      }
    }
  }
  func refresh() async {
    await refreshHub()
    if availableGames.contains(.tank) { await refreshTank() }
  }
  func refreshHub() async {
    let owner = account.isOwner
    do {
      let fresh = try await ArenaAPI.shared.hub()
      guard !Task.isCancelled, owner == account.isOwner else { return }
      if let recent = fresh.cups {
        archivedCups = TankCup.merge(archivedCups, with: recent)
      }
      guard let catalog = fresh.catalog, catalog.allSatisfy({
        Game(rawValue: $0.id) == nil || ($0.mobile != nil && $0.player != nil)
      }) else { throw ArenaError.invalid }
      fresh.installCatalog()
      hub = fresh
      showingSamples = false
      hubOffline = false
      if !availableGames.contains(selection), let first = availableGames.first { select(first) }
    } catch {
      if !Task.isCancelled { hubOffline = true }
    }
  }
  func refreshTank() async {
    guard availableGames.contains(.tank) else { return }
    do {
      let status = try await ArenaAPI.shared.status()
      if !Task.isCancelled && availableGames.contains(.tank) { apply(status) }
    } catch {
      if !Task.isCancelled {
        offline = true
        liveID = nil
      }
    }
  }
  private var archivedCups: [TankCup] = []
  var tankCups: [TankCup] {
    guard availableGames.contains(.tank) else { return [] }
    return archivedCups
  }

  func refreshCups() async {
    guard availableGames.contains(.tank), let cups = try? await ArenaAPI.shared.cups(),
      !Task.isCancelled else { return }
    archivedCups = TankCup.merge(archivedCups, with: cups)
  }

  private var archives: [Game: [Replay]] = [:]
  var historyEntries: [String: HistoryEntry] = [:]
  var historyMetadata: [String: HistoryMetadata] = [:]
  private var indexTask = UUID()
  var loadingHistory = false
  var incompleteHistory = false

  var replayIndex: [Replay] {
    let rows = availableGames.flatMap { archives[$0] ?? [] } + allReplays
    // A hub refresh and the detailed history request may complete in either order.
    var newest = [String: Replay]()
    for row in rows {
      if let existing = newest[row.key], existing.turns >= row.turns { continue }
      newest[row.key] = row
    }
    return newest.values.sorted {
      $0.created == $1.created ? $0.key < $1.key : $0.created > $1.created
    }
  }
  func loadHistory(_ filter: Game?) async {
    let token = UUID()
    indexTask = token
    loadingHistory = true
    incompleteHistory = false
    let games = availableGames.filter { filter == nil || filter == $0 }
    defer { if indexTask == token { loadingHistory = false } }
    guard !games.isEmpty else { return }
    let index = try? await HistoryIndex.load(filter)
    guard !Task.isCancelled, token == indexTask else { return }
    if let index {
      if let filter {
        historyMetadata = historyMetadata.filter { $0.value.game != filter.id }
        historyMetadata.merge(index.metadata) { _, new in new }
      } else {
        historyMetadata = index.metadata
      }
    }
    // Older deployments return timestamps only. Retry only missing games,
    // keeping the bounded parallelism of the individual status requests.
    let loaded = index?.games.filter { games.contains($0.key) } ?? [:]
    applyHistory(loaded)
    let missing = games.filter { loaded[$0] == nil }
    for start in stride(from: 0, to: missing.count, by: 3) {
      guard !Task.isCancelled, token == indexTask else { return }
      await withTaskGroup(of: (Game, [HistoryEntry]?).self) { group in
        for game in missing.dropFirst(start).prefix(3) {
          group.addTask {
            let result = try? await HistoryEntry.entries(game, status: MatchService.shared.read(game, "status"))
            return (game, result)
          }
        }
        for await (game, rows) in group {
          guard !Task.isCancelled, token == indexTask else { return }
          if let rows {
            applyHistory([game: rows])
          } else { incompleteHistory = true }
        }
      }
    }
  }
  func applyHistory(_ loaded: [Game: [HistoryEntry]]) {
    guard !loaded.isEmpty else { return }
    var entries = historyEntries.filter { _, row in
      guard let game = row.replay.kind else { return true }
      return loaded[game] == nil
    }
    for (game, rows) in loaded {
      for row in rows { entries[row.id] = row }
      archives[game] = rows.filter { $0.replay.turns > 0 || $0.live }.map(\.replay)
    }
    historyEntries = entries
  }
  var allReplays: [Replay] {
    let available = Set(availableGames)
    let current = hub.recent.filter {
      $0.id > 0 && $0.kind != .tank && $0.turns > 0 && $0.kind.map(available.contains) == true
    }
    let tank = available.contains(.tank) ? matches.map(Replay.init) : []
    return (current + tank).sorted { $0.created > $1.created }
  }
  func saved(_ bookmarksOnly: Bool) -> [Replay] {
    let available = Set(availableGames)
    var lookup = savedReplays.filter { $0.value.kind.map(available.contains) == true }
    for row in allReplays { lookup[row.key] = row }
    if bookmarksOnly {
      return bookmarks.compactMap { lookup[$0] }.sorted { $0.created > $1.created }
    }
    return history.compactMap { lookup[$0] }
  }
  func select(_ game: Game) {
    guard canOpen(game) else { return }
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
  func launch(
    _ game: Game, replay: Replay? = nil, practice: Bool = false, book: MysteryBook? = nil,
    motoWorld: String? = nil, motoSeed: Int? = nil
  ) {
    guard canOpen(game) else { return }
    guard !practice || game.practice, replay == nil || replay?.kind == game else {
      message = tr("该游戏暂未开放", "Game unavailable")
      return
    }
    select(game)
    if game == .tank {
      guard let item = replay ?? feature(.tank),
        let m = matches.first(where: { $0.key == item.key })
      else {
        message = offline ? tr("此回放需要联网观看", "Connect to watch this replay")
          : tr("回放不可用", "Replay unavailable")
        return
      }
      open(m)
      return
    }
    let start = replay.map(resume) ?? 0
    var destination = StageRoute(
      game: game, replay: replay, practice: practice,
      demo: replay == nil && !isLive(game),
      start: start, followLive: replay.map { historyState($0) == "live" } ?? false)
    destination.book = book
    destination.motoWorld = motoWorld
    destination.motoSeed = motoSeed
    stage = destination
  }
  func open(_ m: Match, turn: Int? = nil, paused: Bool = false) {
    guard canOpen(.tank) else { return }
    select(.tank)
    let live = liveID == m.id && turn == nil
    let saved = progress[m.key] ?? 0
    let start = turn ?? (live ? m.latest : (saved < m.latest ? saved : 0))
    route = Route(match: m, turn: max(0, min(m.latest, start)), live: live, paused: paused)
  }
  private var lastLink = UUID()
  func handle(_ url: URL) async {
    notices.interrupt()
    let token = UUID()
    lastLink = token
    if let link = GameLink(url) {
      if !availableGames.contains(link.game) && account.isOwner { await refreshHub() }
      guard token == lastLink, canOpen(link.game) else { return }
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
        guard token == lastLink, !Task.isCancelled, canOpen(link.game) else { return }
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
        if link.practice {
          launch(link.game, practice: true, book: link.book, motoWorld: link.motoWorld, motoSeed: link.motoSeed)
        }
      }
      return
    }
    if Game.from(url) == .tank || url.scheme == "aiarena" && url.host == "tank" {
      guard canOpen(.tank) else { return }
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
    guard canOpen(.tank) else { return }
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
