import XCTest

@testable import AIArena

final class HistoryTests: XCTestCase {
  @MainActor func testPersonalHistoryOrdersAcrossGamesAndRejectsStaleAccounts() async throws {
    final class Source: RoomHistorySource {
      var ref = "first"
      var switchDuringLoad = false
      func roomHistory(_ game: Game) async throws -> [RoomReplay] {
        if switchDuringLoad { ref = "second" }
        let row = Field([
          "id": -1, "created": game == .mafia ? 310 : 240,
          "started_at": game == .mafia ? 120 : 150, "latest": 9,
          "roomSeats": ["A": ["human": true]], "me": "A",
        ] as [String: Any])
        return [try XCTUnwrap(RoomReplay(game, row: row))]
      }
    }
    let source = Source()
    let history = ParticipantHistory()
    await history.load(source, games: [.mafia, .junqi, .tank])
    XCTAssertEqual(history.rows(for: source).map(\.id), ["junqi:-1", "mafia:-1"])
    source.switchDuringLoad = true
    await history.load(source, games: [.junqi])
    XCTAssertTrue(history.rows(for: source).isEmpty)
    source.ref = ""
    await history.load(source, games: [.junqi])
    XCTAssertTrue(history.rows(for: source).isEmpty)
  }

  @MainActor func testParticipantScopeAndPublicIndexStaySeparate() throws {
    let row = Field([
      "id": -7, "created": 180, "started_at": 120, "latest": 42,
      "roomSeats": ["A": ["human": true, "name": "南风"],
                    "B": ["human": false, "name": "小雨", "model": "xiaoyu"]],
    ] as [String: Any])
    let replay = try XCTUnwrap(RoomReplay(.junqi, row: row))
    XCTAssertEqual(replay.started.timeIntervalSince1970, 120)
    XCTAssertTrue(replay.matches("#7"))
    XCTAssertTrue(replay.matches("军棋 南风"))
    XCTAssertFalse(replay.matches("#17"))
    var filter = ReplayOptions(onlyMine: true)
    filter.model = "xiaoyu"
    filter.status = "finished"
    XCTAssertEqual(filter.participants([replay], game: .junqi, query: "小雨").map(\.number), [-7])
    XCTAssertTrue(filter.participants([replay], game: .mafia, query: "").isEmpty)
    filter.status = "paused"
    XCTAssertTrue(filter.participants([replay], game: nil, query: "").isEmpty)
    filter.status = ""
    filter.period = 1
    XCTAssertTrue(filter.participants([replay], game: nil, query: "").isEmpty)
    let suite = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let library = Library(defaults: defaults)
    library.hub = Hub(catalog: nil, recent: [
      Replay(game: "junqi", id: -7, created: 180, turns: 42, players: ["真人"]),
      Replay(game: "junqi", id: 7, created: 180, turns: 42, players: ["真人"]),
    ], live: nil, leaderboard: nil, films: [])
    XCTAssertEqual(library.replayIndex.filter { $0.kind == .junqi }.map(\.id), [7])
  }

  func testTankCupArchiveAndReplayWithSameNumber() throws {
    let hub = try JSONDecoder().decode(Hub.self, from: Data("""
      {"recent":[],"films":[],"cups":[{"id":3,"created":50,"name":"春季赛","status":"live",
      "total":2,"done":0,"maps":1,"players":["openai","kimi"]}]}
      """.utf8))
    let archive = try JSONDecoder().decode([TankCup].self, from: Data("""
      [{"id":3,"created":50,"name":"春季赛","status":"finished","total":2,"done":2,"size":2,"seeds":[13]},
       {"id":1,"created":10,"name":"","status":"running","total":2,"done":0,"size":2,"seeds":[14]}]
      """.utf8))
    let cups = TankCup.merge(hub.cups ?? [], with: archive)
    XCTAssertEqual(cups.map(\.state), ["finished", "live"])
    let delayed = TankCup.merge(cups, with: hub.cups ?? [])
    XCTAssertEqual(delayed[0].done, 2)
    XCTAssertEqual(delayed[0].state, "finished")
    XCTAssertTrue(cups[0].matches("锦标赛 Kimi #3"))
    XCTAssertFalse(cups[0].matches("#30"))
    XCTAssertFalse(cups[0].matches("mafia"))
    XCTAssertTrue(cups[0].url.absoluteString.hasSuffix("/games/tank?cup=3"))
    let game = Replay(game: "tank", id: 3, created: 50, turns: 1, players: [])
    let feed = MatchFeed.combine([game], cups: cups) { $0 }
    XCTAssertEqual(feed.map(\.id), ["cup-3", game.key, "cup-1"])
    let pinned = MatchFeed.combine([game], cups: cups, pinned: game.key) { $0 }
    XCTAssertEqual(pinned.first?.id, game.key)
  }

