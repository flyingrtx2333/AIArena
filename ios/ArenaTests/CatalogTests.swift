import AVFoundation
import XCTest

@testable import AIArena

final class CatalogTests: XCTestCase {
  @MainActor func testMuseSolarAndInklingPortraits() throws {
    for (model, brand) in [
      ("openrouter|meta/muse-ember-1.1", "meta"), ("meta-llama/llama-4", "meta"),
      ("openrouter|upstage/solar-mini-4-5:free", "solar"), ("Upstage Solar", "solar"),
      ("openrouter|thinkingmachines/inkling-2-mini", "inkling"), ("Thinking Machines Inkling", "inkling"),
      ("thinkingmachines/inkling-2-small:tee", "inkling"), ("inkling-small:batch", "inkling"),
    ] {
      XCTAssertEqual(Cast.brand(model), brand, model)
      XCTAssertNotNil(UIImage(named: "mark-\(brand).png"))
      for pose in 0..<6 {
        let tile = try XCTUnwrap(Cast.portrait(model, pose))
        XCTAssertTrue(tile === Cast.portrait(brand, pose))
      }
    }
    XCTAssertNil(Cast.brand("meta/museum"))
    XCTAssertNil(Cast.brand("upstage/solaris"))
    XCTAssertNil(Cast.brand("twinkling"))
    XCTAssertNil(Cast.brand("inklings"))
  }

  @MainActor func testMiMoPortraitsAndModelMarks() throws {
    let model = "flyingrtx|workbuddy_4080:mimo-v2.6-pro"
    for id in [model, "openai|xiaomi/mimo-v2-flash", "MiMo", "小米", "小米 MiMo", "Xiaomi", "Xiaomi-MiMo-V2"] {
      XCTAssertEqual(Cast.brand(id), "mimo", id)
    }
    XCTAssertEqual(Cast.brand("xiaomi|openai:gpt-5"), "openai")
    XCTAssertNil(Cast.brand("mimosa"))
    XCTAssertEqual(Hub.label(model), "MiMo-v2.6-pro")
    XCTAssertNotNil(UIImage(named: "mark-mimo.png"))
    for pose in 0..<6 {
      let portrait = try XCTUnwrap(Cast.portrait(model, pose))
      XCTAssertEqual(portrait.size, CGSize(width: 402, height: 619))
      XCTAssertTrue(portrait === Cast.portrait("mimo", pose))
    }
  }

  @MainActor func testLocalLobbyMotion() async throws {
    XCTAssertTrue(Set(LobbyArtwork.tiles).isSubset(of: Set(Game.allCases)))
    XCTAssertEqual(LobbyArtwork.tiles.count, 6)
    for key in Game.allCases.map(\.id) + ["directory"] {
      let url = try XCTUnwrap(Bundle.main.url(forResource: "stage-" + key, withExtension: "mp4"))
      let clip = AVURLAsset(url: url)
      let duration = try await clip.load(.duration)
      let video = try await clip.loadTracks(withMediaType: .video)
      let audio = try await clip.loadTracks(withMediaType: .audio)
      XCTAssertGreaterThan(duration.seconds, 2, key)
      XCTAssertTrue(audio.isEmpty, key)
      let track = try XCTUnwrap(video.first)
      let size = try await track.load(.naturalSize)
      let fps = try await track.load(.nominalFrameRate)
      if Game(rawValue: key)?.isPlayerGame == true {
        XCTAssertGreaterThanOrEqual(fps, 59, key)
        XCTAssertGreaterThanOrEqual(size.width, 1200, key)
      }
      if key == "directory" { XCTAssertEqual(size, CGSize(width: 832, height: 624)) }
    }
  }

