import SwiftUI

extension Color {
  static let ink = Color.black
  static let panel = Color(white: 0.068)
  static let ice = Color(red: 0.38, green: 0.90, blue: 1)
  static let dim = Color(red: 0.70, green: 0.70, blue: 0.75)
  static func seat(_ s: String) -> Color { Color(uiColor: Team.color(s)) }
}

extension View {
  func plate(_ radius: CGFloat = 20) -> some View {
    background(Color.panel, in: RoundedRectangle(cornerRadius: radius))
      .overlay(RoundedRectangle(cornerRadius: radius).stroke(.white.opacity(0.07)))
  }
  func mono(_ size: CGFloat = 12) -> some View {
    font(.system(size: size, weight: .bold, design: .monospaced))
  }
}

struct FormSubmitStyle: ButtonStyle {
  @Environment(\.isEnabled) private var enabled

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.headline).frame(maxWidth: .infinity, minHeight: 48)
      .foregroundStyle(enabled ? Color.ink : Color.dim)
      .background(enabled ? Color.ice : .white.opacity(0.11), in: RoundedRectangle(cornerRadius: 14))
      .contentShape(Rectangle())
      .opacity(configuration.isPressed ? 0.78 : 1)
  }
}