  func testStandingsSelectionUsesModelIdentityUntilEditingSearch() {
    func entry(_ id: Int, _ model: String) -> HistoryEntry {
      let replay = Replay(game: "tank", id: id, created: id, turns: 12, players: ["openai"])
      return HistoryEntry(replay, row: Field([
        "config": ["seats": ["A"], "models": ["A": model]], "result": "平局",
      ] as [String: Any]))
    }
    let a = entry(1, "cast-A|openai")
    let b = entry(2, "cast-B|openai")
    let rows = [a, b]
    XCTAssertEqual(Hub.label(a.players[0].model), Hub.label(b.players[0].model))
    let selected = HistoryEntry.visible(
      rows, current: b.id, finished: true, term: "OpenAI", model: "cast-A|openai")
    XCTAssertEqual(selected.map(\.id), [a.id])
    let searched = HistoryEntry.visible(rows, current: b.id, finished: true, term: "OpenAI")
    XCTAssertEqual(searched.map(\.id), [b.id, a.id])
  }

  func testReplayRosterKeepsSeatIndicesWhenSeparatingTeams() {
    let seats = ["C", "A", "H", "F", "E", "B", "G", "D"]
    let match = Match(id: 78, latest: 80, created: 1, config: .init(
      models: Dictionary(uniqueKeysWithValues: seats.map { ($0, "cast-A|openai") }),
      seats: seats, team_mode: true), result: nil, winner: nil)
    let row = Replay(match)
    let archive = HistoryEntry(row, row: Field([
      "config": ["seats": seats, "models": match.config.models], "result": "平局", "winner": "",
    ] as [String: Any]))
    XCTAssertNil(archive.tank.config.team_mode)
    let roster = ReplayRoster(replay: row, match: match, history: archive)
    XCTAssertEqual(roster.order(singleColumn: false), [0, 2, 1, 3, 5, 4, 7, 6])
    XCTAssertEqual(roster.order(singleColumn: true), [0, 1, 5, 7, 2, 3, 4, 6])
    XCTAssertEqual(Hub.label(row.players[0]), "OpenAI")
    let other = Replay(game: "tank", id: 78, created: 2, turns: 80, players: row.players)
    XCTAssertNil(ReplayRoster(replay: other, match: match).layout)
    let solo = Match(id: 78, latest: 80, created: 1, config: .init(
      models: match.config.models, seats: seats, team_mode: false), result: nil, winner: nil)
    XCTAssertEqual(ReplayRoster(replay: row, match: solo).order(singleColumn: false), Array(0..<8))
  }

  @MainActor func testReplayIndexKeepsLatestRevisionAcrossIndependentRefreshes() throws {
    let suite = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let library = Library(defaults: defaults)
    func match(_ turns: Int) -> Replay {
      Replay(game: "mafia", id: 3, created: 103, turns: turns, players: ["gemini"])
    }
    let old = match(12)
    let latest = match(25)
    library.applyHistory([.mafia: [HistoryEntry(old, live: true)]])
    library.hub = Hub(catalog: nil, recent: [latest], live: nil, leaderboard: nil, films: [])
    XCTAssertEqual(library.replayIndex.filter { $0.key == old.key }, [latest])
    XCTAssertEqual(library.historyState(latest), "finished")
    library.applyHistory([.mafia: [HistoryEntry(latest)]])
    library.hub = Hub(catalog: nil, recent: [old], live: nil, leaderboard: nil, films: [])
    XCTAssertEqual(library.replayIndex.filter { $0.key == old.key }, [latest])
  }

  func testNoImpossibleGameGenrePairs() {
    XCTAssertEqual(ReplayGenre.choices(for: Game.allCases, selected: .tetris), [.casual])
    XCTAssertEqual(ReplayGenre.choices(for: Game.allCases, selected: .junqi), [.strategy])
    XCTAssertEqual(ReplayGenre.choices(for: [.mafia, .tetris], selected: nil), [.casual, .deduction])
    for game in Game.allCases {
      let choices = ReplayGenre.choices(for: Game.allCases, selected: game)
      XCTAssertFalse(choices.isEmpty)
      for genre in ReplayGenre.allCases {
        XCTAssertEqual(choices.contains(genre), genre.contains(game))
      }
    }
  }

  private var pausedTank: Match {
    Match(id: 222999, latest: 43, created: 203333, config: .init(
      models: ["A": "gpt", "B": "glm"], seats: ["A", "B"]), result: nil, winner: nil)
  }

