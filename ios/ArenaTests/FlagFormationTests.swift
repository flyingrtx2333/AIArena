import XCTest

@testable import AIArena

final class FlagFormationTests: XCTestCase {
  @MainActor func testLegacyFormationOnlyMigratesOnce() throws {
    let suite = "FlagFormationTests." + UUID().uuidString
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    let board = Field.load("junqi-2")["frames"][0]["state"]["board"].strings
    let army = try XCTUnwrap(ArmyLayout(board: board, seat: "A")).ranks
    defaults.set(army.joined(separator: ","), forKey: "junqi-formation")
    XCTAssertEqual(Array(FlagFormations.local(defaults).values), [army])
    defaults.set([String: [String]](), forKey: FlagFormations.key)
    XCTAssertTrue(FlagFormations.local(defaults).isEmpty)
  }

  @MainActor func testInvalidFormationCannotReplaceBoard() throws {
    let board = Field.load("junqi-2")["frames"][0]["state"]["board"].strings
    let army = try XCTUnwrap(ArmyLayout(board: board, seat: "A")).ranks
    XCTAssertTrue(FlagFormations.valid(army, army: army))
    var invalid = army
    invalid.swapAt(0, try XCTUnwrap(army.firstIndex(of: "旗")))
    XCTAssertFalse(FlagFormations.valid(invalid, army: army))
    XCTAssertFalse(FlagFormations.valid(Array(repeating: "工兵", count: 25), army: army))
  }
}
