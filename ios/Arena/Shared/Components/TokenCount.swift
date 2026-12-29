import SwiftUI

/// Compact only at presentation time. Keep the exact value for VoiceOver and tap.
struct TokenCount {
  let compact: String
  let exact: String

  static func format(_ count: Int) -> String {
    guard count >= 1_000 else { return String(count) }
    // Round in integer hundredths and carry 1000K / 1000M into the next unit.
    for (step, suffix) in [(10, "K"), (10_000, "M"), (10_000_000, "B")] {
      let hundredths = count / step + (count % step >= step / 2 ? 1 : 0)
      if hundredths < 100_000 || suffix == "B" {
        return (Double(hundredths) / 100).formatted(
          .number.locale(Locale(identifier: "en_US_POSIX")).grouping(.never).precision(.fractionLength(0...2))
        ) + suffix
      }
    }
    return String(count)
  }

  init(_ count: Int) {
    compact = Self.format(count) + " Token"
    exact = count.formatted() + " Token"
  }

  init(_ fields: [(String, Int?)]) {
    func line(_ format: (Int) -> String) -> String {
      fields.map { label, value in label + " " + (value.map(format) ?? "—") }.joined(separator: " · ")
    }
    compact = line(Self.format)
    exact = line { $0.formatted() }
  }
}

struct TokenCountText: View {
  let count: TokenCount
  @State private var showingExact = false

  var body: some View {
    if count.compact == count.exact {
      Text(count.compact).monospacedDigit()
    } else {
      Button { showingExact = true } label: {
        Text(count.compact).monospacedDigit().multilineTextAlignment(.leading)
      }
      .buttonStyle(.plain)
      .accessibilityLabel(count.exact)
      .alert("Token", isPresented: $showingExact) {
        Button(tr("关闭", "Close"), role: .cancel) {}
      } message: { Text(count.exact) }
    }
  }
}
