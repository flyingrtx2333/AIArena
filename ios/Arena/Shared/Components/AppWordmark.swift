import SwiftUI

struct AppWordmark: View {
  let size: CGFloat

  private static let name =
    Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String
    ?? tr("AI游戏厅", "AI Game Night")

  var body: some View {
    HStack(spacing: size * 0.24) {
      Image("Mark").resizable().frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: size * 0.22, style: .continuous))
        .accessibilityHidden(true)
      Text(verbatim: Self.name)
        .font(.system(size: size * 0.69, weight: .bold, design: .rounded))
        .foregroundStyle(.white)
        .lineLimit(1).minimumScaleFactor(0.65)
    }
  }
}