  @MainActor func testOfflineTankCardsSurviveRestartClearAndUnsave() throws {
    let suite = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let original = Library(defaults: defaults)
    original.toggle(pausedTank)
    original.save(pausedTank, turn: 5)
    let offline = Library(defaults: defaults)
    offline.offline = true
    let replay = Replay(pausedTank)
    XCTAssertEqual(offline.saved(true), [replay])
    XCTAssertEqual(offline.saved(false), [replay])
    XCTAssertEqual(offline.resume(replay), 5)
    offline.launch(.tank, replay: replay)
    XCTAssertNil(offline.route)
    XCTAssertNotNil(offline.message)
    offline.clearHistory()
    let fresh = Library(defaults: defaults)
    XCTAssertTrue(fresh.saved(false).isEmpty)
    XCTAssertEqual(fresh.saved(true), [replay])
    fresh.toggle(replay)
    XCTAssertTrue(Library(defaults: defaults).saved(true).isEmpty)
  }

  @MainActor func testLegacyTankBookmarkIsRepairedAndPausedResultStaysHidden() throws {
    let suite = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    defaults.set([pausedTank.key], forKey: "stars")
    let library = Library(defaults: defaults)
    library.apply(Snapshot(running: false, busy: false, id: pausedTank.id, matches: [pausedTank]))
    let replay = try XCTUnwrap(library.feature(.tank))
    XCTAssertEqual(Library(defaults: defaults).saved(true), [replay])
    library.save(replay, turn: pausedTank.latest)
    XCTAssertEqual(library.historyState(replay), "paused")
    XCTAssertFalse(library.cachedHistory(replay).finished)
    XCTAssertFalse(library.completed(replay))
    library.apply(Snapshot(running: true, busy: false, id: pausedTank.id, matches: [pausedTank]))
    XCTAssertTrue(library.cachedHistory(replay).live)
    let done = Match(id: pausedTank.id, latest: pausedTank.latest, created: pausedTank.created,
      config: pausedTank.config, result: "胜出", winner: "A")
    library.apply(Snapshot(running: false, busy: false, id: done.id, matches: [done]))
    XCTAssertTrue(library.cachedHistory(replay).finished)
    XCTAssertTrue(library.completed(replay))
  }

  @MainActor func testSwitchKeepsPerspectiveForThisPlaybackOnly() throws {
    let suite = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let library = Library(defaults: defaults)
    for game in [Game.mafia, .junqi] {
      let entries = try HistoryEntry.entries(game, status: Field(["matches": [row(2), row(1)]]))
      let first = Spectator(StageRoute(game: game, replay: entries[0].replay), library)
      if game == .mafia { first.reveal = false } else { first.switchArmy("C") }
      first.switchMatch(entries[1])
      let next = Spectator(try XCTUnwrap(library.stage), library)
      XCTAssertEqual(next.match?.key, entries[1].id)
      XCTAssertEqual(next.perspective, game == .mafia ? .publicCouncil : .army("C"))
      if game == .mafia { XCTAssertFalse(next.reveal) } else { XCTAssertEqual(next.flagsStage.viewer, "C") }
      library.openHistory(entries[0])
      XCTAssertEqual(try XCTUnwrap(library.stage).perspective, .all)
    }
  }

  @MainActor func testSpoilersFollowTheExactWatchedMatchAndPrivateView() throws {
    let name = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
    defer { defaults.removePersistentDomain(forName: name) }
    let library = Library(defaults: defaults)
    let matches = try HistoryEntry.entries(.tetris, status: Field(["matches": [row(1), row(2)]]))
    let watched = matches[0].replay
    let unfinished = matches[1].replay
    library.save(watched, turn: watched.turns)
    library.save(unfinished, turn: unfinished.turns - 1)
    XCTAssertFalse(ResultMode.hidden.allows(watched, in: library))
    XCTAssertTrue(ResultMode.automatic.allows(watched, in: library))
    XCTAssertFalse(ResultMode.automatic.allows(unfinished, in: library))
    XCTAssertTrue(ResultMode.all.allows(unfinished, in: library))
    for mode in ResultMode.allCases {
      XCTAssertFalse(mode.allows(watched, in: library, protectedKey: watched.key))
    }
    let visible = matches.filter { ResultMode.automatic.allows($0.replay, in: library) }
    XCTAssertEqual(HistoryEntry.standings(visible).map(\.played), [1, 1])
    let reused = Replay(game: watched.game, id: watched.id, created: watched.created + 1,
      turns: watched.turns, players: watched.players)
    XCTAssertFalse(ResultMode.automatic.allows(reused, in: library))
  }