  @MainActor func testPublicCatalogAndArtwork() throws {
    XCTAssertEqual(Game.allCases.count, 7)
    for id in ["bubble", "tycoon"] {
      XCTAssertNil(Game(rawValue: id))
      XCTAssertNil(Game.from(Hub.origin.appendingPathComponent("games/" + id)))
      XCTAssertNil(Bundle.main.url(forResource: "stage-" + id, withExtension: "mp4"))
      XCTAssertNil(UIImage(named: "icon-" + id + ".png"))
    }
    XCTAssertEqual(Game.mafia.title, tr("狼人杀", "Werewolf"))
    XCTAssertEqual(Game.allCases.filter(\.practice), [.junqi, .moto, .mystery])
    for g in Game.allCases {
      XCTAssertEqual(Game.from(g.url()), g)
      XCTAssertNotNil(UIImage(named: "stage-" + g.id + ".webp"))
      if g != .mystery { XCTAssertNotNil(UIImage(named: "icon-" + g.id + ".png")) }
    }
    XCTAssertEqual(Hub.initial.films.filter(\.supported).count, 3)
    for path in [
      "http://arena.flyingrtx.com/games/mafia", "https://arena.flyingrtx.com:999/games/mafia",
      "https://other.test/games/junqi", "https://arena.flyingrtx.com/games/strike",
      "https://arena.flyingrtx.com/games/sanguo", "https://arena.flyingrtx.com/en/games/tiandao",
      "https://arena.flyingrtx.com/games/chess", "https://arena.flyingrtx.com/en/games/mafia/extra",
    ] {
      XCTAssertNil(Game.from(try XCTUnwrap(URL(string: path))))
    }
  }
  func testHistoryMetadataAndGenres() throws {
    let data = Data(#"{"matches":[{"game":"mafia","id":6,"created":1700000000,"finished":true,"ended":1700000300,"estimated":true}]}"#.utf8)
    let row = try XCTUnwrap(HistoryIndex(data: data).metadata.values.first)
    XCTAssertEqual(row.key, "mafia-6-1700000000")
    XCTAssertEqual(row.state, "finished")
    XCTAssertEqual(row.ended, 1700000300)
    XCTAssertTrue(row.estimated == true)
    XCTAssertTrue(ReplayGenre.deduction.contains(.mafia))
    XCTAssertTrue(ReplayGenre.casual.contains(.tetris))
    XCTAssertFalse(ReplayGenre.strategy.contains(.mafia))
  }

  @MainActor func testDistinctProgressAndBookmarks() throws {
    let name = UUID().uuidString
    let d = try XCTUnwrap(UserDefaults(suiteName: name))
    defer { d.removePersistentDomain(forName: name) }
    let a = Library(defaults: d)
    let wolf = try XCTUnwrap(a.allReplays.first { $0.kind == .mafia && $0.id == 2 })
    let flags = try XCTUnwrap(a.allReplays.first { $0.kind == .junqi && $0.id == 2 })
    XCTAssertNotEqual(wolf.key, flags.key)
    XCTAssertTrue(flags.contains("四国军棋 #2"))
    XCTAssertTrue(wolf.contains("狼人杀 #2"))
    a.toggle(wolf)
    a.save(wolf, turn: 13)
    a.save(flags, turn: 15)
    let b = Library(defaults: d)
    XCTAssertEqual(b.saved(true), [wolf])
    XCTAssertEqual(b.saved(false), [flags, wolf])
    b.launch(.mafia, replay: wolf)
    XCTAssertEqual(b.stage?.start, 13)
    XCTAssertEqual(b.stage?.replay, wolf)
    b.launch(.junqi, replay: flags)
    XCTAssertEqual(b.stage?.start, 15)
    b.launch(.junqi, practice: true)
    XCTAssertEqual(b.stage?.practice, true)
    b.stage = nil
    b.launch(.starorbit)
    XCTAssertNil(b.stage)
    XCTAssertEqual(b.message, tr("敬请期待", "Coming soon"))
    b.clearHistory()
    let c = Library(defaults: d)
    XCTAssertEqual(c.saved(true), [wolf])
    XCTAssertTrue(c.saved(false).isEmpty)
    XCTAssertTrue(c.progress.isEmpty)
  }
  func testNewOnlineHighlightDoesNotRequireBundledArtwork() throws {
    let fresh = """
      {"id":"new-film-999","game":"AI狼人杀","episode":"第二期","title":"新集锦",
       "duration":90,"cover":"/highlights/new-film-999.webp?v=1234567890abcdef1234",
       "chapters":[[0,"开始"]]}
      """
    let film = try JSONDecoder().decode(Highlight.self, from: Data(fresh.utf8))
    XCTAssertEqual(film.coverScene, "hall")
    let race = fresh.replacingOccurrences(of: "new-film-999", with: "moto-01")
    let firstRace = try JSONDecoder().decode(Highlight.self, from: Data(race.utf8))
    XCTAssertEqual(firstRace.coverScene, "cover-moto")
    XCTAssertNotNil(Bundle.main.url(forResource: firstRace.coverScene, withExtension: "webp"))
    XCTAssertNotNil(Cast.publicNames[film.coverActors.left])
    XCTAssertNotNil(Cast.publicNames[film.coverActors.right])
    XCTAssertNotEqual(film.coverActors.left, film.coverActors.right)
    XCTAssertTrue(film.supported)
    XCTAssertEqual(film.mediaURL(original: false)?.path, "/media/new-film-999.mp4")
    let mobile = fresh.replacingOccurrences(of: "\"duration\":90", with: "\"mobile\":true,\"duration\":90")
    let optimized = try JSONDecoder().decode(Highlight.self, from: Data(mobile.utf8))
    XCTAssertEqual(optimized.mediaURL(original: false)?.path, "/media/new-film-999.mobile.mp4")
    XCTAssertEqual(optimized.mediaURL(original: true), film.mediaURL(original: true))
    let invalid = fresh.replacingOccurrences(of: "\"new-film-999\"", with: "\"../private\"")
    let bad = try JSONDecoder().decode(Highlight.self, from: Data(invalid.utf8))
    XCTAssertFalse(bad.supported)
    XCTAssertNil(bad.mediaURL(original: false))
  }

  func testPublicFilteringAndStandings() throws {
    let json = """
      {"catalog":[{"id":"mafia","status":"live"},{"id":"strike","status":"live"},{"id":"junqi","status":"soon"}],
       "recent":[],"films":[],"leaderboard":[
         {"model_key":"c","wins":1,"matches":1,"games_breakdown":{},"matches_breakdown":{}},
         {"model_key":"a","wins":3,"matches":4,"games_breakdown":{"mafia":1,"tank":2},"matches_breakdown":{"mafia":1,"tank":3}},
         {"model_key":"b","wins":2,"matches":2,"games_breakdown":{"mafia":1,"tank":1},"matches_breakdown":{"mafia":1,"tank":1}}]}
      """
    let hub = try JSONDecoder().decode(Hub.self, from: Data(json.utf8))
    XCTAssertEqual(hub.games, [.mafia])
    XCTAssertEqual(hub.directory, [.mafia, .junqi])
    XCTAssertEqual(hub.rankings(nil).map(\.id), ["b", "c", "a"])
    XCTAssertEqual(hub.rankings(.mafia).map(\.id), ["a", "b"])
    XCTAssertEqual(hub.rankings(.tank).map(\.id), ["b", "a"])
    XCTAssertTrue(hub.rankings(.junqi).isEmpty)
  }

  @MainActor func testGuestCannotResumeUnreleasedGames() async throws {
    let name = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
    defer { defaults.removePersistentDomain(forName: name) }
    defaults.set("starorbit", forKey: "selectedGame")
    let library = Library(defaults: defaults)
    XCTAssertEqual(library.availableGames, [.mafia, .junqi, .tank, .moto, .tetris])
    XCTAssertEqual(library.selection, .mafia)
    XCTAssertTrue(library.hub.directory.contains(.starorbit))
    for game in [Game.tank, .tetris] {
      await library.handle(game.url())
      XCTAssertEqual(library.selection, game)
      XCTAssertNil(library.message)
    }
    for game in Game.allCases where !game.isPlayerGame {
      await library.handle(game.url())
      XCTAssertNil(library.stage)
      XCTAssertNil(library.route)
      XCTAssertEqual(library.message, tr("敬请期待", "Coming soon"))
    }
  }

  @MainActor func testCouncilFinalNodeAndHistoryResume() throws {
    let name = UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
    defer { defaults.removePersistentDomain(forName: name) }
    let a = Library(defaults: defaults)
    let r = Replay(game: "mafia", id: 12, created: 1000, turns: 22, players: ["A", "B"])
    a.rememberEnd(r, end: 78)
    a.save(r, turn: 77)
    XCTAssertEqual(a.resume(r), 77)
    a.openHistory(HistoryEntry(r), continuing: true)
    XCTAssertEqual(a.stage?.start, 77)
    a.save(r, turn: 78)
    let b = Library(defaults: defaults)
    XCTAssertEqual(b.resume(r), 0)
    b.launch(.mafia, replay: r)
    XCTAssertEqual(b.stage?.start, 0)
    XCTAssertEqual(b.progress[r.key], 78)
  }

  func testPublicReplayLinks() throws {
    for g in Game.allCases where g != .tank {
      let url = g.url(number: 13, turn: 46)
      let link = try XCTUnwrap(GameLink(url))
      XCTAssertEqual(link.game, g)
      XCTAssertEqual(link.match, 13)
      XCTAssertEqual(link.position, 46)
      XCTAssertTrue(link.paused)
      XCTAssertEqual(GameLink(g.url(practice: true))?.practice, g.practice)
      XCTAssertNil(GameLink(URL(string: url.absoluteString + "&demo=1")!))
      XCTAssertNil(GameLink(URL(string: url.absoluteString + "&match=2")!))
      XCTAssertNil(GameLink(URL(string: url.absoluteString + "&room=private")!))
    }
    XCTAssertNil(GameLink(URL(string: "https://arena.flyingrtx.com/games/mafia?match=1&node=-1")!))
    XCTAssertEqual(
      GameLink(URL(string: "https://arena.flyingrtx.com/en/games/junqi?play")!)?.practice, true)
  }

  @MainActor func testFourPrivateDeployments() throws {
    for (side, seat) in ["A", "B", "C", "D"].enumerated() {
      var board = Array(repeating: "", count: 129)
      let offset = side * 30
      for i in FlagMap.slots { board[offset + i] = seat + "工兵" }
      board[offset + FlagMap.slots.last!] = seat + "地雷"
      var layout = try XCTUnwrap(ArmyLayout(board: board, seat: seat))
      XCTAssertEqual(layout.command.count, 25)
      XCTAssertTrue(layout.command.hasSuffix("雷"))
      let original = layout.ranks
      XCTAssertEqual(layout.swap(offset + FlagMap.slots.last!, offset), .mine)
      XCTAssertEqual(layout.swap(offset, offset + FlagMap.slots.last!), .mine)
      XCTAssertEqual(layout.swap(offset, (offset + 30) % 120), .invalidSlot)
      XCTAssertEqual(layout.ranks, original)
      XCTAssertNil(layout.swap(offset + 29, offset + 20))
      XCTAssertEqual(layout.ranks[FlagMap.slots.firstIndex(of: 20)!], "地雷")
      board[offset] = seat + "?"
      XCTAssertNil(ArmyLayout(board: board, seat: seat))
      XCTAssertEqual(FlagVision.piece("B司令", Field(), "A"), "B?")
    }
  }
  @MainActor func testThreePlayerBlocksAndRoomArt() {
    XCTAssertEqual(BlocksView.title(2), tr("双人对决", "2 players"))
    XCTAssertEqual(BlocksView.title(3), tr("三人混战", "3 players"))
    XCTAssertEqual(BlocksView.title(4), tr("四人混战", "4 players"))
  }
}
