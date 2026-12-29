import XCTest

@testable import AIArena

final class TokenCountTests: XCTestCase {
  func testCountingUnits() {
    for (count, expected) in [
      (0, "0"), (856, "856"), (999, "999"), (1_000, "1K"), (1_005, "1.01K"),
      (12_680, "12.68K"), (986_320, "986.32K"), (999_994, "999.99K"), (999_995, "1M"), (1_100_000, "1.1M"),
      (19_864_830, "19.86M"), (999_994_999, "999.99M"), (999_995_000, "1B"), (1_256_000_000, "1.26B"),
    ] {
      XCTAssertEqual(TokenCount.format(count), expected)
    }
  }

  func testDetailAndMissingData() {
    let counts = TokenCount([("In", 19_864_830), ("Cached", nil), ("Out", 0)])
    XCTAssertEqual(counts.compact, "In 19.86M · Cached — · Out 0")
    XCTAssertEqual(counts.exact, "In \(19_864_830.formatted()) · Cached — · Out 0")
    XCTAssertEqual(TokenCount(12_680).exact, "\(12_680.formatted()) Token")
  }
}