  @MainActor func testLiveRowsUseTheSelectedGameAcrossBothEntrances() throws {
    let name = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
    defer { defaults.removePersistentDomain(forName: name) }
    let library = Library(defaults: defaults)
    for game in [Game.mafia, .junqi, .tetris] {
      var current = row(2, done: false)
      current["latest"] = 0
      let status = Field(["id": 2, "busy": true, "matches": [current, row(1)]])
      let matches = try HistoryEntry.entries(game, status: status)
      let entry = matches[0]
      library.historyEntries[entry.id] = entry
      library.launch(game, replay: entry.replay)
      XCTAssertEqual(library.stage?.replay, entry.replay)
      XCTAssertTrue(library.stage?.followLive == true)
      library.stage = nil
      library.openHistory(entry, continuing: true)
      XCTAssertEqual(library.stage?.replay, entry.replay)
      XCTAssertTrue(library.stage?.followLive == true)
      library.launch(game, replay: matches[1].replay)
      XCTAssertFalse(try XCTUnwrap(library.stage).followLive)
      library.historyMetadata[entry.id] = HistoryMetadata(game: game.id, id: 2, created: 102,
        status: "paused", finished: false, ended: nil, estimated: nil)
      library.launch(game, replay: entry.replay)
      XCTAssertFalse(try XCTUnwrap(library.stage).followLive)
    }
  }

  @MainActor func testPinnedLiveStatusAdvancesAndNeverSwitchesToAnotherMatch() async throws {
    let name = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
    defer { defaults.removePersistentDomain(forName: name) }
    let library = Library(defaults: defaults)
    let initial = row(2, done: false)
    let status = Field(["id": 2, "running": true, "matches": [initial]])
    let match = try XCTUnwrap(HistoryEntry.entries(.tetris, status: status).first)
    library.openHistory(match)
    let player = Spectator(try XCTUnwrap(library.stage), library)
    try await player.updateLive(status)
    XCTAssertTrue(player.live)
    XCTAssertEqual(player.last, 11)
    var next = initial
    next["latest"] = 12
    try await player.updateLive(Field(["id": 2, "busy": true, "matches": [next]]))
    XCTAssertEqual(player.last, 12)
    next["result"] = "finished"
    try await player.updateLive(Field(["id": 3, "running": true, "matches": [next, row(3, done: false)]]))
    XCTAssertFalse(player.live)
    XCTAssertEqual(player.match?.key, match.id)
    for key in ["created", "roomSeats"] {
      var wrong = initial
      wrong[key] = 900
      do {
        try await player.updateLive(Field(["id": 2, "running": true, "matches": [wrong]]))
        XCTFail("Accepted a different or private match")
      } catch ArenaError.missing {}
      XCTAssertEqual(player.match?.key, match.id)
    }
  }

  private func row(_ id: Int, done: Bool = true) -> [String: Any] {
    [
      "id": id, "created": 100 + id, "seed": 837619, "latest": 11, "day": 3,
      "config": [
        "models": [
          "A": "a|glm-5.4", "B": "b|seed:doubao-seed-2-1-pro-260628",
          "C": "a|glm-5.4",
        ], "seats": ["B", "A", "C"], "max_days": 8,
      ],
      "result": done ? "狼人阵营胜" : "", "winner": done ? "C" : "",
      "summary": ["C": ["role_name": "狼人", "score": 1, "alive": true]],
      "usage": ["tokens": 19557, "failed": 1],
    ]
  }

  func testBatchIndexAndLegacyResponse() throws {
    let metadata: [[String: Any]] = [["game": "mafia", "id": 3, "created": 103, "finished": false]]
    let games: [String: Any] = [
      "mafia": ["matches": [row(3, done: false)], "running": true, "id": 3] as [String: Any],
      "tank": ["matches": []],
      "junqi": ["matches": "unavailable"],
    ]
    let payload: [String: Any] = ["matches": metadata, "games": games]
    let index = try HistoryIndex(data: JSONSerialization.data(withJSONObject: payload))
    let entries = try XCTUnwrap(index.games[.mafia])
    let entry = try XCTUnwrap(entries.first)
    XCTAssertTrue(entry.live)
    XCTAssertEqual(entry.tokens, 19557)
    XCTAssertNotNil(index.metadata[entry.id])
    XCTAssertTrue(try XCTUnwrap(index.games[.tank]).isEmpty)
    XCTAssertNil(index.games[.junqi])
    let legacy = try HistoryIndex(data: JSONSerialization.data(withJSONObject: ["matches": metadata]))
    XCTAssertNotNil(legacy.metadata[entry.id])
    XCTAssertTrue(legacy.games.isEmpty)
  }

