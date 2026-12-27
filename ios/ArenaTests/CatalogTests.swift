import XCTest

@testable import AIArena

final class CatalogTests: XCTestCase {
  @MainActor func testPublicCatalogAndArtwork() throws {
    XCTAssertEqual(Game.allCases.count, 8)
    XCTAssertEqual(Game.allCases.filter(\.practice), [.junqi, .bubble, .tycoon])
    for g in Game.allCases {
      XCTAssertEqual(Game.from(g.url()), g)
      XCTAssertNotNil(UIImage(named: "stage-" + g.id + ".webp"))
      XCTAssertNotNil(UIImage(named: "icon-" + g.id + ".png"))
    }
    XCTAssertEqual(Hub.initial.films.filter(\.supported).count, 3)
    for path in [
      "http://arena.flyingrtx.com/games/mafia", "https://arena.flyingrtx.com:999/games/mafia",
      "https://other.test/games/junqi", "https://arena.flyingrtx.com/games/strike",
      "https://arena.flyingrtx.com/games/chess", "https://arena.flyingrtx.com/en/games/mafia/extra",
    ] {
      XCTAssertNil(Game.from(try XCTUnwrap(URL(string: path))))
    }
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
    b.launch(.tiandao)
    XCTAssertEqual(b.stage?.demo, true)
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
    XCTAssertNil(Bundle.main.url(forResource: film.cover, withExtension: "webp"))
    XCTAssertTrue(film.supported)
    XCTAssertEqual(film.posterURL?.absoluteString,
                   "https://arena.flyingrtx.com/highlights/new-film-999.webp?v=1234567890abcdef1234")
    let outside = fresh.replacingOccurrences(of: "/highlights/new-film-999.webp",
                                              with: "https://other.test/highlights/new-film-999.webp")
    let remote = try JSONDecoder().decode(Highlight.self, from: Data(outside.utf8))
    XCTAssertEqual(remote.posterURL?.absoluteString,
                   "https://arena.flyingrtx.com/highlights/new-film-999.webp")
    let invalid = fresh.replacingOccurrences(of: "\"new-film-999\"", with: "\"../private\"")
    let bad = try JSONDecoder().decode(Highlight.self, from: Data(invalid.utf8))
    XCTAssertFalse(bad.supported)
    XCTAssertNil(bad.posterURL)
  }

  func testPublicFilteringAndStandings() throws {
    let json = """
      {"catalog":[{"id":"mafia","status":"live"},{"id":"strike","status":"live"},{"id":"junqi","status":"soon"}],
       "recent":[],"films":[],"leaderboard":[
         {"model_key":"a","wins":3,"matches":4,"games_breakdown":{"mafia":1},"matches_breakdown":{"mafia":2}},
         {"model_key":"b","wins":2,"matches":3,"games_breakdown":{"mafia":2},"matches_breakdown":{"mafia":2}}]}
      """
    let hub = try JSONDecoder().decode(Hub.self, from: Data(json.utf8))
    XCTAssertEqual(hub.games, [.mafia, .tank])
    XCTAssertEqual(hub.rankings(nil).map(\.id), ["a", "b"])
    XCTAssertEqual(hub.rankings(.mafia).map(\.id), ["b", "a"])
    XCTAssertTrue(hub.rankings(.junqi).isEmpty)
  }
}