  func testCompleteHistoryAndExactSearch() throws {
    var rows = (1...26).map { row($0) }
    rows.append(row(1))
    rows.append(["roomSeats": ["A"], "id": 27, "created": 2, "config": row(1)["config"]!])
    let entries = try HistoryEntry.entries(.mafia, status: Field(["matches": rows]))
    XCTAssertEqual(entries.count, 26)
    XCTAssertEqual(entries.first?.replay.id, 26)
    XCTAssertEqual(entries.filter { $0.matches("#1") }.map(\.replay.id), [1])
    let m = try XCTUnwrap(entries.last)
    let pinned = HistoryEntry.visible(entries, current: m.id, finished: true, term: "")
    XCTAssertEqual(pinned.first?.id, m.id)
    XCTAssertEqual(pinned.dropFirst().map(\.id), entries.dropLast().map(\.id))
    XCTAssertTrue(HistoryEntry.visible(entries, current: m.id, finished: false, term: "").isEmpty)
    XCTAssertEqual(
      HistoryEntry.visible(entries, current: m.id, finished: nil, term: "#10").map(\.replay.id),
      [10])
    XCTAssertEqual(m.replay.players, ["doubao-seed-2-1-pro-260628", "glm-5.4", "glm-5.4"])
    XCTAssertTrue(m.matches("Pro-260628"))
    XCTAssertTrue(m.matches("837619"))
    XCTAssertFalse(m.matches("not-a-model"))
    XCTAssertEqual(m.tokens, 19557)
    XCTAssertEqual(m.failed, 1)
    XCTAssertTrue(m.progress.hasPrefix("3 / 8"))
    XCTAssertTrue(try XCTUnwrap(m.players.last).won)
    XCTAssertEqual(m.players.last?.score, 1)
    XCTAssertThrowsError(try HistoryEntry.entries(.junqi, status: Field()))
  }

  func testUnfinishedAndRepeatedSeats() throws {
    let status = Field(["matches": [row(1), row(2, done: false)], "running": true, "id": 2])
    let rows = try HistoryEntry.entries(.mafia, status: status)
    XCTAssertTrue(rows[0].live)
    XCTAssertFalse(rows[0].finished)
    let scores = HistoryEntry.standings(rows)
    XCTAssertEqual(scores.count, 2)
    XCTAssertEqual(scores[0].id, "a|glm-5.4")
    XCTAssertEqual(scores[0].played, 1)
    XCTAssertEqual(scores[0].wins, 1)
    XCTAssertEqual(scores[0].percentage, 100)
    XCTAssertEqual(scores[1].percentage, 0)
  }

  func testCoalitionsAndFallback() throws {
    var match = row(2)
    match["config"] = ["models": ["B": "openai|gpt-6", "A": "glm-5.4", "C": "qwen4"], "limit": 80]
    match["result"] = ["winners": "BC", "reason": "联合称霸"]
    let records = try HistoryEntry.entries(.starorbit, status: Field(["matches": [match]]))
    XCTAssertEqual(records.first?.players.filter(\.won).map(\.id), ["B", "C"])
    XCTAssertEqual(HistoryEntry.standings(records).map(\.wins), [1, 1, 0])
    let offline = HistoryEntry(try XCTUnwrap(Hub.initial.recent.first { $0.kind == .junqi }))
    XCTAssertTrue(offline.finished)
    XCTAssertEqual(offline.players.map(\.id), ["A", "B", "C", "D"])
    XCTAssertNil(offline.tokens)
    XCTAssertNil(offline.players.first?.score)
  }

  @MainActor func testHistoryAlwaysStartsAtBeginning() throws {
    let name = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
    defer { defaults.removePersistentDomain(forName: name) }
    let library = Library(defaults: defaults)
    let history = try XCTUnwrap(
      HistoryEntry.entries(.mafia, status: Field(["matches": [row(6)]])).first)
    library.save(history.replay, turn: 9)
    library.openHistory(history)
    XCTAssertEqual(library.stage?.start, 0)
    XCTAssertEqual(library.progress[history.id], 9)
    library.stage = nil
    let tank = try XCTUnwrap(ArenaAPI.samples.first)
    library.openHistory(HistoryEntry(Replay(tank)))
    XCTAssertEqual(library.route?.match, tank)
    XCTAssertEqual(library.route?.turn, 0)
    XCTAssertTrue(ArenaAPI.isLocal(try XCTUnwrap(library.route?.match)))
  }
}
